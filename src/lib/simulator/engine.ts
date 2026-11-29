import type { EventFrame } from '../../types/db';
import { serializeFrame } from '../protocol';

/**
 * Virtual Arduino Uno (ATmega328P) used by the Kit Simulator.
 *  - 1 ms virtual clock; loop() is invoked once per ms when not blocked.
 *  - Firmware loop() may be a generator: `yield io.delay(500)` models a blocking delay().
 *    While blocked, ISRs still fire (as on real hardware) but polled inputs are missed,
 *    and the simulator emits SIM_* diagnostic frames so students can SEE the starvation.
 *  - Input pins have real edge semantics (RISING/FALLING/CHANGE) and optional switch bounce.
 */

export type Level = 0 | 1;
export type IntMode = 'RISING' | 'FALLING' | 'CHANGE';
export type AnalogSensor = 'POT' | 'LDR' | 'THERM' | 'WATER' | 'SOIL';
export type DhtStatus = 'OK' | 'CHECKSUM_ERROR' | 'TIMEOUT';

export interface DelayToken {
  __delay: true;
  ms: number;
}

export interface UnoIO {
  millis(): number;
  pinMode(pin: number, mode: 'INPUT' | 'OUTPUT' | 'INPUT_PULLUP'): void;
  digitalWrite(pin: number, v: Level | boolean): void;
  digitalRead(pin: number): Level;
  analogRead(pin: number): number;
  analogWrite(pin: number, v: number): void;
  tone(pin: number, freq: number, durationMs?: number): void;
  noTone(pin: number): void;
  attachInterrupt(pin: number, handler: () => void, mode: IntMode): void;
  /** Serial.println of a JSON frame; ms is stamped automatically */
  emit(frame: Omit<EventFrame, 'ms'>): void;
  /** Serial.println of arbitrary text (original kit sketches) */
  println(text: string): void;
  /** Non-blocking line read (pollSerialLine semantics). */
  readLine(): string | null;
  /** Serial.read(): one byte or -1 */
  readChar(): number;
  dhtRead(pin: number): { status: DhtStatus; temp: number; hum: number };
  delay(ms: number): DelayToken;
  /** Estimated real loop() iterations since boot (for LOOP_STATS frames). */
  loopIterations(): number;
}

export interface Firmware {
  setup(io: UnoIO): void;
  loop(io: UnoIO): void | Generator<DelayToken, void, void>;
}

export interface KitInputs {
  pot: number;
  ldr: number;
  thermC: number;
  water: number;
  soil: number;
  a0Source: AnalogSensor;
  dhtTemp: number;
  dhtHum: number;
  dhtFault: DhtStatus;
  noise: boolean;
}

export interface SimSnapshot {
  ms: number;
  digitalOut: Record<number, Level>;
  pwm: Record<number, number>;
  tone: { pin: number; freq: number } | null;
  inputLevels: Record<number, Level>;
  blocked: boolean;
  blockedFor: number;
}

export type LineListener = (line: string, frame: EventFrame | null) => void;

/** Real Uno does roughly this many empty loop() iterations per ms with a few millis() checks. */
const LOOPS_PER_MS = 95;

