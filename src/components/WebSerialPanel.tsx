import { useEffect, useRef, useState } from 'react';
import { WebSerialBridge, type SerialStatus } from '../lib/webSerial';

export interface SerialHandle {
  send: (line: string) => Promise<void>;
  connected: boolean;
}

export default function WebSerialPanel({ onLine, onSys, onHandle }: { onLine: (l: string) => void; onSys: (l: string) => void; onHandle: (h: SerialHandle) => void }) {
  const [status, setStatus] = useState<SerialStatus>(WebSerialBridge.supported ? 'disconnected' : 'unsupported');
  const [detail, setDetail] = useState<string>('');
  const [baud, setBaud] = useState(115200);
  const [onlyCh340, setOnlyCh340] = useState(true);
  const bridge = useRef<WebSerialBridge | null>(null);
  const cb = useRef({ onLine, onSys });
  cb.current = { onLine, onSys };

  useEffect(() => {
    if (!WebSerialBridge.supported) return;
    bridge.current = new WebSerialBridge(
      (l) => cb.current.onLine(l),
      (s, d) => {
        setStatus(s);
        setDetail(d ?? '');
        if (d) cb.current.onSys(`[serial] ${s}: ${d}`);
      },
    );
    return () => void bridge.current?.disconnect();
  }, []);

  useEffect(() => {
    onHandle({
      connected: status === 'connected',
      send: async (line) => {
        await bridge.current?.write(line);
      },
    });
  }, [status, onHandle]);

  const color = { unsupported: 'text-rose-300', disconnected: 'text-slate-400', connecting: 'text-amber-300', connected: 'text-emerald-300', error: 'text-rose-300' }[status];
  return (
    <div className="card space-y-3 p-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className={`text-sm font-semibold ${color}`}>● {status.toUpperCase()}</span>
        {detail && <span className="text-xs text-slate-400">{detail}</span>}
      </div>
      {status === 'unsupported' ? (
        <div className="rounded-md bg-rose-950/50 p-3 text-sm text-rose-200">
          This browser has no Web Serial API. Use <b>Chrome, Edge or Opera on Windows/macOS/Linux/ChromeOS</b> served over <code>https://</code> or <code>http://localhost</code>. Firefox, Safari and mobile browsers are not supported, but the Kit Simulator works everywhere.
        </div>
      ) : (
        <div className="flex flex-wrap items-end gap-3">
          <div>
            <label className="label">Baud (must match Serial.begin)</label>
            <select className="input w-36" value={baud} onChange={(e) => setBaud(Number(e.target.value))} disabled={status === 'connected'}>
              <option value={115200}>115200 (LMS sketches)</option>
              <option value={9600}>9600 (kit sketches)</option>
            </select>
          </div>
          <label className="flex items-center gap-1.5 pb-2 text-sm text-slate-300">
            <input type="checkbox" checked={onlyCh340} onChange={(e) => setOnlyCh340(e.target.checked)} className="accent-uno-400" disabled={status === 'connected'} /> Only show CH340 / Uno ports
          </label>
          {status !== 'connected' ? (
            <button className="btn-primary" onClick={() => bridge.current?.connect(baud, onlyCh340)} disabled={status === 'connecting'}>
              Connect Uno…
            </button>
          ) : (
            <>
              <button className="btn-ghost" onClick={() => bridge.current?.resetBoard()} title="Pulse DTR: the Uno reboots and prints BOOT">
                ⟲ Reset board
              </button>
              <button className="btn-danger" onClick={() => bridge.current?.disconnect()}>
                Disconnect
              </button>
            </>
          )}
        </div>
      )}
      <details className="text-xs text-slate-400">
        <summary className="cursor-pointer text-slate-300">CH340 troubleshooting</summary>
        <ul className="mt-2 list-disc space-y-1 pl-5">
          <li>No port in the picker? Install the <b>WCH CH340/CH341 driver</b> (Windows: CH341SER.EXE; macOS 10.x: CH34xVCPDriver; Linux/macOS 11+ and Windows 10+ often have it built-in). Re-plug the board afterwards.</li>
          <li>Windows: Device Manager → Ports (COM &amp; LPT) should list <i>USB-SERIAL CH340 (COMx)</i>. A yellow ⚠ means the driver is missing.</li>
          <li>"Port busy": close the Arduino IDE Serial Monitor/Plotter. Only one program can own a COM port. Disconnect here before uploading a new sketch from the IDE.</li>
          <li>Garbage characters → baud mismatch. LMS sketches use 115200; original kit sketches use 9600.</li>
          <li>Connecting resets the Uno (DTR auto-reset): expect a BOOT frame after ~1.6 s.</li>
          <li>Use a <b>data</b> USB cable; some charge-only cables power the board but carry no data.</li>
          <li>Linux: add yourself to the <code>dialout</code> group (<code>sudo usermod -aG dialout $USER</code>) and re-login.</li>
        </ul>
      </details>
    </div>
  );
}
