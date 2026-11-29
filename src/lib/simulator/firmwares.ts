import type { DelayToken, Firmware, UnoIO } from './engine';

/**
 * TypeScript ports of the /firmware/event_driven/*.ino sketches. Each port emits the same
 * JSON frames with the same timings, so a simulator trace validates exactly like a real
 * Uno trace. Blocking ports of the original kit sketches use generators + io.delay().
 */

const A0 = 14;

function parseCommand(line: string): { cmd: string; value: string } {
  if (!line.startsWith('{')) return { cmd: line.slice(0, 1), value: '' };
  try {
    const o = JSON.parse(line) as Record<string, unknown>;
    return { cmd: String(o.cmd ?? ''), value: o.value === undefined ? '' : String(o.value) };
  } catch {
    return { cmd: '', value: '' };
  }
}

/** Shared ISR + debounce helper mirroring the sketches' volatile flag pattern. */
function edgeLatch() {
  const s = { flag: false, at: 0, raw: 0, lastAccepted: -100000 };
  return {
    isr: (io: UnoIO) => () => {
      s.flag = true;
      s.at = io.millis();
      s.raw++;
    },
    /** lockout debounce: returns raw edge count when an edge is accepted, -raw when filtered, 0 when idle */
    take(debounceMs: number): number {
      if (!s.flag) return 0;
      s.flag = false;
      const raw = s.raw;
      s.raw = 0;
      if (s.at - s.lastAccepted >= debounceMs) {
        s.lastAccepted = s.at;
        return Math.max(1, raw);
      }
      return -Math.max(1, raw);
    },
    state: s,
  };
}

/**
 * Mechanical-button pattern used by the sketches: CHANGE interrupt + "settle" debounce.
 * Acts on the pin level once it has been quiet for debounceMs, so press bounce AND release
 * bounce are both rejected. poll() returns the new stable level (+ raw ISR edge count) or null.
 */
function settleLatch(pin: number) {
  const s = { flag: false, at: 0, raw: 0, pending: false, stable: 0 as 0 | 1 };
  return {
    attach(io: UnoIO) {
      s.stable = io.digitalRead(pin);
      io.attachInterrupt(pin, () => {
        s.flag = true;
        s.at = io.millis();
        s.raw++;
      }, 'CHANGE');
    },
    poll(io: UnoIO, debounceMs: number): { level: 0 | 1; raw: number } | null {
      if (s.flag) {
        s.flag = false;
        s.pending = true;
      }
      if (!s.pending || io.millis() - s.at < debounceMs) return null;
      s.pending = false;
      const raw = s.raw;
      s.raw = 0;
      const level = io.digitalRead(pin);
      if (level === s.stable) return null;
      s.stable = level;
      return { level, raw };
    },
  };
}

// ---------------------------------------------------------------- Lab 1A
export function lab1aSerial(): Firmware {
  let mode: 'AUTO' | 'MANUAL' = 'AUTO';
  let blinkHalf = 1000;
  let lastBlink = 0;
  let heartOn = false;
  let pulse = false;
  let pulseAt = 0;
  let lastStats = 0;
  let loopsAtStats = 0;
  const setHeart = (io: UnoIO, on: boolean) => {
    heartOn = on;
    io.digitalWrite(10, on);
    io.emit({ event: 'LED_STATE', pin: 10, state: on ? 'ON' : 'OFF' });
  };
  return {
    setup(io) {
      io.pinMode(10, 'OUTPUT');
      io.pinMode(13, 'OUTPUT');
      io.emit({ event: 'BOOT', pin: -1, state: 'LAB1A_SERIAL_DISPATCHER' });
    },
    loop(io) {
      const now = io.millis();
      const line = io.readLine();
      if (line) {
        if (line[0] !== '{') {
          io.emit({ event: 'CMD_RECEIVED', pin: -1, state: line[0] });
          if (line[0] === 'A') {
            pulse = true;
            pulseAt = now;
            io.digitalWrite(13, 1);
            io.emit({ event: 'HELLO', pin: 13, state: 'Hello World!' });
          } else io.emit({ event: 'ERROR', pin: -1, state: 'UNKNOWN_CHAR' });
        } else {
          const { cmd, value } = parseCommand(line);
          if (!cmd) io.emit({ event: 'ERROR', pin: -1, state: 'BAD_JSON' });
          else {
            io.emit({ event: 'CMD_RECEIVED', pin: -1, state: cmd });
            if (cmd === 'PING') io.emit({ event: 'PONG', pin: -1, state: mode });
            else if (cmd === 'SET_BLINK' && value) {
              const v = Number(value);
              if (!(v >= 50 && v <= 5000)) io.emit({ event: 'ERROR', pin: -1, state: 'RANGE' });
              else {
                blinkHalf = v;
                io.emit({ event: 'ACK', pin: 10, state: 'SET_BLINK', value: v });
              }
            } else if (cmd === 'SET_MODE' && value) {
              mode = value === 'MANUAL' ? 'MANUAL' : 'AUTO';
              io.emit({ event: 'MODE_CHANGED', pin: -1, state: mode });
            } else if (cmd === 'LED' && value) {
              if (mode !== 'MANUAL') io.emit({ event: 'ERROR', pin: 10, state: 'NOT_MANUAL' });
              else {
                setHeart(io, value === 'ON');
                io.emit({ event: 'ACK', pin: 10, state: 'LED' });
              }
            } else io.emit({ event: 'ERROR', pin: -1, state: 'UNKNOWN_CMD' });
          }
        }
      }
      if (mode === 'AUTO' && now - lastBlink >= blinkHalf) {
        lastBlink = now;
        setHeart(io, !heartOn);
      }
      if (pulse && now - pulseAt >= 500) {
        pulse = false;
        io.digitalWrite(13, 0);
        io.emit({ event: 'LED_STATE', pin: 13, state: 'OFF' });
      }
      if (now - lastStats >= 5000) {
        lastStats = now;
        const loops = io.loopIterations();
        io.emit({ event: 'LOOP_STATS', pin: -1, state: 'LOOPS_PER_SEC', value: Math.round((loops - loopsAtStats) / 5) });
        loopsAtStats = loops;
      }
    },
  };
}

