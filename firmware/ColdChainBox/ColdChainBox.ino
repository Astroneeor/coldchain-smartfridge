/*
 * ColdChainBox: firmware for the retrofit cold-chain monitor
 * ==========================================================
 *
 * What it does
 *   - Every LOG_INTERVAL_S seconds (default 120) it reads 3 TMP117 temperature sensors and
 *     appends one line to /log.csv in the ESP32's flash (LittleFS).
 *   - Runs the alarm: out of 2.0-8.0 C (or a sensor missing) = ALARM. The LED stays on,
 *     the buzzer (if fitted) chirps, and the OLED shows "OUT OF RANGE!". It recovers after
 *     2 in-range readings in a row. A short button press acknowledges (silences) the alarm.
 *   - Holding the button for 3 s starts the box's own Wi-Fi network (BOX-XXXX / coldchain).
 *     A phone joins it and opens http://192.168.4.1 to download the log as CSV, or the
 *     Cold-chain trips app downloads it directly. Opening the page also sets the box's
 *     clock from the phone, since there's no RTC yet.
 *   - Serial console at 115200 baud: type "h" for the command list. "d" prints the whole log.
 *
 * Files in this sketch folder
 *   ColdChainBox.ino  this file: hardware, flash, Wi-Fi, button, serial console
 *   config.h          pins, interval, temperature limits, Wi-Fi password: edit this one
 *   alarm.h           alarm state machine (NORMAL / ALARM / RECOVERED / ACKED), no hardware code
 *   csv_format.h      builds the CSV header and rows the app reads, no hardware code
 *   page.h            the web page served on the box's Wi-Fi
 *   alarm.h and csv_format.h have unit tests in ../test (run with: pio test -e native).
 *
 * CSV format (must match the app, see ../../README.md)
 *   # device=BOX-4C1C,log_id=297e50b6,fw=0.1,interval_s=120,low_c=2.0,high_c=8.0
 *   seq,utc,t1,t2,t3,batt_v,state,clock
 *   1,2026-11-25T22:12:25Z,22.67,22.87,23.19,,ALARM,ok
 *   - seq counts up by 1 per reading. The app uses it to skip readings it already has.
 *   - log_id is a new random ID whenever the log is cleared, so the app never mixes two logs.
 *   - an empty temperature = that sensor didn't answer. batt_v is empty until a divider is wired.
 *   - clock is "est" if the real time wasn't known. Those rows are corrected once it's set, including
 *     rows from before a restart (the estimated clock carries on across it, so they share one offset).
 *
 * What survives a power cut
 *   The log file, seq, log_id and the alarm state (kept in NVS "Preferences").
 *   NOT the clock: without an RTC it continues from the last saved time (so runs never overlap, but
 *   time spent off is missing) until a phone opens the Wi-Fi page, the app downloads the log, or someone types "t <time>" in the console.
 *
 * Building
 *   Arduino IDE: board "ESP32 Dev Module", partition scheme "Default 4MB with spiffs".
 *                Libraries (Library Manager): "Adafruit SSD1306", "Adafruit GFX Library", "RTClib".
 *   PlatformIO:  from the firmware/ folder: pio run -e esp32 -t upload
 */
#include <Adafruit_SSD1306.h>
#include <Arduino.h>
#include <LittleFS.h>
#include <Preferences.h>
#include <RTClib.h>
#include <WebServer.h>
#include <WiFi.h>
#include <Wire.h>
#include <sys/time.h>

#include "alarm.h"
#include "config.h"
#include "csv_format.h"
#include "page.h"

static const char* LOG_PATH = "/log.csv";  // in the "spiffs" partition, formatted as LittleFS

