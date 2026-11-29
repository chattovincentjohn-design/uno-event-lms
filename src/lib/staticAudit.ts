import type { AuditFinding, Severity, StaticAudit, StaticRules } from '../types/db';

/**
 * Static .ino auditor for ATmega328P event-driven sketches.
 * Works on a "masked" copy of the source in which comments and string/char literals are
 * replaced by spaces (newlines preserved) so regexes never match inside comments or strings,
 * and character offsets still map 1:1 onto source line numbers.
 */

const UNO_INTERRUPT_PINS = [2, 3];
const UNO_PWM_PINS = [3, 5, 6, 9, 10, 11];

export function maskSource(src: string): string {
  const out = src.split('');
  let i = 0;
  const blank = (from: number, to: number) => {
    for (let k = from; k < to; k++) if (out[k] !== '\n') out[k] = ' ';
  };
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (c === '/' && n === '/') {
      const end = src.indexOf('\n', i);
      const stop = end < 0 ? src.length : end;
      blank(i, stop);
      i = stop;
    } else if (c === '/' && n === '*') {
      const end = src.indexOf('*/', i + 2);
      const stop = end < 0 ? src.length : end + 2;
      blank(i, stop);
      i = stop;
    } else if (c === '"' || c === "'") {
      let j = i + 1;
      while (j < src.length && src[j] !== c && src[j] !== '\n') j += src[j] === '\\' ? 2 : 1;
      blank(i + 1, Math.min(j, src.length)); // keep the quotes so syntax shape survives
      i = j + 1;
    } else {
      i++;
    }
  }
  return out.join('');
}

function lineOf(src: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index && i < src.length; i++) if (src[i] === '\n') line++;
  return line;
}

function matchBrace(masked: string, openIdx: number): number {
  let depth = 0;
  for (let i = openIdx; i < masked.length; i++) {
    if (masked[i] === '{') depth++;
    else if (masked[i] === '}') {
      depth--;
      if (depth === 0) return i;
    }
  }
  return masked.length - 1;
}

/** Top-level (depth 0) text with function bodies removed: used to find global declarations. */
function globalScopeStatements(masked: string): { text: string; index: number }[] {
  const stmts: { text: string; index: number }[] = [];
  let depth = 0;
  let start = 0;
  let buf = '';
  for (let i = 0; i < masked.length; i++) {
    const c = masked[i];
    if (c === '{') {
      // initializer lists like `= { 1, 2 }` stay part of the statement; function bodies end it
      if (depth === 0 && !/=\s*$/.test(buf)) {
        buf = '';
      }
      depth++;
      continue;
    }
    if (c === '}') {
      depth = Math.max(0, depth - 1);
      if (depth === 0) start = i + 1;
      continue;
    }
    if (depth !== 0) continue;
    if (c === ';') {
      stmts.push({ text: buf.trim(), index: start });
      buf = '';
      start = i + 1;
    } else if (c === '\n' && /^\s*#/.test(buf)) {
      stmts.push({ text: buf.trim(), index: start });
      buf = '';
      start = i + 1;
    } else {
      if (!buf.trim()) start = i;
      buf += c;
    }
  }
  return stmts;
}

const TYPE_RE =
  /^(?:static\s+|volatile\s+|const\s+|unsigned\s+|signed\s+)*(?:bool|boolean|byte|char|int|long|short|float|double|word|size_t|String|u?int(?:8|16|32|64)_t|unsigned|State|\w+)\b/;

interface GlobalDecl {
  name: string;
  isVolatile: boolean;
  isConst: boolean;
  type: string;
  line: number;
  arrayBytes: number;
}

function parseGlobals(src: string, masked: string): GlobalDecl[] {
  const decls: GlobalDecl[] = [];
  for (const st of globalScopeStatements(masked)) {
    const t = st.text.replace(/\s+/g, ' ');
    if (!t || t.startsWith('#') || /^(enum|struct|class|typedef|using|template)\b/.test(t)) continue;
    if (/\)\s*$/.test(t) && !/=/.test(t)) continue; // function prototype
    if (!TYPE_RE.test(t)) continue;
    const isVolatile = /\bvolatile\b/.test(t);
    const isConst = /\bconst\b/.test(t) || /\bPROGMEM\b/.test(t);
    // strip initializers, then split declarators on commas
    const noInit = t.replace(/\bPROGMEM\b/g, '').replace(/=\s*\{[^}]*\}/g, '').replace(/=[^,]*/g, '');
    const typeMatch = noInit.match(/^((?:\w+\s+)*?)(\*?\s*\w+\s*(?:\[[^\]]*\])?\s*(?:,|$).*)$/);
    const typePart = typeMatch ? typeMatch[1].trim() : '';
    const declPart = typeMatch ? typeMatch[2] : noInit;
    for (const d of declPart.split(',')) {
      const m = d.trim().match(/^\*?\s*(\w+)\s*(?:\[\s*(\w*)\s*\])?/);
      if (!m) continue;
      let arrayBytes = 0;
      if (m[2] !== undefined && /\bchar\b|\buint8_t\b|\bbyte\b/.test(typePart) && !isConst) {
        arrayBytes = Number(m[2]) || 0;
      }
      decls.push({ name: m[1], isVolatile, isConst, type: typePart, line: lineOf(src, st.index), arrayBytes });
    }
  }
  return decls;
}

