# firmware

The probe: an Olimex ESP32-POE-ISO with a MAX3232 module on its UEXT connector. It joins Wi-Fi, logs in to PocketBase as its `probes` record, and while a technician walks a scan with it, reads each switch over the console and uploads what it found. Written for ESP-IDF 6 (C++, no extra components).

| file | what it does |
| --- | --- |
| `main/main.cpp` | the loop: wait for a scan, wait for a console, read the switch, upload, repeat; and the heartbeat task |
| `main/console.cpp` | the UART at 9600 8N1; logs in (Username:, Password:, setup dialog, config mode) and runs commands |
| `main/cdp.cpp` | reads `show cdp neighbors detail`, `show version` and `show hosts`. Plain C++: tested on a PC |
| `main/pb.cpp` | the PocketBase REST calls, over HTTPS with ESP-IDF's root certificates |
| `main/wifi.cpp` | joins the network from `menuconfig` and rejoins when it drops |
| `test/test_cdp.cpp` | tests for `cdp.cpp` |

## Wiring

| ESP32-POE-ISO | MAX3232 module | |
| --- | --- | --- |
| GPIO4 (UEXT 3) | TXD | the module's labels are ESP-side |
| GPIO36 (UEXT 4) | RXD | not GPIO3: that is UART0, the USB port `idf.py monitor` uses |
| 3.3V (UEXT 1) | VCC | |
| GND (UEXT 2) | GND | |

The module and the rollover cable both have female DB9s and both transmit on pin 2, so they need a null-modem in between. Until the adapter arrives, three male-male jumpers do the same:

| module DB9 | rollover cable DB9 |
| --- | --- |
| 5 (ground) | 5: connect this one first |
| 2 | 3 |
| 3 | 2 |

Plug the probe into a switch only after the switch has finished booting. A console line that floats while a Cisco boots looks like a BREAK and drops it into ROMMON; once booted (config-register 0x2102) it ignores a break.

## Settings

```sh
idf.py set-target esp32
idf.py menuconfig        # → openprobe
```

| setting | example |
| --- | --- |
| Wi-Fi network, password | the phone hotspot |
| PocketBase URL | `https://<machine>.<tailnet>.ts.net` (see `backend/README.md`, Tailscale Funnel), no trailing slash |
| probe login, password | the probe's record in PocketBase's `probes` collection |
| console username | empty unless the switch uses `login local` |
| console password | sent only if the switch asks for one |
| console TX, RX GPIO | 4 and 36 |

They are saved in `sdkconfig`, which git ignores: passwords stay out of the repository.

## Build, flash, watch

```sh
idf.py build flash monitor     # Ctrl-] leaves the monitor
```

The monitor shows each step: Wi-Fi, login, `state: waiting`, then for each switch its name, every neighbor and port, and `state: done`.

## Test the parser on a PC

```sh
cd test
g++ -std=c++17 -Wall -I../main test_cdp.cpp ../main/cdp.cpp -o test_cdp && ./test_cdp
```

Paste real output from the lab switches into the samples in `test_cdp.cpp` to check them before flashing.

## What it does, step by step

1. Sets up the UART first, so the console line idles high.
2. Joins Wi-Fi, sets the clock (SNTP, for `last_seen`), starts the heartbeat task: every 10 s it sends `last_seen` and `state`.
3. Asks PocketBase every 5 s for a scan with `probe = this probe` and `status = running`. None: `state = idle`.
4. During a scan: presses Enter on the console every 2 s. Nothing answers: `state = waiting`.
5. Something answers: `login`. It answers whatever the switch asks until it reaches a `>` or `#` prompt. A `#` it didn't log in for is a `session_open` finding. A wrong password is `failed`.
6. `terminal length 0`, `show hosts` (the domain): the switch is `hostname.domain`, the same name its neighbors use. It creates the next stop and confirms the device (or creates it): `identified`.
7. `show version` (platform, version), `show cdp neighbors detail` (neighbors, ports, native VLAN): `reading`. Every neighbor is created if new, with the cable to it. CDP off is a `cdp_off` finding.
8. `done`. It doesn't read the same switch again: two silent pokes in a row mean the cable came out, and it goes back to waiting.
