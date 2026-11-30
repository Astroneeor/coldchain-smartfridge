# Cold-Chain Trip Viewer: Design

Date: 2026-11-25 · Status: approved, prototype built

> **Stack (as built):** Expo app in `mobile/` (expo-router, expo-sqlite, react-native-svg), as
> originally designed. Also a lightweight Preact + Vite web app at the root for pharmacy desktops.
> Both share `src/core`.

> **Hardware note:** this design assumed DS18B20 sensors and a DS3231 RTC. The current board has
> TMP117 sensors and no RTC. See `firmware/README.md`.

## Intent

A retrofit cold-chain box (ESP32, 3× DS18B20, DS3231 RTC, TPL5110 2-minute wake
cycle) logs temperatures during a trip carrying medication that must stay in
2.0–8.0 °C. When the trip ends, whoever receives the box (a **patient** at home
or a **pharmacist** at a pharmacy) needs to see whether the box left that range,
when, for how long, and how far. They then make their own call. The app is the
receiving end: it pulls the box's log, stores it, and shows the trip history.

The hardware team is still working on Wi-Fi (box joins a network or hosts its own
AP) and on the exact output. This app defines the data format (below) and the
firmware follows it.

## Goals

- Pull a trip log from the box over the box's own Wi-Fi, and save it locally.
- Show a time-based graph of one trip: 3 sensor lines plus the 2–8 °C band, so any
  spike out of range is obvious. The trip may run for several days (about 80 h is
  typical).
- List excursions (start, end, duration, peak, which sensors) and summary stats.
- Keep trip history on the device for 1 year, browsable as a list of past trips.
- Same app and same view for patients and pharmacists. No roles, no login.
- Runs on phone (iOS/Android) and on a computer (web), so a pharmacist can use a
  desk machine.
- Works end-to-end today without hardware, via a simulated box.

## Non-goals (for this prototype)

- Medication tracking (doses, schedules, inventory). Later.
- Cloud sync, accounts, sharing between patient and pharmacy. Later (the owner
  sees phone → cloud sync as the second way to get data). Local SQLite now, with
  storage kept behind one module so sync can be added.
- Live alerts or push notifications. The box handles in-transit alerts itself
  (LED/buzzer).
- Configuring the box from the app (interval, thresholds, clock).

## Anti-goals

- **No safety verdict.** The app never says "safe" or "unsafe" or "OK to use".
  It shows facts ("1 excursion · 47 min above 8.0 °C · peak 11.2 °C") and a
  neutral note to ask a pharmacist if unsure. Getting this wrong would be giving
  medical advice.
- Don't hide or smooth away out-of-range readings. Every reading is shown
  faithfully, and a missing sensor reading is visible as missing, not as zero.
- Don't let a re-sync silently duplicate or lose readings.

## Data contract (box → app)

