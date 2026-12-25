/**
 * Auto-tracking from the optional companion mod: monsters you've met, valuables in the
 * extraction (or just discovered), maps, the round, haul, extractions, surplus and your deaths. It only ever
 * fills empty marks or raises a count to what it sees, so unticking by hand stays.
 */
import { MONSTERS } from '../data';
import { matchMap, matchMonster } from '../live/apply';
import type { Feed } from './codec';
import type { GameStateV1 } from '../live/schema';
import type { Config, Goal } from './card';
import { countOf, isDone, key, mergeMarks, resetForNewLevel, supersede, withParts, write, type Marks, type Patch } from './progress';

/**
 * Your nicknames → game monsters, from your group's monster list.
 */
export const DEFAULT_WHO: Record<string, string> = {
  'The Eye': 'peeper',
  'Slender Baby': 'shadow-child',
  Gnomes: 'gnome',
  Duck: 'apex-predator',
  'Bread Fish': 'spewer',
  Tricycle: 'bella',
  'Balloon Boy': 'birthday-boy',
  Doggo: 'elsa',
  'Donut Spider': 'tick',
  'Little Shit': 'rugrat',
  Baby: 'rugrat',
  Leggy: 'animal',
  'Night Crawler': 'upscream',
  Forg: 'chef',
  'Shadow Man': 'hidden',
  'Shadow Boi': 'hidden',
  'Dough Boi': 'bowtie',
  'Butt Brain': 'mentalist',
  Bangers: 'banger',
  Gambit: 'gambit',
  Goblin: 'headgrab',
  'Fly Trap': 'heart-hugger',
  'Phantom Cop': 'oogly',
  Headman: 'headman',
  Death: 'robe',
  Gunman: 'huntsman',
  'Machete Lady': 'reaper',
  Beamer: 'clown',
  'Big Boi': 'trudge',
  'Squishy Boi': 'cleanup-crew',
  'The Fuckin Nun': 'loom',
  Loom: 'loom',
  Hontz: 'pony',
};

const plain = (s: string) =>
  s
    .toLowerCase()
    .replace(/^(arctic|desert|manor|museum|wizard)\s+/, '')
    .replace(/[^a-z0-9]/g, '');

/** Doc spellings → the game's asset names (without the map word). */
const GAME_NAME: Record<string, string[]> = {
  popcornmerch: ['popcornstand'],
  zerogravitycrystal: ['zerogravcrystal'],
  distillery: ['distilery'],
  monkey: ['toymonkey'],
  smartwatch: ['smartwatch'],
  fumoscara: ['fumoscarada'],
  meowscara: ['meowscarada'],
  doubleendeddildo: ['doubledong'],
  pills: ['pill'],
  cubictower: ['cubicsculpture'],
};