// ---------- state ----------
// Sensors share the OLED's I2C bus when config.h gives them the same pins. Never run Wire and
// Wire1 on the same pins: two controllers would fight over one bus.
static const bool SHARED_BUS = PIN_SENSOR_SDA == PIN_OLED_SDA && PIN_SENSOR_SCL == PIN_OLED_SCL;
static TwoWire& sensorBus = SHARED_BUS ? Wire : Wire1;  // TMP117s
static TwoWire& mainBus = Wire;     // OLED + optional RTC
static Adafruit_SSD1306 oled(128, OLED_HEIGHT, &mainBus, -1);
static bool oledOk = false;
static RTC_DS3231 rtc;
static Preferences prefs;
static WebServer server(80);

static char deviceId[16];
static char logId[9];
static uint32_t seq = 0;              // seq of the last line written (0 = empty log)
static AlarmMachine alarmSm;
static bool sensorFound[SENSOR_COUNT];
static bool rtcPresent = false;
static bool clockValid = false;
static uint32_t bootFirstSeq = 1;     // first seq written since this boot
static uint32_t saveErrors = 0;       // readings that could not be written since boot
static bool wifiOn = false;
static uint32_t lastWebActivity = 0;  // millis() of the last web request (for auto Wi-Fi off)
static uint32_t nextReadingAt = 0;    // millis() when the next reading is due
static float lastT[SENSOR_COUNT] = {NAN, NAN, NAN};  // last reading, for the OLED and web page
static int64_t lastUtc = 0;

// ---------- clock ----------
// The ESP32's own clock (time()) holds UTC. It's seeded from the DS3231 RTC if one is fitted,
// otherwise from the build time, and corrected by the phone or the "t" command.
static int64_t nowUtc() { return (int64_t)time(nullptr); }

static void setClock(int64_t epoch) {
  timeval tv = {(time_t)epoch, 0};
  settimeofday(&tv, nullptr);
  if (rtcPresent) rtc.adjust(DateTime((uint32_t)epoch));
  clockValid = true;
  prefs.putLong64("lastUtc", epoch);
}

// The first time the real time is learned, fix the rows written since the clock was last known. That
// includes rows from before a reset (the estimated clock carries on across it), not just this boot's.
// Copies the log to a temporary file and swaps it in only if every byte was written, so a failure
// keeps the original.
static void retimeLog(int64_t delta) {
  static const char* TMP = "/log.tmp";
  File in = LittleFS.open(LOG_PATH, "r");
  if (!in) return;
  uint32_t minSeq = 0;  // first row of the unbroken "est" run at the end of the log
  char line[200], fixedLine[200];
  while (in.available()) {
    size_t n = in.readBytesUntil('\n', line, sizeof line - 1);
    while (n && line[n - 1] == '\r') n--;
    line[n] = '\0';
    trackEstRun(line, minSeq);
  }
  in.close();
  if (!minSeq) return;
  in = LittleFS.open(LOG_PATH, "r");
  if (!in) return;
  if (LittleFS.totalBytes() - LittleFS.usedBytes() < in.size() + 16384) {
    Serial.println("!! Not enough space to correct earlier times");
    in.close();
    return;
  }
  File out = LittleFS.open(TMP, "w");
  bool ok = (bool)out;
  int fixed = 0;
  while (ok && in.available()) {
    size_t n = in.readBytesUntil('\n', line, sizeof line - 1);
    if (n == sizeof line - 1) { ok = false; break; }  // not a line we wrote
    while (n && line[n - 1] == '\r') n--;
    line[n] = '\0';
    const char* w = line;
    if (retimeRow(line, minSeq, delta, fixedLine, sizeof fixedLine)) { w = fixedLine; fixed++; }
    ok = out.println(w) == strlen(w) + 2;
  }
  in.close();
  if (out) out.close();
  if (ok) ok = LittleFS.rename(TMP, LOG_PATH);
  if (!ok) LittleFS.remove(TMP);
  Serial.printf("%s %d earlier reading(s)\n", ok ? "Corrected the time of" : "!! Could not correct", fixed);
}

static void drawScreen();

