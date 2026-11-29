/*
 * Lab 1A - Serial Command Event Dispatcher (refactor of Kit Projects 1 & 2)
 * Board : Arduino Uno R3 (ATmega328P, CH340G USB-serial)
 * Wiring: LED_BUILTIN (D13) on-board; external red LED + 220R on D10 -> GND
 *
 * Events OUT (newline-delimited JSON):
 *   BOOT, LED_STATE, CMD_RECEIVED, HELLO, ACK, PONG, MODE_CHANGED, LOOP_STATS, ERROR
 * Commands IN:
 *   'A'                                -> HELLO + 500 ms non-blocking pulse on D13 (Project 1)
 *   {"cmd":"PING"}                     -> PONG
 *   {"cmd":"SET_BLINK","value":250}    -> heartbeat half-period on D10 (50..5000 ms)
 *   {"cmd":"SET_MODE","value":"AUTO"}  -> AUTO (heartbeat) | MANUAL (LED follows LED cmd)
 *   {"cmd":"LED","value":"ON"}         -> D10 ON/OFF while in MANUAL
 * Zero delay(): loop() runs ~100k times/s so no command byte waits more than a few us.
 */
#include <Arduino.h>

#define BAUD 115200UL            // must match the LMS baud selector (9600 also works)
const uint8_t HEART_PIN = 10;    // Project 2 LED
const uint8_t PULSE_PIN = LED_BUILTIN;  // Project 1 LED (D13)
const unsigned long PULSE_MS = 500;
const unsigned long STATS_MS = 5000;
const unsigned long RX_IDLE_MS = 30;    // "No line ending" support: flush partial line after 30 ms idle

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
// Non-blocking line reader. Returns true when rxBuf holds a complete command.
bool pollSerialLine() {
  while (Serial.available() > 0) {
    char c = (char)Serial.read();
    lastRxAt = millis();
    if (c == '\r') continue;
    if (c == '\n') {
      rxBuf[rxLen] = '\0';
      bool ready = rxLen > 0;
      rxLen = 0;
      if (ready) return true;
      continue;
    }
    if (rxLen < sizeof(rxBuf) - 1) rxBuf[rxLen++] = c;
    else rxLen = 0;                       // overflow -> drop the line
  }
  if (rxLen > 0 && millis() - lastRxAt >= RX_IDLE_MS) {  // single char without newline
    rxBuf[rxLen] = '\0';
    rxLen = 0;
    return true;
  }
  return false;
}
// Tiny flat-JSON field extractor: "key":"text" or "key":123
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
// -------------------------------------------------------------------------------

enum Mode : uint8_t { MODE_AUTO, MODE_MANUAL };
Mode mode = MODE_AUTO;
unsigned long blinkHalfMs = 1000;
unsigned long lastBlinkAt = 0;
bool heartOn = false;
bool pulseActive = false;
unsigned long pulseStartedAt = 0;
unsigned long lastStatsAt = 0;
unsigned long loopCount = 0;

void setHeart(bool on) {
  heartOn = on;
  digitalWrite(HEART_PIN, on ? HIGH : LOW);
  emitEvent("LED_STATE", HEART_PIN, on ? "ON" : "OFF");
}

// ---- Event handlers -----------------------------------------------------------
void onCharCommand(char c) {
  char s[2] = { c, '\0' };
  emitEvent("CMD_RECEIVED", -1, s);
  if (c == 'A') {
    pulseActive = true;
    pulseStartedAt = millis();
    digitalWrite(PULSE_PIN, HIGH);
    emitEvent("HELLO", PULSE_PIN, "Hello World!");
  } else {
    emitEvent("ERROR", -1, "UNKNOWN_CHAR");
  }
}

void onJsonCommand(const char *line) {
  char cmd[16];
  char value[16];
  if (!jsonGet(line, "cmd", cmd, sizeof(cmd))) { emitEvent("ERROR", -1, "BAD_JSON"); return; }
  emitEvent("CMD_RECEIVED", -1, cmd);
  bool hasValue = jsonGet(line, "value", value, sizeof(value));

  if (strcmp(cmd, "PING") == 0) {
    emitEvent("PONG", -1, mode == MODE_AUTO ? "AUTO" : "MANUAL");
  } else if (strcmp(cmd, "SET_BLINK") == 0 && hasValue) {
    long v = atol(value);
    if (v < 50 || v > 5000) { emitEvent("ERROR", -1, "RANGE"); return; }
    blinkHalfMs = (unsigned long)v;
    emitEventV("ACK", HEART_PIN, "SET_BLINK", v);
  } else if (strcmp(cmd, "SET_MODE") == 0 && hasValue) {
    mode = (strcmp(value, "MANUAL") == 0) ? MODE_MANUAL : MODE_AUTO;
    emitEvent("MODE_CHANGED", -1, mode == MODE_AUTO ? "AUTO" : "MANUAL");
  } else if (strcmp(cmd, "LED") == 0 && hasValue) {
    if (mode != MODE_MANUAL) { emitEvent("ERROR", HEART_PIN, "NOT_MANUAL"); return; }
    setHeart(strcmp(value, "ON") == 0);
    emitEvent("ACK", HEART_PIN, "LED");
  } else {
    emitEvent("ERROR", -1, "UNKNOWN_CMD");
  }
}

void setup() {
  pinMode(HEART_PIN, OUTPUT);
  pinMode(PULSE_PIN, OUTPUT);
  Serial.begin(BAUD);
  emitEvent("BOOT", -1, "LAB1A_SERIAL_DISPATCHER");
}

void loop() {
  unsigned long now = millis();
  loopCount++;

  // Event source 1: serial bytes (dispatched as soon as a line completes)
  if (pollSerialLine()) {
    if (rxBuf[0] == '{') onJsonCommand(rxBuf);
    else onCharCommand(rxBuf[0]);
  }
  // Event source 2: heartbeat timer (replaces Project 2's delay(1000))
  if (mode == MODE_AUTO && now - lastBlinkAt >= blinkHalfMs) {
    lastBlinkAt = now;
    setHeart(!heartOn);
  }
  // Event source 3: one-shot pulse timer (replaces Project 1's delay(500)s)
  if (pulseActive && now - pulseStartedAt >= PULSE_MS) {
    pulseActive = false;
    digitalWrite(PULSE_PIN, LOW);
    emitEvent("LED_STATE", PULSE_PIN, "OFF");
  }
  // Event source 4: loop-rate telemetry, proves loop() is never starved
  if (now - lastStatsAt >= STATS_MS) {
    lastStatsAt = now;
    emitEventV("LOOP_STATS", -1, "LOOPS_PER_SEC", (long)(loopCount / (STATS_MS / 1000UL)));
    loopCount = 0;
  }
}
