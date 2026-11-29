// Kit Project 8 - Analog Value Reading (original, BLOCKING)
int potpin = 0;   // initialize analog pin 0
int ledpin = 13;  // initialize digital pin 13
int val = 0;      // define val, assign initial value 0
void setup()
{
  pinMode(ledpin, OUTPUT);
  Serial.begin(9600);
}
void loop()
{
  digitalWrite(ledpin, HIGH);
  delay(50);
  digitalWrite(ledpin, LOW);
  delay(50);
  val = analogRead(potpin);   // prints EVERY sample, even when nothing changed
  Serial.println(val);
}
