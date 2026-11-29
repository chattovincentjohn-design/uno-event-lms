// Kit Project 12 - 1-Digit 7-Segment Display (original, BLOCKING, abridged)
int a = 7;  int b = 6;  int c = 5;  int d = 10;
int e = 11; int f = 8;  int g = 9;  int dp = 4;
void digital_1(void)
{
  unsigned char j;
  digitalWrite(c, HIGH);
  digitalWrite(b, HIGH);
  for (j = 7; j <= 11; j++) digitalWrite(j, LOW);
  digitalWrite(dp, LOW);
}
void digital_8(void)
{
  unsigned char j;
  for (j = 5; j <= 11; j++) digitalWrite(j, HIGH);
  digitalWrite(dp, LOW);
}
// ... digital_0() .. digital_9() each hand-written in the kit ...
void setup()
{
  int i;
  for (i = 4; i <= 11; i++) pinMode(i, OUTPUT);
}
void loop()
{
  while (1)
  {
    digital_1(); delay(1000);
    digital_8(); delay(1000);
    // ... 10 digits x delay(1000): display is frozen between digits
  }
}
