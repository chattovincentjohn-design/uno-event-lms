// Kit Project 9 - Photo Resistor (original, BLOCKING)
int potpin = 0;   // analog pin 0, connected with photoresistor
int ledpin = 11;  // digital pin 11, PWM brightness output
int val = 0;
void setup()
{
  pinMode(ledpin, OUTPUT);
  Serial.begin(9600);
}
void loop()
{
  val = map(analogRead(potpin), 0, 1023, 0, 255);
  Serial.println(val);       // floods the serial port ~100 lines/s
  analogWrite(ledpin, val);
  delay(10);
}
