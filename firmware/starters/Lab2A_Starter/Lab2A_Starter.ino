/* Lab 2A STARTER - Interrupt edges. Button D2 (RISING), Tilt D3 (CHANGE), LED D11, Tilt LED D8. */
#include <Arduino.h>

#define BAUD 115200UL
const uint8_t BUTTON_PIN = 2, TILT_PIN = 3, LED_PIN = 11, TILT_LED_PIN = 8;
const unsigned long DEBOUNCE_MS = 50;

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

// YOUR TURN: every variable written inside an ISR must be declared volatile. Fix the two below.
bool buttonFlag = false;
unsigned long buttonEdgeAt = 0;
volatile bool tiltFlag = false;
volatile unsigned long tiltEdgeAt = 0;

unsigned long lastButtonAcceptedAt = 0;
bool ledOn = false;

void onButtonISR() { buttonFlag = true; buttonEdgeAt = millis(); }  // keep ISRs this short!
void onTiltISR()   { tiltFlag = true; tiltEdgeAt = millis(); }

void setup() {
  pinMode(BUTTON_PIN, INPUT); pinMode(TILT_PIN, INPUT);
  pinMode(LED_PIN, OUTPUT);   pinMode(TILT_LED_PIN, OUTPUT);
  Serial.begin(BAUD);
  emitEvent("BOOT", -1, "LAB2A_STARTER");
  // CHANGE: buttons bounce on press AND release; settle-debounce the level in loop()
  attachInterrupt(digitalPinToInterrupt(BUTTON_PIN), onButtonISR, CHANGE);
  attachInterrupt(digitalPinToInterrupt(TILT_PIN), onTiltISR, CHANGE);
}

void loop() {
  if (buttonFlag) {
    buttonFlag = false;
    // YOUR TURN: wait until DEBOUNCE_MS after the last edge, read the level; on LOW->HIGH toggle LED_PIN,
    //            emitEvent("INPUT_EDGE", BUTTON_PIN, "RISING") and emitEvent("LED_TOGGLED", LED_PIN, ...)
  }
  if (tiltFlag) {
    tiltFlag = false;
    // YOUR TURN: wait for 50 ms of silence, read TILT_PIN, mirror it on TILT_LED_PIN, emit INPUT_EDGE
  }
}
