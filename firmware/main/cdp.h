// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Reads what a Cisco switch prints and turns it into the fields of docs/schema.md.
// Plain C++ with no ESP-IDF code, so it can be tested on a PC (firmware/test/).

#pragma once

#include <string>
#include <vector>

// One entry of `show cdp neighbors detail`: one cable, seen from this switch.
struct CdpNeighbor {
    std::string device_id;     // "SW-CORE-01.lab.local", as CDP reports it
    std::string platform;      // "cisco WS-C3850-24T"
    std::string version;       // "16.12.4"
    std::string mgmt_ip;       // "10.0.0.3"
    std::string capabilities;  // "R S I": letters, like `show cdp neighbors` prints them
    std::string local_port;    // this switch's port: "GigabitEthernet0/1"
    std::string remote_port;   // the neighbor's port: "GigabitEthernet1/0/1"
    int native_vlan = 0;       // 0 = not reported
};

struct CdpResult {
    bool cdp_off = false;      // "% CDP is not enabled"
    std::vector<CdpNeighbor> neighbors;
};

CdpResult parse_cdp_detail(const std::string& text);

// What the switch says about itself.
struct SelfInfo {
    std::string hostname;      // from the prompt: "SW-ACCESS-01"
    std::string domain;        // from `show hosts`: "lab.local", empty if not set
    std::string platform;      // from `show version`: "cisco WS-C2960-24TT-L"
    std::string version;       // from `show version`: "15.0(2)SE11"
    std::string capabilities;  // "S I" for a switch, "R" for a router

    // The name CDP gives this switch on its neighbors: hostname.domain.
    std::string device_id() const { return domain.empty() ? hostname : hostname + "." + domain; }
};

// `show hosts` prints "Default domain is lab.local" (or "... is not set").
std::string parse_domain(const std::string& show_hosts);

// Fills platform, version and capabilities from `show version`.
void parse_version(const std::string& show_version, SelfInfo& self);

// "Router Switch IGMP" -> "R S I".
std::string capability_letters(const std::string& words);

// The prompt at the end of the console output: "SW-ACCESS-01>" or "SW-ACCESS-01#".
// Returns the hostname, or "" if the text doesn't end in a prompt.
// `privileged` is set when it ends in '#'.
std::string find_prompt(const std::string& text, bool* privileged);
