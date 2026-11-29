import { LineSplitter } from './protocol';

/** USB IDs of the boards students meet with this kit. */
export const USB_IDS = {
  CH340: { usbVendorId: 0x1a86, usbProductId: 0x7523 }, // WCH CH340G (kit Uno R3 clone)
  CH341: { usbVendorId: 0x1a86, usbProductId: 0x5523 },
  ARDUINO_16U2: { usbVendorId: 0x2341 }, // genuine Arduino Uno (ATmega16U2)
};

export type SerialStatus = 'unsupported' | 'disconnected' | 'connecting' | 'connected' | 'error';

export function describePort(info: SerialPortInfo): string {
  const vid = info.usbVendorId;
  const pid = info.usbProductId;
  if (vid === 0x1a86) return `CH340 USB-Serial (VID 1A86, PID ${pid?.toString(16).toUpperCase().padStart(4, '0')})`;
  if (vid === 0x2341) return 'Arduino (ATmega16U2)';
  if (vid === undefined) return 'Unknown port (no USB IDs)';
  return `USB-Serial VID ${vid.toString(16).toUpperCase()} PID ${pid?.toString(16).toUpperCase()}`;
}

/**
 * Web Serial bridge to the Uno. Opening the port toggles DTR, which RESETS the Uno through the
 * 100 nF auto-reset capacitor, so a fresh BOOT frame arrives ~1.6 s later (bootloader timeout).
 */
export class WebSerialBridge {
  static get supported() {
    return typeof navigator !== 'undefined' && !!navigator.serial;
  }

  private port: SerialPort | null = null;
  private reader: ReadableStreamDefaultReader<string> | null = null;
  private readClosed: Promise<void> | null = null;
  private splitter = new LineSplitter();
  private encoder = new TextEncoder();
  portLabel = '';

  constructor(
    private onLine: (line: string) => void,
    private onStatus: (s: SerialStatus, detail?: string) => void,
  ) {
    navigator.serial?.addEventListener('disconnect', (e) => {
      if ((e as unknown as { target: SerialPort }).target === this.port) {
        this.onStatus('disconnected', 'USB cable unplugged or board reset into a new COM port.');
        this.cleanup();
      }
    });
  }

  async connect(baudRate: number, onlyCh340: boolean) {
    if (!WebSerialBridge.supported) {
      this.onStatus('unsupported', 'Web Serial needs Chrome, Edge or Opera on desktop over https:// or localhost.');
      return;
    }
    this.onStatus('connecting');
    try {
      const filters = onlyCh340 ? [USB_IDS.CH340, USB_IDS.CH341, USB_IDS.ARDUINO_16U2] : [];
      this.port = await navigator.serial!.requestPort({ filters });
      await this.port.open({ baudRate, bufferSize: 8192 });
      this.portLabel = describePort(this.port.getInfo());
      this.splitter.reset();
      this.onStatus('connected', `${this.portLabel} @ ${baudRate} baud`);
      this.readClosed = this.readLoop();
    } catch (e) {
      const msg = (e as Error).message || String(e);
      this.port = null;
      if (/No port selected/i.test(msg)) this.onStatus('disconnected', 'No port selected.');
      else if (/Failed to open|already open|Access denied/i.test(msg))
        this.onStatus('error', 'Port is busy: close the Arduino IDE Serial Monitor/Plotter (only one program can own the COM port).');
      else this.onStatus('error', msg);
    }
  }

  private async readLoop() {
    while (this.port?.readable) {
      const decoder = new TextDecoderStream();
      const pipe = this.port.readable.pipeTo(decoder.writable as unknown as WritableStream<Uint8Array>).catch(() => undefined);
      this.reader = decoder.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await this.reader.read();
          if (done) break;
          if (value) for (const line of this.splitter.push(value)) this.onLine(line);
        }
      } catch (e) {
        // framing/parity errors appear when the baud rate does not match Serial.begin()
        this.onStatus('error', `Read error (${(e as Error).message}). Check that the baud rate matches Serial.begin().`);
      } finally {
        this.reader.releaseLock();
        this.reader = null;
      }
      await pipe;
      if (!this.port) break;
    }
  }

  async write(line: string) {
    if (!this.port?.writable) throw new Error('Not connected');
    const writer = this.port.writable.getWriter();
    try {
      await writer.write(this.encoder.encode(line.endsWith('\n') ? line : line + '\n'));
    } finally {
      writer.releaseLock();
    }
  }

  /** Pulse DTR to reset the Uno without unplugging it. */
  async resetBoard() {
    if (!this.port) return;
    await this.port.setSignals({ dataTerminalReady: false, requestToSend: false });
    await new Promise((r) => setTimeout(r, 120));
    await this.port.setSignals({ dataTerminalReady: true, requestToSend: true });
  }

  async disconnect() {
    const port = this.port;
    this.port = null;
    try {
      await this.reader?.cancel();
      await this.readClosed;
      await port?.close();
    } catch {
      /* already closed */
    }
    this.cleanup();
    this.onStatus('disconnected');
  }

  private cleanup() {
    this.port = null;
    this.reader = null;
  }
}
