/**
 * What this browser keeps for the rules editor: your squares, the settings you last used,
 * and the names the companion mod has shown it, so you can pick them instead of typing.
 */
import { MAPS, MONSTERS } from '../data';
import bingoData from '../data/bingo.json';
import { live } from '../live/store';
import { DEFAULT_WHO } from './auto';
import { builtInGoals, CATEGORIES, type Category, type Config, type RawGoal } from './card';
import { cleanCustom, LIMITS, pack, ruleId, unpack, type Custom, type ListKind, type Rule } from './rules';

const STORE = 'repo-field-guide:bingo:rules:v1';
const NAMES = 'repo-field-guide:bingo:names:v1';
const PREFIX = 'RFGR1:';

export interface Library extends Custom {
  /** The setup you last made a card with. */
  options?: Partial<Config>;
}

export interface Names {
  monsters: string[];
  valuables: string[];
  maps: string[];
}

const read = (key: string): unknown => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null');
  } catch {
    return null;
  }
};

const write = (key: string, value: unknown) => {
  try {
    localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* private window */
  }
};

export function loadLibrary(): Library {
  const raw = read(STORE) as Library | null;
  return { ...cleanCustom(raw), options: raw?.options && typeof raw.options === 'object' ? raw.options : undefined };
}

export const saveLibrary = (library: Library) => write(STORE, library);

/**
 * Add rules from a card or an import. When both have a square with the same id, an import
 * brings the newer version, while saving from a card keeps yours (the card may be old).
 */
export function mergeCustom(library: Library, more: Custom, prefer: 'mine' | 'theirs' = 'mine'): Library {
  const theirs = new Map(more.rules.map((r) => [r.id, r]));
  const mine = library.rules.map((r) => (prefer === 'theirs' ? (theirs.get(r.id) ?? r) : r));
  const { off, rules } = cleanCustom({ off: [...library.off, ...more.off], rules: [...mine, ...more.rules] });
  return { ...library, off, rules };
}

export const exportText = async ({ off, rules }: Custom) => `${PREFIX}${await pack({ off, rules })}`;

export async function importText(text: string): Promise<Custom> {
  const t = text.trim();
  if (!t.startsWith(PREFIX)) throw new Error(`That isn’t a rules code (it starts with ${PREFIX}).`);
  try {
    return cleanCustom(await unpack(t.slice(PREFIX.length)));
  } catch {
    throw new Error('That rules code is damaged or cut off.');
  }
}

// ---- built-in squares as editable copies ----

/** A built-in square as a rule of your own, ready to change. */
export function copyBuiltIn(cat: Category, raw: RawGoal): Rule {
  const base = { id: ruleId(), cat, title: raw.name, nick: raw.nick, note: raw.note };
  if (cat === 'wheel') return { ...base, type: 'wheel', kind: (raw.hint as ListKind | undefined) ?? 'text', list: [...raw.pool!] };
  if (raw.items?.length) {
    const kind: ListKind = cat === 'monster' ? 'monster' : cat === 'random' ? 'map' : 'valuable';
    return { ...base, type: 'list', kind, list: [...raw.items], ordered: raw.ordered, oneLevel: cat !== 'random' && !raw.multiLevel };
  }
  if (raw.pool) return { ...base, type: 'wheel', kind: 'text', list: [...raw.pool] };
  if (raw.count) return { ...base, type: 'count', range: [raw.count, raw.count], oneLevel: true };
  if (raw.range) return { ...base, type: 'count', range: [raw.range[0], raw.range[1]], unit: raw.unit, auto: raw.auto === 'round' ? 'round' : undefined };
  return { ...base, type: 'tick' };
}

export const builtInByCategory = () => {
  const all = builtInGoals();
  return CATEGORIES.map((cat) => ({ cat, goals: all[cat] }));
};

// ---- names to pick from ----

const unique = (list: string[]) => [...new Set(list)].sort((a, b) => a.localeCompare(b));
const noMapWord = (name: string) => name.replace(/^(Arctic|Desert|Manor|Museum|Wizard)\s+/, '');

export function learnedNames(): Names {
  const raw = read(NAMES) as Partial<Names> | null;
  const list = (v: unknown) => (Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string' && x.length <= LIMITS.item) : []);
  return { monsters: list(raw?.monsters), valuables: list(raw?.valuables), maps: list(raw?.maps) };
}

export function learnNames(found: Partial<Names>) {
  const known = learnedNames();
  const add = (a: string[], b: (string | undefined | null)[] = []) => unique([...a, ...b.filter((x): x is string => !!x && x.length <= LIMITS.item)]).slice(0, 600);
  const next = { monsters: add(known.monsters, found.monsters), valuables: add(known.valuables, found.valuables?.map(noMapWord)), maps: add(known.maps, found.maps) };
  if (JSON.stringify(next) !== JSON.stringify(known)) write(NAMES, next);
}

/** Everything the editor can offer for a list. Typing something else is always fine. */
export function suggestions(kind: ListKind): string[] {
  const learned = learnedNames();
  const data = bingoData as unknown as { valuableCombos: RawGoal[]; moddedCombos: RawGoal[]; wheel: RawGoal[] };
  if (kind === 'monster') return unique([...MONSTERS.map((m) => m.name), ...Object.keys(DEFAULT_WHO), ...learned.monsters]);
  if (kind === 'valuable') return unique([...data.valuableCombos, ...data.moddedCombos].flatMap((g) => g.items ?? []).concat(data.wheel.flatMap((g) => (g.hint === 'valuable' ? g.pool! : [])), learned.valuables));
  if (kind === 'map') return unique(['Arctic', 'Desert', 'Manor', 'Museum', 'Wizard', ...learned.maps.filter((m) => !MAPS.some((x) => x.name === m))]);
  return [];
}

/** Ask the companion (0.4.1+) for every monster, valuable and map installed, mods included. */
export async function loadFromGame(port: number): Promise<{ monsters: number; valuables: number; maps: number }> {
  const res = await fetch(`http://127.0.0.1:${port}/content`, { cache: 'no-store' });
  if (!res.ok) throw new Error('This needs companion 0.4.1 or newer.');
  const c = (await res.json()) as { monsters?: { name?: string }[]; valuables?: string[]; maps?: string[] };
  const found = { monsters: (c.monsters ?? []).map((m) => m.name ?? ''), valuables: c.valuables ?? [], maps: c.maps ?? [] };
  learnNames(found);
  return { monsters: found.monsters.length, valuables: found.valuables.length, maps: found.maps.length };
}

// Note names as the game shows them, on whichever page is open.
if (typeof window !== 'undefined') {
  let last = '';
  live.subscribe(({ source, data }) => {
    if (source !== 'live' || !data) return;
    const found = { monsters: (data.seen ?? []).map((e) => e.name ?? ''), valuables: (data.layout?.valuables ?? []).map((v) => v.name), maps: data.phase === 'level' && data.map ? [data.map] : [] };
    const key = JSON.stringify(found);
    if (key !== last) learnNames(found);
    last = key;
  });
}
