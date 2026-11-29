/*
 * Lab 1B - Event-Driven Traffic Light FSM (refactor of Kit Project 3)
 * Wiring (kit default): Red LED D10, Yellow LED D7, Green LED D4 (each via 220R to GND)
 *                       Pedestrian push button D2 (INT0, CHANGE) -> 5V, 10k pull-down D2 -> GND (press = HIGH)
 * FSM:  GREEN (5 s) -> GREEN_BLINK (3 blinks, 500 ms) -> YELLOW (3 s) -> RED (5 s) -> GREEN
 *       PED_REQUEST during GREEN shortens it (min 1 s of green), served when RED begins.
 *       {"cmd":"SET_MODE","value":"NIGHT"} -> NIGHT_FLASH (yellow 500 ms flash); "AUTO" -> RED
 * Events: BOOT, STATE_CHANGED{from,state}, PED_REQUEST, PED_SERVED, MODE_CHANGED, ERROR
 */
#include <Arduino.h>

#define BAUD 115200UL
const uint8_t RED_PIN = 10, YELLOW_PIN = 7, GREEN_PIN = 4, PED_BTN_PIN = 2;
const unsigned long GREEN_MS = 5000, BLINK_HALF_MS = 500, YELLOW_MS = 3000, RED_MS = 5000;
const unsigned long MIN_GREEN_MS = 1000, DEBOUNCE_MS = 50, RX_IDLE_MS = 30;

