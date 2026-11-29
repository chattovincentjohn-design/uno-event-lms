/* Lab 2B STARTER - IR obstacle D2 (FALLING, active-LOW) + Sound DO D3 (RISING). Buzzers D12 active / D8 passive. */
#include <Arduino.h>

#define BAUD 115200UL
const uint8_t IR_PIN = 2, SOUND_PIN = 3, ACTIVE_BUZZER_PIN = 12, PASSIVE_BUZZER_PIN = 8;
const unsigned long ALARM_MS = 3000, DEBOUNCE_MS = 50;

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
unsigned long alarmStartedAt = 0;

volatile bool irFlag = false, soundFlag = false;
void onIrISR()    { irFlag = true; }
void onSoundISR() { soundFlag = true; }

void enterState(State next) {
  if (next == state) return;
  State prev = state;
  state = next;
  digitalWrite(ACTIVE_BUZZER_PIN, next == ALARM_ON ? HIGH : LOW);
  emitTransition(STATE_NAMES[prev], STATE_NAMES[next]);
}

void setup() {
  pinMode(IR_PIN, INPUT); pinMode(SOUND_PIN, INPUT);
  pinMode(ACTIVE_BUZZER_PIN, OUTPUT); pinMode(PASSIVE_BUZZER_PIN, OUTPUT);
  Serial.begin(BAUD);
  emitEvent("BOOT", -1, "LAB2B_STARTER");
  attachInterrupt(digitalPinToInterrupt(IR_PIN), onIrISR, FALLING);
  attachInterrupt(digitalPinToInterrupt(SOUND_PIN), onSoundISR, RISING);
}

void loop() {
  unsigned long now = millis();
  if (irFlag) {
    irFlag = false;
    emitEvent("OBSTACLE_DETECTED", IR_PIN, STATE_NAMES[state]);
    // YOUR TURN: if not MUTED -> alarmStartedAt = now; enterState(ALARM_ON);   (NOT delay(3000)!)
  }
  if (soundFlag) {
    soundFlag = false;
    emitEvent("SOUND_TRIGGERED", SOUND_PIN, STATE_NAMES[state]);
    // YOUR TURN: chirp with tone(PASSIVE_BUZZER_PIN, 2000, 150) unless MUTED
  }
  // YOUR TURN: handle 'M'/MUTE and 'U'/UNMUTE via pollSerialLine() + readCommand()
  // YOUR TURN: ALARM_ON -> IDLE after ALARM_MS, emitting ALARM_OFF
  (void)now;
}
