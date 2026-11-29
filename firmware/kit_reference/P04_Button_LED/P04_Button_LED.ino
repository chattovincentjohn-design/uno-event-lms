// Kit Project 4 - Button-controlled LED (original, POLLING)
int ledpin = 11;  // initialize pin 11
int inpin = 7;    // initialize pin 7
int val;          // define val
void setup()
{
  pinMode(ledpin, OUTPUT);
  pinMode(inpin, INPUT);   // external 10k pull-down resistor
}
void loop()
{
  val = digitalRead(inpin);     // level-polling: no edge detection, no debounce
  if (val == LOW)
  { digitalWrite(ledpin, LOW); }
  else
  { digitalWrite(ledpin, HIGH); }
}
