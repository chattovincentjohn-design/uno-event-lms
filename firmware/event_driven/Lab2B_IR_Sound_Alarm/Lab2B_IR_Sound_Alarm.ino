/*
 * Lab 2B - Asynchronous IR Obstacle + Sound Trigger Alarm (refactor of Kit Projects 14 & 15)
 * Wiring: IR obstacle module OUT -> D2 (INT0, active-LOW => FALLING edge), VCC 5V, GND
 *         Sound sensor module DO -> D3 (INT1, RISING edge), AO unused here
 *         Active buzzer (+) -> D12   (IR alarm, 3 s, retriggerable)
 *         Passive buzzer (+) -> D8   (sound chirp via tone(): Timer2, non-blocking)
 *         LED_BUILTIN D13 shows "sound heard" for 3 s (Project 14 behaviour without delay(3000))
 * NOTE: tone() uses Timer2, which disables PWM on D3 & D11 while sounding. D3 is used here only as a
 *       digital interrupt input, so that is fine.
 * FSM: IDLE <-> ALARM_ON ; any -> MUTED via 'M' / {"cmd":"MUTE"} ; MUTED -> IDLE via 'U' / UNMUTE
 * Events: BOOT, OBSTACLE_DETECTED, SOUND_TRIGGERED, STATE_CHANGED, ALARM_OFF, ACK, ERROR
 */
#include <Arduino.h>

#define BAUD 115200UL
const uint8_t IR_PIN = 2, SOUND_PIN = 3, ACTIVE_BUZZER_PIN = 12, PASSIVE_BUZZER_PIN = 8, SOUND_LED_PIN = 13;
const unsigned long ALARM_MS = 3000, SOUND_LED_MS = 3000, DEBOUNCE_MS = 50;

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

enum State : uint8_t { IDLE, ALARM_ON, MUTED };
const char *const STATE_NAMES[] = { "IDLE", "ALARM_ON", "MUTED" };
State state = IDLE;

volatile bool irFlag = false;
volatile bool soundFlag = false;
volatile unsigned long irEdgeAt = 0;
volatile unsigned long soundEdgeAt = 0;
volatile uint8_t soundRawEdges = 0;

unsigned long lastIrAcceptedAt = 0;
unsigned long lastSoundAcceptedAt = 0;
unsigned long alarmStartedAt = 0;
unsigned long soundLedStartedAt = 0;
bool soundLedOn = false;

void onIrISR()    { irFlag = true;    irEdgeAt = millis(); }
void onSoundISR() { soundFlag = true; soundEdgeAt = millis(); soundRawEdges++; }

void enterState(State next) {
  if (next == state) return;
  State prev = state;
  state = next;
  digitalWrite(ACTIVE_BUZZER_PIN, next == ALARM_ON ? HIGH : LOW);
  if (next == MUTED) noTone(PASSIVE_BUZZER_PIN);
  emitTransition(STATE_NAMES[prev], STATE_NAMES[next]);
}

void onObstacle() {
  emitEvent("OBSTACLE_DETECTED", IR_PIN, STATE_NAMES[state]);
  if (state == MUTED) return;
  alarmStartedAt = millis();            // retrigger extends the alarm window
  enterState(ALARM_ON);
}

void onSound(uint8_t raw) {
  emitEventV("SOUND_TRIGGERED", SOUND_PIN, STATE_NAMES[state], raw);
  soundLedOn = true;
  soundLedStartedAt = millis();
  digitalWrite(SOUND_LED_PIN, HIGH);
  if (state != MUTED) tone(PASSIVE_BUZZER_PIN, 2000, 150);   // returns immediately
}

void onCommand() {
  char cmd[16], value[16];
  if (!readCommand(cmd, sizeof(cmd), value, sizeof(value))) return;
  if (cmd[0] == 'M' && (cmd[1] == '\0' || strcmp(cmd, "MUTE") == 0)) {
    enterState(MUTED);
    emitEvent("ACK", -1, "MUTE");
  } else if (cmd[0] == 'U' && (cmd[1] == '\0' || strcmp(cmd, "UNMUTE") == 0)) {
    enterState(IDLE);
    emitEvent("ACK", -1, "UNMUTE");
  } else {
    emitEvent("ERROR", -1, "UNKNOWN_CMD");
  }
}

void setup() {
  pinMode(IR_PIN, INPUT);
  pinMode(SOUND_PIN, INPUT);
  pinMode(ACTIVE_BUZZER_PIN, OUTPUT);
  pinMode(PASSIVE_BUZZER_PIN, OUTPUT);
  pinMode(SOUND_LED_PIN, OUTPUT);
  Serial.begin(BAUD);
  emitEvent("BOOT", -1, "LAB2B_IR_SOUND_ALARM");
  attachInterrupt(digitalPinToInterrupt(IR_PIN), onIrISR, FALLING);      // active-LOW module
  attachInterrupt(digitalPinToInterrupt(SOUND_PIN), onSoundISR, RISING);
}

void loop() {
  unsigned long now = millis();

  if (irFlag) {
    noInterrupts(); unsigned long at = irEdgeAt; irFlag = false; interrupts();
    if (at - lastIrAcceptedAt >= DEBOUNCE_MS) { lastIrAcceptedAt = at; onObstacle(); }
  }
  if (soundFlag) {
    noInterrupts();
    unsigned long at = soundEdgeAt;
    uint8_t raw = soundRawEdges;
    soundRawEdges = 0;
    soundFlag = false;
    interrupts();
    if (at - lastSoundAcceptedAt >= DEBOUNCE_MS) { lastSoundAcceptedAt = at; onSound(raw); }
  }
  if (pollSerialLine()) onCommand();

  // Timer events
  if (state == ALARM_ON && now - alarmStartedAt >= ALARM_MS) {
    emitEvent("ALARM_OFF", ACTIVE_BUZZER_PIN, "TIMEOUT");
    enterState(IDLE);
  }
  if (soundLedOn && now - soundLedStartedAt >= SOUND_LED_MS) {
    soundLedOn = false;
    digitalWrite(SOUND_LED_PIN, LOW);
  }
}
