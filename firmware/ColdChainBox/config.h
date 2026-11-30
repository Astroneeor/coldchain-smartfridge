#pragma once
// ===== Change these to match your wiring =====

// Pins found on the current board with tools/i2c-probe (rewired; re-probed 2026-11-30).

// 3x TMP117. Same pins as the OLED = one shared bus; different pins = a second bus (automatic). Address -> column: 0x48 = t1, 0x49 = t2, 0x4A = t3
#define PIN_SENSOR_SDA 21
#define PIN_SENSOR_SCL 22
static const uint8_t TMP117_ADDR[3] = {0x48, 0x49, 0x4A};

// OLED (SSD1306, 0x3C) and the optional DS3231 RTC (0x68) on the main I2C bus
#define PIN_OLED_SDA 21
#define PIN_OLED_SCL 22
#define OLED_ADDR    0x3C
#define OLED_HEIGHT  64     // 64 or 32 depending on the screen

#define PIN_BUTTON    0     // active LOW. GPIO0 = the BOOT button on the board (fine to use after boot)
#define PIN_LED      26     // status LED
#define PIN_BUZZER   -1     // -1 = no buzzer
#define PIN_BATT_ADC -1     // -1 = don't measure battery. Else an ADC1 pin (32-39) via divider
#define BATT_DIVIDER  2.0f  // battery volts = pin volts * this
// No RTC on the current board: the clock is set from the phone when the Wi-Fi page is
// opened, or with the serial "t" command. It's lost on power-off until an RTC is added.

// ===== Logging =====
#define LOG_INTERVAL_S 120   // seconds between readings (set 10 while testing)
#define LOW_C   2.0f
#define HIGH_C  8.0f
#define FW_VERSION "0.1"
#define DEVICE_ID  ""        // "" = "BOX-" + last 4 hex digits of the chip's MAC

// ===== Wi-Fi (box makes its own network) =====
#define AP_PASSWORD     "coldchain"        // 8+ characters, or "" for an open network
#define BUTTON_HOLD_MS  3000               // hold this long to turn Wi-Fi on/off
#define WIFI_IDLE_OFF_MS (10UL * 60 * 1000) // Wi-Fi turns itself off after 10 min with no requests
