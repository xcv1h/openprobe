// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: GPL-3.0-or-later

#include "cdp.h"

#include <cctype>
#include <cstdlib>
#include <sstream>

namespace {

std::string trim(const std::string& s) {
    size_t a = 0, b = s.size();
    while (a < b && std::isspace(static_cast<unsigned char>(s[a]))) a++;
    while (b > a && std::isspace(static_cast<unsigned char>(s[b - 1]))) b--;
    return s.substr(a, b - a);
}

bool starts_with(const std::string& s, const std::string& prefix) {
    return s.compare(0, prefix.size(), prefix) == 0;
}

// The console sends \r\n; some lines also carry a stray \r. Split on \n, drop \r.
std::vector<std::string> lines_of(const std::string& text) {
    std::vector<std::string> lines;
    std::string line;
    for (char c : text) {
        if (c == '\n') { lines.push_back(line); line.clear(); }
        else if (c != '\r') line += c;
    }
    lines.push_back(line);
    return lines;
}

// "... , Version 15.0(2)SE11, RELEASE ..." -> "15.0(2)SE11"
std::string version_in(const std::string& line) {
    size_t at = line.find("Version ");
    if (at == std::string::npos) return "";
    at += 8;
    size_t end = line.find_first_of(", ", at);
    return line.substr(at, end == std::string::npos ? std::string::npos : end - at);
}

// The value after "Label:" up to the next ",": "Platform: cisco WS-C3850-24T,  Capabilities: ..."
std::string value_after(const std::string& line, const std::string& label) {
    size_t at = line.find(label);
    if (at == std::string::npos) return "";
    at += label.size();
    size_t end = line.find(',', at);
    return trim(line.substr(at, end == std::string::npos ? std::string::npos : end - at));
}

}  // namespace

std::string capability_letters(const std::string& words) {
    // The same letters `show cdp neighbors` prints in its legend.
    static const struct { const char* word; const char* letter; } table[] = {
        {"Router", "R"}, {"Trans-Bridge", "T"}, {"Source-Route-Bridge", "B"},
        {"Switch", "S"}, {"Host", "H"}, {"IGMP", "I"}, {"Repeater", "r"},
        {"Phone", "P"}, {"Remote", "D"}, {"CVTA", "C"}, {"Two-port", "M"},
    };
    std::istringstream in(words);
    std::string word, out;
    while (in >> word) {
        for (const auto& entry : table) {
            if (word == entry.word) {
                if (!out.empty()) out += ' ';
                out += entry.letter;
            }
        }
    }
    return out;
}

CdpResult parse_cdp_detail(const std::string& text) {
    CdpResult result;
    if (text.find("CDP is not enabled") != std::string::npos) {
        result.cdp_off = true;
        return result;
    }

    CdpNeighbor* current = nullptr;
    bool next_is_version = false;   // "Version :" is on its own line; the text is on the next
    bool in_mgmt = false;           // inside "Management address(es):"

    for (const std::string& raw : lines_of(text)) {
        const std::string line = trim(raw);

        if (starts_with(line, "Device ID:")) {
            result.neighbors.emplace_back();
            current = &result.neighbors.back();
            current->device_id = trim(line.substr(10));
            next_is_version = false;
            in_mgmt = false;
            continue;
        }
        if (!current) continue;   // anything before the first entry

        if (next_is_version) {
            if (!line.empty()) {
                current->version = version_in(line);
                next_is_version = false;
            }
            continue;
        }

        if (starts_with(line, "Platform:")) {
            current->platform = value_after(line, "Platform:");
            size_t at = line.find("Capabilities:");
            if (at != std::string::npos) current->capabilities = capability_letters(line.substr(at + 13));
        } else if (starts_with(line, "Interface:")) {
            current->local_port = value_after(line, "Interface:");
            size_t at = line.find("Port ID (outgoing port):");
            if (at != std::string::npos) current->remote_port = trim(line.substr(at + 24));
        } else if (starts_with(line, "Version")) {
            next_is_version = true;
        } else if (starts_with(line, "Native VLAN:")) {
            current->native_vlan = std::atoi(line.c_str() + 12);
        } else if (starts_with(line, "Management address")) {
            in_mgmt = true;
        } else if (starts_with(line, "IP address:") || starts_with(line, "IPv4 address:")) {
            // The entry address comes first; a management address, if any, wins.
            std::string ip = trim(line.substr(line.find(':') + 1));
            if (in_mgmt || current->mgmt_ip.empty()) current->mgmt_ip = ip;
        } else if (!line.empty() && line.find(':') != std::string::npos) {
            in_mgmt = false;   // any other "Label:" line ends the address list
        }
    }
    return result;
}

std::string parse_domain(const std::string& show_hosts) {
    for (const std::string& raw : lines_of(show_hosts)) {
        const std::string line = trim(raw);
        if (!starts_with(line, "Default domain is ")) continue;
        std::string domain = trim(line.substr(18));
        if (domain == "not set") return "";
        // A trailing period is sometimes printed ("Default domain is lab.local.")
        if (!domain.empty() && domain.back() == '.') domain.pop_back();
        return domain;
    }
    return "";
}

void parse_version(const std::string& show_version, SelfInfo& self) {
    for (const std::string& raw : lines_of(show_version)) {
        const std::string line = trim(raw);
        // "Cisco IOS Software, C2960 Software (C2960-LANBASEK9-M), Version 15.0(2)SE11, ..."
        if (self.version.empty() && line.find("IOS") != std::string::npos && line.find("Version ") != std::string::npos) {
            self.version = version_in(line);
        }
        // "cisco WS-C2960-24TT-L (PowerPC405) processor ..." or "Cisco CISCO1941/K9 (revision 1.0) with ..."
        if (self.platform.empty() && (starts_with(line, "cisco ") || starts_with(line, "Cisco ")) &&
            (line.find("processor") != std::string::npos || line.find("bytes of memory") != std::string::npos)) {
            std::istringstream in(line);
            std::string vendor, model;
            in >> vendor >> model;
            self.platform = vendor + " " + model;
        }
    }
    // Catalyst switches are WS-C..., C9..., IE-...; everything else here is a router.
    const std::string& p = self.platform;
    bool is_switch = p.find("WS-C") != std::string::npos || p.find(" C9") != std::string::npos ||
                     p.find(" IE-") != std::string::npos;
    self.capabilities = is_switch ? "S I" : "R";
}

std::string find_prompt(const std::string& text, bool* privileged) {
    // The last line that isn't empty.
    std::vector<std::string> lines = lines_of(text);
    std::string last;
    for (auto it = lines.rbegin(); it != lines.rend(); ++it) {
        last = trim(*it);
        if (!last.empty()) break;
    }
    if (last.size() < 2) return "";
    char end = last.back();
    if (end != '>' && end != '#') return "";

    std::string name = last.substr(0, last.size() - 1);
    size_t paren = name.find('(');           // "SW-ACCESS-01(config-if)#"
    if (paren != std::string::npos) name = name.substr(0, paren);
    for (char c : name) {
        if (!std::isalnum(static_cast<unsigned char>(c)) && c != '-' && c != '_' && c != '.') return "";
    }
    if (privileged) *privileged = (end == '#');
    return name;
}
