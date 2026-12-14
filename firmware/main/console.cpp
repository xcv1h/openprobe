// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: GPL-3.0-or-later

#include "console.h"

#include "cdp.h"
#include "driver/uart.h"
#include "esp_log.h"
#include "esp_timer.h"

static const char* TAG = "console";
static const uart_port_t PORT = UART_NUM_1;   // UART0 is the USB port (idf.py monitor)

namespace {

int64_t now_ms() { return esp_timer_get_time() / 1000; }

bool ends_with(const std::string& s, const std::string& end) {
    size_t i = s.find_last_not_of(" \r\n");
    if (i == std::string::npos) return false;
    std::string t = s.substr(0, i + 1);
    return t.size() >= end.size() && t.compare(t.size() - end.size(), end.size(), end) == 0;
}

// The console has stopped and is waiting for us.
bool waiting_for_us(const std::string& text) {
    bool privileged;
    return !find_prompt(text, &privileged).empty() || ends_with(text, "Password:") ||
           ends_with(text, "Username:") || text.find("[yes/no]") != std::string::npos ||
           text.find("RETURN to get started") != std::string::npos;
}

}  // namespace

void Console::begin(int tx_pin, int rx_pin) {
    uart_config_t config = {};
    config.baud_rate = 9600;
    config.data_bits = UART_DATA_8_BITS;
    config.parity = UART_PARITY_DISABLE;
    config.stop_bits = UART_STOP_BITS_1;
    config.flow_ctrl = UART_HW_FLOWCTRL_DISABLE;
    config.source_clk = UART_SCLK_DEFAULT;

    ESP_ERROR_CHECK(uart_driver_install(PORT, 8192, 0, 0, nullptr, 0));
    ESP_ERROR_CHECK(uart_param_config(PORT, &config));
    ESP_ERROR_CHECK(uart_set_pin(PORT, tx_pin, rx_pin, UART_PIN_NO_CHANGE, UART_PIN_NO_CHANGE));
    ESP_LOGI(TAG, "console on TX GPIO%d, RX GPIO%d, 9600 8N1", tx_pin, rx_pin);
}

void Console::send(const std::string& text) {
    uart_write_bytes(PORT, text.data(), text.size());
}

std::string Console::read_until_prompt(int timeout_ms, int quiet_ms) {
    std::string text;
    int64_t start = now_ms();
    int64_t last = start;
    uint8_t buf[256];

    while (now_ms() - start < timeout_ms) {
        int n = uart_read_bytes(PORT, buf, sizeof buf, pdMS_TO_TICKS(100));
        if (n > 0) {
            text.append(reinterpret_cast<char*>(buf), n);
            last = now_ms();
            // A pager left on: keep it going.
            if (ends_with(text, "--More--")) send(" ");
            continue;
        }
        // Nothing for 100 ms. Done if it's waiting for us, or has been quiet long enough.
        if (!text.empty() && waiting_for_us(text)) break;
        if (!text.empty() && now_ms() - last >= quiet_ms) break;
    }
    return text;
}

bool Console::poke() {
    uart_flush_input(PORT);
    send("\r");
    return !read_until_prompt(1500, 500).empty();
}

LoginResult Console::login(const std::string& username, const std::string& password,
                           std::string* hostname, bool* session_open) {
    uart_flush_input(PORT);
    send("\r");
    std::string out = read_until_prompt(3000);
    if (out.empty()) return LoginResult::NoAnswer;

    bool typed_password = false;
    bool typed_username = false;

    for (int round = 0; round < 8; round++) {
        ESP_LOGD(TAG, "login round %d: %s", round, out.c_str());
        if (out.find("% Login invalid") != std::string::npos || out.find("% Bad passwords") != std::string::npos ||
            out.find("% Access denied") != std::string::npos) {
            return LoginResult::Failed;
        }

        bool privileged = false;
        std::string name = find_prompt(out, &privileged);

        if (out.find("[yes/no]") != std::string::npos) {
            send("no\r");                          // "enter the initial configuration dialog?"
        } else if (out.find("RETURN to get started") != std::string::npos) {
            send("\r");
        } else if (ends_with(out, "Username:")) {
            if (username.empty() || typed_username) return LoginResult::Failed;
            send(username + "\r");
            typed_username = true;
        } else if (ends_with(out, "Password:")) {
            if (typed_password) return LoginResult::Failed;   // asked again: ours was wrong
            send(password + "\r");
            typed_password = true;
        } else if (!name.empty()) {
            if (out.find("(config") != std::string::npos) {
                send("end\r");                     // someone left it in config mode
            } else {
                *hostname = name;
                *session_open = privileged && !typed_password && !typed_username;
                return LoginResult::Ok;
            }
        } else {
            send("\r");                            // a log message or half a line: ask again
        }
        out = read_until_prompt(8000);
        if (out.empty()) return LoginResult::NoAnswer;
    }
    return LoginResult::Failed;
}

std::string Console::command(const std::string& cmd, int timeout_ms) {
    uart_flush_input(PORT);
    send(cmd + "\r");
    return read_until_prompt(timeout_ms, 3000);
}
