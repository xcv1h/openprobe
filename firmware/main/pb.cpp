// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: GPL-3.0-or-later

#include "pb.h"

#include <cctype>
#include <cstdio>
#include <cstdlib>

#include "esp_crt_bundle.h"
#include "esp_http_client.h"
#include "esp_log.h"
#include "esp_random.h"

static const char* TAG = "pb";

// ---- Tiny JSON helpers ------------------------------------------------------
// PocketBase's answers here are small and flat enough that finding a key is all
// we need, so there is no JSON library (cJSON left ESP-IDF in v6).

namespace {

// A string, quoted and escaped for JSON.
std::string quote(const std::string& s) {
    std::string out = "\"";
    for (char c : s) {
        switch (c) {
            case '"':  out += "\\\""; break;
            case '\\': out += "\\\\"; break;
            case '\n': out += "\\n"; break;
            case '\r': out += "\\r"; break;
            case '\t': out += "\\t"; break;
            default:
                if (static_cast<unsigned char>(c) < 0x20) {
                    char buf[8];
                    std::snprintf(buf, sizeof buf, "\\u%04x", c);
                    out += buf;
                } else {
                    out += c;
                }
        }
    }
    return out + "\"";
}

// Builds {"a":"x","b":2} one field at a time.
class Json {
public:
    Json& str(const char* key, const std::string& value) { return raw(key, quote(value)); }
    Json& num(const char* key, int value) { return raw(key, std::to_string(value)); }
    std::string done() const { return "{" + body_ + "}"; }

private:
    Json& raw(const char* key, const std::string& value) {
        if (!body_.empty()) body_ += ",";
        body_ += quote(key) + ":" + value;
        return *this;
    }
    std::string body_;
};

// The string value of the first "key":"..." in the text, "" if there is none.
std::string get_string(const std::string& json, const char* key) {
    std::string needle = std::string("\"") + key + "\":\"";
    size_t at = json.find(needle);
    if (at == std::string::npos) return "";
    at += needle.size();
    std::string out;
    for (size_t i = at; i < json.size() && json[i] != '"'; i++) {
        if (json[i] == '\\' && i + 1 < json.size()) i++;   // ids and tokens never need more than this
        out += json[i];
    }
    return out;
}

// The number value of the first "key":123 in the text, -1 if there is none.
int get_int(const std::string& json, const char* key) {
    std::string needle = std::string("\"") + key + "\":";
    size_t at = json.find(needle);
    if (at == std::string::npos) return -1;
    return std::atoi(json.c_str() + at + needle.size());
}

// For a filter in a URL: everything but letters, digits and -_.~ becomes %XX.
std::string url_encode(const std::string& s) {
    std::string out;
    for (unsigned char c : s) {
        if (std::isalnum(c) || c == '-' || c == '_' || c == '.' || c == '~') {
            out += static_cast<char>(c);
        } else {
            char buf[4];
            std::snprintf(buf, sizeof buf, "%%%02X", c);
            out += buf;
        }
    }
    return out;
}

// A filter value: PocketBase filters quote strings with ' and escape ' as \'.
std::string filter_value(const std::string& s) {
    std::string out = "'";
    for (char c : s) {
        if (c == '\'' || c == '\\') out += '\\';
        out += c;
    }
    return out + "'";
}

bool ok(int status) { return status >= 200 && status < 300; }

}  // namespace

std::string new_id() {
    static const char chars[] = "abcdefghijklmnopqrstuvwxyz0123456789";
    std::string id;
    for (int i = 0; i < 15; i++) id += chars[esp_random() % 36];
    return id;
}

// ---- HTTP -------------------------------------------------------------------

