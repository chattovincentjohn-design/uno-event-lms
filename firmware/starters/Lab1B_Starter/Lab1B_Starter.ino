/* Lab 1B STARTER - Traffic Light FSM. Pins: Red D10, Yellow D7, Green D4, Ped button D2 (INT0). */
#include <Arduino.h>

#define BAUD 115200UL
const uint8_t RED_PIN = 10, YELLOW_PIN = 7, GREEN_PIN = 4, PED_BTN_PIN = 2;
const unsigned long GREEN_MS = 5000, BLINK_HALF_MS = 500, YELLOW_MS = 3000, RED_MS = 5000, DEBOUNCE_MS = 50;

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

enum State : uint8_t { GREEN, GREEN_BLINK, YELLOW, RED };
const char *const STATE_NAMES[] = { "GREEN", "GREEN_BLINK", "YELLOW", "RED" };
State state = RED;
unsigned long stateEnteredAt = 0;
unsigned long lastToggleAt = 0;
uint8_t toggles = 0;
bool pedPending = false;

volatile bool pedFlag = false;
volatile unsigned long pedEdgeAt = 0;
void onPedButtonISR() { pedFlag = true; pedEdgeAt = millis(); }

void enterState(State next) {
  State prev = state;
  state = next;
  stateEnteredAt = millis();
  lastToggleAt = stateEnteredAt;
  toggles = 0;
  // YOUR TURN: write the three LEDs for the new state
  emitTransition(STATE_NAMES[prev], STATE_NAMES[next]);
}

void setup() {
  pinMode(RED_PIN, OUTPUT); pinMode(YELLOW_PIN, OUTPUT); pinMode(GREEN_PIN, OUTPUT);
  pinMode(PED_BTN_PIN, INPUT);
  Serial.begin(BAUD);
  emitEvent("BOOT", -1, "LAB1B_STARTER");
  // CHANGE: buttons bounce on press AND release; settle-debounce the level in loop()
  attachInterrupt(digitalPinToInterrupt(PED_BTN_PIN), onPedButtonISR, CHANGE);
  enterState(GREEN);
}

void loop() {
  unsigned long now = millis();
  // YOUR TURN: consume pedFlag (copy pedEdgeAt with interrupts off); once 50 ms have passed since the
  //            last edge, digitalRead() the pin. On a LOW->HIGH change set pedPending and
  //            emitEvent("PED_REQUEST", PED_BTN_PIN, STATE_NAMES[state]).
  switch (state) {
    case GREEN:       if (now - stateEnteredAt >= GREEN_MS) enterState(GREEN_BLINK); break;
    case GREEN_BLINK: /* YOUR TURN: 6 toggles every BLINK_HALF_MS, then YELLOW */ break;
    case YELLOW:      /* YOUR TURN */ break;
    case RED:         /* YOUR TURN */ break;
  }
}
