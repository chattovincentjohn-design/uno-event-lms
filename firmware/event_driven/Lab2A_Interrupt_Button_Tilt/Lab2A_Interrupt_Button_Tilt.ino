/*
 * Lab 2A - Interrupt-Driven Button & Tilt Edge Events (refactor of Kit Projects 4 & 11)
 * Wiring: Push button D2 (INT0, CHANGE) -> 5V, 10k pull-down D2 -> GND (press = HIGH)
 *         Ball tilt switch D3 (INT1) -> 5V, 10k pull-down D3 -> GND (moved from A5 for INT1)
 *         Red LED + 220R on D11 (button toggles it)   Green LED + 220R on D8 (mirrors tilt, Project 11)
 * Debounce strategy ("settle"): both pins use CHANGE interrupts. The ISR only timestamps the edge;
 * loop() reads the level once the pin has been quiet for 50 ms. This rejects bounce on press AND
 * on release (a RISING-only lockout lets release-bounce through as a phantom press).
 * (Lab 2B shows the other strategy, "lockout", for sensor pulses that never settle.)
 * Events: BOOT, INPUT_EDGE{pin,state=RISING|FALLING,value=raw ISR edges}, LED_TOGGLED, DEBOUNCE_FILTERED
 */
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

// ISR-shared variables: volatile, written only by ISRs, consumed in loop()
volatile bool buttonFlag = false;
volatile unsigned long buttonEdgeAt = 0;
volatile uint8_t buttonRawEdges = 0;
volatile bool tiltFlag = false;
volatile unsigned long tiltEdgeAt = 0;
volatile uint8_t tiltRawEdges = 0;

bool ledOn = false;
bool buttonPending = false;
int buttonStableLevel = LOW;
bool tiltPending = false;
int tiltStableLevel = LOW;

void onButtonISR() { buttonFlag = true; buttonEdgeAt = millis(); buttonRawEdges++; }
void onTiltISR()   { tiltFlag = true;   tiltEdgeAt = millis();   tiltRawEdges++;   }

// ---- Handlers ----
void onButtonPressed(uint8_t rawEdges) {
  ledOn = !ledOn;
  digitalWrite(LED_PIN, ledOn ? HIGH : LOW);
  emitEventV("INPUT_EDGE", BUTTON_PIN, "RISING", rawEdges);
  emitEvent("LED_TOGGLED", LED_PIN, ledOn ? "ON" : "OFF");
}
void onTiltChanged(int level, uint8_t rawEdges) {
  digitalWrite(TILT_LED_PIN, level);
  emitEventV("INPUT_EDGE", TILT_PIN, level == HIGH ? "RISING" : "FALLING", rawEdges);
}

void setup() {
  pinMode(BUTTON_PIN, INPUT);
  pinMode(TILT_PIN, INPUT);
  pinMode(LED_PIN, OUTPUT);
  pinMode(TILT_LED_PIN, OUTPUT);
  Serial.begin(BAUD);
  tiltStableLevel = digitalRead(TILT_PIN);
  digitalWrite(TILT_LED_PIN, tiltStableLevel);
  emitEvent("BOOT", -1, "LAB2A_INTERRUPT_EDGES");
  attachInterrupt(digitalPinToInterrupt(BUTTON_PIN), onButtonISR, CHANGE);
  attachInterrupt(digitalPinToInterrupt(TILT_PIN), onTiltISR, CHANGE);
}

void loop() {
  unsigned long now = millis();

  // Button: settle debounce, act on presses (LOW -> HIGH) only
  if (buttonFlag) { noInterrupts(); buttonFlag = false; interrupts(); buttonPending = true; }
  if (buttonPending) {
    noInterrupts();
    unsigned long at = buttonEdgeAt;
    interrupts();
    if (now - at >= DEBOUNCE_MS) {
      buttonPending = false;
      noInterrupts();
      uint8_t raw = buttonRawEdges;
      buttonRawEdges = 0;
      interrupts();
      int level = digitalRead(BUTTON_PIN);
      if (level != buttonStableLevel) {
        buttonStableLevel = level;
        if (level == HIGH) onButtonPressed(raw);
      } else if (raw > 0) {
        emitEventV("DEBOUNCE_FILTERED", BUTTON_PIN, "GLITCH", raw);
      }
    }
  }

  // Tilt: settle debounce (act only after 50 ms of silence)
  if (tiltFlag) { noInterrupts(); tiltFlag = false; interrupts(); tiltPending = true; }
  if (tiltPending) {
    noInterrupts();
    unsigned long at = tiltEdgeAt;
    interrupts();
    if (now - at >= DEBOUNCE_MS) {
      tiltPending = false;
      noInterrupts();
      uint8_t raw = tiltRawEdges;
      tiltRawEdges = 0;
      interrupts();
      int level = digitalRead(TILT_PIN);
      if (level != tiltStableLevel) {
        tiltStableLevel = level;
        onTiltChanged(level, raw);
      } else if (raw > 0) {
        emitEventV("DEBOUNCE_FILTERED", TILT_PIN, "GLITCH", raw);
      }
    }
  }

  // Serial: 'S' -> report status
  if (pollSerialLine()) {
    char cmd[16], value[16];
    if (readCommand(cmd, sizeof(cmd), value, sizeof(value))) {
      if (cmd[0] == 'S' || strcmp(cmd, "STATUS") == 0) {
        emitEvent("STATUS", LED_PIN, ledOn ? "ON" : "OFF");
        emitEvent("STATUS", TILT_PIN, tiltStableLevel == HIGH ? "HIGH" : "LOW");
      } else {
        emitEvent("ERROR", -1, "UNKNOWN_CMD");
      }
    }
  }
}