function resolveConstNumber(rawName: string, masked: string): number | null {
  const name = rawName.replace(/^(\d+)[uUlL]+$/, '$1');
  if (/^\d+$/.test(name)) return Number(name);
  if (name === 'LED_BUILTIN') return 13;
  const an = name.match(/^A([0-5])$/);
  if (an) return 14 + Number(an[1]);
  const def = masked.match(new RegExp(`#define\\s+${name}\\s+(\\w+)`));
  if (def) return resolveConstNumber(def[1], masked);
  const decl = masked.match(new RegExp(`\\b${name}\\s*=\\s*(\\w+)`));
  if (decl) return resolveConstNumber(decl[1], masked);
  return null;
}

function functionBody(masked: string, name: string): { start: number; end: number; body: string } | null {
  const re = new RegExp(`\\bvoid\\s+${name}\\s*\\(\\s*(?:void)?\\s*\\)\\s*\\{`);
  const m = re.exec(masked);
  if (!m) return null;
  const open = m.index + m[0].length - 1;
  const close = matchBrace(masked, open);
  return { start: open, end: close, body: masked.slice(open + 1, close) };
}

export function auditSketch(src: string, rules?: Partial<StaticRules>): StaticAudit {
  const r: StaticRules = {
    forbidDelay: true,
    forbidInfiniteLoop: true,
    requireMillis: true,
    ...rules,
  };
  const masked = maskSource(src);
  const lines = src.split('\n');
  const findings: AuditFinding[] = [];
  const add = (rule: string, severity: Severity, index: number, message: string) => {
    const line = lineOf(src, index);
    findings.push({ rule, severity, line, message, snippet: (lines[line - 1] ?? '').trim().slice(0, 140) });
  };
  const each = (re: RegExp, fn: (m: RegExpExecArray) => void) => {
    const g = new RegExp(re.source, re.flags.includes('g') ? re.flags : re.flags + 'g');
    let m: RegExpExecArray | null;
    while ((m = g.exec(masked))) fn(m);
  };

  // ---------------- blocking anti-patterns ----------------
  let delayCalls = 0;
  each(/\bdelay\s*\(/, (m) => {
    delayCalls++;
    if (r.forbidDelay)
      add('BLOCKING_DELAY', 'error', m.index, 'delay() blocks loop(): serial bytes, polled inputs and timers starve. Use a millis() timer.');
  });
  each(/\bdelayMicroseconds\s*\(\s*(\d+)/, (m) => {
    if (Number(m[1]) >= 1000) add('LONG_DELAY_MICROS', 'warning', m.index, `delayMicroseconds(${m[1]}) blocks for >= 1 ms.`);
  });
  each(/\bwhile\s*\(\s*(?:1|true|HIGH)\s*\)|\bfor\s*\(\s*;\s*;\s*\)/, (m) => {
    if (r.forbidInfiniteLoop)
      add('INFINITE_LOOP', 'error', m.index, 'while(1)/for(;;) traps the CPU inside loop(): serialEvent() and every other task starve.');
  });
  each(/\bwhile\s*\([^;{]*\bdigitalRead\s*\(/, (m) =>
    add('BUSY_WAIT_INPUT', 'warning', m.index, 'Busy-waiting on digitalRead() blocks like delay(). React to the edge as an event instead.'),
  );
  each(/\bwhile\s*\(\s*!?\s*Serial\s*\.\s*available\s*\(\s*\)\s*(?:==\s*0)?\s*\)\s*;/, (m) =>
    add('BUSY_WAIT_SERIAL', 'warning', m.index, 'Spinning until Serial.available() blocks. Poll it once per loop() pass.'),
  );
  each(/\bpulseIn\s*\(/, (m) => add('BLOCKING_PULSEIN', 'warning', m.index, 'pulseIn() blocks up to 1 s by default.'));
  each(/\bSerial\s*\.\s*(?:readString|readStringUntil|parseInt|parseFloat|readBytesUntil)\s*\(/, (m) =>
    add('BLOCKING_SERIAL_READ', 'warning', m.index, 'Stream timeout-based reads block for up to Serial.setTimeout() (1 s default).'),
  );

  // ---------------- timing correctness ----------------
  const millisCalls = (masked.match(/\b(?:millis|micros)\s*\(\s*\)/g) ?? []).length;
  if (r.requireMillis && millisCalls === 0)
    add('MISSING_MILLIS', 'error', 0, 'No millis()/micros() timers found: an event-driven Uno sketch schedules work with non-blocking timestamps.');
  each(/(?<!unsigned\s+)\b((?:unsigned\s+)?(?:int|short|word)|long|u?int(?:8|16)_t|int32_t)\s+(\w+)\s*=\s*(?:millis|micros)\s*\(\s*\)/, (m) => {
    if (!/unsigned\s+long|uint32_t/.test(m[1]))
      add('MILLIS_TYPE', 'warning', m.index, `millis() stored in '${m[1]} ${m[2]}' overflows: use unsigned long (uint32_t).`);
  });
  each(/(?:millis|micros)\s*\(\s*\)\s*[<>]=?\s*\w+\s*\+|\w+\s*\+\s*\w+\s*[<>]=?\s*(?:millis|micros)\s*\(\s*\)/, (m) =>
    add('ROLLOVER_UNSAFE', 'warning', m.index, 'Compare elapsed time as (millis() - start >= interval); adding to a timestamp breaks at the 49.7-day rollover.'),
  );

  // ---------------- interrupts & ISRs ----------------
  const globals = parseGlobals(src, masked);
  const globalByName = new Map(globals.map((g) => [g.name, g]));
  const isrNames: string[] = [];
  let attachInterrupts = 0;
  each(/\battachInterrupt\s*\(\s*([^,]+?)\s*,\s*(\w+)\s*,\s*(\w+)\s*\)/, (m) => {
    attachInterrupts++;
    const pinExpr = m[1].trim();
    isrNames.push(m[2]);
    const dp = pinExpr.match(/digitalPinToInterrupt\s*\(\s*(\w+)\s*\)/);
    if (dp) {
      const pin = resolveConstNumber(dp[1], masked);
      if (pin !== null && !UNO_INTERRUPT_PINS.includes(pin))
        add('INT_PIN_INVALID', 'error', m.index, `D${pin} has no external interrupt on the Uno. Only D2 (INT0) and D3 (INT1).`);
      if (pin !== null && r.interruptPins && r.interruptPins.length && !r.interruptPins.includes(pin))
        add('INT_PIN_UNEXPECTED', 'warning', m.index, `Lab wiring expects interrupt pin(s) ${r.interruptPins.map((p) => 'D' + p).join(', ')}, found D${pin}.`);
    } else {
      add('INT_NUMBER_LITERAL', 'info', m.index, 'Prefer attachInterrupt(digitalPinToInterrupt(pin), ...) over raw interrupt numbers.');
    }
    if (!/^(RISING|FALLING|CHANGE|LOW)$/.test(m[3]))
      add('INT_MODE_INVALID', 'error', m.index, `Unknown interrupt mode '${m[3]}'.`);
  });
  each(/\bISR\s*\(\s*(\w+)\s*\)/, (m) => isrNames.push(`ISR(${m[1]})`));

  const volatileVars = globals.filter((g) => g.isVolatile).map((g) => g.name);
  const isrSet = [...new Set(isrNames)];
  for (const isr of isrSet) {
    let fb: { start: number; end: number; body: string } | null;
    if (isr.startsWith('ISR(')) {
      const idx = masked.indexOf(isr);
      const open = masked.indexOf('{', idx);
      if (idx < 0 || open < 0) continue;
      const close = matchBrace(masked, open);
      fb = { start: open, end: close, body: masked.slice(open + 1, close) };
    } else {
      fb = functionBody(masked, isr);
      if (!fb) {
        add('ISR_NOT_FOUND', 'warning', masked.indexOf(isr), `Handler '${isr}' passed to attachInterrupt() was not found as 'void ${isr}()'.`);
        continue;
      }
    }
    const at = (rel: number) => fb!.start + 1 + rel;
    const body = fb.body;
    const scan = (re: RegExp, fn: (m: RegExpExecArray) => void) => {
      const g = new RegExp(re.source, 'g');
      let m: RegExpExecArray | null;
      while ((m = g.exec(body))) fn(m);
    };
    scan(/\bSerial\s*\.\s*\w+/, (m) =>
      add('ISR_SERIAL', 'error', at(m.index), `Serial inside ISR '${isr}': Serial uses interrupts itself and can deadlock once the TX buffer fills. Set a flag instead.`),
    );
    scan(/\bdelay(?:Microseconds)?\s*\(/, (m) => add('ISR_DELAY', 'error', at(m.index), `delay() inside ISR '${isr}' never returns correctly (millis() is frozen in an ISR).`));
    scan(/\bString\b/, (m) => add('ISR_HEAP', 'error', at(m.index), `String/heap allocation inside ISR '${isr}'.`));
    scan(/\b(?:analogRead|pulseIn|tone)\s*\(/, (m) => add('ISR_SLOW_CALL', 'warning', at(m.index), `Slow call inside ISR '${isr}'. Move it to loop().`));
    const statements = body.split(';').filter((s) => s.trim()).length;
    if (statements > 6) add('ISR_TOO_LONG', 'warning', fb.start, `ISR '${isr}' has ${statements} statements. Keep ISRs to a few lines that set volatile flags.`);

    const assigned = new Set<string>();
    scan(/(?:\+\+|--)\s*(\w+)|\b(\w+)\s*(?:\[[^\]]*\])?\s*(?:\+\+|--|[+\-*/|&^]?=(?!=))/, (m) => {
      const name = m[1] ?? m[2];
      if (name && !/^(if|while|for|return)$/.test(name)) assigned.add(name);
    });
    for (const name of assigned) {
      const isLocal = new RegExp(`\\b(?:bool|int|long|byte|char|uint\\w*|unsigned\\s+\\w+|\\w+_t)\\s+${name}\\b`).test(body);
      const g = globalByName.get(name);
      if (!isLocal && g && !g.isVolatile)
        add('ISR_NON_VOLATILE', 'error', at(body.search(new RegExp(`\\b${name}\\b`))), `'${name}' is written in ISR '${isr}' but not declared volatile (line ${g.line}). The compiler may cache it in a register and loop() never sees the change.`);
    }
  }
  if (r.requireAttachInterrupt && attachInterrupts === 0)
    add('MISSING_INTERRUPT', 'error', 0, 'This lab requires attachInterrupt() on D2 (INT0) and/or D3 (INT1).');

  const multiByteVolatile = globals.filter((g) => g.isVolatile && /long|int(?!8)|uint(16|32)_t|float/.test(g.type));
  if (multiByteVolatile.length && !/\bnoInterrupts\s*\(|\bcli\s*\(|\bATOMIC_BLOCK\b/.test(masked))
    add('NON_ATOMIC_READ', 'warning', 0, `Multi-byte volatile(s) ${multiByteVolatile.map((v) => v.name).join(', ')} are read without noInterrupts()/ATOMIC_BLOCK: the AVR reads them one byte at a time and an ISR can tear the value.`);

  // ---------------- SRAM / AVR specifics ----------------
  each(/\bString\b/, (m) => add('HEAP_STRING', 'warning', m.index, 'Arduino String allocates on a 2 KB heap and fragments it. Use fixed char buffers + snprintf.'));
  each(/(?<![n\w])sprintf\s*\(/, (m) => add('UNBOUNDED_SPRINTF', 'warning', m.index, 'sprintf() has no bounds check. Use snprintf(buf, sizeof(buf), ...).'));
  // Calls are found in the masked source (so comments never match); the raw call text is then checked for %f.
  each(/\b(?:s|sn|f)?printf(?:_P)?\s*\(/, (m) => {
    const stop = masked.indexOf(';', m.index);
    const call = src.slice(m.index, stop < 0 ? undefined : stop);
    if (/%[-+ 0#]*\d*(?:\.\d+)?[fFeEgG]/.test(call))
      add('AVR_NO_FLOAT_PRINTF', 'warning', m.index, "avr-libc snprintf does not support %f (prints '?'). Send integer tenths or use dtostrf().");
  });
  const bufferBytes = globals.reduce((s, g) => s + g.arrayBytes, 0);
  for (const g of globals) {
    if (g.arrayBytes >= 256)
      findings.push({ rule: 'SRAM_BUFFER', severity: 'warning', line: g.line, message: `Global buffer '${g.name}' uses ${g.arrayBytes} B of the Uno's 2048 B SRAM.`, snippet: (lines[g.line - 1] ?? '').trim() });
  }
  if (bufferBytes > 1024)
    add('SRAM_BUDGET', 'warning', 0, `Global char buffers total ${bufferBytes} B (> half of the 2 KB SRAM). Stack + Serial buffers need the rest.`);

  each(/\banalogWrite\s*\(\s*(\w+)\s*,/, (m) => {
    const pin = resolveConstNumber(m[1], masked);
    if (pin !== null && !UNO_PWM_PINS.includes(pin))
      add('PWM_PIN_INVALID', 'error', m.index, `analogWrite() on D${pin}: Uno PWM pins are 3, 5, 6, 9, 10, 11.`);
  });
  if (/\btone\s*\(/.test(masked)) {
    each(/\banalogWrite\s*\(\s*(\w+)\s*,/, (m) => {
      const pin = resolveConstNumber(m[1], masked);
      if (pin === 3 || pin === 11)
        add('TIMER2_CONFLICT', 'warning', m.index, `tone() uses Timer2, which disables PWM on D3 and D11 (analogWrite on D${pin}).`);
    });
  }

  // ---------------- architecture requirements ----------------
  const enumStates = (masked.match(/\benum\s+(?:class\s+)?\w*\s*(?::\s*\w+\s*)?\{/g) ?? []).length;
  if (r.requireEnumState && enumStates === 0)
    add('MISSING_ENUM_FSM', 'error', 0, 'Declare an explicit FSM: enum State { ... }; and a single state variable.');
  const serialBegin = /Serial\s*\.\s*begin\s*\(\s*(\w+)/.exec(masked);
  if (!serialBegin) add('NO_SERIAL', r.requireSerialJson ? 'error' : 'warning', 0, 'Serial.begin() not found: the LMS cannot receive JSON event frames.');
  else {
    const baud = resolveConstNumber(serialBegin[1], masked);
    if (baud && baud !== 9600 && baud !== 115200)
      add('BAUD_UNUSUAL', 'info', serialBegin.index, `Baud ${baud}: the LMS Web Serial selector offers 9600 and 115200.`);
  }
  if (r.requireSerialJson && !/\\"event\\"/.test(src))
    add('NO_JSON_FRAMES', 'error', 0, 'No JSON event frames found (expected text like {\\"event\\":\\"...\\",\\"ms\\":%lu}).');
  const inputPins = new Set<string>();
  const outputPins = new Set<string>();
  each(/\bpinMode\s*\(\s*(\w+)\s*,\s*(INPUT_PULLUP|INPUT|OUTPUT)\s*\)/, (m) => {
    const key = String(resolveConstNumber(m[1], masked) ?? m[1]);
    (m[2] === 'OUTPUT' ? outputPins : inputPins).add(key);
  });
  each(/\banalogRead\s*\(\s*(\w+)\s*\)/, (m) => inputPins.add(String(resolveConstNumber(m[1], masked) ?? m[1])));
  each(/\.\s*read\s*\(\s*(\w+)\s*\)/, (m) => inputPins.add(String(resolveConstNumber(m[1], masked) ?? m[1])));
  if (r.minInputs && inputPins.size < r.minInputs)
    add('TOO_FEW_INPUTS', 'error', 0, `Uses ${inputPins.size} input pin(s); this project needs at least ${r.minInputs} kit inputs.`);
  if (r.minOutputs && outputPins.size < r.minOutputs)
    add('TOO_FEW_OUTPUTS', 'error', 0, `Uses ${outputPins.size} output pin(s); this project needs at least ${r.minOutputs} kit outputs.`);
  if (/\bmalloc\s*\(|\bnew\s+\w+/.test(masked)) add('HEAP_ALLOC', 'warning', masked.search(/\bmalloc\s*\(|\bnew\s+\w+/), 'Dynamic allocation on a 2 KB SRAM MCU risks fragmentation.');

  // ---------------- score ----------------
  const errors = findings.filter((f) => f.severity === 'error').length;
  const warnings = findings.filter((f) => f.severity === 'warning').length;
  const score = Math.max(0, 100 - Math.min(80, errors * 20) - Math.min(30, warnings * 5));
  findings.sort((a, b) => sevRank(a.severity) - sevRank(b.severity) || a.line - b.line);
  return {
    score,
    findings,
    isrs: isrSet,
    volatileVars,
    stats: { lines: lines.length, delayCalls, millisCalls, attachInterrupts, enumStates, estimatedGlobalBufferBytes: bufferBytes },
  };
}

function sevRank(s: Severity) {
  return s === 'error' ? 0 : s === 'warning' ? 1 : 2;
}