static void learnTime(int64_t epoch) {
  const bool first = !clockValid;
  const int64_t delta = epoch - nowUtc();
  setClock(epoch);
  if (first) retimeLog(delta);
  drawScreen();
}

static void clockBegin() {
  rtcPresent = rtc.begin(&mainBus);
  if (rtcPresent && !rtc.lostPower()) {
    timeval tv = {(time_t)rtc.now().unixtime(), 0};
    settimeofday(&tv, nullptr);
    clockValid = true;
    return;
  }
  // No RTC, or it lost power: continue just after the last saved reading (or the build time, if
  // that's later) until someone sets the clock. Rows are marked "est" until then.
  static const char* months = "JanFebMarAprMayJunJulAugSepOctNovDec";
  char mon[4] = {0};
  int d, y, h, mi, s;
  sscanf(__DATE__, "%3s %d %d", mon, &d, &y);
  sscanf(__TIME__, "%d:%d:%d", &h, &mi, &s);
  int m = (strstr(months, mon) - months) / 3 + 1;
  int64_t start = daysFromCivil(y, m, d) * 86400 + h * 3600 + mi * 60 + s;
  const int64_t last = prefs.getLong64("lastUtc", 0);
  if (last + LOG_INTERVAL_S > start) start = last + LOG_INTERVAL_S;
  timeval tv = {(time_t)start, 0};
  settimeofday(&tv, nullptr);
  clockValid = false;
}

// ---------- sensors (TMP117, read directly over I2C) ----------
// Each sensor has a fixed address (set by its ADD0 pin), so t1..t3 always map to the same
// physical sensor: 0x48 = t1, 0x49 = t2, 0x4A = t3.
static const uint8_t TMP117_REG_TEMP = 0x00;
static const uint8_t TMP117_REG_ID = 0x0F;

static bool tmp117Read(uint8_t addr, uint8_t reg, uint16_t& out) {
  sensorBus.beginTransmission(addr);
  sensorBus.write(reg);
  if (sensorBus.endTransmission(false) != 0) return false;
  if (sensorBus.requestFrom(addr, (uint8_t)2) != 2) return false;
  out = (uint16_t)(sensorBus.read() << 8);
  out |= (uint16_t)sensorBus.read();
  return true;
}

static void sensorsBegin() {
  if (!SHARED_BUS) sensorBus.begin(PIN_SENSOR_SDA, PIN_SENSOR_SCL, 100000);
  int n = 0;
  for (int s = 0; s < SENSOR_COUNT; s++) {
    uint16_t id = 0;
    // Default mode is continuous conversion (new reading every second), so nothing to configure.
    sensorFound[s] = tmp117Read(TMP117_ADDR[s], TMP117_REG_ID, id) && (id & 0x0FFF) == 0x0117;
    n += sensorFound[s];
  }
  Serial.printf("Found %d of %d TMP117 sensors\n", n, SENSOR_COUNT);
}

static void printSensorMap() {
  for (int s = 0; s < SENSOR_COUNT; s++)
    Serial.printf("  t%d: TMP117 at 0x%02X %s\n", s + 1, TMP117_ADDR[s], sensorFound[s] ? "ok" : "NOT FOUND");
}

static void readTemps(float* out) {
  for (int s = 0; s < SENSOR_COUNT; s++) {
    out[s] = NAN;
    uint16_t raw;
    // Retry each sensor: a sensor that was unplugged at boot is picked up when it comes back.
    if (!tmp117Read(TMP117_ADDR[s], TMP117_REG_TEMP, raw)) { sensorFound[s] = false; continue; }
    sensorFound[s] = true;
    if (raw == 0x8000) continue;  // power-on value, no conversion yet
    out[s] = (int16_t)raw * 0.0078125f;
  }
}

