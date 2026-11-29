/*
 * Lab 4A - Non-Blocking 7-Segment Display + DHT11 Polling Events (refactor of Kit Projects 12 & 17)
 * Requires the kit's "dht11" library (Sketch > Include Library > Add .ZIP Library).
 *
 * PIN CONFLICT NOTE: Project 12 puts segment a on D7, Project 17 puts DHT11 DATA on D7.
 * This lab keeps DHT11 on D7 and MOVES SEGMENT a TO D12. Everything else is the kit wiring:
 *   a=D12(moved) b=D6 c=D5 d=D10 e=D11 f=D8 g=D9 dp=D4  (common cathode -> GND, 220R per segment)
 *   DHT11 DATA -> D7 (module has its own pull-up), VCC 5V, GND
 *   Push button -> D2 (INT0, CHANGE) with 10k pull-down (press = HIGH)
 * Behaviour:
 *   - DHT11 read task every 1000 ms -> DHT_READ {state OK|CHECKSUM_ERROR|TIMEOUT, temp, hum}
 *   - Button press -> COUNTER_CHANGED (0..9 wrap) and switches display to COUNT mode
 *   - {"cmd":"SHOW","value":"TEMP"|"COUNT"} (or 'T' / 'C') selects what the digit shows
 *   - TEMP mode shows the temperature's ones digit, dp lit when humidity > 70 %
 *   - Any DHT error shows 'E' until the next good read
 *   - DISPLAY_UPDATED is emitted only when the glyph actually changes (event, not polling spam)
 * The dht11 library itself blocks ~20 ms per read (18 ms start pulse). That bounded, scheduled cost is
 * acceptable; an unbounded delay(1000) between reads is not.
 */
#include <Arduino.h>
#include <dht11.h>

#define BAUD 115200UL
const uint8_t DHT_PIN = 7, BUTTON_PIN = 2;
const uint8_t SEG_PINS[8] = { 12, 6, 5, 10, 11, 8, 9, 4 };   // a b c d e f g dp
const unsigned long DHT_PERIOD_MS = 1000, DEBOUNCE_MS = 50;
const uint8_t GLYPH_E = 10;
// bit0=a .. bit6=g ; stored in flash to save SRAM
const uint8_t GLYPHS[11] PROGMEM = { 0x3F, 0x06, 0x5B, 0x4F, 0x66, 0x6D, 0x7D, 0x07, 0x7F, 0x6F, 0x79 };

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
enum DisplayMode : uint8_t { SHOW_COUNT, SHOW_TEMP };
const char *const MODE_NAMES[] = { "COUNT", "TEMP" };

DisplayMode displayMode = SHOW_COUNT;
uint8_t counter = 0;
int lastTemp = 0, lastHum = 0;
bool dhtOk = false;
uint8_t shownGlyph = 255;
bool shownDp = false;
unsigned long lastDhtAt = 0;
bool buttonPending = false;
int buttonStable = LOW;

volatile bool buttonFlag = false;
volatile unsigned long buttonEdgeAt = 0;
void onButtonISR() { buttonFlag = true; buttonEdgeAt = millis(); }

void writeSegments(uint8_t glyphIndex, bool dp) {
  uint8_t bits = pgm_read_byte(&GLYPHS[glyphIndex]);
  for (uint8_t i = 0; i < 7; i++) digitalWrite(SEG_PINS[i], (bits >> i) & 0x01 ? HIGH : LOW);
  digitalWrite(SEG_PINS[7], dp ? HIGH : LOW);
}

// Display "render" task: recompute what should be shown, write only on change.
void refreshDisplay() {
  uint8_t glyph;
  bool dp = false;
  if (!dhtOk && displayMode == SHOW_TEMP) glyph = GLYPH_E;
  else if (displayMode == SHOW_TEMP) { glyph = (uint8_t)(abs(lastTemp) % 10); dp = lastHum > 70; }
  else glyph = counter;
  if (glyph == shownGlyph && dp == shownDp) return;
  shownGlyph = glyph;
  shownDp = dp;
  writeSegments(glyph, dp);
  emitEventV("DISPLAY_UPDATED", SEG_PINS[0], MODE_NAMES[displayMode], glyph == GLYPH_E ? -1 : glyph);
}

void onDhtRead(int chk) {
  const char *status = "UNKNOWN_ERROR";
  if (chk == DHTLIB_OK) status = "OK";
  else if (chk == DHTLIB_ERROR_CHECKSUM) status = "CHECKSUM_ERROR";
  else if (chk == DHTLIB_ERROR_TIMEOUT) status = "TIMEOUT";
  dhtOk = (chk == DHTLIB_OK);
  if (dhtOk) { lastTemp = (int)DHT.temperature; lastHum = (int)DHT.humidity; }
  snprintf_P(txBuf, sizeof(txBuf),
             PSTR("{\"event\":\"DHT_READ\",\"pin\":%d,\"state\":\"%s\",\"temp\":%d,\"hum\":%d,\"ms\":%lu}"),
             DHT_PIN, status, lastTemp, lastHum, millis());
  Serial.println(txBuf);
  refreshDisplay();
}

void onButtonPressed() {
  counter = (counter + 1) % 10;
  displayMode = SHOW_COUNT;
  emitEventV("COUNTER_CHANGED", BUTTON_PIN, "COUNT", counter);
  refreshDisplay();
}

void onCommand() {
  char cmd[16], value[16];
  if (!readCommand(cmd, sizeof(cmd), value, sizeof(value))) return;
  if (strcmp(cmd, "T") == 0 || (strcmp(cmd, "SHOW") == 0 && strcmp(value, "TEMP") == 0)) displayMode = SHOW_TEMP;
  else if (strcmp(cmd, "C") == 0 || (strcmp(cmd, "SHOW") == 0 && strcmp(value, "COUNT") == 0)) displayMode = SHOW_COUNT;
  else { emitEvent("ERROR", -1, "UNKNOWN_CMD"); return; }
  emitEvent("ACK", -1, MODE_NAMES[displayMode]);
  refreshDisplay();
}

void setup() {
  for (uint8_t i = 0; i < 8; i++) pinMode(SEG_PINS[i], OUTPUT);
  pinMode(BUTTON_PIN, INPUT);
  Serial.begin(BAUD);
  emitEvent("BOOT", -1, "LAB4A_SEVENSEG_DHT11");
  attachInterrupt(digitalPinToInterrupt(BUTTON_PIN), onButtonISR, CHANGE);
  refreshDisplay();
}

void loop() {
  unsigned long now = millis();
  // Button: CHANGE interrupt + 50 ms settle debounce (rejects press and release bounce)
  if (buttonFlag) { noInterrupts(); buttonFlag = false; interrupts(); buttonPending = true; }
  if (buttonPending) {
    noInterrupts(); unsigned long at = buttonEdgeAt; interrupts();
    if (now - at >= DEBOUNCE_MS) {
      buttonPending = false;
      int level = digitalRead(BUTTON_PIN);
      if (level != buttonStable) { buttonStable = level; if (level == HIGH) onButtonPressed(); }
    }
  }
  if (pollSerialLine()) onCommand();
  if (now - lastDhtAt >= DHT_PERIOD_MS) {       // periodic sensor-poll event
    lastDhtAt = now;
    onDhtRead(DHT.read(DHT_PIN));
  }
}
