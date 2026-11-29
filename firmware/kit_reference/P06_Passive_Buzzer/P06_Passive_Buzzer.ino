// Kit Project 6 - Passive Buzzer (original, while(1) STARVATION)
int buzzer = 8;   // select digital IO pin for the buzzer
void setup()
{
  pinMode(buzzer, OUTPUT);
}
void loop()
{
  unsigned char i;
  while (1)                     // loop() never returns: serialEvent() & everything else starve
  {
    for (i = 0; i < 80; i++)    // output a frequency sound
    {
      digitalWrite(buzzer, HIGH);
      delay(1);
      digitalWrite(buzzer, LOW);
      delay(1);
    }
    for (i = 0; i < 100; i++)   // output another frequency sound
    {
      digitalWrite(buzzer, HIGH);
      delay(1);
      digitalWrite(buzzer, LOW);
      delay(2);
    }
  }
}