// ---------- OLED ----------
// Text is 6 px per character, so a line fits 21 characters; wrapping is off so nothing spills.
//   OUT OF RANGE    ALARM
//   +------+------+------+
//   |  S1  |  S2  |  S3  |
//   +------+------+------+
//   | 22.9 | 22.7 | ERR  |
//   +------+------+------+
//   WiFi: BOX-4C1C            (off: "WiFi: off")
//   Pass: coldchain           (off: "Hold BOOT 3s")
static void drawCentered(const char* text, int x, int w, int y) {
  oled.setCursor(x + (w - 6 * (int)strlen(text)) / 2, y);
  oled.print(text);
}

static void drawScreen() {
  if (!oledOk) return;
  const bool tall = OLED_HEIGHT >= 64;
  oled.clearDisplay();
  oled.setTextColor(SSD1306_WHITE);
  oled.setTextSize(1);
  oled.setTextWrap(false);

  if (tall) {  // a 32 px screen only has room for the table and the network name
    bool missing = false;
    for (float t : lastT) missing |= std::isnan(t);
    oled.setCursor(0, 0);
    oled.print(missing ? "SENSOR ERROR" : isOutOfRange(lastT, SENSOR_COUNT, LOW_C, HIGH_C) ? "OUT OF RANGE" : "TEMPS OK");
    const char* st = stateName(alarmSm.state);
    oled.setCursor(128 - 6 * (int)strlen(st), 0);
    oled.print(st);
  }

  // Table: 3 columns of 42 px, a header row and a value row
  const int colW = 42, rowH = tall ? 15 : 11, top = tall ? 11 : 0, textY = tall ? 4 : 2;
  oled.drawRect(0, top, 3 * colW + 1, 2 * rowH + 1, SSD1306_WHITE);
  oled.drawFastHLine(0, top + rowH, 3 * colW + 1, SSD1306_WHITE);
  for (int i = 0; i < SENSOR_COUNT; i++) {
    char text[8];
    if (i) oled.drawFastVLine(i * colW, top, 2 * rowH + 1, SSD1306_WHITE);
    snprintf(text, sizeof text, "S%d", i + 1);
    drawCentered(text, i * colW + 1, colW - 1, top + textY);
    if (std::isnan(lastT[i])) snprintf(text, sizeof text, "ERR");
    else snprintf(text, sizeof text, "%.1f", lastT[i]);
    drawCentered(text, i * colW + 1, colW - 1, top + rowH + textY);
  }

  char line[22];  // 21 characters + terminator
  snprintf(line, sizeof line, "WiFi: %s", wifiOn ? deviceId : "off");
  oled.setCursor(0, tall ? 45 : 24);
  oled.print(line);
  if (tall) {
    if (!wifiOn) snprintf(line, sizeof line, "Hold BOOT 3s%s", clockValid ? "" : " (clock?)");
    else if (strlen(AP_PASSWORD) >= 8) snprintf(line, sizeof line, "Pass: %s", AP_PASSWORD);
    else snprintf(line, sizeof line, "No password");
    oled.setCursor(0, 55);
    oled.print(line);
  }
  oled.display();
}

static bool oledAnswers() {
  mainBus.beginTransmission(OLED_ADDR);
  return mainBus.endTransmission() == 0;
}

// Sends the screen its setup again. Safe to repeat: the library keeps its frame buffer. Run at boot,
// when a missing screen comes back, and before every reading, because a short power dip blanks the
// screen without it ever looking missing.
static void oledBegin() {
  const bool was = oledOk;
  oledOk = oledAnswers() && oled.begin(SSD1306_SWITCHCAPVCC, OLED_ADDR, false, false);
  if (oledOk != was) Serial.println(oledOk ? "Screen answering" : "!! Screen not answering (check power, GND, SDA, SCL)");
}

// Every 2 s from loop().
static void oledCheck() {
  const bool here = oledAnswers();
  if (here == oledOk) return;
  oledBegin();
  drawScreen();
}

