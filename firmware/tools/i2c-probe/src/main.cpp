#include <Arduino.h>
#include <Wire.h>

// Candidate GPIOs (skips flash pins 6-11, input-only 34-39, and strapping-sensitive 0/2/12/15 where reasonable)
static const int PINS[] = {21, 22, 19, 18, 23, 5, 4, 16, 17, 25, 27, 32, 33, 13, 14, 26};
static const int N = sizeof(PINS) / sizeof(PINS[0]);

static const char* name(uint8_t a) {
  if (a >= 0x48 && a <= 0x4B) return "TMP117";
  if (a == 0x3C || a == 0x3D) return "OLED";
  if (a == 0x68) return "RTC (DS3231/DS1307)";
  if (a == 0x57) return "RTC EEPROM";
  return "?";
}

void setup() {
  Serial.begin(115200);
  delay(500);
  Serial.println("\nI2C_PROBE_START");
  for (int i = 0; i < N; i++) {
    for (int j = 0; j < N; j++) {
      if (i == j) continue;
      int sda = PINS[i], scl = PINS[j];
      Wire.end();
      if (!Wire.begin(sda, scl, 100000)) continue;
      Wire.setTimeOut(20);
      String found;
      for (uint8_t a = 0x08; a < 0x78; a++) {
        Wire.beginTransmission(a);
        if (Wire.endTransmission() == 0) found += String(" 0x") + String(a, HEX) + "=" + name(a);
      }
      if (found.length()) Serial.printf("FOUND sda=%d scl=%d:%s\n", sda, scl, found.c_str());
    }
  }
  Wire.end();
  // GPIO 26 role check: report its level with pull-up for a few seconds
  pinMode(26, INPUT_PULLUP);
  Serial.printf("GPIO26 with pull-up: %s\n", digitalRead(26) ? "HIGH" : "LOW");
  Serial.println("I2C_PROBE_DONE");
}

void loop() { delay(1000); }
