/**
 * Trivia for kit Projects 7–17 (5 questions each). In this file the CORRECT answer is always written
 * first; arrangeTrivia() rotates the choices so the right answer lands on A, B, C or D.
 * Each correct answer is worth 2 bonus points for the group.
 */
export interface TriviaSeed {
  q: string;
  /** correct answer first */
  c: [string, string, string, string];
}

export const TRIVIA_POINTS = 2;

export const PROJECT_TRIVIA: Record<number, TriviaSeed[]> = {
  7: [
    { q: 'Which Arduino function sets the brightness of one colour of the RGB LED?', c: ['analogWrite()', 'digitalWrite()', 'analogRead()', 'tone()'] },
    { q: 'What range of values does analogWrite() accept on the Uno?', c: ['0 to 255', '0 to 1023', '0 to 100', '0 to 5'] },
    { q: 'The kit wires the RGB LED to pins 11, 10 and 9. Why those pins?', c: ['They support PWM (marked ~)', 'They are analog input pins', 'They are the only pins that can light an LED', 'They are the interrupt pins'] },
    { q: 'Red = 255, Green = 0, Blue = 255 (on a common-cathode RGB LED) gives roughly which colour?', c: ['Magenta / purple', 'Yellow', 'Cyan', 'White'] },
    { q: 'In the event-driven version, how should the colour fade replace delay(1)?', c: ['Step the colour only when millis() reaches the next step time', 'Use delay(0) instead', 'Move the fade into setup()', 'Wrap the fade in while(1)'] },
  ],
  8: [
    { q: 'What range of values does analogRead() return on the Uno?', c: ['0 to 1023', '0 to 255', '0 to 100', '-512 to 511'] },
    { q: 'What is the resolution of the Uno’s analog-to-digital converter?', c: ['10-bit', '8-bit', '12-bit', '16-bit'] },
    { q: 'A potentiometer on 5 V reads about 512. Roughly what voltage is on the pin?', c: ['2.5 V', '5 V', '1 V', '0 V'] },
    { q: 'The kit prints every sample. An event-driven version should print only when…', c: ['the value changes by more than a small threshold', 'every pass through loop()', 'every 50 ms no matter what', 'the board is reset'] },
    { q: 'Wired to 5 V, GND and an analog pin, a potentiometer works as a…', c: ['voltage divider', 'capacitor', 'diode', 'transistor switch'] },
  ],
  9: [
    { q: 'When more light falls on a photoresistor (LDR), its resistance…', c: ['decreases', 'increases', 'stays the same', 'drops to exactly zero'] },
    { q: 'What does map(analogRead(A0), 0, 1023, 0, 255) do in the kit sketch?', c: ['Scales the 10-bit reading to the 0–255 PWM range', 'Converts the reading to volts', 'Averages 255 readings', 'Sets the pin as an output'] },
    { q: 'The kit loop prints a value and waits delay(10). About how many lines per second is that?', c: ['About 100', 'About 10', 'About 1', 'About 1000'] },
    { q: 'A night-light flickers on and off near the darkness threshold. The event-driven fix is…', c: ['hysteresis: separate ON and OFF thresholds', 'a longer delay()', 'printing more to Serial', 'reading the LDR twice as often'] },
    { q: 'What extra part does an LDR need so analogRead() sees a changing voltage?', c: ['A fixed resistor, forming a voltage divider', 'A capacitor in series', 'A diode', 'Nothing else'] },
  ],
  10: [
    { q: 'The kit thermistor is NTC. As temperature rises, its resistance…', c: ['decreases', 'increases', 'stays the same', 'becomes infinite'] },
    { q: 'Which equation does the kit sketch use to turn the thermistor reading into Kelvin?', c: ['Steinhart–Hart equation', 'Ohm’s law only', 'Pythagorean theorem', 'Newton’s law of cooling'] },
    { q: 'How do you convert Kelvin to Celsius?', c: ['Subtract 273.15', 'Add 273.15', 'Multiply by 1.8', 'Divide by 273.15'] },
    { q: '25 °C is how many °F?', c: ['77 °F', '45 °F', '57 °F', '98.6 °F'] },
    { q: 'To read the temperature every 500 ms without delay(500), loop() should check…', c: ['if (millis() - lastRead >= 500)', 'if (millis() == 500)', 'while (millis() < 500)', 'if (delay(500))'] },
  ],
  11: [
    { q: 'What does a ball-type tilt switch detect?', c: ['Whether it is tilted (contact open or closed)', 'The exact tilt angle in degrees', 'Acceleration in g', 'Magnetic fields'] },
    { q: 'The kit reads A5 and checks "> 512". About what voltage is that threshold?', c: ['2.5 V', '5 V', '1 V', '3.3 V'] },
    { q: 'The rolling ball makes several quick on/off changes when tilted. This is called…', c: ['bounce', 'aliasing', 'overflow', 'latency'] },
    { q: 'What is wrong with the kit’s while(1) inside loop()?', c: ['loop() never returns, so nothing else can ever run', 'It makes the LED brighter', 'It uses too much flash memory', 'Nothing, it is best practice'] },
    { q: 'An event-driven tilt alarm should act…', c: ['once, when the state changes (an edge)', 'on every pass of loop() while tilted', 'only in setup()', 'every 10 seconds'] },
  ],
  12: [
    { q: 'How many segments are lit to show the digit 8 (decimal point off)?', c: ['7', '8', '6', '5'] },
    { q: 'Which two segments light up to show the digit 1?', c: ['b and c', 'a and d', 'e and f', 'f and g'] },
    { q: 'In the kit sketch, writing HIGH to a segment pin lights it. So the display is…', c: ['common cathode', 'common anode', 'a dot-matrix display', 'an LCD'] },
    { q: 'What is a cleaner way than ten hand-written digital_0() … digital_9() functions?', c: ['A lookup table: an array of segment patterns', 'More delay() calls', 'A longer while(1) loop', 'Reading the segments with analogRead()'] },
    { q: 'An event-driven counter should change the digit…', c: ['when millis() reaches the next 1-second step', 'after delay(1000)', 'only when the board resets', 'inside setup()'] },
  ],
  13: [
    { q: 'The kit prints the water level only when the reading changes by more than…', c: ['10', '1', '100', '512'] },
    { q: 'Printing only when the value changes enough is an example of…', c: ['a change (deadband) event', 'a blocking delay', 'a watchdog reset', 'busy-waiting'] },
    { q: 'How much SRAM does the Uno’s ATmega328P have?', c: ['2 KB', '32 KB', '1 KB', '8 KB'] },
    { q: 'The water level sensor reading goes up when…', c: ['more of the sensor is under water', 'the sensor is completely dry', 'the room gets darker', 'the board gets hotter'] },
    { q: 'Why is it better to power the sensor only while reading it?', c: ['Constant current corrodes the traces (electrolysis)', 'It makes analogRead() return 0–255', 'The Uno cannot power it all the time', 'It doubles the accuracy'] },
  ],
  14: [
    { q: 'The sound module’s digital output (DO) goes active when…', c: ['the sound level passes the threshold set by its potentiometer', 'any analog value is read', 'the Arduino resets', 'it is dark'] },
    { q: 'What is the problem with delay(3000) after detecting a sound?', c: ['The board is "deaf" for 3 s and misses new sounds', 'The LED cannot turn on', 'It resets the Arduino', 'It speeds up the loop'] },
    { q: 'Event-driven way to keep the LED on for 3 seconds:', c: ['Save the time, turn the LED off when millis() - onTime >= 3000', 'Call delay(3000) twice', 'Use while(1) for 3 seconds', 'Turn it off in setup()'] },
    { q: 'Which Uno pins support attachInterrupt() for catching very short sounds?', c: ['Pins 2 and 3', 'Pins 7 and 8', 'Pins A0 to A5', 'Pins 0 and 1'] },
    { q: 'A variable shared between an interrupt (ISR) and loop() should be declared…', c: ['volatile', 'const', 'static only', 'String'] },
  ],
  15: [
    { q: 'The IR obstacle module is active-LOW. An obstacle is detected when digitalRead() returns…', c: ['0 (LOW)', '1 (HIGH)', '512', '1023'] },
    { q: 'How does the IR obstacle module sense an object?', c: ['By detecting infrared light reflected off it', 'By measuring sound echoes', 'By sensing heat from people', 'By touching it'] },
    { q: 'How do you change the module’s detection distance?', c: ['Turn its onboard potentiometer', 'Change the baud rate', 'Use a bigger delay()', 'Swap the GND and VCC wires'] },
    { q: 'Strong sunlight near the sensor can cause…', c: ['false detections, because sunlight contains infrared', 'a higher baud rate', 'the LED to turn green', 'no effect at all'] },
    { q: 'An event-driven obstacle alarm should beep…', c: ['once, when "clear" changes to "obstacle"', 'on every loop pass while blocked', 'only after reset', 'every 3 s with delay(3000)'] },
  ],
  16: [
    { q: 'In the kit sketch, a soil reading above 900 prints "I’m thirsty". So a high reading means…', c: ['dry soil', 'very wet soil', 'the sensor is disconnected', 'the soil is hot'] },
    { q: 'The kit beeps with delay(500) twice when the soil is dry. How long is loop() blocked each time?', c: ['About 1 second', 'About 1 millisecond', 'About 5 seconds', 'Not at all'] },
    { q: 'Event-driven buzzer beeping should…', c: ['toggle the buzzer each time 500 ms has passed (millis())', 'use delay(500) inside setup()', 'call tone() in a while(1) loop', 'beep only on reset'] },
    { q: 'Which kind of Uno pin reads the probe’s AO (analog out)?', c: ['An analog input such as A0', 'A PWM output pin', 'The TX pin', 'The RESET pin'] },
    { q: 'A simple way to make a noisy moisture reading steadier is…', c: ['average several readings (moving average)', 'read it only once at startup', 'print it faster', 'increase the baud rate'] },
  ],
  17: [
    { q: 'What does the DHT11 sensor measure?', c: ['Temperature and humidity', 'Light and sound', 'Distance and speed', 'Air pressure only'] },
    { q: 'How does the DHT11 talk to the Arduino?', c: ['A single-wire digital protocol on one data pin', 'I2C (SDA/SCL)', 'An analog voltage on A0', 'SPI'] },
    { q: 'About how often can the DHT11 give a new reading?', c: ['Once per second', '1000 times per second', 'Once per minute', 'Once per hour'] },
    { q: 'DHTLIB_ERROR_CHECKSUM means…', c: ['Data arrived but did not pass the check (corrupted)', 'The sensor is not connected at all', 'The reading was perfect', 'The library is the wrong version'] },
    { q: 'What is the DHT11’s usual temperature range?', c: ['0 to 50 °C', '-40 to 125 °C', '0 to 100 °C', '-10 to 200 °C'] },
  ],
};

/** Rotate the choices of question i so the correct answer is at (project + i) % 4. Deterministic. */
export function arrangeTrivia(project: number): { question: string; choices: string[]; correct_index: number }[] {
  return (PROJECT_TRIVIA[project] ?? []).map((t, i) => {
    const k = (project + i) % 4;
    const choices = [...t.c.slice(4 - k), ...t.c.slice(0, 4 - k)];
    return { question: t.q, choices, correct_index: k };
  });
}
