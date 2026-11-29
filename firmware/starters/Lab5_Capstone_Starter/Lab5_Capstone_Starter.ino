/* Lab 5 CAPSTONE STARTER - >= 2 kit inputs, >= 2 kit outputs, enum State FSM, zero delay(), JSON telemetry. */
#include <Arduino.h>

#define BAUD 115200UL
// Suggested pins (no conflicts): DHT11 D7, Soil A0, IR D2 (INT0), Button D3 (INT1),
// Green D4, Yellow D6, Red D10, Active buzzer D12
const unsigned long SNAPSHOT_MS = 2000;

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

enum State : uint8_t { BOOT, MONITORING, WARNING, ALARM, MUTED };
const char *const STATE_NAMES[] = { "BOOT", "MONITORING", "WARNING", "ALARM", "MUTED" };
State state = BOOT;
unsigned long stateEnteredAt = 0, lastSnapshotAt = 0;

void enterState(State next) {
  if (next == state) return;
  State prev = state;
  state = next;
  stateEnteredAt = millis();
  emitTransition(STATE_NAMES[prev], STATE_NAMES[next]);
}

void setup() {
  Serial.begin(BAUD);
  emitEvent("BOOT", -1, "LAB5_STARTER");
  // YOUR TURN: pinMode() + attachInterrupt() for your chosen kit inputs
}

void loop() {
  unsigned long now = millis();
  if (state == BOOT && now - stateEnteredAt >= 2000) enterState(MONITORING);
  if (now - lastSnapshotAt >= SNAPSHOT_MS) {
    lastSnapshotAt = now;
    // YOUR TURN: read sensors, emit SENSOR_SNAPSHOT, and drive FSM transitions from the readings
  }
  // YOUR TURN: consume ISR flags, handle serial commands, run output patterns from timers
}
