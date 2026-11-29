import type { FirmwareId } from '../../types/db';
import { buildCommand } from '../protocol';
import { DEFAULT_INPUTS, UnoSim, type AnalogSensor, type Firmware, type KitInputs, type Level } from './engine';
import * as fw from './firmwares';

export type ComponentSpec =
  | { kind: 'led'; pin: number; color: 'red' | 'yellow' | 'green' | 'blue'; label: string }
  | { kind: 'rgb'; r: number; g: number; b: number; label: string }
  | { kind: 'buzzer'; pin: number; type: 'active' | 'passive'; label: string }
  | { kind: 'sevenseg'; pins: number[]; label: string }
  | { kind: 'button'; pin: number; label: string }
  | { kind: 'tilt'; pin: number; label: string }
  | { kind: 'ir'; pin: number; label: string }
  | { kind: 'sound'; pin: number; label: string }
  | { kind: 'analog'; options: AnalogSensor[]; label: string }
  | { kind: 'dht'; pin: number; label: string };

export type ScenarioStep =
  | { at: number; do: 'tap'; pin: number; holdMs?: number; bounce?: boolean; note: string }
  | { at: number; do: 'level'; pin: number; level: Level; bounce?: boolean; note: string }
  | { at: number; do: 'clap'; pin: number; note: string }
  | { at: number; do: 'set'; patch: Partial<KitInputs>; note: string }
  | { at: number; do: 'send'; line: string; note: string };

export interface FirmwareSpec {
  id: FirmwareId;
  title: string;
  create: () => Firmware;
  createBlocking?: () => Firmware;
  blockingLabel?: string;
  components: ComponentSpec[];
  initialLevels: Record<number, Level>;
  initialInputs: Partial<KitInputs>;
  /** command the host sends when the A0 wiring selector changes */
  sensorCommand?: (s: AnalogSensor) => string | null;
  quickCommands: { label: string; line: string }[];
  scenario: ScenarioStep[];
  scenarioDurationMs: number;
}

const led = (pin: number, color: 'red' | 'yellow' | 'green' | 'blue', label: string): ComponentSpec => ({ kind: 'led', pin, color, label });

