#pragma once
// CSV lines in the format the app reads (see ../README.md and src/core/csv.ts in the app).
// Pure C++ (no Arduino), unit-tested in test/test_core.
#include <cmath>
#include <cstdint>
#include <cstdio>
#include <cstdlib>
#include <cstring>
#include <ctime>
#include "alarm.h"

constexpr int SENSOR_COUNT = 3;
constexpr const char* CSV_COLUMNS = "seq,utc,t1,t2,t3,batt_v,state,clock";  // clock: ok, or est = time not known for sure

/** "# device=BOX-1A2B,log_id=9f3a11c0,fw=0.1,interval_s=120,low_c=2.0,high_c=8.0" */
inline int formatHeader(char* buf, size_t n, const char* device, const char* logId, const char* fw,
                        int intervalS, float lowC, float highC) {
  return snprintf(buf, n, "# device=%s,log_id=%s,fw=%s,interval_s=%d,low_c=%.1f,high_c=%.1f",
                  device, logId, fw, intervalS, lowC, highC);
}

/** "2026-11-20T08:00:00Z" */
inline void formatUtc(char* buf, size_t n, int64_t epoch) {
  time_t t = (time_t)epoch;
  struct tm tmv;
  gmtime_r(&t, &tmv);
  strftime(buf, n, "%Y-%m-%dT%H:%M:%SZ", &tmv);
}

/** "12,2026-11-20T08:22:00Z,4.31,,4.40,4.48,ALARM"  (NAN -> empty cell) */
inline int formatRow(char* buf, size_t n, uint32_t seq, int64_t epoch, const float* t, float battV, BoxState s,
                     bool clockOk = true) {
  char utc[24];
  formatUtc(utc, sizeof utc, epoch);
  char cells[SENSOR_COUNT + 1][12];
  for (int i = 0; i < SENSOR_COUNT; i++) {
    if (std::isnan(t[i])) cells[i][0] = '\0';
    else snprintf(cells[i], sizeof cells[i], "%.2f", t[i]);
  }
  if (std::isnan(battV)) cells[SENSOR_COUNT][0] = '\0';
  else snprintf(cells[SENSOR_COUNT], sizeof cells[SENSOR_COUNT], "%.2f", battV);
  return snprintf(buf, n, "%lu,%s,%s,%s,%s,%s,%s,%s", (unsigned long)seq, utc, cells[0], cells[1], cells[2],
                  cells[SENSOR_COUNT], stateName(s), clockOk ? "ok" : "est");
}

/** Days since 1970-01-01 for a civil date (Howard Hinnant's algorithm). */
inline int64_t daysFromCivil(int y, unsigned m, unsigned d) {
  y -= m <= 2;
  const int64_t era = (y >= 0 ? y : y - 399) / 400;
  const unsigned yoe = (unsigned)(y - era * 400);
  const unsigned doy = (153 * (m + (m > 2 ? -3 : 9)) + 2) / 5 + d - 1;
  const unsigned doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
  return era * 146097 + (int64_t)doe - 719468;
}

/** Parses "2026-11-25T14:00:00Z" or a plain epoch-seconds number. Returns -1 if invalid. */
inline int64_t parseTime(const char* s) {
  int y, mo, d, h, mi, se;
  if (sscanf(s, "%d-%d-%dT%d:%d:%d", &y, &mo, &d, &h, &mi, &se) == 6) {
    if (y < 2020 || mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || se > 60) return -1;
    return daysFromCivil(y, mo, d) * 86400 + h * 3600 + mi * 60 + se;
  }
  long long e;
  char extra;
  if (sscanf(s, "%lld%c", &e, &extra) == 1 && e > 1577836800LL) return e;  // after 2020
  return -1;
}

/**
 * Once the real time is known, shifts a row written earlier in this run (seq >= minSeq, clock
 * "est") by `delta` seconds and marks it "ok". `line` has no line ending. Returns false if the
 * row doesn't need changing.
 */
inline bool retimeRow(const char* line, uint32_t minSeq, int64_t delta, char* out, size_t n) {
  char* end;
  const unsigned long rowSeq = strtoul(line, &end, 10);
  if (end == line || *end != ',' || rowSeq < minSeq) return false;
  const size_t len = strlen(line);
  if (len < 4 || strcmp(line + len - 4, ",est") != 0) return false;
  const char* rest = strchr(end + 1, ',');
  const int64_t old = parseTime(end + 1);
  if (!rest || old < 0) return false;
  char utc[24];
  formatUtc(utc, sizeof utc, old + delta);
  snprintf(out, n, "%lu,%s%.*s,ok", rowSeq, utc, (int)(len - 4 - (rest - line)), rest);
  return true;
}

/**
 * Feed every log line in order. Afterwards `start` is the seq of the first row of the unbroken run of
 * "est" rows at the end of the log (0 = the last row has a known time). A reset (e.g. a Wi-Fi brownout)
 * starts a new boot but the estimated clock carries on from the last saved time, so every row in that run
 * is off by about the same amount and can be corrected together.
 */
inline void trackEstRun(const char* line, uint32_t& start) {
  char* end;
  const unsigned long rowSeq = strtoul(line, &end, 10);
  if (end == line || *end != ',') return;  // header, column names
  const size_t len = strlen(line);
  if (len < 4 || strcmp(line + len - 4, ",est") != 0) start = 0;
  else if (!start) start = (uint32_t)rowSeq;
}