// One HTTPS connection, kept open from one request to the next. Setting one up (the TLS
// handshake: checking Let's Encrypt's signatures, agreeing on a key) costs the ESP32 several
// seconds of CPU; a request on a connection that's already open costs milliseconds.
int PocketBase::request(const char* method, const std::string& path, const std::string& body, std::string* response) {
    bool reused = client_ != nullptr;
    int status = send(method, path, body, response);
    // No answer on a reused connection: the server most likely closed it while it sat idle.
    // Drop it and send once more on a fresh one.
    if (status == 0 && reused) {
        ESP_LOGI(TAG, "connection closed by the server, opening a new one");
        status = send(method, path, body, response);
    }
    if (!ok(status)) ESP_LOGW(TAG, "%s %s -> %d %s", method, path.c_str(), status, response->c_str());
    return status;
}

int PocketBase::send(const char* method, const std::string& path, const std::string& body, std::string* response) {
    std::string url = base_ + path;
    response->clear();

    if (!client_) {
        esp_http_client_config_t config = {};
        config.url = url.c_str();
        config.timeout_ms = 10000;
        // HTTPS (Tailscale Funnel): check the server's certificate against the
        // root certificates built into ESP-IDF. Ignored for plain http://.
        config.crt_bundle_attach = esp_crt_bundle_attach;
        config.keep_alive_enable = true;
        client_ = esp_http_client_init(&config);
        if (!client_) return 0;
    } else {
        esp_http_client_set_url(client_, url.c_str());
    }

    esp_http_client_method_t m = HTTP_METHOD_GET;
    if (std::string(method) == "POST") m = HTTP_METHOD_POST;
    else if (std::string(method) == "PATCH") m = HTTP_METHOD_PATCH;
    esp_http_client_set_method(client_, m);
    esp_http_client_set_header(client_, "Content-Type", "application/json");
    if (token_.empty()) esp_http_client_delete_header(client_, "Authorization");
    else esp_http_client_set_header(client_, "Authorization", token_.c_str());

    int status = 0;
    if (esp_http_client_open(client_, body.size()) == ESP_OK &&
        (body.empty() || esp_http_client_write(client_, body.data(), body.size()) == static_cast<int>(body.size())) &&
        esp_http_client_fetch_headers(client_) >= 0) {
        status = esp_http_client_get_status_code(client_);
        char buf[512];
        int n;
        while ((n = esp_http_client_read(client_, buf, sizeof buf)) > 0) response->append(buf, n);
    }

    // Keep the connection only if this answer was read to its end; otherwise the next
    // request would start reading the rest of this one.
    if (status == 0 || !esp_http_client_is_complete_data_received(client_)) {
        esp_http_client_cleanup(client_);
        client_ = nullptr;
    }
    return status;
}

// ---- What the probe does ----------------------------------------------------

bool PocketBase::login(const std::string& email, const std::string& password) {
    token_.clear();
    std::string resp;
    int status = request("POST", "/api/collections/probes/auth-with-password",
                         Json().str("identity", email).str("password", password).done(), &resp);
    if (!ok(status)) return false;
    token_ = get_string(resp, "token");
    // The token comes after the record in the answer, so the first "id" is the record's.
    probe_id_ = get_string(resp, "id");
    ESP_LOGI(TAG, "logged in as probe %s", probe_id_.c_str());
    return !token_.empty();
}

bool PocketBase::report(const char* state, const std::string& last_seen) {
    Json body;
    body.str("state", state);
    if (!last_seen.empty()) body.str("last_seen", last_seen);
    std::string resp;
    int status = request("PATCH", "/api/collections/probes/records/" + probe_id_, body.done(), &resp);
    if (status == 401) token_.clear();   // expired: main.cpp logs in again
    return ok(status);
}

bool PocketBase::running_scan(std::string* scan_id) {
    std::string filter = "probe=" + filter_value(probe_id_) + "&&status='running'";
    std::string resp;
    int status = request("GET", "/api/collections/scans/records?perPage=1&sort=-started&fields=id&filter=" +
                         url_encode(filter), "", &resp);
    if (!ok(status)) return false;
    *scan_id = get_string(resp, "id");
    return true;
}

