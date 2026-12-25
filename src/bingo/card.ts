/**
 * Bingo card setup and generation. The whole setup travels in the share link, and cards are
 * generated from it with a seeded random generator, so everyone who opens the link sees the
 * same card without any server.
 */
import data from '../data/bingo.json';
import { cleanCustom, isEmpty, pack, unpack, type Custom, type Rule, type Trigger } from './rules';

export type Mode = 'coop' | 'race' | 'lockout' | 'separate' | 'solo';
export type Category = 'monster' | 'valuable' | 'modded' | 'wheel' | 'random';
export type Difficulty = 'chill' | 'normal' | 'chaos';
export type Penalty = 'off' | 'random' | 'choose';
export type Win = 1 | 2 | 3 | 'all';

export interface Config {
  v: 1;
  /** Seed for the card; also the name of the sync room. */
  id: string;
  mode: Mode;
  /** Squares across. */
  size: number;
  /** Squares down. */
  rows: number;
  cats: Category[];
  /** Only monster combos the doc marks as possible in the modpack. */
  pack: boolean;
  /** Free square in the middle (only if both sides are odd). */
  free: boolean;
  diff: Difficulty;
  win: Win;
  pen: Penalty;
  rerolls: number;
  /** Rolled squares spin into place when the card opens. */
  spin: boolean;
  /** Unfinished one-level combos reset when a new level starts. */
  oneLevel: boolean;
  /** When auto-tick counts a valuable: once it's in the extraction, or as soon as you find it. */
  collect: 'haul' | 'found';
  /** Race and separate cards: whether you can see the others' cards. */
  peek: boolean;
  /** Auto-tick from each player's own companion mod, or from what the host's mod saw. */
  feed: 'own' | 'host';
  /** Your own squares and switched-off built-ins, as they were when the card was made. */
  custom?: Custom;
}

export interface Goal {
  id: string;
  cat: Category | 'free';
  title: string;
  nick: string;
  items?: string[];
  itemKind?: 'monster' | 'valuable' | 'map';
  /** Items must be done in the listed order, one level after another. */
  ordered?: boolean;
  target?: number;
  unit?: string;
  auto?: Trigger;
  /** Monsters count when killed, not just seen. */
  kill?: boolean;
  /** Rolled wheel / gambit result. */
  pick?: string;
  /** What it was rolled from, for the spin animation. */
  pool?: string[];
  pickKind?: 'monster' | 'valuable' | 'map';
  maps?: string[];
  note?: string;
  /** Ticks are only worth something if they happen in the same level. */
  singleLevel: boolean;
}

export const MODE_LABEL: Record<Mode, string> = {
  coop: 'Co-op',
  race: 'Race',
  lockout: 'Lockout',
  separate: 'Separate cards',
  solo: 'Same card, no sync',
};

export const MODE_HELP: Record<Mode, string> = {
  coop: 'One card. Everyone’s ticks fill it together, live.',
  race: 'Same card, everyone ticks their own. First to the win target.',
  lockout: 'Same card. A square belongs to whoever completes it first; most squares wins. Auto-tick leaves team-wide goals (valuables, rounds, map order) for you to claim by hand.',
  separate: 'Everyone gets a different card.',
  solo: 'Same card from the link, each device on its own. Nothing is sent anywhere.',
};

export const CAT_LABEL: Record<Category, string> = {
  monster: 'Monster combos',
  valuable: 'Valuable combos',
  modded: 'Modded valuables',
  wheel: 'Spin the wheel',
  random: 'Random things',
};

export const CATEGORIES = Object.keys(CAT_LABEL) as Category[];

export const MAX_PLAYERS = 6;
export const MIN_SIDE = 2;
export const MAX_SIDE = 8;

export const defaultConfig = (id: string): Config => ({
  v: 1,
  id,
  mode: 'coop',
  size: 5,
  rows: 5,
  cats: [...CATEGORIES],
  pack: true,
  free: false,
  diff: 'normal',
  win: 1,
  pen: 'off',
  rerolls: 2,
  spin: true,
  oneLevel: true,
  collect: 'haul',
  feed: 'own',
  peek: true,
});

// ---- seeded randomness ----

