/*
 * Lab 3A - Analog VALUE_CHANGED + Temperature Threshold Events (refactor of Kit Projects 8, 9 & 10)
 * One analog sensor is wired to A0 at a time (the kit uses A0 for all three):
 *   POT   : 10K potentiometer wiper -> A0 (ends to 5V / GND)
 *   LDR   : 5V -> photoresistor -> A0 -> 10k -> GND
 *   THERM : 5V -> 10k -> A0 -> thermistor -> GND   (kit Project 10 Steinhart-Hart constants)
 * Select the wired sensor with {"cmd":"SET_SENSOR","value":"POT"|"LDR"|"THERM"} (or 'P' / 'L' / 'T').
 * Common-cathode RGB LED: R -> D11, G -> D9, B -> D10 (each through 220R), cathode -> GND.
 * Events: BOOT, VALUE_CHANGED (|delta| >= 8 counts), TEMP_READING (tenths C, every 1 s),
 *         TEMP_THRESHOLD_EXCEEDED / TEMP_NORMAL (30.0 C limit, 2.0 C hysteresis), ACK, ERROR
 * AVR note: printf("%f") is NOT supported by avr-libc snprintf -> temperatures are sent as integer tenths.
 */
#include <Arduino.h>
#include <math.h>

#define BAUD 115200UL
const uint8_t ANALOG_PIN = A0;            // reported as pin 14 (A0) in events
const uint8_t RGB_R = 11, RGB_G = 9, RGB_B = 10;
const unsigned long SAMPLE_MS = 20, TEMP_PERIOD_MS = 1000;
const int DELTA_COUNTS = 8;
const int TEMP_HYSTERESIS_T10 = 20;       // 2.0 C

// ---------------- SRAM-safe JSON event bus (no String, no heap) ----------------
static char txBuf[128];         // longest frame ~105 chars; 128 B leaves headroom
static char rxBuf[64];
static uint8_t rxLen = 0;
static unsigned long lastRxAt = 0;
void emitEvent(const char *name, int pin, const char *state) {
  snprintf_P(txBuf, sizeof(txBuf), PSTR("{\"event\":\"%s\",\"pin\":%d,\"state\":\"%s\",\"ms\":%lu}"),
             name, pin, state, millis());
  Serial.println(txBuf);
}
void emitEventV(const char *name, int pin, const char *state, long value) {
  snprintf_P(txBuf, sizeof(txBuf),
             PSTR("{\"event\":\"%s\",\"pin\":%d,\"state\":\"%s\",\"value\":%ld,\"ms\":%lu}"),
             name, pin, state, value, millis());
  Serial.println(txBuf);
}
void emitTransition(const char *from, const char *to) {
  snprintf_P(txBuf, sizeof(txBuf),
             PSTR("{\"event\":\"STATE_CHANGED\",\"pin\":-1,\"from\":\"%s\",\"state\":\"%s\",\"ms\":%lu}"),
             from, to, millis());
  Serial.println(txBuf);
}
bool pollSerialLine() {
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    lastRxAt = millis();
    if (c == '\r') continue;
    if (c == '\n') { rxBuf[rxLen] = '\0'; bool ready = rxLen > 0; rxLen = 0; if (ready) return true; continue; }
    if (rxLen < sizeof(rxBuf) - 1) rxBuf[rxLen++] = c; else rxLen = 0;
  }
  if (rxLen > 0 && millis() - lastRxAt >= 30) { rxBuf[rxLen] = '\0'; rxLen = 0; return true; }
  return false;
}
bool jsonGet(const char *line, const char *key, char *out, uint8_t outLen) {
  char pat[20];
  snprintf_P(pat, sizeof(pat), PSTR("\"%s\":"), key);
  const char *p = strstr(line, pat);
  if (p == NULL) return false;
  p += strlen(pat);
  while (*p == ' ') p++;
  bool quoted = (*p == '"');
  if (quoted) p++;
  uint8_t i = 0;
  while (*p != '\0' && i < outLen - 1) {
    if (quoted ? (*p == '"') : (*p == ',' || *p == '}' || *p == ' ')) break;
    out[i++] = *p++;
  }
  out[i] = '\0';
  return i > 0;
}
// Returns the command word for either 'M' style chars or {"cmd":"MUTE"} JSON lines.
bool readCommand(char *cmd, uint8_t cmdLen, char *value, uint8_t valueLen) {
  value[0] = '\0';
  if (rxBuf[0] != '{') { cmd[0] = rxBuf[0]; cmd[1] = '\0'; return true; }
  if (!jsonGet(rxBuf, "cmd", cmd, cmdLen)) { emitEvent("ERROR", -1, "BAD_JSON"); return false; }
  jsonGet(rxBuf, "value", value, valueLen);
  return true;
}
// -------------------------------------------------------------------------------