std::string PocketBase::create_stop(const std::string& scan_id, const char* result) {
    // How many stops the scan has so far: the next one is that + 1.
    std::string resp;
    int status = request("GET", "/api/collections/stops/records?perPage=1&fields=id&filter=" +
                         url_encode("scan=" + filter_value(scan_id)), "", &resp);
    if (!ok(status)) return "";
    int number = get_int(resp, "totalItems") + 1;

    std::string id = new_id();
    Json body;
    body.str("id", id).str("scan", scan_id).num("number", number);
    if (result && *result) body.str("result", result);
    status = request("POST", "/api/collections/stops/records", body.done(), &resp);
    return ok(status) ? id : "";
}

bool PocketBase::finish_stop(const std::string& stop_id, const char* result) {
    std::string resp;
    return ok(request("PATCH", "/api/collections/stops/records/" + stop_id, Json().str("result", result).done(), &resp));
}

bool PocketBase::find_device(const std::string& scan_id, const std::string& device_id, std::string* id, std::string* stop) {
    std::string filter = "scan=" + filter_value(scan_id) + "&&device_id=" + filter_value(device_id);
    std::string resp;
    int status = request("GET", "/api/collections/devices/records?perPage=1&fields=id,stop&filter=" +
                         url_encode(filter), "", &resp);
    if (!ok(status)) return false;
    *id = get_string(resp, "id");
    *stop = get_string(resp, "stop");
    return !id->empty();
}

std::string PocketBase::confirm_device(const std::string& scan_id, const std::string& stop_id, const SelfInfo& self) {
    std::string id, stop, resp;
    Json body;
    body.str("platform", self.platform).str("version", self.version).str("capabilities", self.capabilities);

    if (find_device(scan_id, self.device_id(), &id, &stop)) {
        // Heard from a neighbor before: this stop confirms it, and what the switch says
        // about itself replaces what the neighbor said. Already confirmed (scanned again):
        // keep the stop that confirmed it first. The neighbor's mgmt_ip stays either way.
        if (stop.empty()) body.str("stop", stop_id);
        int status = request("PATCH", "/api/collections/devices/records/" + id, body.done(), &resp);
        return ok(status) ? id : "";
    }

    id = new_id();
    body.str("id", id).str("scan", scan_id).str("device_id", self.device_id()).str("stop", stop_id);
    int status = request("POST", "/api/collections/devices/records", body.done(), &resp);
    return ok(status) ? id : "";
}

bool PocketBase::add_neighbor(const std::string& scan_id, const std::string& device_id, const CdpNeighbor& n) {
    std::string neighbor_id, stop, resp;
    if (!find_device(scan_id, n.device_id, &neighbor_id, &stop)) {
        neighbor_id = new_id();
        Json device;
        device.str("id", neighbor_id).str("scan", scan_id).str("device_id", n.device_id)
              .str("platform", n.platform).str("version", n.version)
              .str("mgmt_ip", n.mgmt_ip).str("capabilities", n.capabilities);
        if (!ok(request("POST", "/api/collections/devices/records", device.done(), &resp))) return false;
    }

    Json link;
    link.str("id", new_id()).str("scan", scan_id).str("device", device_id)
        .str("local_port", n.local_port).str("neighbor", neighbor_id).str("remote_port", n.remote_port);
    if (n.native_vlan > 0) link.num("native_vlan", n.native_vlan);
    int status = request("POST", "/api/collections/links/records", link.done(), &resp);
    // 400 with a unique-index error: this port was already recorded (the switch was
    // scanned twice). That is not a failure.
    return ok(status) || (status == 400 && resp.find("local_port") != std::string::npos);
}

bool PocketBase::add_finding(const std::string& scan_id, const std::string& stop_id, const char* kind, const std::string& note) {
    std::string resp;
    return ok(request("POST", "/api/collections/findings/records",
                      Json().str("id", new_id()).str("scan", scan_id).str("stop", stop_id)
                            .str("kind", kind).str("note", note).done(), &resp));
}
