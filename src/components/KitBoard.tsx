import type { ReactNode } from 'react';
import type { AnalogSensor, KitInputs, SimSnapshot } from '../lib/simulator/engine';
import { thermistorRawFromC } from '../lib/simulator/engine';
import type { ComponentSpec, FirmwareSpec } from '../lib/simulator/specs';
import type { useSimulator } from '../hooks/useSimulator';

type Sim = ReturnType<typeof useSimulator>;

const LED_COLORS = { red: '#ef4444', yellow: '#facc15', green: '#22c55e', blue: '#3b82f6' };

function Led({ on, color, label, pin }: { on: boolean; color: keyof typeof LED_COLORS; label: string; pin: number }) {
  const c = LED_COLORS[color];
  return (
    <div className="flex flex-col items-center gap-1.5" aria-label={`${label} ${on ? 'on' : 'off'}`}>
      <div
        className="h-8 w-8 rounded-full border-2 transition-all duration-75"
        style={{ background: on ? c : `${c}22`, borderColor: on ? c : `${c}55`, boxShadow: on ? `0 0 18px 4px ${c}aa` : 'none' }}
      />
      <span className="text-center text-[11px] leading-tight text-slate-400">{label}</span>
      <span className="font-mono text-[10px] text-slate-500">D{pin}={on ? 'HIGH' : 'LOW'}</span>
    </div>
  );
}

function SevenSeg({ pins, snap }: { pins: number[]; snap: SimSnapshot }) {
  const on = (i: number) => snap.digitalOut[pins[i]] === 1;
  const seg = (i: number, d: string) => <path key={i} d={d} fill={on(i) ? '#f43f5e' : '#3f1d2433'} stroke={on(i) ? '#fda4af' : '#3f1d24'} strokeWidth={0.8} style={on(i) ? { filter: 'drop-shadow(0 0 3px #f43f5e)' } : undefined} />;
  return (
    <svg viewBox="0 0 64 100" className="h-28 rounded-md bg-black/60 p-1" role="img" aria-label="7-segment display">
      {seg(0, 'M14 6 h32 l-4 6 h-24 z')}
      {seg(1, 'M48 8 v34 l-5 -4 v-26 z')}
      {seg(2, 'M48 54 v34 l-5 -4 v-26 z')}
      {seg(3, 'M14 92 h32 l-4 -6 h-24 z')}
      {seg(4, 'M12 54 v34 l5 -4 v-26 z')}
      {seg(5, 'M12 8 v34 l5 -4 v-26 z')}
      {seg(6, 'M15 48 l4 -4 h22 l4 4 l-4 4 h-22 z')}
      <circle cx={56} cy={90} r={3.5} fill={on(7) ? '#f43f5e' : '#3f1d24'} />
    </svg>
  );
}

function Buzzer({ active, label }: { active: boolean; label: string }) {
  return (
    <div className="flex flex-col items-center gap-1.5">
      <div className={`relative grid h-10 w-10 place-items-center rounded-full border-2 border-slate-600 bg-slate-950 ${active ? 'animate-pulse border-sky-400' : ''}`}>
        <div className="h-3 w-3 rounded-full bg-slate-700" />
        {active && <span className="absolute -right-3 -top-2 text-sky-300">♪</span>}
      </div>
      <span className="text-center text-[11px] leading-tight text-slate-400">{label}</span>
    </div>
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-lg border border-slate-800 bg-slate-950/60 p-3">
      <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-500">{title}</div>
      {children}
    </div>
  );
}

const ANALOG_LABEL: Record<AnalogSensor, string> = { POT: '10K potentiometer', LDR: 'Photoresistor (light)', THERM: 'Thermistor', WATER: 'Water level', SOIL: 'Soil moisture (1023 = dry)' };

function AnalogControl({ c, sim, inputs, spec }: { c: Extract<ComponentSpec, { kind: 'analog' }>; sim: Sim; inputs: KitInputs; spec: FirmwareSpec }) {
  const src = inputs.a0Source;
  const raw = src === 'THERM' ? thermistorRawFromC(inputs.thermC) : (inputs[src.toLowerCase() as 'pot' | 'ldr' | 'water' | 'soil'] as number);
  return (
    <Panel title={`${c.label} → A0`}>
      {c.options.length > 1 && (
        <div className="mb-2 flex flex-wrap gap-1">
          {c.options.map((o) => (
            <button
              key={o}
              className={`chip cursor-pointer ${src === o ? 'bg-uno-500/25 text-uno-300' : 'bg-slate-800 text-slate-400 hover:text-slate-200'}`}
              onClick={() => {
                sim.setInputs({ a0Source: o });
                const cmd = spec.sensorCommand?.(o);
                if (cmd) sim.send(cmd);
              }}
              title="Rewire A0 to this module (also sends SET_SENSOR to the sketch)"
            >
              {o}
            </button>
          ))}
        </div>
      )}
      <div className="text-xs text-slate-400">{ANALOG_LABEL[src]}</div>
      {src === 'THERM' ? (
        <input type="range" min={10} max={45} step={0.5} value={inputs.thermC} onChange={(e) => sim.setInputs({ thermC: Number(e.target.value) })} className="w-full accent-uno-400" aria-label="Thermistor temperature" />
      ) : (
        <input
          type="range"
          min={0}
          max={1023}
          value={raw}
          onChange={(e) => sim.setInputs({ [src.toLowerCase()]: Number(e.target.value) } as Partial<KitInputs>)}
          className="w-full accent-uno-400"
          aria-label={`${src} value`}
        />
      )}
      <div className="flex justify-between font-mono text-[11px] text-slate-400">
        <span>analogRead(A0) ≈ {raw}</span>
        {src === 'THERM' && <span>{inputs.thermC.toFixed(1)} °C</span>}
        <span>{((raw * 5) / 1023).toFixed(2)} V</span>
      </div>
    </Panel>
  );
}