static float readBattery() {
#if PIN_BATT_ADC >= 0
  return analogReadMilliVolts(PIN_BATT_ADC) * BATT_DIVIDER / 1000.0f;
#else
  return NAN;
#endif
}

static void saveAlarm() {
  prefs.putUChar("state", (uint8_t)alarmSm.state);
  prefs.putUChar("streak", alarmSm.inStreak);
  prefs.putUChar("missing", alarmSm.missing);
  prefs.putUChar("ackMiss", alarmSm.ackedMissing);
}

// ---------- log file ----------
// Starts a fresh /log.csv with a new random log_id and seq back to 0.
static void newLog() {
  snprintf(logId, sizeof logId, "%08lx", (unsigned long)esp_random());
  seq = 0;
  bootFirstSeq = 1;
  alarmSm = AlarmMachine();
  File f = LittleFS.open(LOG_PATH, "w");
  char buf[160];
  formatHeader(buf, sizeof buf, deviceId, logId, FW_VERSION, LOG_INTERVAL_S, LOW_C, HIGH_C);
  f.println(buf);
  f.println(CSV_COLUMNS);
  f.close();
  prefs.putString("logId", logId);
  prefs.putUInt("seq", seq);
  saveAlarm();
  Serial.printf("Started a new log (log_id=%s)\n", logId);
}

// Mounts the flash file system (formats it the first time) and restores seq / log_id / alarm state.
static void logBegin() {
  if (!LittleFS.begin(true)) Serial.println("!! LittleFS mount failed");
  String saved = prefs.getString("logId", "");
  if (!LittleFS.exists(LOG_PATH) || saved.length() != 8) {
    newLog();
    return;
  }
  strncpy(logId, saved.c_str(), sizeof logId);
  seq = prefs.getUInt("seq", 0);
  alarmSm.state = (BoxState)prefs.getUChar("state", 0);
  alarmSm.inStreak = prefs.getUChar("streak", 0);
  alarmSm.missing = prefs.getUChar("missing", 0);
  alarmSm.ackedMissing = prefs.getUChar("ackMiss", 0);
  bootFirstSeq = seq + 1;
}

static size_t logFree() { return LittleFS.totalBytes() - LittleFS.usedBytes(); }

// ---------- outputs ----------
static void chirp() {
#if PIN_BUZZER >= 0
  tone(PIN_BUZZER, 2800, 120);
#endif
}

static void updateLed() {
  if (wifiOn) return;  // Wi-Fi mode blinks instead (see loop)
  digitalWrite(PIN_LED, alarmSm.ledOn() ? HIGH : LOW);
}

// ---------- one reading ----------
// Read sensors -> update alarm -> append CSV line -> save state -> LED / buzzer / screen.
static void takeReading() {
  oledBegin();
  float t[SENSOR_COUNT];
  readTemps(t);
  float batt = readBattery();
  BoxState st = alarmSm.onReading(isOutOfRange(t, SENSOR_COUNT, LOW_C, HIGH_C), missingMask(t, SENSOR_COUNT));
  int64_t utc = nowUtc();

  char line[96];
  formatRow(line, sizeof line, seq + 1, utc, t, batt, st, clockValid);
  if (logFree() < 4096) {  // ~1.4 MB partition is about 9 trips of 80 h
    saveErrors++;
    Serial.println("!! Flash is full, reading NOT saved. Download the log, then clear it.");
  } else {
    File f = LittleFS.open(LOG_PATH, "a");
    const bool saved = f && f.println(line) == strlen(line) + 2;
    if (f) f.close();
    if (saved) {
      seq++;
      prefs.putUInt("seq", seq);
      prefs.putLong64("lastUtc", utc);
    } else {
      saveErrors++;
      Serial.println("!! Could not write the reading to flash");
    }
  }
  saveAlarm();
  memcpy(lastT, t, sizeof lastT);
  lastUtc = utc;

  Serial.println(line);
  if (alarmSm.shouldChirp()) chirp();
  updateLed();
  drawScreen();
}

