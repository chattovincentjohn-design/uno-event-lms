import { useCallback, useEffect, useRef, useState } from 'react';
import type { KitInputs, Level, SimSnapshot, UnoSim } from '../lib/simulator/engine';
import { applyStep, createSim, type FirmwareSpec } from '../lib/simulator/specs';

/** Drives a UnoSim in (scaled) real time with requestAnimationFrame. */
export function useSimulator(spec: FirmwareSpec, onLine: (line: string) => void) {
  const simRef = useRef<UnoSim | null>(null);
  const [snapshot, setSnapshot] = useState<SimSnapshot | null>(null);
  const [inputs, setInputsState] = useState<KitInputs | null>(null);
  const [running, setRunning] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [blocking, setBlocking] = useState(false);
  const [bounce, setBounce] = useState(true);
  const [scenarioNote, setScenarioNote] = useState<string | null>(null);
  const timers = useRef<{ at: number; fn: () => void }[]>([]);
  const scenario = useRef<{ steps: FirmwareSpec['scenario']; idx: number; start: number; end: number } | null>(null);
  const onLineRef = useRef(onLine);
  onLineRef.current = onLine;
  const runningRef = useRef(running);
  runningRef.current = running;
  const speedRef = useRef(speed);
  speedRef.current = speed;

  const reset = useCallback(
    (asBlocking = blocking) => {
      const sim = createSim(spec, asBlocking);
      sim.onLine((l) => onLineRef.current(l));
      simRef.current = sim;
      timers.current = [];
      scenario.current = null;
      setScenarioNote(null);
      sim.boot();
      setInputsState({ ...sim.inputs });
      setSnapshot(sim.snapshot());
    },
    [spec, blocking],
  );

  useEffect(() => {
    reset(blocking);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [spec, blocking]);

  useEffect(() => {
    let last = performance.now();
    let acc = 0;
    let frame = 0;
    let id = 0;
    const tick = (t: number) => {
      const sim = simRef.current;
      const dt = Math.min(100, t - last);
      last = t;
      if (sim && runningRef.current) {
        acc += dt * speedRef.current;
        const steps = Math.floor(acc);
        acc -= steps;
        for (let i = 0; i < steps; i++) {
          const sc = scenario.current;
          if (sc) {
            while (sc.idx < sc.steps.length && sc.steps[sc.idx].at <= sim.now - sc.start) {
              const st = sc.steps[sc.idx++];
              setScenarioNote(st.note);
              applyStep(sim, st, (after, fn) => timers.current.push({ at: sim.now + after, fn }));
              if ('patch' in st) setInputsState({ ...sim.inputs });
            }
            if (sim.now >= sc.end) {
              scenario.current = null;
              setScenarioNote('Scenario complete. Validate the trace.');
            }
          }
          if (timers.current.length) {
            const due = timers.current.filter((x) => x.at <= sim.now);
            if (due.length) {
              timers.current = timers.current.filter((x) => x.at > sim.now);
              due.forEach((d) => d.fn());
            }
          }
          sim.step();
        }
        if (++frame % 2 === 0) setSnapshot(sim.snapshot());
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(id);
  }, []);

  const api = {
    actuate: (pin: number, level: Level) => simRef.current?.actuate(pin, level, bounce),
    setLevel: (pin: number, level: Level) => simRef.current?.setInput(pin, level),
    clap: (pin: number) => simRef.current?.pulse(pin, 1, 40, true),
    setInputs: (patch: Partial<KitInputs>) => {
      const sim = simRef.current;
      if (!sim) return;
      Object.assign(sim.inputs, patch);
      setInputsState({ ...sim.inputs });
    },
    send: (line: string) => simRef.current?.sendLine(line),
    runScenario: () => {
      const sim = simRef.current;
      if (!sim) return;
      scenario.current = { steps: [...spec.scenario].sort((a, b) => a.at - b.at), idx: 0, start: sim.now, end: sim.now + spec.scenarioDurationMs };
      setRunning(true);
    },
    stopScenario: () => {
      scenario.current = null;
      setScenarioNote(null);
    },
  };

  return { snapshot, inputs, running, setRunning, speed, setSpeed, blocking, setBlocking, bounce, setBounce, reset, scenarioNote, scenarioActive: !!scenario.current, ...api };
}
