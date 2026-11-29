// Kit Project 5 - Active Buzzer (original, BLOCKING)
int buzzer = 8;   // initialize digital IO pin that controls the buzzer
void setup()
{
  pinMode(buzzer, OUTPUT);
}
void loop()
{
  digitalWrite(buzzer, HIGH); // produce sound
  delay(1000);
  digitalWrite(buzzer, LOW);
  delay(1000);
}