// ---------- Wi-Fi + web page ----------
// Routes:  GET  /             the page in page.h
//          GET  /log.csv      the log (add ?dl=1 to download as a file)
//          GET  /live.json    reads the sensors right now; nothing is saved to the log
//          GET  /status.json  device, state, last reading, clock
//          POST /time         body = epoch seconds; sets the clock (the page does this on open)
//          POST /clear        start a new log
// CORS is open so the Cold-chain trips app can fetch the log directly.
static void sendCors() {
  server.sendHeader("Access-Control-Allow-Origin", "*");
  server.sendHeader("Cache-Control", "no-store");
}

static String statusJson() {
  char buf[640];
  char utc[24];
  formatUtc(utc, sizeof utc, lastUtc);
  auto num = [](float v, char* o) { if (std::isnan(v)) strcpy(o, "null"); else snprintf(o, 12, "%.2f", v); };
  char a[12], b[12], c[12];
  num(lastT[0], a); num(lastT[1], b); num(lastT[2], c);
  snprintf(buf, sizeof buf,
           "{\"device\":\"%s\",\"log_id\":\"%s\",\"fw\":\"%s\",\"readings\":%lu,\"state\":\"%s\","
           "\"clock_ok\":%s,\"now\":%lld,\"last_utc\":\"%s\",\"last\":[%s,%s,%s],"
           "\"interval_s\":%d,\"low_c\":%.1f,\"high_c\":%.1f,\"flash_free\":%u,"
           "\"uptime_s\":%lu,\"next_s\":%ld,\"save_errors\":%lu}",
           deviceId, logId, FW_VERSION, (unsigned long)seq, stateName(alarmSm.state),
           clockValid ? "true" : "false", (long long)nowUtc(), lastUtc ? utc : "",
           a, b, c, LOG_INTERVAL_S, LOW_C, HIGH_C, (unsigned)logFree(),
           (unsigned long)(millis() / 1000), (long)((int32_t)(nextReadingAt - millis()) / 1000), (unsigned long)saveErrors);
  return String(buf);
}

static void webBegin() {
  server.on("/", HTTP_GET, [] {
    lastWebActivity = millis();
    server.send_P(200, "text/html", PAGE_HTML);
  });
  server.on("/status.json", HTTP_GET, [] {
    lastWebActivity = millis();
    sendCors();
    server.send(200, "application/json", statusJson());
  });
  server.on("/live.json", HTTP_GET, [] {
    lastWebActivity = millis();
    float t[SENSOR_COUNT];
    readTemps(t);
    String v = "[";
    for (int i = 0; i < SENSOR_COUNT; i++) {
      if (i) v += ",";
      v += std::isnan(t[i]) ? String("null") : String(t[i], 2);
    }
    sendCors();
    server.send(200, "application/json",
                "{\"live\":" + v + "],\"alarm\":" + (isOutOfRange(t, SENSOR_COUNT, LOW_C, HIGH_C) ? "true" : "false") +
                    ",\"status\":" + statusJson() + "}");
  });
  server.on("/log.csv", HTTP_GET, [] {
    lastWebActivity = millis();
    File f = LittleFS.open(LOG_PATH, "r");
    if (!f) { server.send(404, "text/plain", "no log"); return; }
    sendCors();
    if (server.hasArg("dl")) {
      char cd[80];
      snprintf(cd, sizeof cd, "attachment; filename=\"%s_%s.csv\"", deviceId, logId);
      server.sendHeader("Content-Disposition", cd);
    }
    server.streamFile(f, "text/csv");
    f.close();
  });
  // The page posts the phone's clock so boxes without an RTC still log real times.
  server.on("/time", HTTP_POST, [] {
    lastWebActivity = millis();
    sendCors();
    int64_t t = parseTime(server.arg("plain").c_str());
    if (t < 0) { server.send(400, "text/plain", "bad time"); return; }
    int64_t drift = t - nowUtc();
    if (!clockValid || drift > 2 || drift < -2) {
      learnTime(t);
      Serial.printf("Clock set from phone (was off by %llds)\n", (long long)drift);
    }
    server.send(200, "application/json", statusJson());
  });
  server.on("/clear", HTTP_POST, [] {
    lastWebActivity = millis();
    newLog();
    takeReading();
    server.sendHeader("Location", "/");
    server.send(303);
  });
  server.onNotFound([] {
    server.sendHeader("Location", "http://192.168.4.1/");
    server.send(302);
  });
}

