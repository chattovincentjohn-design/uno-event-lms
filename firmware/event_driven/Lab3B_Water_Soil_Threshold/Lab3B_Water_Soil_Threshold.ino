/*
 * Lab 3B - Water Level & Soil Moisture Threshold Events (refactor of Kit Projects 13 & 16)
 * Wiring (one module on A0 at a time, as in the kit):
 *   Water level module: S -> A0, + -> 5V, - -> GND
 *   Soil moisture module: AO -> A0, VCC -> 5V, GND -> GND  (DO unused in this lab)
 *   Active buzzer (+) -> D12, (-) -> GND
 * Select the wired module: {"cmd":"SET_SENSOR","value":"WATER"|"SOIL"} (or 'W' / 'S')
 * Events:
 *   WATER_LEVEL_CHANGED  : |value - history| > 10 (exact kit Project 13 rule)
 *   SOIL_READING         : every 2 s
 *   SOIL_DRY_ALERT       : soil > 900 (kit threshold), cleared by SOIL_OK when soil < 850 (hysteresis)
 *   FLOOD_ALERT/WATER_OK : water >= 600, cleared below 550
 *   STATE_CHANGED        : NORMAL | ALERT | ALERT_MUTED
 * The buzzer pattern is a timer task, so 'M' / {"cmd":"MUTE"} is handled within microseconds.
 */
#include <Arduino.h>

#define BAUD 115200UL
const uint8_t ANALOG_PIN = A0, BUZZER_PIN = 12;
const unsigned long SAMPLE_MS = 50, SOIL_REPORT_MS = 2000;
const int WATER_DELTA = 10, SOIL_DRY = 900, SOIL_WET = 850, FLOOD_ON = 600, FLOOD_OFF = 550;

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

enum Sensor : uint8_t { SENSOR_WATER, SENSOR_SOIL };
enum State : uint8_t { NORMAL, ALERT, ALERT_MUTED };
const char *const STATE_NAMES[] = { "NORMAL", "ALERT", "ALERT_MUTED" };

Sensor sensor = SENSOR_WATER;
State state = NORMAL;
bool muted = false;
int history = 0;
unsigned long lastSampleAt = 0, lastSoilReportAt = 0, lastBeepToggleAt = 0;
unsigned long beepHalfMs = 500;
bool buzzerOn = false;

void setBuzzer(bool on) { buzzerOn = on; digitalWrite(BUZZER_PIN, on ? HIGH : LOW); }

void enterState(State next) {
  if (next == state) return;
  State prev = state;
  state = next;
  if (next != ALERT) setBuzzer(false);
  lastBeepToggleAt = millis();
  emitTransition(STATE_NAMES[prev], STATE_NAMES[next]);
}
void raiseAlert(unsigned long halfPeriod) { beepHalfMs = halfPeriod; enterState(muted ? ALERT_MUTED : ALERT); }
void clearAlert() { enterState(NORMAL); }

// ---- Handlers ----
void onWaterSample(int v) {
  if (abs(v - history) > WATER_DELTA) {
    history = v;
    emitEventV("WATER_LEVEL_CHANGED", ANALOG_PIN, state == NORMAL ? "NORMAL" : "ALERT", v);
  }
  if (state == NORMAL && v >= FLOOD_ON) { emitEventV("FLOOD_ALERT", ANALOG_PIN, "HIGH", v); raiseAlert(150); }
  else if (state != NORMAL && v < FLOOD_OFF) { emitEventV("WATER_OK", ANALOG_PIN, "LOW", v); clearAlert(); }
}
void onSoilSample(int v, unsigned long now) {
  if (now - lastSoilReportAt >= SOIL_REPORT_MS) {
    lastSoilReportAt = now;
    emitEventV("SOIL_READING", ANALOG_PIN, v > SOIL_DRY ? "DRY" : "WET", v);
  }
  if (state == NORMAL && v > SOIL_DRY) { emitEventV("SOIL_DRY_ALERT", ANALOG_PIN, "DRY", v); raiseAlert(500); }
  else if (state != NORMAL && v < SOIL_WET) { emitEventV("SOIL_OK", ANALOG_PIN, "WET", v); clearAlert(); }
}
void onCommand() {
  char cmd[16], value[16];
  if (!readCommand(cmd, sizeof(cmd), value, sizeof(value))) return;
  if (strcmp(cmd, "M") == 0 || strcmp(cmd, "MUTE") == 0) {
    muted = true;
    if (state == ALERT) enterState(ALERT_MUTED);
    emitEvent("ACK", BUZZER_PIN, "MUTE");
  } else if (strcmp(cmd, "U") == 0 || strcmp(cmd, "UNMUTE") == 0) {
    muted = false;
    if (state == ALERT_MUTED) enterState(ALERT);
    emitEvent("ACK", BUZZER_PIN, "UNMUTE");
  } else if (strcmp(cmd, "W") == 0 || (strcmp(cmd, "SET_SENSOR") == 0 && strcmp(value, "WATER") == 0)) {
    sensor = SENSOR_WATER; history = 0; clearAlert(); emitEvent("ACK", ANALOG_PIN, "WATER");
  } else if (strcmp(cmd, "S") == 0 || (strcmp(cmd, "SET_SENSOR") == 0 && strcmp(value, "SOIL") == 0)) {
    sensor = SENSOR_SOIL; lastSoilReportAt = 0; clearAlert(); emitEvent("ACK", ANALOG_PIN, "SOIL");
  } else {
    emitEvent("ERROR", -1, "UNKNOWN_CMD");
  }
}

void setup() {
  pinMode(BUZZER_PIN, OUTPUT);
  Serial.begin(BAUD);
  emitEvent("BOOT", -1, "LAB3B_WATER_SOIL_EVENTS");
}

void loop() {
  unsigned long now = millis();
  if (pollSerialLine()) onCommand();

  if (now - lastSampleAt >= SAMPLE_MS) {
    lastSampleAt = now;
    int v = analogRead(ANALOG_PIN);
    if (sensor == SENSOR_WATER) onWaterSample(v);
    else onSoilSample(v, now);
  }
  // Buzzer pattern task (replaces delay(500) on/off)
  if (state == ALERT && now - lastBeepToggleAt >= beepHalfMs) {
    lastBeepToggleAt = now;
    setBuzzer(!buzzerOn);
  }
}
