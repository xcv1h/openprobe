// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: GPL-3.0-or-later

// The probe's side of PocketBase: the same REST API the website uses
// (docs/schema.md). The probe logs in as its own `probes` record, so the API
// rules let it touch only its own record and the scans it is bound to.

#pragma once

#include <string>

#include "esp_http_client.h"

#include "cdp.h"

class PocketBase {
public:
    explicit PocketBase(std::string base_url) : base_(std::move(base_url)) {}
    ~PocketBase() { if (client_) esp_http_client_cleanup(client_); }
    PocketBase(const PocketBase&) = delete;
    PocketBase& operator=(const PocketBase&) = delete;

    // POST /api/collections/probes/auth-with-password. Keeps the token for every later call.
    bool login(const std::string& email, const std::string& password);
    bool logged_in() const { return !token_.empty(); }

    // Sets probes.state, and last_seen when the clock is set (last_seen may be empty).
    bool report(const char* state, const std::string& last_seen);

    // The id of this probe's running scan, "" if there is none. Returns false on a network error.
    bool running_scan(std::string* scan_id);

    // Creates the stops record for the next stop of the scan (number = stops so far + 1).
    // Returns its id, "" on error.
    std::string create_stop(const std::string& scan_id, const char* result);
    bool finish_stop(const std::string& stop_id, const char* result);

    // The switch the probe is plugged into: creates its devices record, or confirms the one
    // a neighbor already reported. Returns its id, "" on error.
    std::string confirm_device(const std::string& scan_id, const std::string& stop_id, const SelfInfo& self);

    // One neighbor and the cable to it. A neighbor already in the scan keeps its record.
    bool add_neighbor(const std::string& scan_id, const std::string& device_id, const CdpNeighbor& n);

    bool add_finding(const std::string& scan_id, const std::string& stop_id, const char* kind, const std::string& note);

private:
    // One HTTP request. Returns the status code (0 = no answer) and the body in *response.
    int request(const char* method, const std::string& path, const std::string& body, std::string* response);
    // One try of it on the open connection (opened first if there is none).
    int send(const char* method, const std::string& path, const std::string& body, std::string* response);

    // The id and stop of the devices record with this device_id in the scan. False if there is none.
    bool find_device(const std::string& scan_id, const std::string& device_id, std::string* id, std::string* stop);

    std::string base_;
    std::string token_;
    std::string probe_id_;
    esp_http_client_handle_t client_ = nullptr;   // the open connection, kept between requests
};

// 15 random characters from a-z0-9: the shape PocketBase gives its own ids (schema.md, "Ids").
std::string new_id();
