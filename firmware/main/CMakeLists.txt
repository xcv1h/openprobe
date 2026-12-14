# SPDX-FileCopyrightText: 2026 Tymofii Zhurida (xcv1h) zhuridatimofii@gmail.com
#
# SPDX-License-Identifier: GPL-3.0-or-later

idf_component_register(
    SRCS "main.cpp" "wifi.cpp" "console.cpp" "pb.cpp" "cdp.cpp"
    INCLUDE_DIRS "."
    PRIV_REQUIRES esp_driver_uart esp_wifi esp_netif esp_event nvs_flash esp_http_client mbedtls esp_timer
)