static void wifiStart() {
  WiFi.mode(WIFI_AP);
  bool ok = strlen(AP_PASSWORD) >= 8 ? WiFi.softAP(deviceId, AP_PASSWORD) : WiFi.softAP(deviceId);
  if (!ok) {
    Serial.println("!! Could not start Wi-Fi");
    return;
  }
  server.begin();
  wifiOn = true;
  lastWebActivity = millis();
  drawScreen();
  Serial.printf("Wi-Fi on: network \"%s\" password \"%s\" -> open http://%s\n", deviceId, AP_PASSWORD,
                WiFi.softAPIP().toString().c_str());
}

static void wifiStop() {
  server.stop();
  WiFi.softAPdisconnect(true);
  WiFi.mode(WIFI_OFF);
  wifiOn = false;
  Serial.println("Wi-Fi off");
  updateLed();
  drawScreen();
}

// ---------- button ----------
// Short press: acknowledge alarm. Hold 3 s: Wi-Fi on/off.
static void handleButton() {
  static bool down = false;
  static bool holdFired = false;
  static uint32_t downAt = 0;
  bool pressed = digitalRead(PIN_BUTTON) == LOW;
  uint32_t now = millis();
  if (pressed && !down) { down = true; holdFired = false; downAt = now; }
  if (pressed && down && !holdFired && now - downAt >= BUTTON_HOLD_MS) {
    holdFired = true;
    wifiOn ? wifiStop() : wifiStart();
  }
  if (!pressed && down) {
    down = false;
    if (!holdFired && now - downAt > 40) {  // debounce
      if (alarmSm.acknowledge()) {
        Serial.println("Alarm acknowledged");
        saveAlarm();
        updateLed();
        drawScreen();
      }
    }
  }
}

// ---------- serial console ----------
static void printStatus() {
  char utc[24];
  formatUtc(utc, sizeof utc, nowUtc());
  Serial.printf("device %s  log_id %s  fw %s\n", deviceId, logId, FW_VERSION);
  Serial.printf("clock %s (%s)  rtc %s\n", utc, clockValid ? "set" : "NOT SET: use t <time>", rtcPresent ? "found" : "not found");
  Serial.printf("readings %lu  state %s  interval %ds  flash free %u bytes\n", (unsigned long)seq,
                stateName(alarmSm.state), LOG_INTERVAL_S, (unsigned)logFree());
  Serial.printf("uptime %lus  next reading in %lds  save errors %lu  last reset reason %d\n", (unsigned long)(millis() / 1000),
                (long)((int32_t)(nextReadingAt - millis()) / 1000), (unsigned long)saveErrors, (int)esp_reset_reason());
  Serial.printf("screen %s\n", oledAnswers() ? "answering" : "NOT answering");
  Serial.printf("wifi %s\n", wifiOn ? "on" : "off");
  printSensorMap();
}

static void printHelp() {
  Serial.println(
      "Commands:\n"
      "  d          dump the log (CSV) - copy it into a .csv file for the app\n"
      "  s          status\n"
      "  r          take a reading now\n"
      "  t <time>   set clock, e.g. t 2026-11-25T14:00:00Z (UTC) or t <epoch seconds>\n"
      "  w          Wi-Fi on/off (same as holding the button 3 s)\n"
      "  a          acknowledge alarm (same as a short button press)\n"
      "  x yes      clear the log and start a new one\n"
      "  h          this help");
}