The box serves one CSV file over HTTP on its own network, e.g.
`GET http://192.168.4.1/log.csv`. The same file can also be loaded from disk
(the diagram's "download CSV" path).

```
# device=BOX-0042,fw=0.1,interval_s=120,low_c=2.0,high_c=8.0
seq,utc,t1,t2,t3,batt_v,state
1,2026-11-20T08:00:00Z,4.31,4.12,4.40,4.48,NORMAL
2,2026-11-20T08:02:00Z,4.33,,4.38,4.48,ALARM
```

- **Header comment line** (required): `device` (stable box ID), `log_id` (changes
  whenever the box starts a fresh log, e.g. random 32-bit hex chosen at reset),
  `interval_s`, `low_c`, `high_c` are required; `fw` and other unknown keys are
  kept but ignored. *(log_id added by Claude: without it, a box reset can't be
  told apart from a continuing log, and records could be silently dropped.)*
- **seq** (required): record counter from the box, increasing by 1 per wake. It
  lets the app skip records it already has when the box is synced twice, and
  show gaps from missed wakes.
- **utc** (required): ISO-8601 UTC from the RTC.
- **t1, t2, t3** (°C, empty = sensor missing). At least the column must exist.
- **batt_v, state** (optional columns): stored and shown if present. `state` is
  one of NORMAL / ALARM / RECOVERED / ACKED. Only used to show when someone
  pressed the acknowledge button. The app computes excursions itself from
  temperatures.
- Box must send `Access-Control-Allow-Origin: *` so the web build can fetch it.
- Parsing is strict on required fields. A file that fails gets a clear error
  naming the line, and nothing gets saved.

## How the app behaves

**Excursion rule (computed by the app, same as the box's state machine):** a
reading is out of range if any present sensor is < low_c or > high_c, or any
sensor is missing. An excursion starts at the first out-of-range reading and
ends when 2 consecutive in-range readings follow. *(Claude's call:)* the
excursion's end time is the timestamp of the first of those two in-range
readings, so the duration is how long the temperature was actually out of range.
Duration = end − start from RTC timestamps. A sensor missing for the whole trip
makes the whole trip one excursion, labelled "sensor 2 missing". An excursion
still open at the end of the log is shown as "ongoing at last reading".

**Gaps (missed wakes):** *(Claude's call)* when consecutive readings are more than
2 × interval_s apart, the time between them is **unmonitored**. It is not
counted as in range or out of range. It shows as a break in the chart lines and
is reported separately in the summary ("3 h 10 min unmonitored"), because
the patient can't know what happened then. Thresholds come from the CSV header (fallback 2.0/8.0).

**What counts as a trip (owner's decision):** the box logs continuously until its
battery runs out. Nothing in the log marks where a trip starts or ends. The
**user chooses the start and end** (from their shipping documentation). So the
app keeps two things:
- **Box readings:** every imported record, stored once per (device, log_id, seq).
  Importing the same file again, or a longer file from the same box, only adds
  new records ("no new data since last sync" if there are none).
- **Trips:** a named time window on one box's readings (device, start, end,
  label, notes). After an import, the app suggests a trip covering the new
  readings. The user then trims the start and end, by dragging on the chart or
  with date/time pickers, before saving. Trips can be edited later. Two trips
  may overlap; nothing prevents it.
Excursions, stats and the CSV export are always computed only within the trip's
window. Readings outside any trip are kept but only shown when trimming.

**Retention:** on launch, trips that ended more than 365 days ago are deleted,
along with box readings older than 365 days.

**Screens:**
1. **Trips:** list of saved trips, newest first. Each shows the box ID, date
   range, duration, and a status chip ("No excursions" / "2 excursions").
   Primary action: "Get data from box".
2. **Get data from box:** three sources. (a) **Open a CSV file**. This is the
   main path, on every platform. The user downloads the CSV from the box's own
   Wi-Fi page and opens it in the app. (b) Fetch directly from the box
   (phone only): join the box's Wi-Fi, fetch from the configurable URL (default
   `http://192.168.4.1/log.csv`). (c) Simulated box (dev/demo): generates a
   realistic multi-day log with optional spikes and gaps.
   After import comes the **set trip window** step: chart of the new readings
   with start and end handles, label field, then save.
3. **Trip detail:** summary strip (duration, min/max, time out of range, number
   of excursions), time graph (3 sensor lines, shaded 2–8 °C band, excursions
   highlighted, pinch/drag or range buttons to zoom for multi-day trips),
   excursion table, export/share the trip as CSV, delete the trip.

## Decisions made (by Claude, open to change)

- **Expo (React Native) + expo-router**, one codebase for iOS, Android and web.
- **expo-sqlite** for storage, behind a small storage module so cloud sync can
  replace or join it later.
- **Simulated box** inside the app, so the app is usable before firmware exists.
- All format knowledge lives in one parser module. If the firmware ends up
  different, only that file changes.
- Units: °C only. Times are displayed in the device's local time zone and
  stored in UTC.

## Constraints and known risks

- Phone joins the box's Wi-Fi (no internet). Android needs cleartext HTTP
  allowed. iOS needs a local-network ATS exception. The fetch must not depend on
  internet access.
- Web build fetching `http://192.168.4.1` from an `https://` hosted page is
  blocked as mixed content. On a computer, opening a CSV file is the path
  (owner's decision). Direct fetch is offered on phones only.
- expo-sqlite on web is newer and less proven than native. If it misbehaves,
  the storage module may fall back to a simpler web store for the prototype.
- Trip size: about 2,400 records for 80 h (7,200 points across 3 lines). The
  chart must stay smooth at that size, downsampling for display if needed but
  never dropping an out-of-range peak.

## Left to the builder

- Chart library choice (or hand-rolled SVG), visual design, component structure.
- SQLite schema details and indexes.
- Simulator details (noise, door-open spikes, missing-sensor events).
- Test approach. The parser and the excursion rule must have unit tests.
