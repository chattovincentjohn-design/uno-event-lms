/*
 * Lab 5 - Capstone: Event-Driven Smart Environment Controller
 * Inputs : DHT11 DATA -> D7 | Soil moisture AO -> A0 | IR obstacle OUT -> D2 (INT0, active-LOW)
 *          Push button -> D3 (INT1, CHANGE, 10k pull-down, press = HIGH) = acknowledge / mute
 * Outputs: Green LED D4 | Yellow LED D6 (moved from kit D7 because DHT11 owns D7) | Red LED D10
 *          Active buzzer D12
 * FSM (enum State): BOOT -> MONITORING <-> WARNING -> ALARM -> MUTED -> MONITORING
 *   WARNING : temp >= 30 C or soil > 900 (dry)      cleared when temp <= 28 C and soil < 850
 *   ALARM   : temp >= 35 C, or IR obstacle while WARNING (intrusion while unattended)
 *   MUTED   : button / 'M' while ALARM; returns to MONITORING when conditions clear
 * Telemetry: SENSOR_SNAPSHOT every 2 s, STATE_CHANGED, OBSTACLE_DETECTED, BUTTON_PRESSED, DHT_ERROR
 * Commands: 'M' | {"cmd":"MUTE"}, 'R' | {"cmd":"RESET"}, {"cmd":"SET_TEMP_LIMIT","value":31}
 * Zero delay() calls in this sketch (the dht11 library's internal ~20 ms start pulse is bounded).
 */
#include <Arduino.h>
#include <dht11.h>

#define BAUD 115200UL
const uint8_t DHT_PIN = 7, SOIL_PIN = A0, IR_PIN = 2, BUTTON_PIN = 3;
const uint8_t GREEN_PIN = 4, YELLOW_PIN = 6, RED_PIN = 10, BUZZER_PIN = 12;
const unsigned long BOOT_MS = 2000, SNAPSHOT_MS = 2000, DEBOUNCE_MS = 50, BEEP_HALF_MS = 250;
const int SOIL_DRY = 900, SOIL_WET = 850, TEMP_CLEAR_MARGIN = 2, TEMP_CRITICAL_OFFSET = 5;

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

dht11 DHT;
enum State : uint8_t { BOOT, MONITORING, WARNING, ALARM, MUTED };
const char *const STATE_NAMES[] = { "BOOT", "MONITORING", "WARNING", "ALARM", "MUTED" };

State state = BOOT;
unsigned long stateEnteredAt = 0, lastSnapshotAt = 0, lastBeepAt = 0;
unsigned long lastIrAcceptedAt = 0;
bool buttonPending = false;
int buttonStable = LOW;
int tempLimit = 30;
int temp = 0, hum = 0, soil = 0;
bool buzzerOn = false;

volatile bool irFlag = false, buttonFlag = false;
volatile unsigned long irEdgeAt = 0, buttonEdgeAt = 0;
void onIrISR()     { irFlag = true;     irEdgeAt = millis(); }
void onButtonISR() { buttonFlag = true; buttonEdgeAt = millis(); }

void showState(State s) {
  digitalWrite(GREEN_PIN, s == MONITORING ? HIGH : LOW);
  digitalWrite(YELLOW_PIN, s == WARNING ? HIGH : LOW);
  digitalWrite(RED_PIN, (s == ALARM || s == MUTED) ? HIGH : LOW);
  if (s != ALARM) { buzzerOn = false; digitalWrite(BUZZER_PIN, LOW); }
}
void enterState(State next) {
  if (next == state) return;
  State prev = state;
  state = next;
  stateEnteredAt = millis();
  showState(next);
  emitTransition(STATE_NAMES[prev], STATE_NAMES[next]);
}
bool isWarn()     { return temp >= tempLimit || soil > SOIL_DRY; }
bool isClear()    { return temp <= tempLimit - TEMP_CLEAR_MARGIN && soil < SOIL_WET; }
bool isCritical() { return temp >= tempLimit + TEMP_CRITICAL_OFFSET; }

