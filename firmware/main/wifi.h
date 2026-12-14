// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: GPL-3.0-or-later

#pragma once

// Starts joining the network in the background.
void wifi_start(const char* ssid, const char* password);

// Waits until connected. False if it isn't after timeout_ms.
bool wifi_wait(int timeout_ms);