export const FIRMWARE_SPECS: Record<FirmwareId, FirmwareSpec> = {
  lab1a_serial: {
    id: 'lab1a_serial',
    title: 'Serial Event Dispatcher',
    create: fw.lab1aSerial,
    createBlocking: fw.lab1aBlocking,
    blockingLabel: 'Kit Projects 1 + 2 (delay)',
    components: [led(13, 'yellow', 'LED_BUILTIN D13'), led(10, 'red', 'Heartbeat LED D10')],
    initialLevels: {},
    initialInputs: {},
    quickCommands: [
      { label: "'A'", line: 'A' },
      { label: 'PING', line: buildCommand('PING') },
      { label: 'Blink 250 ms', line: buildCommand('SET_BLINK', 250) },
      { label: 'Blink 1000 ms', line: buildCommand('SET_BLINK', 1000) },
      { label: 'MANUAL', line: buildCommand('SET_MODE', 'MANUAL') },
      { label: 'AUTO', line: buildCommand('SET_MODE', 'AUTO') },
      { label: 'LED ON', line: buildCommand('LED', 'ON') },
      { label: 'LED OFF', line: buildCommand('LED', 'OFF') },
    ],
    scenario: [
      { at: 1500, do: 'send', line: 'A', note: "Send 'A' (Project 1)" },
      { at: 3000, do: 'send', line: buildCommand('PING'), note: 'PING' },
      { at: 4000, do: 'send', line: buildCommand('SET_BLINK', 250), note: 'Heartbeat 250 ms' },
      { at: 7000, do: 'send', line: buildCommand('SET_MODE', 'MANUAL'), note: 'MANUAL mode' },
      { at: 7500, do: 'send', line: buildCommand('LED', 'ON'), note: 'LED ON' },
      { at: 8500, do: 'send', line: buildCommand('SET_MODE', 'AUTO'), note: 'AUTO mode' },
      { at: 10500, do: 'send', line: 'A', note: "Send 'A' again" },
    ],
    scenarioDurationMs: 11000,
  },
  lab1b_traffic: {
    id: 'lab1b_traffic',
    title: 'Traffic Light FSM',
    create: fw.lab1bTraffic,
    createBlocking: fw.lab1bBlocking,
    blockingLabel: 'Kit Project 3 (delay + polled button)',
    components: [led(10, 'red', 'Red D10'), led(7, 'yellow', 'Yellow D7'), led(4, 'green', 'Green D4'), { kind: 'button', pin: 2, label: 'Pedestrian button D2 (INT0)' }],
    initialLevels: { 2: 0 },
    initialInputs: {},
    quickCommands: [
      { label: 'PED (software)', line: buildCommand('PED') },
      { label: 'NIGHT', line: buildCommand('SET_MODE', 'NIGHT') },
      { label: 'AUTO', line: buildCommand('SET_MODE', 'AUTO') },
    ],
    scenario: [
      { at: 2000, do: 'tap', pin: 2, holdMs: 180, bounce: true, note: 'Pedestrian presses button (bouncy)' },
      { at: 15000, do: 'tap', pin: 2, holdMs: 150, bounce: true, note: 'Second pedestrian during GREEN' },
    ],
    scenarioDurationMs: 30000,
  },
  lab2a_edges: {
    id: 'lab2a_edges',
    title: 'Interrupt Edge Events',
    create: fw.lab2aEdges,
    createBlocking: fw.lab2aBlocking,
    blockingLabel: 'Kit Project 4 (polling, no debounce)',
    components: [{ kind: 'button', pin: 2, label: 'Button D2 (INT0, RISING)' }, { kind: 'tilt', pin: 3, label: 'Tilt switch D3 (INT1, CHANGE)' }, led(11, 'red', 'LED D11'), led(8, 'green', 'Tilt LED D8')],
    initialLevels: { 2: 0, 3: 0 },
    initialInputs: {},
    quickCommands: [{ label: 'STATUS', line: 'S' }],
    scenario: [
      { at: 1000, do: 'tap', pin: 2, holdMs: 200, bounce: true, note: 'Bouncy press #1' },
      { at: 2500, do: 'tap', pin: 2, holdMs: 120, bounce: true, note: 'Bouncy press #2' },
      { at: 3000, do: 'level', pin: 3, level: 1, bounce: true, note: 'Tilt the switch' },
      { at: 4000, do: 'tap', pin: 2, holdMs: 150, bounce: true, note: 'Bouncy press #3' },
      { at: 5500, do: 'level', pin: 3, level: 0, bounce: true, note: 'Level the switch' },
      { at: 6000, do: 'send', line: 'S', note: 'STATUS request' },
    ],
    scenarioDurationMs: 7000,
  },
  lab2b_alarm: {
    id: 'lab2b_alarm',
    title: 'IR + Sound Async Alarm',
    create: fw.lab2bAlarm,
    createBlocking: fw.lab2bBlocking,
    blockingLabel: 'Kit Projects 14 + 15 (delay 3000)',
    components: [
      { kind: 'ir', pin: 2, label: 'IR obstacle OUT D2 (active-LOW)' },
      { kind: 'sound', pin: 3, label: 'Sound DO D3 (RISING)' },
      { kind: 'buzzer', pin: 12, type: 'active', label: 'Active buzzer D12' },
      { kind: 'buzzer', pin: 8, type: 'passive', label: 'Passive buzzer D8 (tone)' },
      led(13, 'yellow', 'Sound LED D13'),
    ],
    initialLevels: { 2: 1, 3: 0 },
    initialInputs: {},
    quickCommands: [
      { label: "MUTE 'M'", line: 'M' },
      { label: "UNMUTE 'U'", line: 'U' },
      { label: 'MUTE (JSON)', line: buildCommand('MUTE') },
    ],
    scenario: [
      { at: 1000, do: 'level', pin: 2, level: 0, note: 'Hand in front of IR sensor' },
      { at: 1300, do: 'level', pin: 2, level: 1, note: 'Hand removed' },
      { at: 2000, do: 'clap', pin: 3, note: 'Clap near sound sensor' },
      { at: 2500, do: 'level', pin: 2, level: 0, note: 'Obstacle again (retrigger)' },
      { at: 2700, do: 'level', pin: 2, level: 1, note: 'Removed' },
      { at: 4500, do: 'send', line: 'M', note: 'Mute' },
      { at: 5000, do: 'level', pin: 2, level: 0, note: 'Obstacle while muted' },
      { at: 5200, do: 'level', pin: 2, level: 1, note: 'Removed' },
      { at: 6000, do: 'send', line: 'U', note: 'Unmute' },
      { at: 6500, do: 'level', pin: 2, level: 0, note: 'Obstacle' },
      { at: 6700, do: 'level', pin: 2, level: 1, note: 'Removed' },
    ],
    scenarioDurationMs: 10500,
  },
  lab3a_analog: {
    id: 'lab3a_analog',
    title: 'Analog VALUE_CHANGED + Thermistor',
    create: fw.lab3aAnalog,
    createBlocking: fw.lab3aBlocking,
    blockingLabel: 'Kit Projects 8 + 9 (delay, print every sample)',
    components: [{ kind: 'analog', options: ['POT', 'LDR', 'THERM'], label: 'A0 sensor' }, { kind: 'rgb', r: 11, g: 9, b: 10, label: 'RGB LED R=D11 G=D9 B=D10' }],
    initialLevels: {},
    initialInputs: { a0Source: 'POT' },
    sensorCommand: (s) => (['POT', 'LDR', 'THERM'].includes(s) ? buildCommand('SET_SENSOR', s) : null),
    quickCommands: [
      { label: 'POT', line: buildCommand('SET_SENSOR', 'POT') },
      { label: 'LDR', line: buildCommand('SET_SENSOR', 'LDR') },
      { label: 'THERM', line: buildCommand('SET_SENSOR', 'THERM') },
      { label: 'Limit 28.0 °C', line: buildCommand('SET_LIMIT', 280) },
    ],
    scenario: [
      { at: 500, do: 'set', patch: { pot: 100 }, note: 'Pot to 100' },
      { at: 1000, do: 'set', patch: { pot: 400 }, note: 'Pot to 400' },
      { at: 1500, do: 'set', patch: { pot: 800 }, note: 'Pot to 800' },
      { at: 2000, do: 'set', patch: { pot: 1000 }, note: 'Pot to 1000' },
      { at: 3000, do: 'set', patch: { a0Source: 'LDR', ldr: 600 }, note: 'Rewire A0 to LDR' },
      { at: 3000, do: 'send', line: buildCommand('SET_SENSOR', 'LDR'), note: 'SET_SENSOR LDR' },
      { at: 3500, do: 'set', patch: { ldr: 200 }, note: 'Cover the LDR' },
      { at: 4000, do: 'set', patch: { ldr: 900 }, note: 'Flashlight on LDR' },
      { at: 5000, do: 'set', patch: { a0Source: 'THERM', thermC: 25 }, note: 'Rewire A0 to thermistor' },
      { at: 5000, do: 'send', line: buildCommand('SET_SENSOR', 'THERM'), note: 'SET_SENSOR THERM' },
      { at: 7000, do: 'set', patch: { thermC: 31.5 }, note: 'Warm the thermistor' },
      { at: 10000, do: 'set', patch: { thermC: 26.5 }, note: 'Let it cool' },
    ],
    scenarioDurationMs: 13000,
  },
  lab3b_threshold: {
    id: 'lab3b_threshold',
    title: 'Water / Soil Threshold Events',
    create: fw.lab3bThreshold,
    createBlocking: fw.lab3bBlocking,
    blockingLabel: 'Kit Project 16 (delay 500 buzzer)',
    components: [{ kind: 'analog', options: ['WATER', 'SOIL'], label: 'A0 sensor' }, { kind: 'buzzer', pin: 12, type: 'active', label: 'Active buzzer D12' }],
    initialLevels: {},
    initialInputs: { a0Source: 'WATER', water: 120, soil: 500 },
    sensorCommand: (s) => (s === 'WATER' || s === 'SOIL' ? buildCommand('SET_SENSOR', s) : null),
    quickCommands: [
      { label: "MUTE 'M'", line: 'M' },
      { label: "UNMUTE 'U'", line: 'U' },
      { label: 'WATER', line: buildCommand('SET_SENSOR', 'WATER') },
      { label: 'SOIL', line: buildCommand('SET_SENSOR', 'SOIL') },
    ],
    scenario: [
      { at: 1000, do: 'set', patch: { water: 300 }, note: 'Dip the water sensor' },
      { at: 2000, do: 'set', patch: { water: 650 }, note: 'Flood!' },
      { at: 3000, do: 'send', line: 'M', note: 'Mute' },
      { at: 3500, do: 'send', line: 'U', note: 'Unmute' },
      { at: 4500, do: 'set', patch: { water: 400 }, note: 'Water drains' },
      { at: 5500, do: 'set', patch: { a0Source: 'SOIL', soil: 500 }, note: 'Rewire A0 to soil probe' },
      { at: 5500, do: 'send', line: buildCommand('SET_SENSOR', 'SOIL'), note: 'SET_SENSOR SOIL' },
      { at: 7000, do: 'set', patch: { soil: 950 }, note: 'Soil dries out' },
      { at: 8500, do: 'send', line: 'M', note: 'Mute' },
      { at: 10000, do: 'set', patch: { soil: 600 }, note: 'Water the plant' },
    ],
    scenarioDurationMs: 12000,
  },
  lab4a_sevenseg: {
    id: 'lab4a_sevenseg',
    title: '7-Segment + DHT11 Polling',
    create: fw.lab4aSevenSeg,
    createBlocking: fw.lab4aBlocking,
    blockingLabel: 'Kit Projects 12 + 17 (delay 1000)',
    components: [{ kind: 'sevenseg', pins: fw.SEG_PINS_4A, label: '7-seg (a=D12* b=D6 c=D5 d=D10 e=D11 f=D8 g=D9 dp=D4)' }, { kind: 'dht', pin: 7, label: 'DHT11 DATA D7' }, { kind: 'button', pin: 2, label: 'Button D2 (INT0)' }],
    initialLevels: { 2: 0 },
    initialInputs: {},
    quickCommands: [
      { label: "SHOW TEMP 'T'", line: buildCommand('SHOW', 'TEMP') },
      { label: "SHOW COUNT 'C'", line: buildCommand('SHOW', 'COUNT') },
    ],
    scenario: [
      { at: 1500, do: 'tap', pin: 2, holdMs: 120, bounce: true, note: 'Press button' },
      { at: 2200, do: 'tap', pin: 2, holdMs: 120, bounce: true, note: 'Press button' },
      { at: 3500, do: 'send', line: buildCommand('SHOW', 'TEMP'), note: 'Show temperature' },
      { at: 4000, do: 'set', patch: { dhtTemp: 28 }, note: 'Room warms to 28 °C' },
      { at: 5000, do: 'set', patch: { dhtHum: 75 }, note: 'Humidity 75 % (dp on)' },
      { at: 6500, do: 'set', patch: { dhtFault: 'TIMEOUT' }, note: 'Unplug DHT11 DATA' },
      { at: 8000, do: 'set', patch: { dhtFault: 'OK' }, note: 'Reconnect' },
      { at: 9000, do: 'send', line: 'C', note: 'Show counter' },
      { at: 9500, do: 'tap', pin: 2, holdMs: 120, bounce: true, note: 'Press button' },
    ],
    scenarioDurationMs: 10500,
  },
  lab5_capstone: {
    id: 'lab5_capstone',
    title: 'Smart Environment Controller',
    create: fw.lab5Capstone,
    components: [
      { kind: 'dht', pin: 7, label: 'DHT11 D7' },
      { kind: 'analog', options: ['SOIL'], label: 'Soil moisture AO A0' },
      { kind: 'ir', pin: 2, label: 'IR obstacle D2 (INT0)' },
      { kind: 'button', pin: 3, label: 'Ack/Mute button D3 (INT1)' },
      led(4, 'green', 'Green D4'),
      led(6, 'yellow', 'Yellow D6*'),
      led(10, 'red', 'Red D10'),
      { kind: 'buzzer', pin: 12, type: 'active', label: 'Active buzzer D12' },
    ],
    initialLevels: { 2: 1, 3: 0 },
    initialInputs: { a0Source: 'SOIL', soil: 500, dhtTemp: 25, dhtHum: 50 },
    quickCommands: [
      { label: "MUTE 'M'", line: 'M' },
      { label: "RESET 'R'", line: 'R' },
      { label: 'STATUS', line: 'S' },
      { label: 'Temp limit 28', line: buildCommand('SET_TEMP_LIMIT', 28) },
    ],
    scenario: [
      { at: 5000, do: 'set', patch: { dhtTemp: 31 }, note: 'Greenhouse heats to 31 °C' },
      { at: 8000, do: 'level', pin: 2, level: 0, note: 'Intruder at IR sensor' },
      { at: 8300, do: 'level', pin: 2, level: 1, note: 'Intruder leaves' },
      { at: 10000, do: 'tap', pin: 3, holdMs: 150, bounce: true, note: 'Press acknowledge button' },
      { at: 12000, do: 'set', patch: { dhtTemp: 26 }, note: 'Vent opens, 26 °C' },
      { at: 16000, do: 'set', patch: { soil: 950 }, note: 'Soil dries' },
      { at: 19000, do: 'set', patch: { soil: 500 }, note: 'Irrigation' },
      { at: 21000, do: 'set', patch: { dhtTemp: 36 }, note: 'Heat wave 36 °C' },
      { at: 23000, do: 'send', line: 'M', note: 'Mute via serial' },
      { at: 24000, do: 'set', patch: { dhtTemp: 25 }, note: 'Cooling' },
    ],
    scenarioDurationMs: 27000,
  },
};

