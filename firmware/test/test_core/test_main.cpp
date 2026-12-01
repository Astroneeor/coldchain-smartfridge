#include <unity.h>
#include <cstring>
#include "alarm.h"
#include "csv_format.h"

void setUp() {}
void tearDown() {}

static void test_out_of_range() {
  float ok[3] = {4, 4, 4};
  float hot[3] = {4, 8.1f, 4};
  float cold[3] = {1.9f, 4, 4};
  float missing[3] = {4, NAN, 4};
  float edge[3] = {2.0f, 8.0f, 5};
  TEST_ASSERT_FALSE(isOutOfRange(ok, 3, 2, 8));
  TEST_ASSERT_TRUE(isOutOfRange(hot, 3, 2, 8));
  TEST_ASSERT_TRUE(isOutOfRange(cold, 3, 2, 8));
  TEST_ASSERT_TRUE(isOutOfRange(missing, 3, 2, 8));
  TEST_ASSERT_FALSE(isOutOfRange(edge, 3, 2, 8));
}

static void test_alarm_needs_two_in_range_reads() {
  AlarmMachine m;
  TEST_ASSERT_EQUAL(BoxState::NORMAL, m.onReading(false));
  TEST_ASSERT_EQUAL(BoxState::ALARM, m.onReading(true));
  TEST_ASSERT_EQUAL(BoxState::RECOVERED, m.onReading(false));
  TEST_ASSERT_EQUAL(BoxState::NORMAL, m.onReading(false));
}

static void test_relapse_during_recovery() {
  AlarmMachine m;
  m.onReading(true);
  m.onReading(false);
  TEST_ASSERT_EQUAL(BoxState::ALARM, m.onReading(true));
  TEST_ASSERT_EQUAL(BoxState::RECOVERED, m.onReading(false));
}

static void test_acknowledge() {
  AlarmMachine m;
  TEST_ASSERT_FALSE(m.acknowledge());  // nothing to ack
  m.onReading(true);
  TEST_ASSERT_TRUE(m.shouldChirp());
  TEST_ASSERT_TRUE(m.acknowledge());
  TEST_ASSERT_FALSE(m.shouldChirp());
  TEST_ASSERT_TRUE(m.ledOn());
  TEST_ASSERT_EQUAL(BoxState::ACKED, m.onReading(true));   // still out, stays acked
  TEST_ASSERT_EQUAL(BoxState::ACKED, m.onReading(false));
  TEST_ASSERT_EQUAL(BoxState::NORMAL, m.onReading(false));
  TEST_ASSERT_FALSE(m.ledOn());
}

static void test_csv_header_and_rows() {
  char buf[160];
  formatHeader(buf, sizeof buf, "BOX-1A2B", "9f3a11c0", "0.1", 120, 2.0f, 8.0f);
  TEST_ASSERT_EQUAL_STRING("# device=BOX-1A2B,log_id=9f3a11c0,fw=0.1,interval_s=120,low_c=2.0,high_c=8.0", buf);

  const int64_t t0 = parseTime("2026-11-20T08:00:00Z");
  float t[3] = {4.314f, 4.12f, 4.4f};
  formatRow(buf, sizeof buf, 1, t0, t, 4.48f, BoxState::NORMAL);
  TEST_ASSERT_EQUAL_STRING("1,2026-11-20T08:00:00Z,4.31,4.12,4.40,4.48,NORMAL,ok", buf);

  float t2[3] = {4.33f, NAN, -0.5f};
  formatRow(buf, sizeof buf, 2, t0 + 120, t2, NAN, BoxState::ALARM);
  TEST_ASSERT_EQUAL_STRING("2,2026-11-20T08:02:00Z,4.33,,-0.50,,ALARM,ok", buf);
}

static void test_realarm_when_sensor_drops_after_ack() {
  AlarmMachine m;
  m.onReading(true, 0);
  m.acknowledge();
  TEST_ASSERT_EQUAL(BoxState::ACKED, m.onReading(true, 0));
  TEST_ASSERT_EQUAL(BoxState::ALARM, m.onReading(true, 0b100));
  m.acknowledge();
  TEST_ASSERT_EQUAL(BoxState::ACKED, m.onReading(true, 0b100));  // already acknowledged
  TEST_ASSERT_EQUAL(BoxState::ALARM, m.onReading(true, 0b110));
}

static void test_retime() {
  char b[200];
  TEST_ASSERT_TRUE(retimeRow("7,2026-11-30T16:28:00Z,22.9,,25.1,,ALARM,est", 7, 21600, b, sizeof b));
  TEST_ASSERT_EQUAL_STRING("7,2026-11-30T22:28:00Z,22.9,,25.1,,ALARM,ok", b);
  TEST_ASSERT_FALSE(retimeRow("6,2026-11-30T16:28:00Z,1,1,1,,ALARM,est", 7, 60, b, sizeof b));  // earlier run
  TEST_ASSERT_FALSE(retimeRow("8,2026-11-30T16:28:00Z,1,1,1,,ALARM,ok", 7, 60, b, sizeof b));
  TEST_ASSERT_FALSE(retimeRow("8,2026-11-30T16:28:00Z,1,1,1,,ALARM", 7, 60, b, sizeof b));      // old format
  TEST_ASSERT_FALSE(retimeRow("seq,utc,t1", 0, 60, b, sizeof b));
  TEST_ASSERT_FALSE(retimeRow("# device=X", 0, 60, b, sizeof b));
}

static void test_est_run() {
  uint32_t start = 0;
  const char* rows[] = {"# device=X", "seq,utc,t1", "1,2026-11-30T16:28:00Z,1,1,1,,ALARM,est", "2,2026-11-30T16:30:00Z,1,1,1,,ALARM,ok",
                        "3,2026-12-01T00:01:00Z,1,1,1,,ALARM,est", "4,2026-12-01T00:03:00Z,1,1,1,,ALARM,est"};
  for (const char* r : rows) trackEstRun(r, start);
  TEST_ASSERT_EQUAL_UINT32(3, start);  // the unbroken run at the end, not the older one
  trackEstRun("5,2026-12-01T05:47:00Z,1,1,1,,ALARM,ok", start);
  TEST_ASSERT_EQUAL_UINT32(0, start);  // last row has a known time: nothing to correct
  trackEstRun("6,2026-12-01T05:49:00Z,1,1,1,,ALARM", start);  // old format, no clock column
  TEST_ASSERT_EQUAL_UINT32(0, start);
}

static void test_parse_time() {
  TEST_ASSERT_EQUAL_INT64(1795615200LL, parseTime("2026-11-25T14:00:00Z"));
  TEST_ASSERT_EQUAL_INT64(1795615200LL, parseTime("1795615200"));
  TEST_ASSERT_EQUAL_INT64(-1, parseTime("yesterday"));
  TEST_ASSERT_EQUAL_INT64(-1, parseTime("2026-13-01T00:00:00Z"));
  TEST_ASSERT_EQUAL_INT64(1709164800LL, parseTime("2024-02-29T00:00:00Z"));  // leap day
}

int main() {
  UNITY_BEGIN();
  RUN_TEST(test_out_of_range);
  RUN_TEST(test_alarm_needs_two_in_range_reads);
  RUN_TEST(test_relapse_during_recovery);
  RUN_TEST(test_acknowledge);
  RUN_TEST(test_csv_header_and_rows);
  RUN_TEST(test_realarm_when_sensor_drops_after_ack);
  RUN_TEST(test_retime);
  RUN_TEST(test_est_run);
  RUN_TEST(test_parse_time);
  return UNITY_END();
}