enum Sensor : uint8_t { SENSOR_POT, SENSOR_LDR, SENSOR_THERM };
const char *const SENSOR_NAMES[] = { "POT", "LDR", "THERM" };
enum TempState : uint8_t { TEMP_OK, TEMP_HOT };

Sensor sensor = SENSOR_POT;
TempState tempState = TEMP_OK;
int tempLimitT10 = 300;                   // 30.0 C
int lastReported = -100;
unsigned long lastSampleAt = 0;
unsigned long lastTempAt = 0;

void setRgb(uint8_t r, uint8_t g, uint8_t b) {
  analogWrite(RGB_R, r);
  analogWrite(RGB_G, g);
  analogWrite(RGB_B, b);
}
void colorWheel(int raw) {                // 0..1023 -> R->G->B->R hue wheel
  int pos = map(raw, 0, 1023, 0, 767);
  if (pos < 256)      setRgb(255 - pos, pos, 0);
  else if (pos < 512) { pos -= 256; setRgb(0, 255 - pos, pos); }
  else                { pos -= 512; setRgb(pos, 0, 255 - pos); }
}
int thermistorTenthsC(int raw) {           // kit Project 10 Steinhart-Hart
  if (raw <= 0 || raw >= 1023) return -999;
  double tempK = log(10000.0 * ((1024.0 / raw - 1)));
  tempK = 1 / (0.001129148 + (0.000234125 + (0.0000000876741 * tempK * tempK)) * tempK);
  return (int)((tempK - 273.15) * 10.0);
}

// ---- Handlers ----
void onValueChanged(int raw) {
  emitEventV("VALUE_CHANGED", ANALOG_PIN, SENSOR_NAMES[sensor], raw);
  if (sensor == SENSOR_POT) colorWheel(raw);
  else if (sensor == SENSOR_LDR) setRgb((uint8_t)map(raw, 0, 1023, 0, 255), 0, 0);   // Project 9 mapping
}
void onTemperature(int t10) {
  emitEventV("TEMP_READING", ANALOG_PIN, tempState == TEMP_HOT ? "HOT" : "OK", t10);
  if (tempState == TEMP_OK && t10 >= tempLimitT10) {
    tempState = TEMP_HOT;
    setRgb(255, 0, 0);
    emitEventV("TEMP_THRESHOLD_EXCEEDED", ANALOG_PIN, "HOT", t10);
  } else if (tempState == TEMP_HOT && t10 <= tempLimitT10 - TEMP_HYSTERESIS_T10) {
    tempState = TEMP_OK;
    setRgb(0, 0, 255);
    emitEventV("TEMP_NORMAL", ANALOG_PIN, "OK", t10);
  }
}
void selectSensor(Sensor s) {
  sensor = s;
  lastReported = -100;                    // force a fresh VALUE_CHANGED
  tempState = TEMP_OK;
  setRgb(0, 0, s == SENSOR_THERM ? 255 : 0);
  emitEvent("ACK", ANALOG_PIN, SENSOR_NAMES[s]);
}
void onCommand() {
  char cmd[16], value[16];
  if (!readCommand(cmd, sizeof(cmd), value, sizeof(value))) return;
  if (strcmp(cmd, "P") == 0 || (strcmp(cmd, "SET_SENSOR") == 0 && strcmp(value, "POT") == 0)) selectSensor(SENSOR_POT);
  else if (strcmp(cmd, "L") == 0 || (strcmp(cmd, "SET_SENSOR") == 0 && strcmp(value, "LDR") == 0)) selectSensor(SENSOR_LDR);
  else if (strcmp(cmd, "T") == 0 || (strcmp(cmd, "SET_SENSOR") == 0 && strcmp(value, "THERM") == 0)) selectSensor(SENSOR_THERM);
  else if (strcmp(cmd, "SET_LIMIT") == 0 && value[0] != '\0') {
    tempLimitT10 = atoi(value);
    emitEventV("ACK", ANALOG_PIN, "SET_LIMIT", tempLimitT10);
  } else emitEvent("ERROR", -1, "UNKNOWN_CMD");
}

void setup() {
  pinMode(RGB_R, OUTPUT);
  pinMode(RGB_G, OUTPUT);
  pinMode(RGB_B, OUTPUT);
  Serial.begin(BAUD);
  emitEvent("BOOT", -1, "LAB3A_ANALOG_EVENTS");
}

void loop() {
  unsigned long now = millis();
  if (pollSerialLine()) onCommand();

  if (now - lastSampleAt >= SAMPLE_MS) {     // 50 Hz sampler task
    lastSampleAt = now;
    int raw = analogRead(ANALOG_PIN);
    if (sensor != SENSOR_THERM && abs(raw - lastReported) >= DELTA_COUNTS) {
      lastReported = raw;
      onValueChanged(raw);
    }
    if (sensor == SENSOR_THERM && now - lastTempAt >= TEMP_PERIOD_MS) {
      lastTempAt = now;
      onTemperature(thermistorTenthsC(raw));
    }
  }
}
