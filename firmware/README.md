# Cold-chain box firmware

ESP32-WROOM-32UE + 3× TMP117 (I2C) + SSD1306 OLED (+ optional DS3231 RTC, buzzer, battery divider).
Logs a reading every 2 minutes to flash as CSV, runs the alarm, and makes its own Wi-Fi
network so a phone can download the log. The output is the format the app expects
(see `../README.md`).

## Hardware on the current board

Found with `tools/i2c-probe` on 2026-11-30 (rewired since 11-25, when the sensors were on 13/14):

| Part | Pins | I2C address |
|---|---|---|
| TMP117 × 3 | SDA 21, SCL 22 (shared with the OLED) | 0x48 = t1, 0x49 = t2, 0x4A = t3 |
| SSD1306 OLED | SDA 21, SCL 22 | 0x3C |
| Status LED | GPIO 26 | |
| Button | BOOT button on the board (GPIO 0). No external button yet. | |
| RTC | not fitted, so the clock is lost on power-off (set it from the phone page) | |

If the wiring changes, run the probe again (`cd tools/i2c-probe && pio run -t upload && pio device monitor`).

## Folder layout

```
firmware/
├── ColdChainBox/            the firmware (an Arduino IDE sketch folder, also PlatformIO's source)
│   ├── ColdChainBox.ino     main program: sensors, flash log, Wi-Fi, button, serial console
│   ├── config.h             ← pins, interval, limits, Wi-Fi password. Edit this.
│   ├── alarm.h              alarm state machine (unit-tested)
│   ├── csv_format.h         CSV lines the app reads (unit-tested)
│   └── page.h               web page served at http://192.168.4.1
├── test/test_core/          unit tests for alarm.h + csv_format.h (run on your computer)
├── tools/i2c-probe/         finds which pins the I2C parts are on
├── backup/                  full flash images, local only (not in git)
├── sample-from-board.csv    a real log dumped from the board (the app's tests parse it)
└── platformio.ini
```

There is only one copy of the code. The Arduino IDE and PlatformIO both build `ColdChainBox/`.

## Build and flash

First edit `ColdChainBox/config.h` if the wiring changed.

**Arduino IDE**
1. Install the ESP32 boards package (Boards Manager → "esp32" by Espressif).
2. Install these libraries in Library Manager: **Adafruit SSD1306**, **Adafruit GFX Library**, **RTClib**.
3. File → Open → `firmware/ColdChainBox/ColdChainBox.ino`.
4. Tools → Board: **ESP32 Dev Module**. Tools → Partition Scheme: **Default 4MB with spiffs**.
5. Upload, then open the Serial Monitor at **115200** and type `h`.

**PlatformIO** (from the `firmware/` folder)
```
pio run -e esp32 -t upload     # build + flash
pio device monitor             # serial console at 115200, type h for help
pio test -e native             # unit tests for the alarm + CSV logic (no board needed)
```

The PlatformIO build is the one tested on the board. The Arduino IDE build uses the same
files but hasn't been compiled yet.

The **antenna must be connected** (the "UE" module has no antenna on the board). If the
box resets as soon as Wi-Fi turns on and the monitor shows `Brownout detector was triggered`,
the supply can't deliver Wi-Fi current spikes (~240 mA). Test on USB power first, then fix
the regulator/capacitor for battery power.

## Using it

| Action | How |
|---|---|
| Acknowledge alarm | short press of the button (or `a` in the console) |
| Wi-Fi on/off | hold the button 3 s (or `w`). LED blinks fast while on. Turns itself off after 10 min idle. |
| Get the log on a phone | join Wi-Fi network `BOX-XXXX` (password `coldchain`), open **http://192.168.4.1**, tap **Download CSV**, then open the file in the app. Or tap **Download from box** in the app while connected. |
| Get the log over USB | type `d` in the console, copy everything between the BEGIN/END lines into a `.csv` file |
| Set the clock | happens automatically when a phone opens the Wi-Fi page. Or `t 2026-11-25T14:00:00Z` (UTC) |
| Start a fresh log | **Clear log** on the Wi-Fi page, or `x yes`. Gets a new `log_id` so the app never mixes logs. |

LED: off = normal, solid = alarm / recovering / acknowledged, fast blink = Wi-Fi on.

## How it works

- Each TMP117 has a fixed address set by its ADD0 pin, so `t1`–`t3` are always the same physical
  sensors. A sensor that stops answering is logged as missing, and it's picked up again
  automatically when it comes back.
- The OLED shows the three temperatures, the alarm state, and the Wi-Fi name and password while Wi-Fi is on.
- The sequence number, log ID and alarm state are kept in flash (NVS), so a power cut doesn't
  restart numbering or forget an alarm.
- `alarm.h` and `csv_format.h` are plain C++ with unit tests. The alarm rule matches the app's
  (`../src/core/analyze.ts` in the app): 2 in-range readings to recover.

## Backing up a board before flashing

Flash images are kept in `backup/`, which is **not in git**: they can contain saved Wi-Fi passwords.

```
esptool --port /dev/ttyUSB0 read-flash 0 0x400000 backup/my-board.bin
esptool --port /dev/ttyUSB0 write-flash 0 backup/my-board.bin   # restore; also replaces the log
```

## Not done yet

- **Add a DS3231 RTC** (I2C on 21/22, it's already supported). Without one, every power cut
  resets the clock until a phone opens the Wi-Fi page. With power gating that would be every
  2 minutes, so the RTC is required before TPL5110.

- **TPL5110 power gating.** Right now the board stays powered and loops. The low-power version
  boots, takes one reading, appends it and pulses DONE, and only stays up when the button is
  held at boot (Wi-Fi mode).
- Joining an existing Wi-Fi network (for cloud sync later).
- A captive portal that opens the page automatically. Skipped for now because iPhone captive
  portal windows can't download files.