/** Kit Projects 1 + 2 merged as students usually first write them: blocking. */
export function lab1aBlocking(): Firmware {
  let lastStats = 0;
  let loopsAtStats = 0;
  return {
    setup(io) {
      io.pinMode(10, 'OUTPUT');
      io.pinMode(13, 'OUTPUT');
      io.emit({ event: 'BOOT', pin: -1, state: 'KIT_P01_P02_BLOCKING' });
    },
    *loop(io): Generator<DelayToken, void, void> {
      const c = io.readChar();
      if (c === 65) {
        io.emit({ event: 'CMD_RECEIVED', pin: -1, state: 'A' });
        io.digitalWrite(13, 1);
        yield io.delay(500);
        io.digitalWrite(13, 0);
        yield io.delay(500);
        io.emit({ event: 'HELLO', pin: 13, state: 'Hello World!' });
      }
      io.digitalWrite(10, 1);
      io.emit({ event: 'LED_STATE', pin: 10, state: 'ON' });
      yield io.delay(1000);
      io.digitalWrite(10, 0);
      io.emit({ event: 'LED_STATE', pin: 10, state: 'OFF' });
      yield io.delay(1000);
      if (io.millis() - lastStats >= 5000) {
        const loops = io.loopIterations();
        io.emit({ event: 'LOOP_STATS', pin: -1, state: 'LOOPS_PER_SEC', value: Math.round(((loops - loopsAtStats) * 1000) / (io.millis() - lastStats)) });
        lastStats = io.millis();
        loopsAtStats = loops;
      }
    },
  };
}

// ---------------------------------------------------------------- Lab 1B
type TrafficState = 'GREEN' | 'GREEN_BLINK' | 'YELLOW' | 'RED' | 'NIGHT_FLASH';
export function lab1bTraffic(): Firmware {
  let state: TrafficState = 'RED';
  let enteredAt = 0;
  let lastToggle = 0;
  let toggles = 0;
  let pedPending = false;
  const ped = settleLatch(2);
  const lights = (io: UnoIO, r: boolean, y: boolean, g: boolean) => {
    io.digitalWrite(10, r);
    io.digitalWrite(7, y);
    io.digitalWrite(4, g);
  };
  const enter = (io: UnoIO, next: TrafficState) => {
    const prev = state;
    state = next;
    enteredAt = io.millis();
    lastToggle = enteredAt;
    toggles = 0;
    if (next === 'GREEN') lights(io, false, false, true);
    else if (next === 'GREEN_BLINK') lights(io, false, false, false);
    else if (next === 'YELLOW' || next === 'NIGHT_FLASH') lights(io, false, true, false);
    else lights(io, true, false, false);
    io.emit({ event: 'STATE_CHANGED', pin: -1, from: prev, state: next });
    if (next === 'RED' && pedPending) {
      pedPending = false;
      io.emit({ event: 'PED_SERVED', pin: 2, state: 'RED' });
    }
  };
  const onPed = (io: UnoIO) => {
    if (state === 'NIGHT_FLASH') return io.emit({ event: 'PED_REQUEST', pin: 2, state: 'IGNORED_NIGHT' });
    pedPending = true;
    io.emit({ event: 'PED_REQUEST', pin: 2, state });
  };
  return {
    setup(io) {
      [10, 7, 4].forEach((p) => io.pinMode(p, 'OUTPUT'));
      io.pinMode(2, 'INPUT');
      io.emit({ event: 'BOOT', pin: -1, state: 'LAB1B_TRAFFIC_FSM' });
      ped.attach(io);
      enter(io, 'GREEN');
    },
    loop(io) {
      const now = io.millis();
      if (ped.poll(io, 50)?.level === 1) onPed(io);
      const line = io.readLine();
      if (line) {
        const { cmd, value } = parseCommand(line);
        if (cmd === 'N') enter(io, 'NIGHT_FLASH');
        else if (cmd === 'R') enter(io, 'RED');
        else if (cmd === 'SET_MODE' && value) {
          io.emit({ event: 'MODE_CHANGED', pin: -1, state: value });
          enter(io, value === 'NIGHT' ? 'NIGHT_FLASH' : 'RED');
        } else if (cmd === 'PED') onPed(io);
        else io.emit({ event: 'ERROR', pin: -1, state: cmd ? 'UNKNOWN_CMD' : 'BAD_JSON' });
      }
      const inState = now - enteredAt;
      switch (state) {
        case 'GREEN':
          if (inState >= 5000 || (pedPending && inState >= 1000)) enter(io, 'GREEN_BLINK');
          break;
        case 'GREEN_BLINK':
          if (now - lastToggle >= 500) {
            lastToggle = now;
            toggles++;
            io.digitalWrite(4, toggles % 2 === 1);
            if (toggles >= 6) enter(io, 'YELLOW');
          }
          break;
        case 'YELLOW':
          if (inState >= 3000) enter(io, 'RED');
          break;
        case 'RED':
          if (inState >= 5000) enter(io, 'GREEN');
          break;
        case 'NIGHT_FLASH':
          if (now - lastToggle >= 500) {
            lastToggle = now;
            toggles++;
            io.digitalWrite(7, toggles % 2 === 0);
          }
          break;
      }
    },
  };
}

