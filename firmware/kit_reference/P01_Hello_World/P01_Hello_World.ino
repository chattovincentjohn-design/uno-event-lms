// Kit Project 1 - Hello World (original, BLOCKING)
int val;            // define variable val
int ledpin = 13;    // define digital interface 13
void setup()
{
  Serial.begin(9600);
  pinMode(ledpin, OUTPUT);
}
void loop()
{
  val = Serial.read();          // read the instruction or character from PC
  if (val == 'A')               // determine if the character received is "A"
  {
    digitalWrite(ledpin, HIGH);
    delay(500);                 // <-- 1 s of blocking per command: bytes pile up in the 64-byte RX buffer
    digitalWrite(ledpin, LOW);
    delay(500);
    Serial.println("Hello World!");
  }
}