export function valuableMatches(wanted: string, seen: string): boolean {
  const a = plain(wanted);
  const b = plain(seen);
  return a === b || (GAME_NAME[a] ?? []).includes(b);
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** The game monster a name on a card means: your "Who's who" first, then any name or callout of it. */
export function monsterId(item: string, who: Record<string, string>): string | null {
  if (who[item]) return who[item];
  const n = norm(item);
  return MONSTERS.find((m) => [m.name, ...m.aliases, ...m.nicknames].some((a) => norm(a) === n))?.id ?? null;
}

/** Ids of the monsters in a list, plus their raw names so modded ones can match too. */
function sightings(list: NonNullable<GameStateV1['seen']>): Set<string> {
  const out = new Set<string>();
  for (const e of list) {
    const id = matchMonster(e);
    if (id) out.add(id);
    if (e.name) out.add(`name:${norm(e.name)}`);
    if (e.key) out.add(`name:${norm(e.key.replace(/^ENEMY\./, ''))}`);
  }
  return out;
}

/** Is the level you're in the map a card means? Works for modded maps by name. */
function sameMap(wanted: string, level: string | null | undefined): boolean {
  if (!level) return false;
  const id = WHEEL_MAP[wanted.toLowerCase()] ?? matchMap(wanted);
  return id ? matchMap(level) === id : norm(wanted) === norm(level);
}

export interface AutoMemory {
  /** "<levelsCompleted>|<map>" of the level last seen. */
  level?: string;
  dead?: boolean;
}

export interface AutoResult {
  patch: Patch;
  /** Cleared by a new level; written with `supersede` so newer ticks survive. */
  reset: Patch;
  memory: AutoMemory;
  newLevel: boolean;
  died: boolean;
}

const WHEEL_MAP: Record<string, string> = { arctic: 'mcjannek-station', manor: 'headman-manor', museum: 'museum-of-human-art', desert: 'sunstone-valley-resort', wizard: 'swiftbroom-academy' };

export function applyAuto(
  live: GameStateV1,
  card: Goal[],
  view: Marks,
  who: Record<string, string>,
  memory: AutoMemory,
  { collect = 'haul', mode }: Partial<Pick<Config, 'collect' | 'mode'>> = {},
): AutoResult {
  const next: AutoMemory = { ...memory };
  const patch: Patch = {};
  const reset: Patch = {};
  let seen = view;
  const put = (p: Patch) => {
    Object.assign(patch, p);
    seen = mergeMarks(seen, write({}, seen, p));
  };

  const dead = live.me?.dead === true;
  const died = live.phase === 'level' && dead && memory.dead === false; // only a death we watched happen
  next.dead = dead;
  if (live.phase !== 'level') return { patch, reset, memory: next, newLevel: false, died };

  const level = `${live.levelsCompleted ?? '?'}|${live.map ?? '?'}`;
  const changed = level !== memory.level;
  const newLevel = changed && memory.level != null;
  next.level = level;
  // Someone else may have moved the card to this level already: then their ticks stay.
  if (newLevel && view[key.level]?.v !== level) {
    Object.assign(reset, resetForNewLevel(seen, card));
    seen = mergeMarks(seen, supersede({}, seen, reset));
  }
  if (seen[key.level]?.v !== level) put({ [key.level]: level });

  const met = sightings(live.seen ?? []);
  // What the whole team killed only counts through the host's feed (see fromFeed).
  const killed = sightings((live.seen ?? []).filter((e) => e.killed));
  // In lockout, things the whole team gets at once would go to whoever's clock is ahead: claim those by hand.
  const personalOnly = mode === 'lockout';
  const found = personalOnly ? [] : (live.layout?.valuables ?? []).filter((v) => collect === 'found' || v.inHaul).map((v) => v.name);

  for (const g of card) {
    if (isDone(seen, g) || seen[key.done(g.id)]?.v === false) continue;
    const has = (name: string) => {
      const set = g.kill ? killed : met;
      const id = monsterId(name, who);
      return set.has(id ?? `name:${norm(name)}`);
    };
    // Killing is something the whole team does at once.
    const monster = (name: string) => !(personalOnly && g.kill) && has(name);
    if (died && g.auto === 'died') put({ [key.done(g.id)]: true });
    // Wheel squares. "Tier 3 replacement" has nothing to match, so it stays manual.
    if (g.pick) {
      const hit =
        (g.pickKind === 'monster' && monster(g.pick)) ||
        (g.pickKind === 'valuable' && found.some((f) => valuableMatches(g.pick!, f))) ||
        (!personalOnly && g.pickKind === 'map' && sameMap(g.pick, live.map));
      if (hit) put({ [key.done(g.id)]: true });
    }

    const ticks: Patch = {};
    (g.items ?? []).forEach((item, i) => {
      if (seen[key.item(g.id, i)]?.v != null) return;
      const hit =
        g.itemKind === 'monster'
          ? monster(item)
          : g.itemKind === 'valuable'
            ? found.some((f) => valuableMatches(item, f))
            : g.itemKind === 'map' && !g.ordered && !personalOnly && sameMap(item, live.map);
      if (hit) ticks[key.item(g.id, i)] = true;
    });
    if (Object.keys(ticks).length) put(withParts(seen, g, ticks));

    // "Get to round N": the game's level counter, raised when a level starts.
    if (!personalOnly && g.auto === 'round' && typeof live.levelsCompleted === 'number' && (changed || !seen[key.count(g.id)])) {
      const round = live.levelsCompleted + 1;
      if (round > countOf(seen, g)) put(withParts(seen, g, { [key.count(g.id)]: round }));
    }

    // Other counters only ever go up to what the game shows. Haul is in thousands.
    if (!personalOnly && g.target != null) {
      const now = g.auto === 'haul' ? (live.haul?.current == null ? undefined : Math.floor(live.haul.current / 1000)) : g.auto === 'extractions' ? live.haul?.extractionPointsCompleted : g.auto === 'surplus' ? live.surplusK : undefined;
      if (typeof now === 'number' && now > countOf(seen, g)) put(withParts(seen, g, { [key.count(g.id)]: Math.min(999, now) }));
    }

    // "All maps one after another": each new level either continues the order or starts over.
    if (!personalOnly && g.ordered && changed) {
      const isMap = (i: number) => sameMap(g.items![i] ?? '', live.map);
      const sofar = g.items!.findIndex((_, i) => seen[key.item(g.id, i)]?.v !== true);
      if (sofar >= 0 && isMap(sofar)) put(withParts(seen, g, { [key.item(g.id, sofar)]: true }));
      else if (newLevel && sofar > 0) {
        const reset: Patch = {};
        for (let i = 0; i < sofar; i++) reset[key.item(g.id, i)] = null;
        if (isMap(0)) reset[key.item(g.id, 0)] = true;
        put(reset);
      }
    }
  }
  return { patch, reset, memory: next, newLevel, died };
}

/**
 * The host's feed as if it were your own game. `identity` is your in-game name; in co-op
 * (`everyone`) monsters anyone saw count, but a death is only ever your own.
 */
export function fromFeed(feed: Feed, identity: string | null, everyone: boolean): GameStateV1 {
  const mine = feed.crew.find((c) => c.name === identity);
  const seen = everyone ? [...new Set(feed.crew.flatMap((c) => c.seen))] : (mine?.seen ?? []);
  const killed = new Set(feed.killed);
  return {
    v: 1,
    phase: 'level',
    levelsCompleted: feed.level,
    map: feed.map ?? undefined,
    haul: feed.haul == null ? undefined : { current: feed.haul, goal: 0, extractionPoints: 0, extractionPointsCompleted: feed.extractions ?? 0 },
    surplusK: feed.surplus,
    me: mine ? { dead: mine.dead } : undefined,
    seen: seen.map((key) => (killed.has(key) ? { key, killed: true } : { key })),
    layout: { valuables: feed.valuables.map((v) => ({ ...v, value: 0, at: [0, 0, 0] })) },
  } as GameStateV1;
}

/** Which crew member you are: the one you picked, your own game name, or a matching nickname. */
export function identify(feed: Feed, picked: string | undefined, gameName: string | undefined, nickname: string): string | null {
  const names = feed.crew.map((c) => c.name);
  for (const want of [picked, gameName, nickname]) {
    const hit = want && names.find((n) => n.toLowerCase() === want.toLowerCase());
    if (hit) return hit;
  }
  return null;
}
