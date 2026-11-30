#pragma once
// Alarm state machine. Pure C++ (no Arduino), unit-tested in test/test_core.
// Same rule as the app (src/core/analyze.ts):
//   out of range = any sensor missing (NAN), below LOW_C or above HIGH_C
//   NORMAL --out--> ALARM --in--> RECOVERED --in--> NORMAL   (2 in-range reads to recover)
//   RECOVERED --out--> ALARM
//   ALARM --button--> ACKED (still out of range, buzzer off) --2 in-range reads--> NORMAL
#include <cmath>
#include <cstdint>

enum class BoxState : uint8_t { NORMAL = 0, ALARM = 1, RECOVERED = 2, ACKED = 3 };

inline const char* stateName(BoxState s) {
  switch (s) {
    case BoxState::ALARM: return "ALARM";
    case BoxState::RECOVERED: return "RECOVERED";
    case BoxState::ACKED: return "ACKED";
    default: return "NORMAL";
  }
}

inline bool isOutOfRange(const float* t, int n, float lowC, float highC) {
  for (int i = 0; i < n; i++) {
    if (std::isnan(t[i]) || t[i] < lowC || t[i] > highC) return true;
  }
  return false;
}

struct AlarmMachine {
  BoxState state = BoxState::NORMAL;
  uint8_t inStreak = 0;

  BoxState onReading(bool outOfRange) {
    if (outOfRange) {
      inStreak = 0;
      if (state == BoxState::NORMAL || state == BoxState::RECOVERED) state = BoxState::ALARM;
      return state;
    }
    switch (state) {
      case BoxState::NORMAL: break;
      case BoxState::ALARM:
        state = BoxState::RECOVERED;
        inStreak = 1;
        break;
      case BoxState::RECOVERED:
      case BoxState::ACKED:
        if (++inStreak >= 2) {
          state = BoxState::NORMAL;
          inStreak = 0;
        }
        break;
    }
    return state;
  }

  /** Button press. Only silences an active alarm. */
  bool acknowledge() {
    if (state != BoxState::ALARM) return false;
    state = BoxState::ACKED;
    return true;
  }

  bool ledOn() const { return state != BoxState::NORMAL; }
  bool shouldChirp() const { return state == BoxState::ALARM; }
};