static void dumpLog() {
  File f = LittleFS.open(LOG_PATH, "r");
  Serial.println("----- BEGIN log.csv -----");
  while (f.available()) Serial.write(f.read());
  f.close();
  Serial.println("----- END log.csv -----");
}

static void handleSerial() {
  static String line;
  while (Serial.available()) {
    char ch = Serial.read();
    if (ch == '\r') continue;
    if (ch != '\n') { if (line.length() < 80) line += ch; continue; }
    line.trim();
    String cmd = line;
    line = "";
    if (cmd == "d") dumpLog();
    else if (cmd == "s") printStatus();
    else if (cmd == "r") takeReading();
    else if (cmd == "w") wifiOn ? wifiStop() : wifiStart();
    else if (cmd == "a") {
      bool ok = alarmSm.acknowledge();
      Serial.println(ok ? "Alarm acknowledged" : "No active alarm");
      saveAlarm();
      updateLed();
      drawScreen();
    }
    else if (cmd.startsWith("t ")) {
      int64_t t = parseTime(cmd.substring(2).c_str());
      if (t < 0) Serial.println("Bad time. Example: t 2026-11-25T14:00:00Z");
      else { learnTime(t); Serial.println("Clock set"); }
    } else if (cmd == "x yes") { newLog(); takeReading(); }
    else if (cmd == "x") Serial.println("Type \"x yes\" to clear the log");
    else if (cmd.length()) printHelp();
  }
}

// ---------- main ----------
// No sleep yet: the board stays powered and loop() runs continuously. With the TPL5110,
// setup() would take one reading and signal DONE instead (see README, "Not done yet").
void setup() {
  Serial.begin(115200);
  delay(200);
  pinMode(PIN_BUTTON, INPUT_PULLUP);
  pinMode(PIN_LED, OUTPUT);
#if PIN_BUZZER >= 0
  pinMode(PIN_BUZZER, OUTPUT);
#endif

  // Device ID: from config.h, or "BOX-" + the last 2 bytes of the chip's MAC (unique per board)
  if (strlen(DEVICE_ID)) strncpy(deviceId, DEVICE_ID, sizeof deviceId);
  else snprintf(deviceId, sizeof deviceId, "BOX-%04X", (unsigned)(ESP.getEfuseMac() >> 32) & 0xFFFF);

  prefs.begin("cc", false);
  Serial.printf("\n== Cold-chain box %s, fw %s ==\n", deviceId, FW_VERSION);
  mainBus.begin(PIN_OLED_SDA, PIN_OLED_SCL, 100000);
  oledBegin();
  clockBegin();
  sensorsBegin();
  logBegin();
  webBegin();
  printStatus();
  if (!clockValid) Serial.println("!! Clock not set. Open the Wi-Fi page from a phone, or type: t 2026-11-25T14:00:00Z");
  printHelp();

  takeReading();
  nextReadingAt = millis() + LOG_INTERVAL_S * 1000UL;
}

void loop() {
  handleSerial();
  handleButton();
  if (wifiOn) {
    server.handleClient();
    digitalWrite(PIN_LED, (millis() / 250) % 2);  // fast blink = Wi-Fi on
    if (millis() - lastWebActivity > WIFI_IDLE_OFF_MS && WiFi.softAPgetStationNum() == 0) wifiStop();
  }
  static uint32_t lastOledCheck = 0;
  if (millis() - lastOledCheck >= 2000) {
    lastOledCheck = millis();
    oledCheck();
  }
  if ((int32_t)(millis() - nextReadingAt) >= 0) {  // overflow-safe "time is up" check
    takeReading();
    nextReadingAt += LOG_INTERVAL_S * 1000UL;
  }
  delay(5);
}
