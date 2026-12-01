# Cold-chain smart fridge

Coldchain fridge testing prototype: an ESP32 box that logs temperature during a trip, and an app
that shows whether it left 2–8 °C, when, for how long, and by how much.

> **Prototype, not a medical device.** It shows a temperature record. It does not say whether a
> medicine is safe to use. Read the [known issues](#known-issues) before trusting a log.

```
ESP32 box  ── its own Wi-Fi ──>  CSV log  ──>  phone or desktop app  ──>  SQLite on that device
3x TMP117, OLED, LED                           graph, excursions, export
```

| Folder | What it is |
|---|---|
| [`firmware/`](firmware/README.md) | ESP32 firmware (Arduino IDE or PlatformIO), wiring, tests |
| `mobile/` | Main app: Expo, for iOS, Android and web |
| `src/ui/`, `src/db/` | Lightweight desktop web app (Preact + Vite), for opening CSV files |
| `src/core/` | Logic shared by both apps: CSV format, excursion rule, zoom, simulator |
| `e2e/` | Browser click-through tests |
| `docs/` | Design and notes |

## Quick start

Needs Node 22. No hardware required: choose **Get data from box → Simulated box**.

```sh
git clone https://github.com/Astroneeor/coldchain-smartfridge.git
cd coldchain-smartfridge

# Phone app
cd mobile && npm ci
npx expo start            # scan with Expo Go; add --tunnel if the phone can't reach the computer

# Or the web app, from the repo root
npm ci && npm run dev     # http://localhost:5173
```

Downloading straight from the box uses plain `http`. The settings that allow it in `mobile/app.json`
apply to real builds (`npx expo run:android`, `eas build`). In Expo Go, use **Open a CSV file** if the
direct download fails. Browsers block it from `https` pages.

## Using the box

1. Hold **BOOT** for 3 s while the box is running to turn on its Wi-Fi.
2. Join `BOX-XXXX`. The default password is `coldchain`. **It is public: change `AP_PASSWORD` in
   `firmware/ColdChainBox/config.h` before real use.**
3. Open `http://192.168.4.1` for live temperatures, or use **Live** in the web app / **Live temperatures**
   in the Expo app (both read `GET /live.json` every 2 s; nothing is saved to the log). Any of these
   also sets the box's clock if it isn't set. On a laptop, run the web app locally
   (`npm run dev`, or `npm run build && npm run preview`) so it's served over `http`: browsers block an
   `https`-hosted copy from talking to the box. The phone app needs no such step. In Expo Go the
   direct connection may be blocked (see above); use a development build.
4. Download the CSV and open it in the app, then set the trip's start and end.

## Data format

`GET http://192.168.4.1/log.csv`

```
# device=BOX-0042,log_id=9f3a11c0,fw=0.1,interval_s=120,low_c=2.0,high_c=8.0
seq,utc,t1,t2,t3,batt_v,state,clock
1,2026-11-20T08:00:00Z,4.31,4.12,4.40,4.48,NORMAL,ok
2,2026-11-20T08:02:00Z,4.33,,4.38,4.48,ALARM,ok
```

- `log_id` changes whenever the log is cleared. `seq` goes up by 1 per reading.
- An empty temperature means the sensor didn't answer. `batt_v`, `state` and `clock` are optional.
- Excursion: any sensor out of range or missing, until 2 readings in a row are in range. Gaps longer
  than twice the interval count as unmonitored.
- The app's side of the format is `src/core/csv.ts`; the box's is `firmware/ColdChainBox/csv_format.h`.

## Tests

```sh
npm test && npm run build                      # shared logic, storage, web app
(cd mobile && npm run typecheck)               # Expo app
(cd firmware && pio test -e native)            # firmware logic, no board needed
```

The browser tests need Chromium (`npx playwright install chromium`) and a running dev server:

```sh
node e2e/smoke.mjs http://localhost:5173 /tmp            # web app
node e2e/expo-web-smoke.mjs http://localhost:8081 /tmp   # Expo app: npx expo start --web
node e2e/expo-zoom.mjs http://localhost:8081 /tmp        # pinch zoom and pan
```

GitHub Actions runs the unit tests, type checks and builds for all three parts on every push.

## Known issues

- **The newest firmware is untested on hardware.** Live data, clock correction, screen recovery and
  re-alarming pass unit and browser tests, but have not been run on a board yet.
- **There is no RTC, so the clock is lost on every reset.** Opening the box's page, or **Download from
  box** in the Expo app, sets it and corrects the earlier readings, including ones from before a
  restart. Until then rows are marked `est` and continue from the last saved time. A run that ends
  before the clock is set can't be corrected, and the apps don't show the `est` mark yet. **Fitting a
  DS3231 RTC is the real fix** (already supported in the firmware).
- **Logs recorded by older firmware can have wrong, overlapping times.**
- **The apps pick a trip's readings by box and time, not by log**, so readings with wrong times can mix
  into a trip. There is no button to delete a box's readings.
- **Anyone on the box's Wi-Fi** can read or clear its log. There is no login.
- The battery isn't measured, and TPL5110 power gating isn't implemented.
- No cloud sync. Trips stay on the device that imported them, for one year.

## License

No license has been chosen yet. `mobile/LICENSE` is the license of the Expo starter template.
