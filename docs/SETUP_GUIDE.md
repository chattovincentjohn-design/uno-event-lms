# Setup, CH340 Driver & Classroom Testing Guide

## 1. What you need
- **Basic Starter Kit for Arduino Uno (CH340)**: Uno R3 clone with an ATmega328P (5 V, 16 MHz, 2 KB SRAM, 32 KB flash) and a **CH340G** USB-to-serial chip.
- A **data** USB-A to USB-B cable (charge-only cables power the board but the PC never sees a port).
- **Arduino IDE 2.x** to compile and upload sketches.
- **Chrome, Edge or Opera on desktop** for the Web Serial bridge. Firefox, Safari and phones cannot talk to the Uno directly, but they can still use the Kit Simulator.

## 2. CH340 driver
The kit board does not use the ATmega16U2 of a genuine Uno. It needs the **WCH CH340/CH341** USB-serial driver.
- **Windows 10/11**: usually installs automatically through Windows Update. If Device Manager shows *USB2.0-Serial* with a yellow ⚠ under *Other devices*, install **CH341SER.EXE** from WCH (wch-ic.com), then re-plug the board. It should appear as **USB-SERIAL CH340 (COMx)** under *Ports (COM & LPT)*.
- **macOS 11+**: built-in driver, port name `/dev/cu.usbserial-XXXX` or `/dev/cu.wchusbserialXXXX`. Older macOS needs **CH34xVCPDriver** and an approval in *System Settings → Privacy & Security*.
- **Linux / ChromeOS**: the `ch341` kernel module is built in. Add yourself to the serial group once:
```
sudo usermod -aG dialout $USER     # Debian/Ubuntu (log out and back in)
```
- USB IDs: **VID 0x1A86 / PID 0x7523**. The LMS's "Only show CH340 / Uno ports" filter uses these IDs.

## 3. Arduino IDE settings
- *Tools → Board*: **Arduino Uno**
- *Tools → Port*: the CH340 COM port (Windows) or `/dev/cu.usbserial-*` (macOS) or `/dev/ttyUSB0` (Linux)
- Labs 4A and 5 need the kit's **dht11** library: *Sketch → Include Library → Add .ZIP Library…* (the ZIP is in the kit's `Libraries` folder).
- Every LMS sketch calls `Serial.begin(115200)`. The original kit sketches use **9600**. The LMS baud selector offers both.

## 4. Running a lab on real hardware
1. Open the lab → **Blocking vs Event-Driven** tab. Download the starter `.ino` and complete it in the Arduino IDE.
2. Wire the circuit exactly as in **Overview & Pinout** (pin moves are called out, e.g. *button D7 → D2 for INT0*).
3. **Upload** from the IDE, then **close the IDE Serial Monitor**. Only one program can own the COM port.
4. In **Lab Workbench** choose **🔌 Web Serial**, pick **115200**, click **Connect Uno…** and select the CH340 port.
5. Connecting toggles DTR, which **resets the Uno**: a `BOOT` frame arrives about 1.6 s later.
6. Make sure **● Record trace** is on, exercise the circuit (press buttons, cover sensors, send commands), then **Validate** and **Submit**.
7. To upload a new version, **Disconnect** in the LMS first, then upload from the IDE.

## 5. Troubleshooting
| Symptom | Fix |
|---|---|
| No port in the picker | CH340 driver missing, charge-only cable, or another app owns the port |
| "Port is busy" | Close Arduino IDE Serial Monitor / Plotter, other browser tabs, Cura, etc. |
| Garbage characters | Baud mismatch: the LMS selector must equal `Serial.begin()` |
| `⚠ Invalid JSON (truncated frame?)` | Your `txBuf` is too small for the longest frame; use 128 bytes |
| Upload fails `avrdude: stk500_recv()` | Wrong port/board, LMS still connected, or something wired to D0/D1 |
| Values print `?` | avr-libc `snprintf` has no `%f`: send integer tenths (`t10`) instead |
| Random resets when the buzzer sounds | Brown-out: power the board from a powered USB port, not an unpowered hub |

## 6. Uno JSON event protocol (cheat sheet)
Uno → browser, one object per line (`Serial.println`):
```
{"event":"OBSTACLE_DETECTED","pin":2,"state":"IDLE","ms":1420}
{"event":"STATE_CHANGED","pin":-1,"from":"IDLE","state":"ALARM_ON","ms":1420}
{"event":"TEMP_READING","pin":14,"state":"OK","value":253,"ms":5000}
```
- Required: `event` (UPPER_SNAKE), `ms` (`millis()`). Conventional: `pin` (-1 = none, A0..A5 = 14..19), `state`, `from` (STATE_CHANGED only), `value` (long).
- Browser → Uno: a single character (`A`, `M`, `U`) **or** a flat JSON command plus newline: `{"cmd":"SET_MODE","value":"AUTO"}`.
- SRAM-safe emitter used by every LMS sketch:
```
static char txBuf[128];
void emitEvent(const char *name, int pin, const char *state) {
  snprintf_P(txBuf, sizeof(txBuf),
             PSTR("{\"event\":\"%s\",\"pin\":%d,\"state\":\"%s\",\"ms\":%lu}"),
             name, pin, state, millis());
  Serial.println(txBuf);
}
```

## 7. Classroom testing guide (instructor)
1. **Before class**: open *Curriculum*, open each lab's editor and click **🧪 Test rubric against reference**. The reference refactor should score ≥ 95 and the blocking kit sketch clearly lower.
2. **Projector demo**: open a lab's workbench in the simulator, tick **Run blocking kit sketch**, press **▶ Run test scenario** and point at the amber `SIM_INPUT_DURING_DELAY` / `SIM_RX_LATENCY` frames. Untick it, re-run, and show the clean FSM graph.
3. **During the lab**: keep **Live Telemetry** open. Every student card shows the current FSM state, events/min and flags (ERROR frames and blocking symptoms). Cards turn grey after 15 s of silence.
4. **Hardware smoke test per bench** (2 min): Lab 1A on real hardware. Send `A`; expect `HELLO` within ~1 ms and `LOOP_STATS` ≥ 50 000 loops/s. If students see ~1 loop/s, a `delay()` is still in `loop()`.
5. **Grading**: *Dashboard* → click any matrix cell to review. Override the score, write feedback, then **Save grade** or **Return for revision**. **⬇ Grades CSV** exports one row per student, one column per lab.
6. **Common bugs** on the dashboard ranks the static-audit rules and runtime issues by number of students affected. Use it to pick the next mini-lecture.

## 8. Local demo mode vs Supabase
- With no `VITE_SUPABASE_URL` / `VITE_SUPABASE_ANON_KEY`, the app runs fully in the browser (localStorage) with demo accounts. Open two tabs (instructor + student) to see live telemetry through BroadcastChannel.
- **Email links (sign-up confirmation, Forgot password):** in Supabase → Authentication → URL Configuration set **Site URL** to the deployed app (e.g. `https://uno-event-lms.vercel.app`) and add `https://uno-event-lms.vercel.app/**` under **Redirect URLs**. Otherwise links point to `localhost:3000`. Reset links must be opened in the same browser that requested them (PKCE), and Supabase's built-in mailer sends only a few emails per hour. Configure custom SMTP for a whole class.
- For a real class, create a Supabase project, run `supabase/schema.sql` then `supabase/seed.sql`, put the two keys in `.env`, and promote instructors with `update public.profiles set role = 'instructor' where id = '<auth user id>';`.