/** Kit Project 3 with a polled pedestrian button bolted on (what students write first). */
export function lab1bBlocking(): Firmware {
  let phase: string = 'RED';
  const go = (io: UnoIO, next: string) => {
    io.emit({ event: 'STATE_CHANGED', pin: -1, from: phase, state: next });
    phase = next;
  };
  return {
    setup(io) {
      [10, 7, 4].forEach((p) => io.pinMode(p, 'OUTPUT'));
      io.pinMode(2, 'INPUT');
      io.emit({ event: 'BOOT', pin: -1, state: 'KIT_P03_BLOCKING' });
    },
    *loop(io): Generator<DelayToken, void, void> {
      if (io.digitalRead(2) === 1) io.emit({ event: 'PED_REQUEST', pin: 2, state: phase });
      io.digitalWrite(4, 1);
      go(io, 'GREEN');
      yield io.delay(5000);
      io.digitalWrite(4, 0);
      go(io, 'GREEN_BLINK');
      for (let i = 0; i < 3; i++) {
        yield io.delay(500);
        io.digitalWrite(4, 1);
        yield io.delay(500);
        io.digitalWrite(4, 0);
      }
      io.digitalWrite(7, 1);
      go(io, 'YELLOW');
      yield io.delay(3000);
      io.digitalWrite(7, 0);
      io.digitalWrite(10, 1);
      go(io, 'RED');
      yield io.delay(5000);
      io.digitalWrite(10, 0);
    },
  };
}

// ---------------------------------------------------------------- Lab 2A
export function lab2aEdges(): Firmware {
  const btn = settleLatch(2);
  const tilt = { flag: false, at: 0, raw: 0, pending: false, stable: 0 as 0 | 1 };
  let ledOn = false;
  return {
    setup(io) {
      io.pinMode(2, 'INPUT');
      io.pinMode(3, 'INPUT');
      io.pinMode(11, 'OUTPUT');
      io.pinMode(8, 'OUTPUT');
      tilt.stable = io.digitalRead(3);
      io.digitalWrite(8, tilt.stable);
      io.emit({ event: 'BOOT', pin: -1, state: 'LAB2A_INTERRUPT_EDGES' });
      btn.attach(io);
      io.attachInterrupt(3, () => {
        tilt.flag = true;
        tilt.at = io.millis();
        tilt.raw++;
      }, 'CHANGE');
    },
    loop(io) {
      const now = io.millis();
      const b = btn.poll(io, 50);
      if (b?.level === 1) {
        ledOn = !ledOn;
        io.digitalWrite(11, ledOn);
        io.emit({ event: 'INPUT_EDGE', pin: 2, state: 'RISING', value: b.raw });
        io.emit({ event: 'LED_TOGGLED', pin: 11, state: ledOn ? 'ON' : 'OFF' });
      }
      if (tilt.flag) {
        tilt.flag = false;
        tilt.pending = true;
      }
      if (tilt.pending && now - tilt.at >= 50) {
        tilt.pending = false;
        const raw = tilt.raw;
        tilt.raw = 0;
        const level = io.digitalRead(3);
        if (level !== tilt.stable) {
          tilt.stable = level;
          io.digitalWrite(8, level);
          io.emit({ event: 'INPUT_EDGE', pin: 3, state: level ? 'RISING' : 'FALLING', value: raw });
        } else if (raw > 0) io.emit({ event: 'DEBOUNCE_FILTERED', pin: 3, state: 'GLITCH', value: raw });
      }
      const line = io.readLine();
      if (line) {
        const { cmd } = parseCommand(line);
        if (cmd === 'S' || cmd === 'STATUS') {
          io.emit({ event: 'STATUS', pin: 11, state: ledOn ? 'ON' : 'OFF' });
          io.emit({ event: 'STATUS', pin: 3, state: tilt.stable ? 'HIGH' : 'LOW' });
        } else io.emit({ event: 'ERROR', pin: -1, state: 'UNKNOWN_CMD' });
      }
    },
  };
}