export function thermistorRawFromC(tempC: number): number {
  // Inverse of the kit's Steinhart-Hart: search the ADC value that yields tempC.
  const toC = (raw: number) => {
    const lnR = Math.log(10000 * (1024 / raw - 1));
    const k = 1 / (0.001129148 + (0.000234125 + 0.0000000876741 * lnR * lnR) * lnR);
    return k - 273.15;
  };
  let lo = 1;
  let hi = 1022;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (toC(mid) < tempC) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export class UnoSim {
  now = 0;
  private fw: Firmware;
  private gen: Generator<DelayToken, void, void> | null = null;
  private wakeAt = 0;
  private blockedSince = -1;
  private loops = 0;
  private outputs: Record<number, Level> = {};
  private pwm: Record<number, number> = {};
  private toneState: { pin: number; freq: number; until: number } | null = null;
  private inputLevels: Record<number, Level> = {};
  private modes: Record<number, string> = {};
  private isrs = new Map<number, { handler: () => void; mode: IntMode }>();
  private scheduled: { at: number; pin: number; level: Level }[] = [];
  private rxLines: { line: string; at: number }[] = [];
  private rxChars: number[] = [];
  private listeners = new Set<LineListener>();
  private rng = 1234567;
  inputs: KitInputs;
  readonly io: UnoIO;

  constructor(fw: Firmware, inputs: KitInputs, initialLevels: Record<number, Level> = {}) {
    this.fw = fw;
    this.inputs = { ...inputs };
    this.inputLevels = { ...initialLevels };
    this.io = this.makeIO();
  }

  private booted = false;
  /** Runs setup() at millis() == 0 (deferred so listeners attached after construction see BOOT). */
  boot() {
    if (this.booted) return;
    this.booted = true;
    this.fw.setup(this.io);
  }

  onLine(l: LineListener) {
    this.listeners.add(l);
    return () => this.listeners.delete(l);
  }

  private out(line: string, frame: EventFrame | null) {
    for (const l of this.listeners) l(line, frame);
  }

  private diag(event: string, pin: number, value: number) {
    const frame: EventFrame = { event, pin, state: 'DIAGNOSTIC', value, ms: this.now };
    this.out(serializeFrame(frame), frame);
  }

  private random() {
    this.rng = (this.rng * 1103515245 + 12345) & 0x7fffffff;
    return this.rng / 0x7fffffff;
  }

  get blocked() {
    return this.gen !== null && this.now < this.wakeAt;
  }

  private makeIO(): UnoIO {
    const sim = this;
    return {
      millis: () => sim.now,
      pinMode: (pin, mode) => {
        sim.modes[pin] = mode;
        if (mode === 'INPUT_PULLUP' && sim.inputLevels[pin] === undefined) sim.inputLevels[pin] = 1;
      },
      digitalWrite: (pin, v) => {
        sim.outputs[pin] = v ? 1 : 0;
        delete sim.pwm[pin];
      },
      digitalRead: (pin) => (sim.inputLevels[pin] ?? 0) as Level,
      analogRead: (pin) => sim.readAnalog(pin),
      analogWrite: (pin, v) => {
        const c = Math.max(0, Math.min(255, Math.round(v)));
        sim.pwm[pin] = c;
        sim.outputs[pin] = c > 0 ? 1 : 0;
      },
      tone: (pin, freq, durationMs) => {
        sim.toneState = { pin, freq, until: durationMs ? sim.now + durationMs : Number.POSITIVE_INFINITY };
      },
      noTone: () => {
        sim.toneState = null;
      },
      attachInterrupt: (pin, handler, mode) => {
        if (pin !== 2 && pin !== 3) throw new Error(`Uno has external interrupts only on D2/D3 (got D${pin})`);
        sim.isrs.set(pin, { handler, mode });
      },
      emit: (partial) => {
        const frame = { ...partial, ms: sim.now } as EventFrame;
        sim.out(serializeFrame(frame), frame);
      },
      println: (text) => sim.out(text, null),
      readLine: () => {
        const head = sim.rxLines[0];
        if (!head || head.at > sim.now) return null;
        sim.rxLines.shift();
        const waited = sim.now - head.at;
        if (waited > 20) sim.diag('SIM_RX_LATENCY', -1, waited);
        return head.line;
      },
      readChar: () => {
        // Serial.read() for original kit sketches: consume queued lines byte by byte
        if (!sim.rxChars.length) {
          const head = sim.rxLines[0];
          if (!head || head.at > sim.now) return -1;
          sim.rxLines.shift();
          const waited = sim.now - head.at;
          if (waited > 20) sim.diag('SIM_RX_LATENCY', -1, waited);
          sim.rxChars.push(...[...head.line].map((c) => c.charCodeAt(0)), 10);
        }
        return sim.rxChars.shift() ?? -1;
      },
      dhtRead: () => {
        const status = sim.inputs.dhtFault;
        return { status, temp: Math.round(sim.inputs.dhtTemp), hum: Math.round(sim.inputs.dhtHum) };
      },
      delay: (ms) => ({ __delay: true, ms }),
      loopIterations: () => sim.loops,
    };
  }

  readAnalog(pin: number): number {
    if (pin !== 14) return 0; // only A0 is wired in the kit labs
    const s = this.inputs;
    let v: number;
    switch (s.a0Source) {
      case 'POT': v = s.pot; break;
      case 'LDR': v = s.ldr; break;
      case 'THERM': v = thermistorRawFromC(s.thermC); break;
      case 'WATER': v = s.water; break;
      case 'SOIL': v = s.soil; break;
    }
    if (s.noise) v += Math.round((this.random() - 0.5) * 6);
    return Math.max(0, Math.min(1023, Math.round(v)));
  }

  /** Sets an input pin level now, firing ISRs and blocked-poll diagnostics. */
  setInput(pin: number, level: Level) {
    this.boot();
    const prev = this.inputLevels[pin] ?? 0;
    this.inputLevels[pin] = level;
    if (prev === level) return;
    const isr = this.isrs.get(pin);
    if (isr) {
      const rising = prev === 0 && level === 1;
      if (isr.mode === 'CHANGE' || (isr.mode === 'RISING' && rising) || (isr.mode === 'FALLING' && !rising)) isr.handler();
    } else if (this.blocked) {
      this.diag('SIM_INPUT_DURING_DELAY', pin, this.now - this.blockedSince);
    }
  }

  /** Mechanical switch press/release with optional contact bounce (edges ~1-3 ms apart). */
  actuate(pin: number, level: Level, bounce: boolean) {
    if (!bounce) {
      this.setInput(pin, level);
      return;
    }
    const other: Level = level ? 0 : 1;
    const pattern = [0, 1, 2, 4, 5, 8];
    pattern.forEach((dt, i) => this.scheduled.push({ at: this.now + dt, pin, level: i % 2 === 0 ? level : other }));
    this.scheduled.push({ at: this.now + 9, pin, level });
    this.scheduled.sort((a, b) => a.at - b.at);
  }

  /** A pulse such as a clap on the sound sensor's DO pin (several fast edges). */
  pulse(pin: number, activeLevel: Level, widthMs: number, chatter: boolean) {
    const idle: Level = activeLevel ? 0 : 1;
    const steps = chatter ? [0, 2, 3, 6, 7] : [0];
    steps.forEach((dt, i) => this.scheduled.push({ at: this.now + dt, pin, level: i % 2 === 0 ? activeLevel : idle }));
    this.scheduled.push({ at: this.now + widthMs, pin, level: idle });
    this.scheduled.sort((a, b) => a.at - b.at);
  }

  sendLine(line: string) {
    this.rxLines.push({ line, at: this.now });
  }

  step() {
    if (!this.booted) this.boot();
    this.now++;
    while (this.scheduled.length && this.scheduled[0].at <= this.now) {
      const s = this.scheduled.shift()!;
      this.setInput(s.pin, s.level);
    }
    if (this.toneState && this.now >= this.toneState.until) this.toneState = null;

    if (this.gen) {
      if (this.now < this.wakeAt) return;
      this.resume();
      return;
    }
    const r = this.fw.loop(this.io);
    if (r && typeof (r as Generator).next === 'function') {
      this.gen = r as Generator<DelayToken, void, void>;
      this.resume();
    } else {
      this.loops += LOOPS_PER_MS;
    }
  }

  private resume() {
    const g = this.gen!;
    const res = g.next();
    if (res.done) {
      this.gen = null;
      this.blockedSince = -1;
      this.loops += 1;
      return;
    }
    if (this.blockedSince < 0) this.blockedSince = this.now;
    this.wakeAt = this.now + Math.max(1, res.value.ms);
  }

  runFor(ms: number) {
    for (let i = 0; i < ms; i++) this.step();
  }

  snapshot(): SimSnapshot {
    return {
      ms: this.now,
      digitalOut: { ...this.outputs },
      pwm: { ...this.pwm },
      tone: this.toneState ? { pin: this.toneState.pin, freq: this.toneState.freq } : null,
      inputLevels: { ...this.inputLevels },
      blocked: this.blocked,
      blockedFor: this.blocked ? this.now - this.blockedSince : 0,
    };
  }
}

export const DEFAULT_INPUTS: KitInputs = {
  pot: 512,
  ldr: 600,
  thermC: 24,
  water: 120,
  soil: 450,
  a0Source: 'POT',
  dhtTemp: 25,
  dhtHum: 55,
  dhtFault: 'OK',
  noise: true,
};
