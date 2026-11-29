// Kit Project 3 - Traffic Light (original, BLOCKING)
int redled = 10;    // initialize digital pin 10
int yellowled = 7;  // initialize digital pin 7
int greenled = 4;   // initialize digital pin 4
void setup()
{
  pinMode(redled, OUTPUT);
  pinMode(yellowled, OUTPUT);
  pinMode(greenled, OUTPUT);
}
void loop()
{
  digitalWrite(greenled, HIGH);
  delay(3000);
  digitalWrite(greenled, LOW);
  for (int i = 0; i < 3; i++)   // blinks for 3 times
  {
    delay(500);
    digitalWrite(greenled, HIGH);
    delay(500);
    digitalWrite(greenled, LOW);
  }
  digitalWrite(yellowled, HIGH);
  delay(3000);
  digitalWrite(yellowled, LOW);
  digitalWrite(redled, HIGH);
  delay(3000);
  digitalWrite(redled, LOW);
  // A pedestrian button read here would only be sampled once every ~12 seconds.
}
