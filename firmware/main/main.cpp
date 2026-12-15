// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: GPL-3.0-or-later

// openprobe firmware. What the probe does, in order:
//
//   1. joins Wi-Fi and logs in to PocketBase as its probes record
//   2. every 10 s: reports it's alive (last_seen) and what it's doing (state)
//   3. waits for a technician to start a scan with it on the phone
//   4. while the scan runs, presses Enter on the console every 2 s until a switch answers
//   5. logs in, reads who the switch is and its CDP neighbors, and uploads them
//   6. waits for the cable to come out, then for the next switch
//
// The phone follows along through PocketBase realtime: it never talks to the probe directly.
// Settings (Wi-Fi, server, logins, pins) are in `idf.py menuconfig` → openprobe.

#include <atomic>
#include <ctime>
#include <string>

#include "cdp.h"
#include "console.h"
#include "esp_log.h"
#include "esp_task_wdt.h"
#include "esp_netif_sntp.h"
#include "esp_timer.h"
#include "freertos/FreeRTOS.h"
#include "freertos/task.h"
#include "pb.h"
#include "sdkconfig.h"
#include "wifi.h"

static const char* TAG = "openprobe";

static Console console;

// What the probe is doing right now: one of probes.state (backend/pb_migrations).
// Written by the main loop, read by the heartbeat task.
static std::atomic<const char*> state{"idle"};

static void delay_ms(int ms) { vTaskDelay(pdMS_TO_TICKS(ms)); }
static int64_t now_ms() { return esp_timer_get_time() / 1000; }

// The time now for PocketBase ("2026-12-14T10:00:00Z"), or "" if the clock isn't set yet.
static std::string now_iso() {
    time_t now = time(nullptr);
    struct tm t;
    gmtime_r(&now, &t);
    if (t.tm_year + 1900 < 2025) return "";   // still 1970: SNTP hasn't answered
    char buf[32];
    strftime(buf, sizeof buf, "%Y-%m-%dT%H:%M:%SZ", &t);
    return buf;
}

// Changes the state and tells PocketBase at once, so the walk screen moves without
// waiting for the next heartbeat.
static void set_state(PocketBase& pb, const char* next) {
    if (state.load() == next) return;
    state = next;
    ESP_LOGI(TAG, "state: %s", next);
    pb.report(next, now_iso());
}

// Every 10 s: "I'm alive, and this is what I'm doing". Its own login, so it never
// shares a connection with the main loop.
static void heartbeat_task(void*) {
    PocketBase pb(CONFIG_OPENPROBE_SERVER_URL);
    for (;;) {
        if (!pb.logged_in()) pb.login(CONFIG_OPENPROBE_PROBE_EMAIL, CONFIG_OPENPROBE_PROBE_PASSWORD);
        if (pb.logged_in()) pb.report(state.load(), now_iso());
        delay_ms(10000);
    }
}

// One switch: log in, read it, upload it. Returns false if nothing answered after all.
static bool run_stop(PocketBase& pb, const std::string& scan) {
    set_state(pb, "login");
    std::string hostname;
    bool session_open = false;
    LoginResult login = console.login(CONFIG_OPENPROBE_CONSOLE_USERNAME, CONFIG_OPENPROBE_CONSOLE_PASSWORD,
                                      &hostname, &session_open);
    if (login == LoginResult::NoAnswer) return false;
    if (login == LoginResult::Failed) {
        ESP_LOGW(TAG, "login failed");
        pb.create_stop(scan, "failed");
        set_state(pb, "failed");
        return true;
    }

    // Who it is: hostname.domain, the same name its neighbors know it by.
    SelfInfo self;
    self.hostname = hostname;
    console.command("terminal length 0");
    self.domain = parse_domain(console.command("show hosts"));
    ESP_LOGI(TAG, "on %s", self.device_id().c_str());

    std::string stop = pb.create_stop(scan, "");
    std::string device = stop.empty() ? "" : pb.confirm_device(scan, stop, self);
    if (device.empty()) {
        set_state(pb, "failed");
        return true;
    }
    set_state(pb, "identified");
    if (session_open) {
        pb.add_finding(scan, stop, "session_open", "the console was at a privileged prompt before the probe logged in");
    }

    // What it is and who it's cabled to.
    set_state(pb, "reading");
    parse_version(console.command("show version"), self);
    pb.confirm_device(scan, stop, self);

    CdpResult cdp = parse_cdp_detail(console.command("show cdp neighbors detail", 30000));
    if (cdp.cdp_off) pb.add_finding(scan, stop, "cdp_off", "CDP is not enabled on this switch");
    for (const CdpNeighbor& n : cdp.neighbors) {
        ESP_LOGI(TAG, "  %s -> %s %s", n.local_port.c_str(), n.device_id.c_str(), n.remote_port.c_str());
        pb.add_neighbor(scan, device, n);
    }
    ESP_LOGI(TAG, "%d neighbors", static_cast<int>(cdp.neighbors.size()));

    pb.finish_stop(stop, "done");
    set_state(pb, "done");
    return true;
}

