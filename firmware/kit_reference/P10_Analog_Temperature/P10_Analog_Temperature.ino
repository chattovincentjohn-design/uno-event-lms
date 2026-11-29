// Kit Project 10 - Analog Temperature / Thermistor (original, BLOCKING)
int tempPin = A0;
void setup()
{
  Serial.begin(9600);
}
void loop()
{
  int tempReading = analogRead(tempPin);
  double tempK = log(10000.0 * ((1024.0 / tempReading - 1)));
  tempK = 1 / (0.001129148 + (0.000234125 + (0.0000000876741 * tempK * tempK)) * tempK); // Kelvin
  float tempC = tempK - 273.15;          // Convert Kelvin to Celsius
  float tempF = (tempC * 9.0) / 5.0 + 32.0;
  Serial.print("Temp:");
  Serial.print(tempC);
  Serial.println("C");
  (void)tempF;
  delay(500);
}
