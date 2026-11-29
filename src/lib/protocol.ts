import type { EventFrame } from '../types/db';

/**
 * Uno JSON Serial Event Protocol v1
 *  - Uno -> host: one JSON object per line, '\n' terminated (Serial.println adds "\r\n").
 *    Required: "event" (UPPER_SNAKE string), "ms" (unsigned long millis()).
 *    Conventional: "pin" (int, -1 = none, analog A0..A5 = 14..19), "state" (string),
 *    "from" (STATE_CHANGED only), "value" (long). Extra integer fields allowed (temp, hum, soil).
 *  - host -> Uno: either a single ASCII char ('A', 'M', ...) or a flat JSON command
 *    {"cmd":"NAME","value":"TEXT"|123} followed by '\n'.
 * Non-JSON lines (e.g. original kit sketches printing "Hello World!") are surfaced as RAW lines.
 */
export type ParsedLine =
  | { kind: 'frame'; frame: EventFrame; raw: string }
  | { kind: 'raw'; text: string; raw: string }
  | { kind: 'malformed'; error: string; raw: string };

export const ANALOG_PIN_BASE = 14;

export function pinLabel(pin: number | undefined): string {
  if (pin === undefined || pin < 0) return '—';
  if (pin >= ANALOG_PIN_BASE && pin <= ANALOG_PIN_BASE + 5) return `A${pin - ANALOG_PIN_BASE}`;
  return `D${pin}`;
}

export function parseLine(rawLine: string): ParsedLine {
  const raw = rawLine.replace(/\r$/, '');
  const text = raw.trim();
  if (!text) return { kind: 'raw', text: '', raw };
  if (!text.startsWith('{')) return { kind: 'raw', text, raw };
  let obj: unknown;
  try {
    obj = JSON.parse(text);
  } catch (e) {
    return { kind: 'malformed', error: 'Invalid JSON (truncated frame? check txBuf size)', raw };
  }
  if (typeof obj !== 'object' || obj === null || Array.isArray(obj)) {
    return { kind: 'malformed', error: 'Frame is not a JSON object', raw };
  }
  const o = obj as Record<string, unknown>;
  if (typeof o.event !== 'string' || !o.event) return { kind: 'malformed', error: 'Missing "event" string', raw };
  if (typeof o.ms !== 'number' || !Number.isFinite(o.ms)) return { kind: 'malformed', error: 'Missing numeric "ms"', raw };
  if (o.pin !== undefined && typeof o.pin !== 'number') return { kind: 'malformed', error: '"pin" must be a number', raw };
  return { kind: 'frame', frame: o as EventFrame, raw };
}

/** Serialises a frame exactly the way the Uno sketches do (stable key order). */
export function serializeFrame(f: EventFrame): string {
  const parts: string[] = [`"event":${JSON.stringify(f.event)}`];
  if (f.pin !== undefined) parts.push(`"pin":${f.pin}`);
  if (f.from !== undefined) parts.push(`"from":${JSON.stringify(f.from)}`);
  if (f.state !== undefined) parts.push(`"state":${JSON.stringify(f.state)}`);
  if (f.value !== undefined) parts.push(`"value":${f.value}`);
  for (const [k, v] of Object.entries(f)) {
    if (['event', 'pin', 'from', 'state', 'value', 'ms'].includes(k) || k.startsWith('_')) continue;
    parts.push(`${JSON.stringify(k)}:${JSON.stringify(v)}`);
  }
  parts.push(`"ms":${f.ms}`);
  return `{${parts.join(',')}}`;
}

/** Builds a host->Uno command line. */
export function buildCommand(cmd: string, value?: string | number): string {
  if (cmd.length === 1 && value === undefined) return cmd;
  const v = value === undefined ? '' : `,"value":${typeof value === 'number' ? value : JSON.stringify(value)}`;
  return `{"cmd":${JSON.stringify(cmd)}${v}}`;
}

/** Incremental line splitter for streamed serial chunks. */
export class LineSplitter {
  private buf = '';
  push(chunk: string): string[] {
    this.buf += chunk;
    const out: string[] = [];
    let idx: number;
    while ((idx = this.buf.indexOf('\n')) >= 0) {
      out.push(this.buf.slice(0, idx).replace(/\r$/, ''));
      this.buf = this.buf.slice(idx + 1);
    }
    if (this.buf.length > 4096) this.buf = this.buf.slice(-1024); // runaway line guard
    return out;
  }
  reset() {
    this.buf = '';
  }
}