extern "C" void app_main() {
    // A new HTTPS connection keeps a core busy with the TLS handshake for a few seconds, past
    // the task watchdog's default 5 s: it then prints a backtrace (a warning; nothing resets).
    // The connection is kept open afterwards (pb.cpp), so this is rare; 15 s covers it.
    esp_task_wdt_config_t wdt = {};
    wdt.timeout_ms = 15000;
    wdt.idle_core_mask = (1 << portNUM_PROCESSORS) - 1;
    wdt.trigger_panic = false;
    esp_task_wdt_reconfigure(&wdt);

    // The UART first, so the console line idles high from the start.
    console.begin(CONFIG_OPENPROBE_CONSOLE_TX, CONFIG_OPENPROBE_CONSOLE_RX);

    wifi_start(CONFIG_OPENPROBE_WIFI_SSID, CONFIG_OPENPROBE_WIFI_PASSWORD);
    while (!wifi_wait(30000)) ESP_LOGW(TAG, "no Wi-Fi yet");

    // The real time, for last_seen.
    esp_sntp_config_t sntp = ESP_NETIF_SNTP_DEFAULT_CONFIG("pool.ntp.org");
    esp_netif_sntp_init(&sntp);

    xTaskCreate(heartbeat_task, "heartbeat", 8192, nullptr, 5, nullptr);

    PocketBase pb(CONFIG_OPENPROBE_SERVER_URL);
    std::string scan;           // the running scan this probe is bound to, "" if none
    int64_t scan_checked = 0;   // when we last asked PocketBase about it
    bool attached = false;      // a switch we already read is still on the cable
    int silent = 0;             // pokes in a row with no answer while attached

    for (;;) {
        if (!pb.logged_in() && !pb.login(CONFIG_OPENPROBE_PROBE_EMAIL, CONFIG_OPENPROBE_PROBE_PASSWORD)) {
            ESP_LOGW(TAG, "can't log in to %s, trying again", CONFIG_OPENPROBE_SERVER_URL);
            delay_ms(5000);
            continue;
        }

        // Is there a scan for us? Asked every 5 s while idle, every 15 s during one.
        if (now_ms() - scan_checked > (scan.empty() ? 5000 : 15000)) {
            std::string found;
            if (pb.running_scan(&found)) {
                if (found != scan) {
                    if (found.empty()) ESP_LOGI(TAG, "scan over");
                    else ESP_LOGI(TAG, "scan %s started", found.c_str());
                    attached = false;
                }
                scan = found;
            }
            scan_checked = now_ms();
        }
        if (scan.empty()) {
            set_state(pb, "idle");
            delay_ms(1000);
            continue;
        }

        bool answered = console.poke();

        if (attached) {
            // Same switch still plugged in: don't read it again. Two silent pokes = unplugged.
            silent = answered ? 0 : silent + 1;
            if (silent >= 2) {
                attached = false;
                set_state(pb, "waiting");
            }
        } else if (!answered) {
            set_state(pb, "waiting");
        } else {
            attached = run_stop(pb, scan);
            silent = 0;
        }
        delay_ms(2000);
    }
}