/** Kit Project 4 polling with no debounce: every bounce edge toggles. */
export function lab2aBlocking(): Firmware {
  let last: 0 | 1 = 0;
  let ledOn = false;
  return {
    setup(io) {
      io.pinMode(2, 'INPUT');
      io.pinMode(11, 'OUTPUT');
      io.emit({ event: 'BOOT', pin: -1, state: 'KIT_P04_POLLING_NO_DEBOUNCE' });
    },
    *loop(io): Generator<DelayToken, void, void> {
      const v = io.digitalRead(2);
      if (v === 1 && last === 0) {
        ledOn = !ledOn;
        io.digitalWrite(11, ledOn);
        io.emit({ event: 'INPUT_EDGE', pin: 2, state: 'RISING', value: 1 });
        io.emit({ event: 'LED_TOGGLED', pin: 11, state: ledOn ? 'ON' : 'OFF' });
      }
      last = v;
      // the classic "debounce" students add first:
      yield io.delay(1);
    },
  };
}

// ---------------------------------------------------------------- Lab 2B
type AlarmState = 'IDLE' | 'ALARM_ON' | 'MUTED';
export function lab2bAlarm(): Firmware {
  let state: AlarmState = 'IDLE';
  const ir = edgeLatch();
  const sound = edgeLatch();
  let alarmAt = 0;
  let soundLedOn = false;
  let soundLedAt = 0;
  const enter = (io: UnoIO, next: AlarmState) => {
    if (next === state) return;
    const prev = state;
    state = next;
    io.digitalWrite(12, next === 'ALARM_ON');
    if (next === 'MUTED') io.noTone(8);
    io.emit({ event: 'STATE_CHANGED', pin: -1, from: prev, state: next });
  };
  return {
    setup(io) {
      io.pinMode(2, 'INPUT');
      io.pinMode(3, 'INPUT');
      [12, 8, 13].forEach((p) => io.pinMode(p, 'OUTPUT'));
      io.emit({ event: 'BOOT', pin: -1, state: 'LAB2B_IR_SOUND_ALARM' });
      io.attachInterrupt(2, ir.isr(io), 'FALLING');
      io.attachInterrupt(3, sound.isr(io), 'RISING');
    },
    loop(io) {
      const now = io.millis();
      if (ir.take(50) > 0) {
        io.emit({ event: 'OBSTACLE_DETECTED', pin: 2, state });
        if (state !== 'MUTED') {
          alarmAt = now;
          enter(io, 'ALARM_ON');
        }
      }
      const s = sound.take(50);
      if (s > 0) {
        io.emit({ event: 'SOUND_TRIGGERED', pin: 3, state, value: s });
        soundLedOn = true;
        soundLedAt = now;
        io.digitalWrite(13, 1);
        if (state !== 'MUTED') io.tone(8, 2000, 150);
      }
      const line = io.readLine();
      if (line) {
        const { cmd } = parseCommand(line);
        if (cmd === 'M' || cmd === 'MUTE') {
          enter(io, 'MUTED');
          io.emit({ event: 'ACK', pin: -1, state: 'MUTE' });
        } else if (cmd === 'U' || cmd === 'UNMUTE') {
          enter(io, 'IDLE');
          io.emit({ event: 'ACK', pin: -1, state: 'UNMUTE' });
        } else io.emit({ event: 'ERROR', pin: -1, state: 'UNKNOWN_CMD' });
      }
      if (state === 'ALARM_ON' && now - alarmAt >= 3000) {
        io.emit({ event: 'ALARM_OFF', pin: 12, state: 'TIMEOUT' });
        enter(io, 'IDLE');
      }
      if (soundLedOn && now - soundLedAt >= 3000) {
        soundLedOn = false;
        io.digitalWrite(13, 0);
      }
    },
  };
}