// ---- Handlers ----
void onSnapshot() {
  int chk = DHT.read(DHT_PIN);
  if (chk == DHTLIB_OK) { temp = (int)DHT.temperature; hum = (int)DHT.humidity; }
  else emitEvent("DHT_ERROR", DHT_PIN, chk == DHTLIB_ERROR_CHECKSUM ? "CHECKSUM_ERROR" : "TIMEOUT");
  soil = analogRead(SOIL_PIN);
  snprintf_P(txBuf, sizeof(txBuf),
             PSTR("{\"event\":\"SENSOR_SNAPSHOT\",\"pin\":-1,\"state\":\"%s\",\"temp\":%d,\"hum\":%d,\"soil\":%d,\"ms\":%lu}"),
             STATE_NAMES[state], temp, hum, soil, millis());
  Serial.println(txBuf);

  switch (state) {
    case MONITORING: if (isCritical()) enterState(ALARM); else if (isWarn()) enterState(WARNING); break;
    case WARNING:    if (isCritical()) enterState(ALARM); else if (isClear()) enterState(MONITORING); break;
    case ALARM:      if (isClear()) enterState(MONITORING); break;
    case MUTED:      if (isClear()) enterState(MONITORING); break;
    default: break;
  }
}
void onObstacle() {
  emitEvent("OBSTACLE_DETECTED", IR_PIN, STATE_NAMES[state]);
  if (state == WARNING) enterState(ALARM);
}
void onAcknowledge(const char *source) {
  emitEvent("BUTTON_PRESSED", BUTTON_PIN, source);
  if (state == ALARM) enterState(MUTED);
}
void onCommand() {
  char cmd[16], value[16];
  if (!readCommand(cmd, sizeof(cmd), value, sizeof(value))) return;
  if (strcmp(cmd, "M") == 0 || strcmp(cmd, "MUTE") == 0) { onAcknowledge("SERIAL"); emitEvent("ACK", -1, "MUTE"); }
  else if (strcmp(cmd, "R") == 0 || strcmp(cmd, "RESET") == 0) { enterState(MONITORING); emitEvent("ACK", -1, "RESET"); }
  else if (strcmp(cmd, "SET_TEMP_LIMIT") == 0 && value[0] != '\0') { tempLimit = atoi(value); emitEventV("ACK", DHT_PIN, "SET_TEMP_LIMIT", tempLimit); }
  else if (strcmp(cmd, "S") == 0 || strcmp(cmd, "STATUS") == 0) emitEvent("STATUS", -1, STATE_NAMES[state]);
  else emitEvent("ERROR", -1, "UNKNOWN_CMD");
}

void setup() {
  pinMode(GREEN_PIN, OUTPUT);
  pinMode(YELLOW_PIN, OUTPUT);
  pinMode(RED_PIN, OUTPUT);
  pinMode(BUZZER_PIN, OUTPUT);
  pinMode(IR_PIN, INPUT);
  pinMode(BUTTON_PIN, INPUT);
  Serial.begin(BAUD);
  emitEvent("BOOT", -1, "LAB5_SMART_ENV");
  attachInterrupt(digitalPinToInterrupt(IR_PIN), onIrISR, FALLING);
  attachInterrupt(digitalPinToInterrupt(BUTTON_PIN), onButtonISR, CHANGE);
  stateEnteredAt = millis();
}

void loop() {
  unsigned long now = millis();

  if (irFlag) {
    noInterrupts(); unsigned long at = irEdgeAt; irFlag = false; interrupts();
    if (at - lastIrAcceptedAt >= DEBOUNCE_MS) { lastIrAcceptedAt = at; onObstacle(); }
  }
  if (buttonFlag) { noInterrupts(); buttonFlag = false; interrupts(); buttonPending = true; }
  if (buttonPending) {                  // settle debounce: press and release both bounce
    noInterrupts(); unsigned long at = buttonEdgeAt; interrupts();
    if (now - at >= DEBOUNCE_MS) {
      buttonPending = false;
      int level = digitalRead(BUTTON_PIN);
      if (level != buttonStable) { buttonStable = level; if (level == HIGH) onAcknowledge("BUTTON"); }
    }
  }
  if (pollSerialLine()) onCommand();

  if (state == BOOT && now - stateEnteredAt >= BOOT_MS) enterState(MONITORING);
  if (state != BOOT && now - lastSnapshotAt >= SNAPSHOT_MS) { lastSnapshotAt = now; onSnapshot(); }
  if (state == ALARM && now - lastBeepAt >= BEEP_HALF_MS) {
    lastBeepAt = now;
    buzzerOn = !buzzerOn;
    digitalWrite(BUZZER_PIN, buzzerOn ? HIGH : LOW);
  }
}
