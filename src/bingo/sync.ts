/**
 * Live sync without a server of our own: a tiny MQTT client on a public broker. Each player
 * keeps one retained message in the card's room, so someone who joins or reloads gets
 * everything at once. Messages arrive here already encrypted (see codec.ts): the broker sees
 * a random-looking topic, a per-room player slot and unreadable bytes. Anyone can still
 * connect to a public broker and disrupt a room, but not read it or forge a message.
 */
export const BROKER = 'wss://broker.hivemq.com:8884/mqtt';
export const BROKER_NAME = 'broker.hivemq.com';
const ROOT = 'repo-field-guide/bingo/v2';

const enc = new TextEncoder();
const dec = new TextDecoder();

function str(s: string): number[] {
  const b = enc.encode(s);
  return [b.length >> 8, b.length & 255, ...b];
}

function packet(header: number, body: number[] | Uint8Array): Uint8Array<ArrayBuffer> {
  const len: number[] = [];
  let n = body.length;
  do {
    len.push((n % 128) | (n >= 128 ? 128 : 0));
    n = Math.floor(n / 128);
  } while (n > 0);
  const out = new Uint8Array(1 + len.length + body.length);
  out.set([header, ...len]);
  out.set(body, 1 + len.length);
  return out;
}

export const connectPacket = (clientId: string) => packet(0x10, [...str('MQTT'), 4, 0x02, 0, 60, ...str(clientId)]);
export const subscribePacket = (topic: string) => packet(0x82, [0, 1, ...str(topic), 0]);
export const pingPacket = () => new Uint8Array([0xc0, 0]);

export function publishPacket(topic: string, payload: string): Uint8Array<ArrayBuffer> {
  const t = str(topic);
  const p = enc.encode(payload);
  const body = new Uint8Array(t.length + p.length);
  body.set(t);
  body.set(p, t.length);
  return packet(0x31, body); // QoS 0, retained
}

/** Split a byte stream into complete packets; `rest` is what still needs more bytes. */
export function readPackets(buf: Uint8Array): { packets: { type: number; body: Uint8Array }[]; rest: Uint8Array } {
  const packets: { type: number; body: Uint8Array }[] = [];
  let at = 0;
  for (;;) {
    let i = at + 1;
    let len = 0;
    let mul = 1;
    let complete = false;
    while (i < buf.length && i < at + 5) {
      const b = buf[i++];
      len += (b & 127) * mul;
      mul *= 128;
      if (!(b & 128)) {
        complete = true;
        break;
      }
    }
    if (!complete || i + len > buf.length) break;
    packets.push({ type: buf[at] >> 4, body: buf.subarray(i, i + len) });
    at = i + len;
  }
  return { packets, rest: buf.slice(at) };
}

export function readPublish(body: Uint8Array): { topic: string; payload: string } {
  const n = (body[0] << 8) | body[1];
  return { topic: dec.decode(body.subarray(2, 2 + n)), payload: dec.decode(body.subarray(2 + n)) };
}

export type SyncStatus = 'connecting' | 'online' | 'offline';

export class SyncRoom {
  private ws: WebSocket | null = null;
  private buf: Uint8Array = new Uint8Array(0);
  private closed = false;
  private retry = 1000;
  private timers: ReturnType<typeof setTimeout>[] = [];
  private ping: ReturnType<typeof setInterval> | null = null;
  private latest: string | null = null;
  private online = false;
  private quiet = false;
  private known = new Set<string>();

  constructor(
    private topic: string,
    private me: string,
    private onData: (tag: string, data: string) => void,
    private onStatus: (s: SyncStatus) => void,
    private url = BROKER,
  ) {
    this.open();
  }

  private slot(tag: string) {
    return `${ROOT}/${this.topic}/${tag}`;
  }

  private open() {
    if (this.closed) return;
    this.onStatus('connecting');
    const ws = new WebSocket(this.url, 'mqtt');
    ws.binaryType = 'arraybuffer';
    this.ws = ws;
    this.buf = new Uint8Array(0);
    this.known.clear();
    const client = crypto.getRandomValues(new Uint32Array(2)).join('-');
    ws.onopen = () => ws.send(connectPacket(`rfg-${client}`.slice(0, 23)));
    ws.onmessage = (e) => this.receive(new Uint8Array(e.data as ArrayBuffer));
    ws.onclose = () => {
      this.online = false;
      if (this.ping) clearInterval(this.ping);
      if (this.closed) return;
      this.onStatus('offline');
      this.timers.push(setTimeout(() => this.open(), this.retry));
      this.retry = Math.min(30_000, this.retry * 2);
    };
  }

  private receive(chunk: Uint8Array) {
    const joined = new Uint8Array(this.buf.length + chunk.length);
    joined.set(this.buf);
    joined.set(chunk, this.buf.length);
    const { packets, rest } = readPackets(joined);
    this.buf = rest;
    for (const p of packets) {
      if (p.type === 2) {
        // CONNACK
        if (p.body[1] !== 0) return this.ws?.close();
        this.online = true;
        this.retry = 1000;
        this.ws?.send(subscribePacket(`${ROOT}/${this.topic}/+`));
        this.ping = setInterval(() => this.ws?.send(pingPacket()), 30_000);
        this.flush();
        this.onStatus('online');
      } else if (p.type === 3) {
        const { topic, payload } = readPublish(p.body);
        const tag = topic.slice(topic.lastIndexOf('/') + 1);
        // Empty payloads are ignored: anyone on a public broker could send one.
        if (tag === this.me || !payload || !/^[a-f0-9]{16}$/.test(tag)) continue;
        this.onData(tag, payload);
        // Someone new: send ours again, in case the server didn't keep it for them.
        if (!this.known.has(tag)) {
          this.known.add(tag);
          this.flush();
        }
      }
    }
  }

  private flush() {
    if (this.online && !this.quiet && this.latest != null) this.ws?.send(publishPacket(this.slot(this.me), this.latest));
  }

  /** Keep this as your message in the room. */
  publish(data: string) {
    this.latest = data;
    this.flush();
  }

  /** While everyone syncs through the game, listen but don't send. */
  setQuiet(quiet: boolean) {
    if (this.quiet === quiet) return;
    this.quiet = quiet;
    this.flush();
  }

  /** Put a message in another player's slot (to take someone who left off the card). */
  notice(tag: string, data: string) {
    if (this.online) this.ws?.send(publishPacket(this.slot(tag), data));
  }

  close() {
    this.closed = true;
    this.timers.forEach(clearTimeout);
    if (this.ping) clearInterval(this.ping);
    this.ws?.close();
  }
}