/** Kit Projects 14 + 15 combined: polled sensors, delay(3000) freezes. */
export function lab2bBlocking(): Firmware {
  let state: AlarmState = 'IDLE';
  const go = (io: UnoIO, next: AlarmState) => {
    if (next === state) return;
    io.emit({ event: 'STATE_CHANGED', pin: -1, from: state, state: next });
    state = next;
  };
  return {
    setup(io) {
      io.pinMode(2, 'INPUT');
      io.pinMode(3, 'INPUT');
      io.pinMode(12, 'OUTPUT');
      io.emit({ event: 'BOOT', pin: -1, state: 'KIT_P14_P15_BLOCKING' });
    },
    *loop(io): Generator<DelayToken, void, void> {
      const line = io.readLine();
      if (line) io.emit({ event: 'ACK', pin: -1, state: parseCommand(line).cmd });
      if (io.digitalRead(2) === 0) {
        io.emit({ event: 'OBSTACLE_DETECTED', pin: 2, state });
        io.digitalWrite(12, 1);
        go(io, 'ALARM_ON');
        yield io.delay(3000);
        io.digitalWrite(12, 0);
        io.emit({ event: 'ALARM_OFF', pin: 12, state: 'TIMEOUT' });
        go(io, 'IDLE');
      }
      if (io.digitalRead(3) === 1) {
        io.emit({ event: 'SOUND_TRIGGERED', pin: 3, state, value: 1 });
        io.digitalWrite(13, 1);
        yield io.delay(3000);
        io.digitalWrite(13, 0);
      }
    },
  };
}

// ---------------------------------------------------------------- Lab 3A
export function thermistorTenths(raw: number): number {
  if (raw <= 0 || raw >= 1023) return -999;
  const lnR = Math.log(10000 * (1024 / raw - 1));
  const k = 1 / (0.001129148 + (0.000234125 + 0.0000000876741 * lnR * lnR) * lnR);
  return Math.trunc((k - 273.15) * 10);
}
export function lab3aAnalog(): Firmware {
  let sensor: 'POT' | 'LDR' | 'THERM' = 'POT';
  let hot = false;
  let limit = 300;
  let lastReported = -100;
  let lastSample = 0;
  let lastTemp = 0;
  const rgb = (io: UnoIO, r: number, g: number, b: number) => {
    io.analogWrite(11, r);
    io.analogWrite(9, g);
    io.analogWrite(10, b);
  };
  const wheel = (io: UnoIO, raw: number) => {
    let pos = Math.trunc((raw * 767) / 1023);
    if (pos < 256) rgb(io, 255 - pos, pos, 0);
    else if (pos < 512) {
      pos -= 256;
      rgb(io, 0, 255 - pos, pos);
    } else {
      pos -= 512;
      rgb(io, pos, 0, 255 - pos);
    }
  };
  const select = (io: UnoIO, s: typeof sensor) => {
    sensor = s;
    lastReported = -100;
    hot = false;
    rgb(io, 0, 0, s === 'THERM' ? 255 : 0);
    io.emit({ event: 'ACK', pin: A0, state: s });
  };
  return {
    setup(io) {
      [11, 9, 10].forEach((p) => io.pinMode(p, 'OUTPUT'));
      io.emit({ event: 'BOOT', pin: -1, state: 'LAB3A_ANALOG_EVENTS' });
    },
    loop(io) {
      const now = io.millis();
      const line = io.readLine();
      if (line) {
        const { cmd, value } = parseCommand(line);
        if (cmd === 'P' || (cmd === 'SET_SENSOR' && value === 'POT')) select(io, 'POT');
        else if (cmd === 'L' || (cmd === 'SET_SENSOR' && value === 'LDR')) select(io, 'LDR');
        else if (cmd === 'T' || (cmd === 'SET_SENSOR' && value === 'THERM')) select(io, 'THERM');
        else if (cmd === 'SET_LIMIT' && value) {
          limit = Number(value) | 0;
          io.emit({ event: 'ACK', pin: A0, state: 'SET_LIMIT', value: limit });
        } else io.emit({ event: 'ERROR', pin: -1, state: 'UNKNOWN_CMD' });
      }
      if (now - lastSample >= 20) {
        lastSample = now;
        const raw = io.analogRead(A0);
        if (sensor !== 'THERM' && Math.abs(raw - lastReported) >= 8) {
          lastReported = raw;
          io.emit({ event: 'VALUE_CHANGED', pin: A0, state: sensor, value: raw });
          if (sensor === 'POT') wheel(io, raw);
          else rgb(io, Math.trunc((raw * 255) / 1023), 0, 0);
        }
        if (sensor === 'THERM' && now - lastTemp >= 1000) {
          lastTemp = now;
          const t10 = thermistorTenths(raw);
          io.emit({ event: 'TEMP_READING', pin: A0, state: hot ? 'HOT' : 'OK', value: t10 });
          if (!hot && t10 >= limit) {
            hot = true;
            rgb(io, 255, 0, 0);
            io.emit({ event: 'TEMP_THRESHOLD_EXCEEDED', pin: A0, state: 'HOT', value: t10 });
          } else if (hot && t10 <= limit - 20) {
            hot = false;
            rgb(io, 0, 0, 255);
            io.emit({ event: 'TEMP_NORMAL', pin: A0, state: 'OK', value: t10 });
          }
        }
      }
    },
  };
}