// ---------------- SRAM-safe JSON event bus ----------------
static char txBuf[128];         // longest frame ~105 chars; 128 B leaves headroom
static char rxBuf[64];
static uint8_t rxLen = 0;
static unsigned long lastRxAt = 0;
void emitEvent(const char *name, int pin, const char *state) {
  snprintf_P(txBuf, sizeof(txBuf), PSTR("{\"event\":\"%s\",\"pin\":%d,\"state\":\"%s\",\"ms\":%lu}"),
             name, pin, state, millis());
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
  if (rxLen > 0 && millis() - lastRxAt >= RX_IDLE_MS) { rxBuf[rxLen] = '\0'; rxLen = 0; return true; }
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
// ----------------------------------------------------------

enum State : uint8_t { GREEN, GREEN_BLINK, YELLOW, RED, NIGHT_FLASH };
const char *const STATE_NAMES[] = { "GREEN", "GREEN_BLINK", "YELLOW", "RED", "NIGHT_FLASH" };

State state = RED;
unsigned long stateEnteredAt = 0;
unsigned long lastToggleAt = 0;
uint8_t toggles = 0;
bool pedPending = false;

volatile bool pedFlag = false;          // written in ISR -> must be volatile
volatile unsigned long pedEdgeAt = 0;
bool pedSettling = false;
int pedStable = LOW;

void onPedButtonISR() {                 // ISR: 2 lines, no Serial, no delay
  pedFlag = true;
  pedEdgeAt = millis();
}

void writeLights(bool r, bool y, bool g) {
  digitalWrite(RED_PIN, r ? HIGH : LOW);
  digitalWrite(YELLOW_PIN, y ? HIGH : LOW);
  digitalWrite(GREEN_PIN, g ? HIGH : LOW);
}

void enterState(State next) {
  State prev = state;
  state = next;
  stateEnteredAt = millis();
  lastToggleAt = stateEnteredAt;
  toggles = 0;
  switch (next) {
    case GREEN:       writeLights(false, false, true);  break;
    case GREEN_BLINK: writeLights(false, false, false); break;   // kit: green off, then 3 blinks
    case YELLOW:      writeLights(false, true, false);  break;
    case RED:         writeLights(true, false, false);  break;
    case NIGHT_FLASH: writeLights(false, true, false);  break;
  }
  emitTransition(STATE_NAMES[prev], STATE_NAMES[next]);
  if (next == RED && pedPending) {
    pedPending = false;
    emitEvent("PED_SERVED", PED_BTN_PIN, "RED");
  }
}

void onPedestrianRequest() {
  if (state == NIGHT_FLASH) { emitEvent("PED_REQUEST", PED_BTN_PIN, "IGNORED_NIGHT"); return; }
  pedPending = true;
  emitEvent("PED_REQUEST", PED_BTN_PIN, STATE_NAMES[state]);
}

void onCommand(const char *line) {
  char cmd[16], value[16];
  if (line[0] != '{') {
    if (line[0] == 'N') enterState(NIGHT_FLASH);
    else if (line[0] == 'R') enterState(RED);
    else emitEvent("ERROR", -1, "UNKNOWN_CHAR");
    return;
  }
  if (!jsonGet(line, "cmd", cmd, sizeof(cmd))) { emitEvent("ERROR", -1, "BAD_JSON"); return; }
  if (strcmp(cmd, "SET_MODE") == 0 && jsonGet(line, "value", value, sizeof(value))) {
    emitEvent("MODE_CHANGED", -1, value);
    enterState(strcmp(value, "NIGHT") == 0 ? NIGHT_FLASH : RED);
  } else if (strcmp(cmd, "PED") == 0) {
    onPedestrianRequest();             // software pedestrian button (same handler)
  } else {
    emitEvent("ERROR", -1, "UNKNOWN_CMD");
  }
}

void setup() {
  pinMode(RED_PIN, OUTPUT);
  pinMode(YELLOW_PIN, OUTPUT);
  pinMode(GREEN_PIN, OUTPUT);
  pinMode(PED_BTN_PIN, INPUT);         // external 10k pull-down from the kit
  Serial.begin(BAUD);
  emitEvent("BOOT", -1, "LAB1B_TRAFFIC_FSM");
  attachInterrupt(digitalPinToInterrupt(PED_BTN_PIN), onPedButtonISR, CHANGE);
  enterState(GREEN);
}

void loop() {
  unsigned long now = millis();

  // 1) Hardware event: pedestrian button (INT0, CHANGE) with 50 ms "settle" debounce.
  //    Press AND release both bounce; we act on the level once the pin has been quiet 50 ms.
  if (pedFlag) { noInterrupts(); pedFlag = false; interrupts(); pedSettling = true; }
  if (pedSettling) {
    noInterrupts();                     // atomic copy of a 4-byte volatile
    unsigned long at = pedEdgeAt;
    interrupts();
    if (now - at >= DEBOUNCE_MS) {
      pedSettling = false;
      int level = digitalRead(PED_BTN_PIN);
      if (level != pedStable) {
        pedStable = level;
        if (level == HIGH) onPedestrianRequest();   // press edge only
      }
    }
  }
  // 2) Serial command events
  if (pollSerialLine()) onCommand(rxBuf);

  // 3) Timer events drive the FSM
  unsigned long inState = now - stateEnteredAt;
  switch (state) {
    case GREEN:
      if (inState >= GREEN_MS || (pedPending && inState >= MIN_GREEN_MS)) enterState(GREEN_BLINK);
      break;
    case GREEN_BLINK:
      if (now - lastToggleAt >= BLINK_HALF_MS) {
        lastToggleAt = now;
        toggles++;
        digitalWrite(GREEN_PIN, (toggles % 2 == 1) ? HIGH : LOW);
        if (toggles >= 6) enterState(YELLOW);     // on,off x3 = 3 s
      }
      break;
    case YELLOW:
      if (inState >= YELLOW_MS) enterState(RED);
      break;
    case RED:
      if (inState >= RED_MS) enterState(GREEN);
      break;
    case NIGHT_FLASH:
      if (now - lastToggleAt >= BLINK_HALF_MS) {
        lastToggleAt = now;
        toggles++;
        digitalWrite(YELLOW_PIN, (toggles % 2 == 0) ? HIGH : LOW);
      }
      break;
  }
}
