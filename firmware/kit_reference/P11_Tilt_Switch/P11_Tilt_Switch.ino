// Kit Project 11 - Tilt Switch (original, while(1) polling)
void setup()
{
  pinMode(8, OUTPUT);      // set digital pin 8 as "output"
}
void loop()
{
  int i;
  while (1)
  {
    i = analogRead(A5);    // read the voltage value of analog pin 5
    if (i > 512)           // larger than 512 (2.5V)
    {
      digitalWrite(8, LOW);
    }
    else
    {
      digitalWrite(8, HIGH);
    }
  }
}