/** Kit Projects 8/9: blink + print every sample with delay(). */
export function lab3aBlocking(): Firmware {
  return {
    setup(io) {
      io.pinMode(13, 'OUTPUT');
      io.pinMode(11, 'OUTPUT');
      io.emit({ event: 'BOOT', pin: -1, state: 'KIT_P08_BLOCKING' });
    },
    *loop(io): Generator<DelayToken, void, void> {
      const line = io.readLine();
      if (line) io.emit({ event: 'ACK', pin: A0, state: parseCommand(line).value || parseCommand(line).cmd });
      io.digitalWrite(13, 1);
      yield io.delay(50);
      io.digitalWrite(13, 0);
      yield io.delay(50);
      const raw = io.analogRead(A0);
      io.analogWrite(11, Math.trunc((raw * 255) / 1023));
      io.emit({ event: 'VALUE_CHANGED', pin: A0, state: 'POT', value: raw });
    },
  };
}

// ---------------------------------------------------------------- Lab 3B
type ThresholdState = 'NORMAL' | 'ALERT' | 'ALERT_MUTED';
export function lab3bThreshold(): Firmware {
  let sensor: 'WATER' | 'SOIL' = 'WATER';
  let state: ThresholdState = 'NORMAL';
  let muted = false;
  let history = 0;
  let lastSample = 0;
  let lastSoilReport = 0;
  let lastBeep = 0;
  let beepHalf = 500;
  let buzzer = false;
  const setBuzzer = (io: UnoIO, on: boolean) => {
    buzzer = on;
    io.digitalWrite(12, on);
  };
  const enter = (io: UnoIO, next: ThresholdState) => {
    if (next === state) return;
    const prev = state;
    state = next;
    if (next !== 'ALERT') setBuzzer(io, false);
    lastBeep = io.millis();
    io.emit({ event: 'STATE_CHANGED', pin: -1, from: prev, state: next });
  };
  const raise = (io: UnoIO, half: number) => {
    beepHalf = half;
    enter(io, muted ? 'ALERT_MUTED' : 'ALERT');
  };
  return {
    setup(io) {
      io.pinMode(12, 'OUTPUT');
      io.emit({ event: 'BOOT', pin: -1, state: 'LAB3B_WATER_SOIL_EVENTS' });
    },
    loop(io) {
      const now = io.millis();
      const line = io.readLine();
      if (line) {
        const { cmd, value } = parseCommand(line);
        if (cmd === 'M' || cmd === 'MUTE') {
          muted = true;
          if (state === 'ALERT') enter(io, 'ALERT_MUTED');
          io.emit({ event: 'ACK', pin: 12, state: 'MUTE' });
        } else if (cmd === 'U' || cmd === 'UNMUTE') {
          muted = false;
          if (state === 'ALERT_MUTED') enter(io, 'ALERT');
          io.emit({ event: 'ACK', pin: 12, state: 'UNMUTE' });
        } else if (cmd === 'W' || (cmd === 'SET_SENSOR' && value === 'WATER')) {
          sensor = 'WATER';
          history = 0;
          enter(io, 'NORMAL');
          io.emit({ event: 'ACK', pin: A0, state: 'WATER' });
        } else if (cmd === 'S' || (cmd === 'SET_SENSOR' && value === 'SOIL')) {
          sensor = 'SOIL';
          lastSoilReport = 0;
          enter(io, 'NORMAL');
          io.emit({ event: 'ACK', pin: A0, state: 'SOIL' });
        } else io.emit({ event: 'ERROR', pin: -1, state: 'UNKNOWN_CMD' });
      }
      if (now - lastSample >= 50) {
        lastSample = now;
        const v = io.analogRead(A0);
        if (sensor === 'WATER') {
          if (Math.abs(v - history) > 10) {
            history = v;
            io.emit({ event: 'WATER_LEVEL_CHANGED', pin: A0, state: state === 'NORMAL' ? 'NORMAL' : 'ALERT', value: v });
          }
          if (state === 'NORMAL' && v >= 600) {
            io.emit({ event: 'FLOOD_ALERT', pin: A0, state: 'HIGH', value: v });
            raise(io, 150);
          } else if (state !== 'NORMAL' && v < 550) {
            io.emit({ event: 'WATER_OK', pin: A0, state: 'LOW', value: v });
            enter(io, 'NORMAL');
          }
        } else {
          if (now - lastSoilReport >= 2000) {
            lastSoilReport = now;
            io.emit({ event: 'SOIL_READING', pin: A0, state: v > 900 ? 'DRY' : 'WET', value: v });
          }
          if (state === 'NORMAL' && v > 900) {
            io.emit({ event: 'SOIL_DRY_ALERT', pin: A0, state: 'DRY', value: v });
            raise(io, 500);
          } else if (state !== 'NORMAL' && v < 850) {
            io.emit({ event: 'SOIL_OK', pin: A0, state: 'WET', value: v });
            enter(io, 'NORMAL');
          }
        }
      }
      if (state === 'ALERT' && now - lastBeep >= beepHalf) {
        lastBeep = now;
        setBuzzer(io, !buzzer);
      }
    },
  };
}

