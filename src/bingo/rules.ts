/**
 * Your own squares and the built-in ones you switched off. A card takes a snapshot of them
 * into its invite link, so editing rules later never changes a card that's already out, and
 * a buddy gets the same card without having your rules.
 */
import type { Category } from './card';

export type RuleType = 'tick' | 'list' | 'count' | 'wheel';
export type ListKind = 'monster' | 'valuable' | 'map' | 'text';
/** What the companion can read to fill a square by itself. */
export type Trigger = 'round' | 'haul' | 'extractions' | 'surplus' | 'died';

export interface Rule {
  /** Never reused: progress is stored under it. */
  id: string;
  /** Which "what goes on the card" box it belongs to. */
  cat: Category;
  title: string;
  nick: string;
  type: RuleType;
  /** Checklist: what to get. Wheel: what it can land on. */
  list?: string[];
  kind?: ListKind;
  /** Counter: the card rolls a number in this range. */
  range?: [number, number];
  unit?: string;
  /** Counter: round, haul, extractions or surplus. By hand: died. */
  auto?: Trigger;
  /** Monsters count when killed, not just seen. */
  kill?: boolean;
  /** Maps must be visited in this order. */
  ordered?: boolean;
  /** Progress starts again on a new level. */
  oneLevel?: boolean;
  note?: string;
}

/** What travels with a card. */
export interface Custom {
  off: string[];
  rules: Rule[];
}

export const LIMITS = { rules: 100, off: 100, list: 40, title: 60, nick: 24, item: 40, unit: 16, note: 120, number: 999 };

export const ruleId = () => `c-${[...crypto.getRandomValues(new Uint8Array(8))].map((b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('')}`;

const text = (v: unknown, max: number) => (typeof v === 'string' ? v.replace(/\s+/g, ' ').trim().slice(0, max) : '');
const oneOf = <T extends string>(v: unknown, allowed: readonly T[]): T | undefined => (allowed.includes(v as T) ? (v as T) : undefined);
const whole = (v: unknown) => (Number.isFinite(v) ? Math.min(LIMITS.number, Math.max(1, Math.round(v as number))) : 1);

const CATS = ['monster', 'valuable', 'modded', 'wheel', 'random'] as const;

/** A rule from a link, an import or the editor: null if it can't work. */
export function cleanRule(raw: unknown): Rule | null {
  const r = raw as Partial<Rule> | null;
  if (!r || typeof r.id !== 'string' || !/^c-[a-z0-9]{6,12}$/.test(r.id)) return null;
  const type = oneOf(r.type, ['tick', 'list', 'count', 'wheel'] as const);
  const title = text(r.title, LIMITS.title);
  if (!type || !title) return null;
  const out: Rule = { id: r.id, cat: oneOf(r.cat, CATS) ?? 'random', title, nick: text(r.nick, LIMITS.nick), type };
  const note = text(r.note, LIMITS.note);
  if (note) out.note = note;
  if (type === 'list' || type === 'wheel') {
    const list = [...new Set((Array.isArray(r.list) ? r.list : []).map((i) => text(i, LIMITS.item)).filter(Boolean))].slice(0, LIMITS.list);
    if (!list.length) return null;
    out.list = list;
    out.kind = oneOf(r.kind, ['monster', 'valuable', 'map', 'text'] as const) ?? 'text';
    if (out.kind === 'monster' && r.kill === true) out.kill = true;
    if (out.kind === 'map' && type === 'list' && r.ordered === true) out.ordered = true;
  }
  if (type === 'count') {
    const [a, b] = Array.isArray(r.range) ? r.range : [1, 1];
    out.range = [Math.min(whole(a), whole(b)), Math.max(whole(a), whole(b))];
    const unit = text(r.unit, LIMITS.unit);
    if (unit) out.unit = unit;
    const auto = oneOf(r.auto, ['round', 'haul', 'extractions', 'surplus'] as const);
    if (auto) out.auto = auto;
  }
  if (type === 'tick' && r.auto === 'died') out.auto = 'died';
  if ((type === 'list' || type === 'count') && r.oneLevel === true && !out.ordered && out.auto !== 'round') out.oneLevel = true;
  return out;
}

export function cleanCustom(raw: unknown): Custom {
  const c = raw as Partial<Custom> | null;
  const off = (Array.isArray(c?.off) ? c.off : []).filter((id): id is string => typeof id === 'string' && /^[a-z0-9-]{2,50}$/.test(id));
  const seen = new Set<string>();
  const rules = (Array.isArray(c?.rules) ? c.rules : [])
    .map(cleanRule)
    .filter((r): r is Rule => !!r && !seen.has(r.id) && !!seen.add(r.id));
  return { off: [...new Set(off)].slice(0, LIMITS.off), rules: rules.slice(0, LIMITS.rules) };
}

export const isEmpty = (c: Custom) => !c.off.length && !c.rules.length;

// ---- packing (compressed, so a link stays short enough to paste in a chat) ----

async function pipe(bytes: Uint8Array<ArrayBuffer>, stream: CompressionStream | DecompressionStream): Promise<Uint8Array<ArrayBuffer>> {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

export async function pack(value: unknown): Promise<string> {
  const bytes = await pipe(new TextEncoder().encode(JSON.stringify(value)), new CompressionStream('deflate-raw'));
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export async function unpack(code: string): Promise<unknown> {
  if (code.length > 40_000) throw new Error('Too long.');
  const bytes = Uint8Array.from(atob(code.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
  const json = new TextDecoder().decode(await pipe(bytes, new DecompressionStream('deflate-raw')));
  if (json.length > 400_000) throw new Error('Too big.');
  return JSON.parse(json);
}
