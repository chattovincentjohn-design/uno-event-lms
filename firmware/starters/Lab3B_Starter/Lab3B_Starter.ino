/* Lab 3B STARTER - Water level (delta > 10) and soil (> 900 dry) on A0, active buzzer D12. */
#include <Arduino.h>

#define BAUD 115200UL
const uint8_t ANALOG_PIN = A0, BUZZER_PIN = 12;
const unsigned long SAMPLE_MS = 50;
const int WATER_DELTA = 10, SOIL_DRY = 900, SOIL_WET = 850;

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

enum State : uint8_t { NORMAL, ALERT, ALERT_MUTED };
const char *const STATE_NAMES[] = { "NORMAL", "ALERT", "ALERT_MUTED" };
State state = NORMAL;
int history = 0;
unsigned long lastSampleAt = 0;

void enterState(State next) {
  if (next == state) return;
  State prev = state;
  state = next;
  if (next != ALERT) digitalWrite(BUZZER_PIN, LOW);
  emitTransition(STATE_NAMES[prev], STATE_NAMES[next]);
}

void setup() {
  pinMode(BUZZER_PIN, OUTPUT);
  Serial.begin(BAUD);
  emitEvent("BOOT", -1, "LAB3B_STARTER");
}

void loop() {
  unsigned long now = millis();
  if (now - lastSampleAt >= SAMPLE_MS) {
    lastSampleAt = now;
    int v = analogRead(ANALOG_PIN);
    if (abs(v - history) > WATER_DELTA) {
      history = v;
      emitEventV("WATER_LEVEL_CHANGED", ANALOG_PIN, STATE_NAMES[state], v);
    }
    // YOUR TURN: SOIL mode -> SOIL_DRY_ALERT at > 900, SOIL_OK below 850 (hysteresis band)
  }
  // YOUR TURN: buzzer pattern task (500 ms on/off) while state == ALERT  - no delay(500)!
  // YOUR TURN: 'M' / {"cmd":"MUTE"} -> ALERT_MUTED, 'U' -> ALERT
}