/** Kit Project 16: soil buzzer with delay(500) on/off; mute commands wait. */
export function lab3bBlocking(): Firmware {
  let muted = false;
  return {
    setup(io) {
      io.pinMode(12, 'OUTPUT');
      io.emit({ event: 'BOOT', pin: -1, state: 'KIT_P16_BLOCKING' });
    },
    *loop(io): Generator<DelayToken, void, void> {
      const line = io.readLine();
      if (line) {
        const { cmd } = parseCommand(line);
        if (cmd === 'M' || cmd === 'MUTE') muted = true;
        if (cmd === 'U' || cmd === 'UNMUTE') muted = false;
        io.emit({ event: 'ACK', pin: 12, state: cmd });
      }
      const v = io.analogRead(A0);
      if (v > 900) {
        io.emit({ event: 'SOIL_DRY_ALERT', pin: A0, state: 'DRY', value: v });
        if (!muted) io.digitalWrite(12, 1);
        yield io.delay(500);
        io.digitalWrite(12, 0);
        yield io.delay(500);
        io.println("I'm thirsty");
      } else io.digitalWrite(12, 0);
      io.emit({ event: 'SOIL_READING', pin: A0, state: v > 900 ? 'DRY' : 'WET', value: v });
      yield io.delay(1);
    },
  };
}

// ---------------------------------------------------------------- Lab 4A
export const SEG_PINS_4A = [12, 6, 5, 10, 11, 8, 9, 4]; // a b c d e f g dp (a moved to D12)
export const GLYPHS = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f, 0x79];
export function lab4aSevenSeg(): Firmware {
  let mode: 'COUNT' | 'TEMP' = 'COUNT';
  let counter = 0;
  let temp = 0;
  let hum = 0;
  let dhtOk = false;
  let shown = -1;
  let shownDp = false;
  let lastDht = 0;
  const btn = settleLatch(2);
  const refresh = (io: UnoIO) => {
    let glyph: number;
    let dp = false;
    if (!dhtOk && mode === 'TEMP') glyph = 10;
    else if (mode === 'TEMP') {
      glyph = Math.abs(temp) % 10;
      dp = hum > 70;
    } else glyph = counter;
    if (glyph === shown && dp === shownDp) return;
    shown = glyph;
    shownDp = dp;
    const bits = GLYPHS[glyph];
    for (let i = 0; i < 7; i++) io.digitalWrite(SEG_PINS_4A[i], ((bits >> i) & 1) as 0 | 1);
    io.digitalWrite(SEG_PINS_4A[7], dp);
    io.emit({ event: 'DISPLAY_UPDATED', pin: 12, state: mode, value: glyph === 10 ? -1 : glyph });
  };
  return {
    setup(io) {
      SEG_PINS_4A.forEach((p) => io.pinMode(p, 'OUTPUT'));
      io.pinMode(2, 'INPUT');
      io.emit({ event: 'BOOT', pin: -1, state: 'LAB4A_SEVENSEG_DHT11' });
      btn.attach(io);
      refresh(io);
    },
    loop(io) {
      const now = io.millis();
      if (btn.poll(io, 50)?.level === 1) {
        counter = (counter + 1) % 10;
        mode = 'COUNT';
        io.emit({ event: 'COUNTER_CHANGED', pin: 2, state: 'COUNT', value: counter });
        refresh(io);
      }
      const line = io.readLine();
      if (line) {
        const { cmd, value } = parseCommand(line);
        if (cmd === 'T' || (cmd === 'SHOW' && value === 'TEMP')) mode = 'TEMP';
        else if (cmd === 'C' || (cmd === 'SHOW' && value === 'COUNT')) mode = 'COUNT';
        else {
          io.emit({ event: 'ERROR', pin: -1, state: 'UNKNOWN_CMD' });
          return;
        }
        io.emit({ event: 'ACK', pin: -1, state: mode });
        refresh(io);
      }
      if (now - lastDht >= 1000) {
        lastDht = now;
        const r = io.dhtRead(7);
        dhtOk = r.status === 'OK';
        if (dhtOk) {
          temp = r.temp;
          hum = r.hum;
        }
        io.emit({ event: 'DHT_READ', pin: 7, state: r.status, temp, hum });
        refresh(io);
      }
    },
  };
}

/** Kit Projects 12 + 17: digits cycle with delay(1000), DHT read blocks the display. */
export function lab4aBlocking(): Firmware {
  let digit = 0;
  return {
    setup(io) {
      SEG_PINS_4A.forEach((p) => io.pinMode(p, 'OUTPUT'));
      io.pinMode(2, 'INPUT');
      io.emit({ event: 'BOOT', pin: -1, state: 'KIT_P12_P17_BLOCKING' });
    },
    *loop(io): Generator<DelayToken, void, void> {
      const bits = GLYPHS[digit];
      for (let i = 0; i < 7; i++) io.digitalWrite(SEG_PINS_4A[i], ((bits >> i) & 1) as 0 | 1);
      io.emit({ event: 'DISPLAY_UPDATED', pin: 12, state: 'COUNT', value: digit });
      if (io.digitalRead(2) === 1) io.emit({ event: 'COUNTER_CHANGED', pin: 2, state: 'COUNT', value: digit });
      digit = (digit + 1) % 10;
      const r = io.dhtRead(7);
      io.emit({ event: 'DHT_READ', pin: 7, state: r.status, temp: r.temp, hum: r.hum });
      yield io.delay(1000);
    },
  };
}

