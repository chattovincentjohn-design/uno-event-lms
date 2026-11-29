import { useMemo, type ReactNode } from 'react';
import type { AuditFinding } from '../types/db';

const KW = new Set('if else for while do switch case default break continue return const static volatile unsigned signed struct enum class typedef sizeof true false void inline extern'.split(' '));
const TYPES = new Set('int long char bool boolean byte float double short word size_t String uint8_t uint16_t uint32_t int8_t int16_t int32_t State dht11'.split(' '));
const API = new Set('pinMode digitalWrite digitalRead analogRead analogWrite millis micros delay delayMicroseconds attachInterrupt digitalPinToInterrupt noInterrupts interrupts tone noTone snprintf snprintf_P sprintf map abs strcmp strstr atoi atol pgm_read_byte PSTR'.split(' '));
const BAD = new Set(['delay', 'String', 'sprintf']);

function highlightLine(line: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /(\/\/.*$|\/\*.*?\*\/|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|^\s*#\s*\w+|\b\d+(?:\.\d+)?[uUlLfF]*\b|0x[0-9a-fA-F]+|\b[A-Za-z_]\w*\b)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let k = 0;
  while ((m = re.exec(line))) {
    if (m.index > last) out.push(line.slice(last, m.index));
    const t = m[0];
    let cls = '';
    if (t.startsWith('//') || t.startsWith('/*')) cls = 'tok-com';
    else if (t.startsWith('"') || t.startsWith("'")) cls = 'tok-str';
    else if (/^\s*#/.test(t)) cls = 'tok-pp';
    else if (/^(0x|\d)/.test(t)) cls = 'tok-num';
    else if (KW.has(t)) cls = 'tok-kw';
    else if (TYPES.has(t)) cls = 'tok-type';
    else if (API.has(t) || t === 'Serial') cls = `tok-fn${BAD.has(t) ? ' tok-bad' : ''}`;
    out.push(cls ? <span key={k++} className={cls}>{t}</span> : t);
    last = m.index + t.length;
  }
  if (last < line.length) out.push(line.slice(last));
  return out;
}

export default function CodeView({ code, findings = [], maxHeight = '32rem', title }: { code: string; findings?: AuditFinding[]; maxHeight?: string; title?: ReactNode }) {
  const lines = useMemo(() => code.replace(/\t/g, '  ').split('\n'), [code]);
  const byLine = useMemo(() => {
    const m = new Map<number, AuditFinding[]>();
    for (const f of findings) if (f.line > 0) m.set(f.line, [...(m.get(f.line) ?? []), f]);
    return m;
  }, [findings]);
  return (
    <div className="card overflow-hidden">
      {title && <div className="flex items-center justify-between gap-2 border-b border-slate-800 bg-slate-900 px-3 py-2 text-xs text-slate-400">{title}</div>}
      <div className="scroll-thin overflow-auto bg-[#0b1220]" style={{ maxHeight }}>
        <pre className="min-w-max py-2 font-mono text-[12.5px] leading-5">
          {lines.map((ln, i) => {
            const f = byLine.get(i + 1);
            const sev = f?.some((x) => x.severity === 'error') ? 'error' : f?.length ? 'warning' : null;
            return (
              <div key={i} className={`flex ${sev === 'error' ? 'bg-rose-500/10' : sev === 'warning' ? 'bg-amber-500/10' : ''}`} title={f?.map((x) => `${x.rule}: ${x.message}`).join('\n')}>
                <span className="w-10 shrink-0 select-none pr-3 text-right text-slate-600">{i + 1}</span>
                <span className={`w-1 shrink-0 ${sev === 'error' ? 'bg-rose-500' : sev === 'warning' ? 'bg-amber-400' : ''}`} />
                <span className="pl-3 pr-4 text-slate-300">{highlightLine(ln)}</span>
              </div>
            );
          })}
        </pre>
      </div>
    </div>
  );
}
