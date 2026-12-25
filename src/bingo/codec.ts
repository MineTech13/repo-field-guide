/**
 * Everything that leaves this browser is compressed and encrypted (AES-GCM). The key is
 * derived from the card id, which only travels in the invite link's #fragment and so never
 * reaches a web server. The sync server sees a random-looking topic and unreadable bytes:
 * no names, no card id, no player ids.
 */
import type { Marks, Value, Mark } from './progress';

/** What the host's companion mod saw, shared so players without the mod can use it. */
export interface Feed {
  /** When the host sent it (ms). Old feeds are ignored. */
  at: number;
  level: number;
  map: string | null;
  valuables: { name: string; inHaul?: boolean }[];
  crew: CrewMember[];
  haul?: number;
  extractions?: number;
  surplus?: number;
  /** Monster keys the team has killed this level. */
  killed?: string[];
}

export interface CrewMember {
  name: string;
  seen: string[];
  dead: boolean;
}

export interface Message {
  /** Player id of the sender. */
  from: string;
  /** Rises with every message from a sender; older ones are ignored. */
  n: number;
  name?: string;
  marks?: Marks;
  feed?: Feed;
  /** "Take this player off the card." */
  remove?: string;
}

export interface Room {
  /** Public name of the room on the sync server. */
  topic: string;
  key: CryptoKey;
}

const enc = new TextEncoder();
const dec = new TextDecoder();
const hex = (b: Uint8Array) => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

export async function openRoom(cardId: string): Promise<Room> {
  const base = await crypto.subtle.importKey('raw', enc.encode(cardId), 'HKDF', false, ['deriveBits', 'deriveKey']);
  const params = (info: string) => ({ name: 'HKDF', hash: 'SHA-256', salt: enc.encode('repo-field-guide/bingo/v2'), info: enc.encode(info) });
  const topic = hex(new Uint8Array(await crypto.subtle.deriveBits(params('topic'), base, 128)));
  const key = await crypto.subtle.deriveKey(params('key'), base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  return { topic, key };
}

/** A player's slot in a room. Differs from room to room, so it can't be used to follow someone. */
export async function playerTag(topic: string, playerId: string): Promise<string> {
  return hex(new Uint8Array(await crypto.subtle.digest('SHA-256', enc.encode(`${topic}/${playerId}`)))).slice(0, 16);
}

async function pipe(bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

export async function seal(room: Room, message: Message): Promise<string> {
  const plain = await pipe(enc.encode(JSON.stringify(message)), new CompressionStream('deflate-raw'));
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const data = new Uint8Array(await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: enc.encode(room.topic) }, room.key, plain));
  const out = new Uint8Array(iv.length + data.length);
  out.set(iv);
  out.set(data, iv.length);
  let bin = '';
  for (let i = 0; i < out.length; i += 0x8000) bin += String.fromCharCode(...out.subarray(i, i + 0x8000));
  return btoa(bin);
}

/** Null for anything that isn't a well-formed message made with this room's key. */
export async function unseal(room: Room, text: string): Promise<Message | null> {
  if (!text || text.length > 100_000) return null;
  try {
    const bytes = Uint8Array.from(atob(text), (c) => c.charCodeAt(0));
    const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: bytes.subarray(0, 12), additionalData: enc.encode(room.topic) }, room.key, bytes.subarray(12));
    const json = dec.decode(await pipe(new Uint8Array(plain), new DecompressionStream('deflate-raw')));
    return json.length > 500_000 ? null : clean(JSON.parse(json));
  } catch {
    return null;
  }
}

const str = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;

/** Only keep well-formed values: the sender is someone with the link, but don't trust blindly. */
export function clean(raw: unknown): Message | null {
  const m = raw as Partial<Message> | null;
  if (!m || !str(m.from, 24) || !/^[a-z0-9]{4,24}$/.test(m.from) || !Number.isFinite(m.n)) return null;
  const out: Message = { from: m.from, n: m.n! };
  if (str(m.remove, 24)) out.remove = m.remove;
  if (typeof m.name === 'string') out.name = m.name.slice(0, 24) || '?';
  if (m.marks && typeof m.marks === 'object') {
    const marks: Marks = {};
    for (const [k, mark] of Object.entries(m.marks as Record<string, Mark>).slice(0, 2000)) {
      const v: Value | undefined = mark?.v;
      const ok = v === null || typeof v === 'boolean' || (typeof v === 'number' && Number.isFinite(v)) || str(v, 80);
      if (k.length <= 60 && k !== '__proto__' && ok && Number.isFinite(mark.t)) marks[k] = { v: v as Value, t: mark.t };
    }
    out.marks = marks;
  }
  const feed = cleanFeed(m.feed);
  if (feed) out.feed = feed;
  return out;
}

export function cleanFeed(raw: unknown): Feed | null {
  const f = raw as Partial<Feed> | null | undefined;
  if (!f || !Number.isFinite(f.at) || !Number.isFinite(f.level) || !Array.isArray(f.crew) || !Array.isArray(f.valuables)) return null;
  const num = (v: unknown) => (Number.isFinite(v) ? (v as number) : undefined);
  return {
    haul: num(f.haul),
    extractions: num(f.extractions),
    surplus: num(f.surplus),
    killed: Array.isArray(f.killed) ? f.killed.filter((k) => str(k, 60)).slice(0, 120) : undefined,
    at: f.at!,
    level: f.level!,
    map: str(f.map, 80) ? f.map : null,
    valuables: f.valuables.filter((v) => str(v?.name, 80)).slice(0, 400).map((v) => ({ name: v.name, inHaul: v.inHaul === true })),
    crew: f.crew
      .filter((c) => str(c?.name, 64) && Array.isArray(c.seen))
      .slice(0, 8)
      .map((c) => ({ name: c.name, seen: c.seen.filter((k) => str(k, 60)).slice(0, 120), dead: c.dead === true })),
  };
}