export default function KitBoard({ spec, sim }: { spec: FirmwareSpec; sim: Sim }) {
  const snap = sim.snapshot;
  const inputs = sim.inputs;
  if (!snap || !inputs) return null;
  const outputs = spec.components.filter((c) => ['led', 'rgb', 'buzzer', 'sevenseg'].includes(c.kind));
  const ins = spec.components.filter((c) => !['led', 'rgb', 'buzzer', 'sevenseg'].includes(c.kind));
  const level = (pin: number) => snap.inputLevels[pin] ?? 0;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <button className="btn-ghost" onClick={() => sim.setRunning(!sim.running)}>
          {sim.running ? '❚❚ Pause' : '▶ Run'}
        </button>
        <button className="btn-ghost" onClick={() => sim.reset()} title="Press the Uno's RESET button (setup() runs again, millis() restarts at 0)">
          ⟲ Reset Uno
        </button>
        <select className="input w-auto py-1" value={sim.speed} onChange={(e) => sim.setSpeed(Number(e.target.value))} aria-label="Simulation speed">
          {[0.25, 0.5, 1, 2, 5].map((s) => (
            <option key={s} value={s}>
              {s}× speed
            </option>
          ))}
        </select>
        <label className="flex items-center gap-1.5 text-sm text-slate-300" title="Mechanical switches produce several edges in the first ~9 ms">
          <input type="checkbox" checked={sim.bounce} onChange={(e) => sim.setBounce(e.target.checked)} className="accent-uno-400" /> Switch bounce
        </label>
        <label className="flex items-center gap-1.5 text-sm text-slate-300" title="±3 counts of ADC noise">
          <input type="checkbox" checked={inputs.noise} onChange={(e) => sim.setInputs({ noise: e.target.checked })} className="accent-uno-400" /> ADC noise
        </label>
        {spec.createBlocking && (
          <label className="flex items-center gap-1.5 rounded-md border border-rose-800/60 bg-rose-950/40 px-2 py-1 text-sm text-rose-200" title="Swap the firmware for the original blocking kit sketch">
            <input type="checkbox" checked={sim.blocking} onChange={(e) => sim.setBlocking(e.target.checked)} className="accent-rose-400" /> Run blocking kit sketch ({spec.blockingLabel})
          </label>
        )}
      </div>

      <div className="flex flex-wrap items-center gap-3 rounded-lg bg-slate-950/70 px-3 py-2 font-mono text-xs">
        <span className="text-slate-400">
          millis() = <span className="text-uno-300">{snap.ms.toLocaleString()}</span>
        </span>
        <span className="text-slate-400">firmware: {sim.blocking ? <span className="text-rose-300">blocking kit sketch</span> : <span className="text-emerald-300">event-driven refactor</span>}</span>
        {snap.blocked && <span className="rounded bg-rose-600/30 px-2 py-0.5 text-rose-200">⏳ stuck in delay() for {snap.blockedFor} ms: polled inputs and serial are ignored</span>}
        {snap.tone && <span className="text-sky-300">tone(D{snap.tone.pin}, {snap.tone.freq} Hz)</span>}
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        <Panel title="Outputs">
          <div className="flex flex-wrap items-end gap-5">
            {outputs.map((c, i) => {
              if (c.kind === 'led') return <Led key={i} on={snap.digitalOut[c.pin] === 1} color={c.color} label={c.label} pin={c.pin} />;
              if (c.kind === 'buzzer')
                return <Buzzer key={i} label={c.label} active={c.type === 'active' ? snap.digitalOut[c.pin] === 1 : snap.tone?.pin === c.pin} />;
              if (c.kind === 'sevenseg')
                return (
                  <div key={i} className="flex flex-col items-center gap-1">
                    <SevenSeg pins={c.pins} snap={snap} />
                    <span className="max-w-[12rem] text-center text-[11px] text-slate-400">{c.label}</span>
                  </div>
                );
              if (c.kind === 'rgb') {
                const r = snap.pwm[c.r] ?? (snap.digitalOut[c.r] ? 255 : 0);
                const g = snap.pwm[c.g] ?? (snap.digitalOut[c.g] ? 255 : 0);
                const b = snap.pwm[c.b] ?? (snap.digitalOut[c.b] ? 255 : 0);
                const lit = r + g + b > 0;
                return (
                  <div key={i} className="flex flex-col items-center gap-1.5">
                    <div className="h-10 w-10 rounded-full border-2 border-slate-600" style={{ background: `rgb(${r},${g},${b})`, boxShadow: lit ? `0 0 22px 6px rgba(${r},${g},${b},0.6)` : 'none' }} />
                    <span className="text-[11px] text-slate-400">{c.label}</span>
                    <span className="font-mono text-[10px] text-slate-500">
                      PWM {r}/{g}/{b}
                    </span>
                  </div>
                );
              }
              return null;
            })}
          </div>
        </Panel>

        <div className="grid gap-3 sm:grid-cols-2">
          {ins.map((c, i) => {
            if (c.kind === 'button')
              return (
                <Panel key={i} title={c.label}>
                  <button
                    className={`h-14 w-full select-none rounded-lg border-2 text-sm font-semibold transition ${level(c.pin) ? 'border-uno-400 bg-uno-600/40 text-white' : 'border-slate-600 bg-slate-800 text-slate-200 hover:bg-slate-700'}`}
                    onPointerDown={(e) => {
                      (e.target as HTMLElement).setPointerCapture(e.pointerId);
                      sim.actuate(c.pin, 1);
                    }}
                    onPointerUp={() => sim.actuate(c.pin, 0)}
                    onKeyDown={(e) => (e.key === ' ' || e.key === 'Enter') && !e.repeat && sim.actuate(c.pin, 1)}
                    onKeyUp={(e) => (e.key === ' ' || e.key === 'Enter') && sim.actuate(c.pin, 0)}
                  >
                    Press &amp; hold
                  </button>
                  <div className="mt-1 font-mono text-[11px] text-slate-500">D{c.pin} = {level(c.pin) ? 'HIGH (pressed)' : 'LOW (10k pull-down)'}</div>
                </Panel>
              );
            if (c.kind === 'tilt')
              return (
                <Panel key={i} title={c.label}>
                  <button className="btn-ghost w-full" onClick={() => sim.actuate(c.pin, level(c.pin) ? 0 : 1)}>
                    {level(c.pin) ? '↘ Tilted, click to level' : '— Level, click to tilt'}
                  </button>
                  <div className="mt-1 font-mono text-[11px] text-slate-500">D{c.pin} = {level(c.pin) ? 'HIGH' : 'LOW'}</div>
                </Panel>
              );
            if (c.kind === 'ir')
              return (
                <Panel key={i} title={c.label}>
                  <button
                    className={`btn w-full border ${level(c.pin) === 0 ? 'border-rose-500 bg-rose-600/30 text-rose-100' : 'border-slate-600 text-slate-200 hover:bg-slate-800'}`}
                    onClick={() => sim.setLevel(c.pin, level(c.pin) === 0 ? 1 : 0)}
                  >
                    {level(c.pin) === 0 ? '✋ Obstacle present (click to remove)' : 'Place obstacle'}
                  </button>
                  <div className="mt-1 font-mono text-[11px] text-slate-500">OUT D{c.pin} = {level(c.pin) ? 'HIGH (clear)' : 'LOW (obstacle)'}</div>
                </Panel>
              );
            if (c.kind === 'sound')
              return (
                <Panel key={i} title={c.label}>
                  <button className="btn-ghost w-full" onClick={() => sim.clap(c.pin)}>
                    👏 Clap (DO pulse with chatter)
                  </button>
                  <div className="mt-1 font-mono text-[11px] text-slate-500">DO D{c.pin} = {level(c.pin) ? 'HIGH' : 'LOW'}</div>
                </Panel>
              );
            if (c.kind === 'analog') return <AnalogControl key={i} c={c} sim={sim} inputs={inputs} spec={spec} />;
            if (c.kind === 'dht')
              return (
                <Panel key={i} title={c.label}>
                  <label className="text-xs text-slate-400">Temperature {inputs.dhtTemp} °C</label>
                  <input type="range" min={0} max={50} value={inputs.dhtTemp} onChange={(e) => sim.setInputs({ dhtTemp: Number(e.target.value) })} className="w-full accent-uno-400" aria-label="DHT11 temperature" />
                  <label className="text-xs text-slate-400">Humidity {inputs.dhtHum} %</label>
                  <input type="range" min={20} max={95} value={inputs.dhtHum} onChange={(e) => sim.setInputs({ dhtHum: Number(e.target.value) })} className="w-full accent-uno-400" aria-label="DHT11 humidity" />
                  <select className="input mt-1 py-1" value={inputs.dhtFault} onChange={(e) => sim.setInputs({ dhtFault: e.target.value as KitInputs['dhtFault'] })} aria-label="DHT11 read status">
                    <option value="OK">Read status: OK</option>
                    <option value="CHECKSUM_ERROR">Inject CHECKSUM_ERROR</option>
                    <option value="TIMEOUT">Inject TIMEOUT (DATA unplugged)</option>
                  </select>
                </Panel>
              );
            return null;
          })}
        </div>
      </div>
    </div>
  );
}
