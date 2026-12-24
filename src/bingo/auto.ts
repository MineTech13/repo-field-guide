/**
 * Auto-tracking from the optional companion mod: monsters you've met, valuables in the
 * extraction (or just discovered), the round number, the map order and your deaths. It only ever fills empty
 * marks, so anything ticked or unticked by hand stays as you set it.
 */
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
  { collect = 'haul', spin = true, mode }: Partial<Pick<Config, 'collect' | 'spin' | 'mode'>> = {},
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

  const met = new Set((live.seen ?? []).map(matchMonster).filter(Boolean));
  // In lockout, things the whole team gets at once would go to whoever's clock is ahead: claim those by hand.
  const personalOnly = mode === 'lockout';
  const found = personalOnly ? [] : (live.layout?.valuables ?? []).filter((v) => collect === 'found' || v.inHaul).map((v) => v.name);

  for (const g of card) {
    if (isDone(seen, g) || seen[key.done(g.id)]?.v === false) continue;
    // Wheel squares: only once the wheel has been spun. "Tier 3 replacement" stays manual.
    if (g.pick && (!spin || seen[key.spun(g.id)]?.v === true)) {
      const hit =
        (g.pickKind === 'monster' && !!who[g.pick] && met.has(who[g.pick])) ||
        (g.pickKind === 'valuable' && found.some((f) => valuableMatches(g.pick!, f))) ||
        (!personalOnly && g.pickKind === 'map' && matchMap(live.map) === WHEEL_MAP[g.pick.toLowerCase()]);
      if (hit) put({ [key.done(g.id)]: true });
    }

    const ticks: Patch = {};
    (g.items ?? []).forEach((item, i) => {
      if (seen[key.item(g.id, i)]?.v != null) return;
      const hit = g.itemKind === 'monster' ? !!who[item] && met.has(who[item]) : g.itemKind === 'valuable' && found.some((f) => valuableMatches(item, f));
      if (hit) ticks[key.item(g.id, i)] = true;
    });
    if (Object.keys(ticks).length) put(withParts(seen, g, ticks));

    // "Get to round N": the game's level counter, raised when a level starts.
    if (!personalOnly && g.auto === 'round' && typeof live.levelsCompleted === 'number' && (changed || !seen[key.count(g.id)])) {
      const round = live.levelsCompleted + 1;
      if (round > countOf(seen, g)) put(withParts(seen, g, { [key.count(g.id)]: round }));
    }

    // "All maps one after another": each new level either continues the order or starts over.
    if (!personalOnly && g.ordered && changed) {
      const order = g.items!.map((m) => m.toLowerCase());
      const map = matchMap(live.map) ?? '';
      const isMap = (i: number) => !!map && WHEEL_MAP[order[i]] === map;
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
  return {
    v: 1,
    phase: 'level',
    levelsCompleted: feed.level,
    map: feed.map ?? undefined,
    me: mine ? { dead: mine.dead } : undefined,
    seen: seen.map((key) => ({ key })),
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
