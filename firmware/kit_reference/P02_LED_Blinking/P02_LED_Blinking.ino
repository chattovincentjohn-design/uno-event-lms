// Kit Project 2 - LED Blinking (original, BLOCKING)
int ledPin = 10;  // define digital pin 10
void setup()
{
  pinMode(ledPin, OUTPUT);
}
void loop()
{
  digitalWrite(ledPin, HIGH); // set the LED on
  delay(1000);                // wait for a second  <-- CPU does nothing else
  digitalWrite(ledPin, LOW);  // set the LED off
  delay(1000);                // wait for a second
}
