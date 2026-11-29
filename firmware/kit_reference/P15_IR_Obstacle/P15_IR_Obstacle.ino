// Kit Project 15 - Infrared Obstacle Avoidance Module (original, POLLING, active-LOW)
int sensorPin = 7;
int ledPin = 12;   // drives the active buzzer in the LMS labs
void setup() {
  pinMode(ledPin, OUTPUT);
  pinMode(sensorPin, INPUT);
}
void loop() {
  if (0 == digitalRead(sensorPin))
  { digitalWrite(ledPin, HIGH);
    delay(3000);                  // starter-kit labs freeze here for 3 s
  }
  else
  { digitalWrite(ledPin, LOW); }
}
