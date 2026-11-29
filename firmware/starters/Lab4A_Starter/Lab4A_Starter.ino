/* Lab 4A STARTER - 7-seg (a moved to D12) + DHT11 on D7 every 1000 ms + button D2. */
#include <Arduino.h>
#include <dht11.h>

#define BAUD 115200UL
const uint8_t DHT_PIN = 7, BUTTON_PIN = 2;
const uint8_t SEG_PINS[8] = { 12, 6, 5, 10, 11, 8, 9, 4 };   // a b c d e f g dp
const unsigned long DHT_PERIOD_MS = 1000;
const uint8_t GLYPHS[10] PROGMEM = { 0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F };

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
uint8_t counter = 0;
unsigned long lastDhtAt = 0;
volatile bool buttonFlag = false;
void onButtonISR() { buttonFlag = true; }

void showDigit(uint8_t d) {
  uint8_t bits = pgm_read_byte(&GLYPHS[d]);
  for (uint8_t i = 0; i < 7; i++) digitalWrite(SEG_PINS[i], (bits >> i) & 0x01 ? HIGH : LOW);
  digitalWrite(SEG_PINS[7], LOW);
  emitEventV("DISPLAY_UPDATED", SEG_PINS[0], "COUNT", d);
}

void setup() {
  for (uint8_t i = 0; i < 8; i++) pinMode(SEG_PINS[i], OUTPUT);
  pinMode(BUTTON_PIN, INPUT);
  Serial.begin(BAUD);
  emitEvent("BOOT", -1, "LAB4A_STARTER");
  // CHANGE: buttons bounce on press AND release; settle-debounce the level in loop()
  attachInterrupt(digitalPinToInterrupt(BUTTON_PIN), onButtonISR, CHANGE);
  showDigit(counter);
}

void loop() {
  unsigned long now = millis();
  if (buttonFlag) {
    buttonFlag = false;
    // YOUR TURN: debounce, counter = (counter + 1) % 10, emit COUNTER_CHANGED, showDigit(counter)
  }
  if (now - lastDhtAt >= DHT_PERIOD_MS) {
    lastDhtAt = now;
    int chk = DHT.read(DHT_PIN);
    // YOUR TURN: emit DHT_READ with state OK / CHECKSUM_ERROR / TIMEOUT plus temp & hum fields
    (void)chk;
  }
}
