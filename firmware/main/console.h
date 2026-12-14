// SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
//
// SPDX-License-Identifier: GPL-3.0-or-later

// The RS-232 console: UART1 through the MAX3232 and the rollover cable, 9600 8N1,
// the speed every Cisco console starts at.

#pragma once

#include <string>

enum class LoginResult {
    NoAnswer,   // nothing on the console: no cable, or not a console port
    Failed,     // it asked for a password and didn't take ours
    Ok,
};

class Console {
public:
    // Sets up the UART before anything is sent, so TX idles high. A line left low
    // looks like a BREAK and can drop a booting switch into ROMMON.
    void begin(int tx_pin, int rx_pin);

    // Presses Enter and listens briefly. True if anything answered.
    bool poke();

    // Gets to an exec prompt: answers "Press RETURN", the setup dialog,
    // Username: and Password:, and leaves config mode.
    // On Ok, hostname is set and session_open says it was already privileged
    // without us typing a password (someone left a session open).
    LoginResult login(const std::string& username, const std::string& password,
                      std::string* hostname, bool* session_open);

    // Runs one command and returns everything it printed, up to the next prompt.
    std::string command(const std::string& cmd, int timeout_ms = 10000);

private:
    void send(const std::string& text);
    // Reads until the text ends in something to answer (a prompt, Password:...)
    // or nothing new arrives for quiet_ms, or timeout_ms passes.
    std::string read_until_prompt(int timeout_ms, int quiet_ms = 1500);
};