export function seeded(text: string): () => number {
  let h = 1779033703 ^ text.length;
  for (let i = 0; i < text.length; i++) {
    h = Math.imul(h ^ text.charCodeAt(i), 3432918353);
    h = (h << 13) | (h >>> 19);
  }
  let a = h >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const pickOne = <T>(list: T[], rnd: () => number): T => list[Math.floor(rnd() * list.length)];

function rollTarget([lo, hi]: number[], diff: Difficulty, rnd: () => number): number {
  const third = (hi - lo) / 3;
  const [a, b] = diff === 'chill' ? [lo, lo + third] : diff === 'chaos' ? [hi - third, hi] : [lo, hi];
  return Math.round(a + rnd() * (b - a));
}

// ---- goals ----

export interface RawGoal {
  id: string;
  name: string;
  nick: string;
  items?: string[];
  count?: number;
  maps?: string[];
  modpack?: boolean;
  multiLevel?: boolean;
  note?: string;
  pool?: string[];
  hint?: string;
  range?: number[];
  unit?: string;
  auto?: string;
  ordered?: boolean;
}


interface Source {
  cat: Category;
  raw: RawGoal;
  rule?: Rule;
}

const BUILT_IN = data as unknown as { monsterCombos: RawGoal[]; valuableCombos: RawGoal[]; moddedCombos: RawGoal[]; wheel: RawGoal[]; random: RawGoal[] };

/** Every built-in goal by category, whatever the card's settings. */
export const builtInGoals = (): Record<Category, RawGoal[]> => ({
  monster: BUILT_IN.monsterCombos,
  valuable: BUILT_IN.valuableCombos,
  modded: BUILT_IN.moddedCombos,
  wheel: BUILT_IN.wheel,
  random: BUILT_IN.random,
});

export function goalPool(cfg: Config): Source[] {
  const lists = builtInGoals();
  if (cfg.pack) lists.monster = lists.monster.filter((g) => g.modpack);
  const off = new Set(cfg.custom?.off);
  return CATEGORIES.filter((c) => cfg.cats.includes(c)).flatMap((cat) => [
    ...lists[cat].filter((raw) => !off.has(raw.id)).map((raw): Source => ({ cat, raw })),
    // Your own are always in, whatever the modpack filter says.
    ...(cfg.custom?.rules ?? []).filter((r) => r.cat === cat).map((rule): Source => ({ cat, raw: { id: rule.id, name: rule.title, nick: rule.nick }, rule })),
  ]);
}

/** Squares the card needs from the pool. */
export const neededGoals = (cfg: Config) => cfg.size * cfg.rows - (hasFree(cfg) ? 1 : 0);

export const hasFree = (cfg: Config) => cfg.free && cfg.size % 2 === 1 && cfg.rows % 2 === 1;

/** A square from one of your own rules. */
function buildCustom(cfg: Config, rule: Rule, rnd: () => number): Goal {
  const g: Goal = { id: rule.id, cat: rule.cat, title: rule.title, nick: rule.nick, singleLevel: cfg.oneLevel && !!rule.oneLevel };
  if (rule.note) g.note = rule.note;
  if (rule.type === 'list') {
    g.items = rule.list;
    if (rule.kind !== 'text') g.itemKind = rule.kind as Goal['itemKind'];
    g.ordered = rule.ordered;
  } else if (rule.type === 'wheel') {
    g.pool = rule.list!;
    g.pick = pickOne(g.pool, rnd);
    if (rule.kind !== 'text') g.pickKind = rule.kind as Goal['pickKind'];
  } else if (rule.type === 'count') {
    g.target = rollTarget(rule.range!, cfg.diff, rnd);
    g.unit = rule.unit;
  }
  if (rule.kill) g.kill = true;
  if (rule.auto) g.auto = rule.auto;
  return g;
}

function build(cfg: Config, { cat, raw, rule }: Source, seed: string): Goal {
  const rnd = seeded(`${seed}:${raw.id}`);
  if (rule) return buildCustom(cfg, rule, rnd);
  const g: Goal = { id: raw.id, cat, title: raw.name, nick: raw.nick, singleLevel: false };
  if (raw.maps?.length) g.maps = raw.maps;
  if (raw.note) g.note = raw.note;
  if (cat === 'monster' || cat === 'valuable' || cat === 'modded') {
    if (raw.items?.length) {
      g.items = raw.items;
      g.itemKind = cat === 'monster' ? 'monster' : 'valuable';
    }
    if (raw.count) g.target = raw.count;
    g.singleLevel = cfg.oneLevel && (cat !== 'modded' || !raw.multiLevel);
  } else if (cat === 'wheel') {
    g.pool = raw.pool!;
    g.pick = pickOne(g.pool, rnd);
    if (raw.hint) g.pickKind = raw.hint as Goal['pickKind'];
  } else {
    if (raw.range) {
      g.target = rollTarget(raw.range, cfg.diff, rnd);
      g.unit = raw.unit;
    }
    if (raw.pool) {
      g.pool = raw.pool;
      g.pick = pickOne(raw.pool, rnd);
    }
    if (raw.items) {
      g.items = raw.items;
      g.itemKind = 'map';
      g.ordered = raw.ordered;
    }
    if (raw.auto === 'round') g.auto = 'round';
  }
  return g;
}

export const FREE: Goal = { id: 'free', cat: 'free', title: 'FREE', nick: '', singleLevel: false };

/** The goal ids a square was re-rolled to, oldest first, per square index. */
export type Rerolls = Record<number, string[]>;

const seedFor = (cfg: Config, owner: string) => (cfg.mode === 'separate' ? `${cfg.id}:${owner}` : cfg.id);

function baseSources(cfg: Config, seed: string): Source[] {
  const rnd = seeded(seed);
  const shuffled = [...goalPool(cfg)];
  for (let i = shuffled.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
  }
  return shuffled.slice(0, neededGoals(cfg));
}

/**
 * The card for a setup. `owner` only matters for separate cards (each player gets their own).
 * A re-rolled square shows the goal stored for it, so re-rolling one square never changes another.
 */
export function generateCard(cfg: Config, owner = '', rerolls: Rerolls = {}): Goal[] {
  const seed = seedFor(cfg, owner);
  const goals = baseSources(cfg, seed).map((s) => build(cfg, s, seed));
  if (hasFree(cfg)) goals.splice((cfg.size * cfg.rows - 1) / 2, 0, FREE);

  const pool = goalPool(cfg);
  for (const index of Object.keys(rerolls).map(Number).sort((a, b) => a - b)) {
    if (!goals[index] || goals[index].id === 'free') continue;
    const source = pool.find((s) => s.raw.id === rerolls[index][rerolls[index].length - 1]);
    if (source && !goals.some((g) => g.id === source.raw.id)) goals[index] = build(cfg, source, seed);
  }
  return goals;
}

/** A goal for a re-roll: one that isn't on the card and wasn't on it before. */
export function rerollChoice(cfg: Config, owner: string, card: Goal[], rerolls: Rerolls, rnd: () => number = Math.random): string | null {
  const seed = seedFor(cfg, owner);
  const used = new Set([...card.map((g) => g.id), ...baseSources(cfg, seed).map((s) => s.raw.id), ...Object.values(rerolls).flat()]);
  const left = goalPool(cfg).filter((s) => !used.has(s.raw.id));
  return left.length ? pickOne(left, rnd).raw.id : null;
}

// ---- share link ----

/** The settings part of a link. Custom rules are added by `encodeCard`. */
export function encodeConfig(cfg: Config, version: 1 | 2 = 1): string {
  const { custom: _rules, ...settings } = cfg;
  return btoa(JSON.stringify({ ...settings, v: version })).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** A card's link code. With custom rules it's "settings.rules", marked version 2. */
export async function encodeCard(cfg: Config): Promise<string> {
  return cfg.custom && !isEmpty(cfg.custom) ? `${encodeConfig(cfg, 2)}.${await pack(cfg.custom)}` : encodeConfig(cfg);
}

export async function decodeCard(code: string): Promise<Config | null> {
  const [head, rules, ...rest] = code.split('.');
  if (rules === undefined) return decodeConfig(head);
  const cfg = decodeConfig(head, 2);
  if (!cfg || rest.length) return null;
  try {
    return { ...cfg, custom: cleanCustom(await unpack(rules)) };
  } catch {
    return null;
  }
}

export function decodeConfig(code: string, version: 1 | 2 = 1): Config | null {
  try {
    const raw = JSON.parse(atob(code.replace(/-/g, '+').replace(/_/g, '/'))) as Omit<Partial<Config>, 'v'> & { v?: number };
    if (raw.v !== version || typeof raw.id !== 'string' || !/^[a-z0-9]{6,24}$/.test(raw.id)) return null;
    const d = defaultConfig(raw.id);
    const one = <T>(value: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(value as T) ? (value as T) : fallback);
    const cats = Array.isArray(raw.cats) ? CATEGORIES.filter((c) => raw.cats!.includes(c)) : d.cats;
    const side = (value: unknown, fallback: number) => (Number.isInteger(value) && (value as number) >= MIN_SIDE && (value as number) <= MAX_SIDE ? (value as number) : fallback);
    const size = side(raw.size, d.size);
    return {
      v: 1,
      id: raw.id,
      mode: one(raw.mode, ['coop', 'race', 'lockout', 'separate', 'solo'] as const, d.mode),
      size,
      rows: side(raw.rows, size), // links from before rows existed are square
      cats: cats.length ? cats : d.cats,
      pack: raw.pack !== false,
      free: raw.free === true,
      diff: one(raw.diff, ['chill', 'normal', 'chaos'] as const, d.diff),
      win: one(raw.win, [1, 2, 3, 'all'] as const, d.win),
      pen: one(raw.pen, ['off', 'random', 'choose'] as const, d.pen),
      rerolls: Math.min(9, Math.max(0, Math.floor(Number(raw.rerolls) || 0))),
      spin: raw.spin !== false,
      oneLevel: raw.oneLevel !== false,
      collect: one(raw.collect, ['haul', 'found'] as const, d.collect),
      feed: one(raw.feed, ['own', 'host'] as const, d.feed),
      peek: raw.peek !== false,
    };
  } catch {
    return null;
  }
}

export function randomId(length = 12): string {
  const bytes = crypto.getRandomValues(new Uint8Array(length));
  return [...bytes].map((b) => 'abcdefghjkmnpqrstuvwxyz23456789'[b % 31]).join('');
}