export function createSim(spec: FirmwareSpec, blocking = false, inputs?: Partial<KitInputs>): UnoSim {
  const f = blocking && spec.createBlocking ? spec.createBlocking() : spec.create();
  return new UnoSim(f, { ...DEFAULT_INPUTS, ...spec.initialInputs, ...inputs }, spec.initialLevels);
}

/** Applies one scenario step to a running simulation. */
export function applyStep(sim: UnoSim, step: ScenarioStep, schedule: (afterMs: number, fn: () => void) => void) {
  switch (step.do) {
    case 'tap':
      sim.actuate(step.pin, 1, !!step.bounce);
      schedule(step.holdMs ?? 150, () => sim.actuate(step.pin, 0, !!step.bounce));
      break;
    case 'level':
      sim.actuate(step.pin, step.level, !!step.bounce);
      break;
    case 'clap':
      sim.pulse(step.pin, 1, 40, true);
      break;
    case 'set':
      Object.assign(sim.inputs, step.patch);
      break;
    case 'send':
      sim.sendLine(step.line);
      break;
  }
}

/** Runs the scripted scenario headlessly and returns every emitted line (used for seeds + tests). */
export function runScenarioHeadless(spec: FirmwareSpec, blocking = false): string[] {
  const sim = createSim(spec, blocking);
  const lines: string[] = [];
  sim.onLine((l) => lines.push(l));
  const pending: { at: number; fn: () => void }[] = [];
  const steps = [...spec.scenario].sort((a, b) => a.at - b.at);
  let si = 0;
  for (let t = 0; t < spec.scenarioDurationMs; t++) {
    while (si < steps.length && steps[si].at <= sim.now) {
      applyStep(sim, steps[si], (after, fn) => pending.push({ at: sim.now + after, fn }));
      si++;
    }
    for (let i = pending.length - 1; i >= 0; i--) {
      if (pending[i].at <= sim.now) {
        pending[i].fn();
        pending.splice(i, 1);
      }
    }
    sim.step();
  }
  return lines;
}