// ---------------------------------------------------------------- Lab 5 capstone
type EnvState = 'BOOT' | 'MONITORING' | 'WARNING' | 'ALARM' | 'MUTED';
export function lab5Capstone(): Firmware {
  let state: EnvState = 'BOOT';
  let enteredAt = 0;
  let lastSnapshot = 0;
  let lastBeep = 0;
  let buzzer = false;
  let limit = 30;
  let temp = 0;
  let hum = 0;
  let soil = 0;
  const ir = edgeLatch();
  const btn = settleLatch(3);
  const show = (io: UnoIO, s: EnvState) => {
    io.digitalWrite(4, s === 'MONITORING');
    io.digitalWrite(6, s === 'WARNING');
    io.digitalWrite(10, s === 'ALARM' || s === 'MUTED');
    if (s !== 'ALARM') {
      buzzer = false;
      io.digitalWrite(12, 0);
    }
  };
  const enter = (io: UnoIO, next: EnvState) => {
    if (next === state) return;
    const prev = state;
    state = next;
    enteredAt = io.millis();
    show(io, next);
    io.emit({ event: 'STATE_CHANGED', pin: -1, from: prev, state: next });
  };
  const isWarn = () => temp >= limit || soil > 900;
  const isClear = () => temp <= limit - 2 && soil < 850;
  const isCritical = () => temp >= limit + 5;
  const ack = (io: UnoIO, source: string) => {
    io.emit({ event: 'BUTTON_PRESSED', pin: 3, state: source });
    if (state === 'ALARM') enter(io, 'MUTED');
  };
  return {
    setup(io) {
      [4, 6, 10, 12].forEach((p) => io.pinMode(p, 'OUTPUT'));
      io.pinMode(2, 'INPUT');
      io.pinMode(3, 'INPUT');
      io.emit({ event: 'BOOT', pin: -1, state: 'LAB5_SMART_ENV' });
      io.attachInterrupt(2, ir.isr(io), 'FALLING');
      btn.attach(io);
      enteredAt = io.millis();
    },
    loop(io) {
      const now = io.millis();
      if (ir.take(50) > 0) {
        io.emit({ event: 'OBSTACLE_DETECTED', pin: 2, state });
        if (state === 'WARNING') enter(io, 'ALARM');
      }
      if (btn.poll(io, 50)?.level === 1) ack(io, 'BUTTON');
      const line = io.readLine();
      if (line) {
        const { cmd, value } = parseCommand(line);
        if (cmd === 'M' || cmd === 'MUTE') {
          ack(io, 'SERIAL');
          io.emit({ event: 'ACK', pin: -1, state: 'MUTE' });
        } else if (cmd === 'R' || cmd === 'RESET') {
          enter(io, 'MONITORING');
          io.emit({ event: 'ACK', pin: -1, state: 'RESET' });
        } else if (cmd === 'SET_TEMP_LIMIT' && value) {
          limit = Number(value) | 0;
          io.emit({ event: 'ACK', pin: 7, state: 'SET_TEMP_LIMIT', value: limit });
        } else if (cmd === 'S' || cmd === 'STATUS') io.emit({ event: 'STATUS', pin: -1, state });
        else io.emit({ event: 'ERROR', pin: -1, state: 'UNKNOWN_CMD' });
      }
      if (state === 'BOOT' && now - enteredAt >= 2000) enter(io, 'MONITORING');
      if (state !== 'BOOT' && now - lastSnapshot >= 2000) {
        lastSnapshot = now;
        const r = io.dhtRead(7);
        if (r.status === 'OK') {
          temp = r.temp;
          hum = r.hum;
        } else io.emit({ event: 'DHT_ERROR', pin: 7, state: r.status });
        soil = io.analogRead(A0);
        io.emit({ event: 'SENSOR_SNAPSHOT', pin: -1, state, temp, hum, soil });
        if (state === 'MONITORING') {
          if (isCritical()) enter(io, 'ALARM');
          else if (isWarn()) enter(io, 'WARNING');
        } else if (state === 'WARNING') {
          if (isCritical()) enter(io, 'ALARM');
          else if (isClear()) enter(io, 'MONITORING');
        } else if ((state === 'ALARM' || state === 'MUTED') && isClear()) enter(io, 'MONITORING');
      }
      if (state === 'ALARM' && now - lastBeep >= 250) {
        lastBeep = now;
        buzzer = !buzzer;
        io.digitalWrite(12, buzzer);
      }
    },
  };
}
