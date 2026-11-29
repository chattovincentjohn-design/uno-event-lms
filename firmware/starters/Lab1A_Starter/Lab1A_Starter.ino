/* Lab 1A STARTER - Serial Command Event Dispatcher. Rules: no delay(), no String, emit JSON events. */
#include <Arduino.h>

#define BAUD 115200UL
const uint8_t HEART_PIN = 10;           // Project 2 LED
const uint8_t PULSE_PIN = LED_BUILTIN;  // Project 1 LED
const unsigned long PULSE_MS = 500;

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

unsigned long blinkHalfMs = 1000;
unsigned long lastBlinkAt = 0;
bool heartOn = false;
bool pulseActive = false;
unsigned long pulseStartedAt = 0;

void onCharCommand(char c) {
  // YOUR TURN: on 'A' start a 500 ms pulse on PULSE_PIN (record pulseStartedAt, NO delay)
  //            and emitEvent("HELLO", PULSE_PIN, "Hello World!").
  emitEvent("CMD_RECEIVED", -1, c == 'A' ? "A" : "?");
}

void onJsonCommand(const char *line) {
  char cmd[16], value[16];
  if (!jsonGet(line, "cmd", cmd, sizeof(cmd))) { emitEvent("ERROR", -1, "BAD_JSON"); return; }
  emitEvent("CMD_RECEIVED", -1, cmd);
  // YOUR TURN: handle PING -> PONG, SET_BLINK (value 50..5000) -> ACK, unknown -> ERROR
  (void)value;
}

void setup() {
  pinMode(HEART_PIN, OUTPUT);
  pinMode(PULSE_PIN, OUTPUT);
  Serial.begin(BAUD);
  emitEvent("BOOT", -1, "LAB1A_STARTER");
}

void loop() {
  unsigned long now = millis();
  if (pollSerialLine()) {
    if (rxBuf[0] == '{') onJsonCommand(rxBuf); else onCharCommand(rxBuf[0]);
  }
  // YOUR TURN: heartbeat task -> if (now - lastBlinkAt >= blinkHalfMs) toggle HEART_PIN + emit LED_STATE
  // YOUR TURN: pulse task     -> if (pulseActive && now - pulseStartedAt >= PULSE_MS) end the pulse
  (void)now;
}
