// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: GPL-3.0-or-later

// Tests the console parser on a PC, no board needed:
//
//   g++ -std=c++17 -Wall -I../main test_cdp.cpp ../main/cdp.cpp -o test_cdp && ./test_cdp
//
// The samples are in the shape IOS 15 prints. Replace or add real captures from the lab
// 2960 / 1941 when you have them.

#include "cdp.h"

#include <cstdio>
#include <string>

static int failures = 0;

#define CHECK_EQ(actual, expected)                                                   \
    do {                                                                             \
        auto a_ = (actual);                                                          \
        auto e_ = (expected);                                                        \
        if (!(a_ == e_)) {                                                           \
            failures++;                                                              \
            std::printf("FAIL %s:%d: %s\n", __FILE__, __LINE__, #actual);            \
        }                                                                            \
    } while (0)

static const char* CDP_DETAIL =
    "show cdp neighbors detail\r\n"
    "-------------------------\r\n"
    "Device ID: SW-CORE-01.lab.local\r\n"
    "Entry address(es): \r\n"
    "  IP address: 10.0.0.3\r\n"
    "Platform: cisco WS-C3850-24T,  Capabilities: Router Switch IGMP \r\n"
    "Interface: GigabitEthernet0/1,  Port ID (outgoing port): GigabitEthernet1/0/1\r\n"
    "Holdtime : 128 sec\r\n"
    "\r\n"
    "Version :\r\n"
    "Cisco IOS Software [Gibraltar], Catalyst L3 Switch Software (CAT3K_CAA-UNIVERSALK9-M), Version 16.12.4, RELEASE SOFTWARE (fc5)\r\n"
    "Technical Support: http://www.cisco.com/techsupport\r\n"
    "Copyright (c) 1986-2020 by Cisco Systems, Inc.\r\n"
    "\r\n"
    "advertisement version: 2\r\n"
    "VTP Management Domain: ''\r\n"
    "Native VLAN: 1\r\n"
    "Duplex: full\r\n"
    "Management address(es): \r\n"
    "  IP address: 10.0.0.30\r\n"
    "\r\n"
    "-------------------------\r\n"
    "Device ID: RTR-EDGE-01.lab.local\r\n"
    "Entry address(es): \r\n"
    "  IP address: 10.0.0.1\r\n"
    "Platform: Cisco CISCO1941/K9,  Capabilities: Router Source-Route-Bridge Switch IGMP \r\n"
    "Interface: FastEthernet0/24,  Port ID (outgoing port): GigabitEthernet0/1\r\n"
    "Holdtime : 155 sec\r\n"
    "\r\n"
    "Version :\r\n"
    "Cisco IOS Software, C1900 Software (C1900-UNIVERSALK9-M), Version 15.7(3)M8, RELEASE SOFTWARE (fc1)\r\n"
    "\r\n"
    "advertisement version: 2\r\n"
    "Duplex: full\r\n"
    "Management address(es): \r\n"
    "\r\n"
    "\r\n"
    "Total cdp entries displayed : 2\r\n"
    "SW-ACCESS-01>";

static const char* SHOW_VERSION =
    "Cisco IOS Software, C2960 Software (C2960-LANBASEK9-M), Version 15.0(2)SE11, RELEASE SOFTWARE (fc3)\r\n"
    "Technical Support: http://www.cisco.com/techsupport\r\n"
    "ROM: Bootstrap program is C2960 boot loader\r\n"
    "SW-ACCESS-01 uptime is 2 hours, 3 minutes\r\n"
    "\r\n"
    "cisco WS-C2960-24TT-L (PowerPC405) processor (revision B0) with 65536K bytes of memory.\r\n"
    "Model number                    : WS-C2960-24TT-L\r\n"
    "SW-ACCESS-01>";

static const char* ROUTER_VERSION =
    "Cisco IOS Software, C1900 Software (C1900-UNIVERSALK9-M), Version 15.7(3)M8, RELEASE SOFTWARE (fc1)\r\n"
    "Cisco CISCO1941/K9 (revision 1.0) with 491520K/32768K bytes of memory.\r\n"
    "RTR-EDGE-01>";

int main() {
    CdpResult r = parse_cdp_detail(CDP_DETAIL);
    CHECK_EQ(r.cdp_off, false);
    CHECK_EQ(r.neighbors.size(), size_t(2));
    if (r.neighbors.size() == 2) {
        const CdpNeighbor& core = r.neighbors[0];
        CHECK_EQ(core.device_id, std::string("SW-CORE-01.lab.local"));
        CHECK_EQ(core.platform, std::string("cisco WS-C3850-24T"));
        CHECK_EQ(core.capabilities, std::string("R S I"));
        CHECK_EQ(core.local_port, std::string("GigabitEthernet0/1"));
        CHECK_EQ(core.remote_port, std::string("GigabitEthernet1/0/1"));
        CHECK_EQ(core.version, std::string("16.12.4"));
        CHECK_EQ(core.native_vlan, 1);
        CHECK_EQ(core.mgmt_ip, std::string("10.0.0.30"));   // management address beats entry address

        const CdpNeighbor& rtr = r.neighbors[1];
        CHECK_EQ(rtr.device_id, std::string("RTR-EDGE-01.lab.local"));
        CHECK_EQ(rtr.platform, std::string("Cisco CISCO1941/K9"));
        CHECK_EQ(rtr.capabilities, std::string("R B S I"));
        CHECK_EQ(rtr.local_port, std::string("FastEthernet0/24"));
        CHECK_EQ(rtr.version, std::string("15.7(3)M8"));
        CHECK_EQ(rtr.native_vlan, 0);
        CHECK_EQ(rtr.mgmt_ip, std::string("10.0.0.1"));     // no management address: entry address
    }

    CHECK_EQ(parse_cdp_detail("show cdp neighbors detail\r\n% CDP is not enabled\r\nSW>").cdp_off, true);
    CHECK_EQ(parse_cdp_detail("\r\nSW>").neighbors.size(), size_t(0));

    SelfInfo self;
    self.hostname = "SW-ACCESS-01";
    parse_version(SHOW_VERSION, self);
    CHECK_EQ(self.version, std::string("15.0(2)SE11"));
    CHECK_EQ(self.platform, std::string("cisco WS-C2960-24TT-L"));
    CHECK_EQ(self.capabilities, std::string("S I"));

    SelfInfo router;
    parse_version(ROUTER_VERSION, router);
    CHECK_EQ(router.platform, std::string("Cisco CISCO1941/K9"));
    CHECK_EQ(router.capabilities, std::string("R"));

    CHECK_EQ(parse_domain("Default domain is lab.local\r\nName/address lookup uses domain service\r\n"), std::string("lab.local"));
    CHECK_EQ(parse_domain("Default domain is not set\r\n"), std::string(""));
    self.domain = "lab.local";
    CHECK_EQ(self.device_id(), std::string("SW-ACCESS-01.lab.local"));

    bool priv = false;
    CHECK_EQ(find_prompt("\r\nSW-ACCESS-01>", &priv), std::string("SW-ACCESS-01"));
    CHECK_EQ(priv, false);
    CHECK_EQ(find_prompt("\r\nSW-ACCESS-01#  ", &priv), std::string("SW-ACCESS-01"));
    CHECK_EQ(priv, true);
    CHECK_EQ(find_prompt("SW-ACCESS-01(config-if)#", &priv), std::string("SW-ACCESS-01"));
    CHECK_EQ(find_prompt("\r\nPassword: ", &priv), std::string(""));
    CHECK_EQ(find_prompt("Holdtime : 128 sec>", &priv), std::string(""));

    if (failures == 0) std::printf("all passed\n");
    return failures == 0 ? 0 : 1;
}
