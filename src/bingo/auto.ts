/**
 * Auto-tracking from the optional companion mod: monsters you've met, valuables in the
 * extraction (or just discovered), the round number, the map order and your deaths. It only ever fills empty
 * marks, so anything ticked or unticked by hand stays as you set it.
 */
import { matchMap, matchMonster } from '../live/apply';
import type { GameStateV1 } from '../live/schema';
import type { Goal } from './card';
import { countOf, isDone, key, mergeMarks, resetForNewLevel, withParts, write, type Marks, type Patch } from './progress';

/**
 * Your nicknames → game monsters. Only the clear ones are filled in; the rest are picked
 * in "Who's who" (guesses there are suggestions, never applied by themselves).
 */
export const DEFAULT_WHO: Record<string, string> = {
  Headman: 'headman',
  Tricycle: 'bella',
  'Balloon Boy': 'birthday-boy',
  Duck: 'apex-predator',
  Doggo: 'elsa',
  Gnomes: 'gnome',
  Bangers: 'banger',
  Beamer: 'clown',
  Gambit: 'gambit',
  'The Eye': 'peeper',
  Loom: 'loom',
  Baby: 'rugrat',
  Forg: 'chef',
  Leggy: 'animal',
  'Big Boi': 'trudge',
};

export const GUESS_WHO: Record<string, string> = {
  'Fly Trap': 'heart-hugger',
  Death: 'reaper',
  'The Fuckin Nun': 'robe',
  'Slender Baby': 'shadow-child',
  Hontz: 'huntsman',
  'Butt Brain': 'mentalist',
  'Shadow Man': 'loom',
  'Shadow Boi': 'loom',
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
  memory: AutoMemory;
  newLevel: boolean;
  died: boolean;
}

export function applyAuto(live: GameStateV1, card: Goal[], view: Marks, who: Record<string, string>, memory: AutoMemory, collect: 'haul' | 'found' = 'haul'): AutoResult {
  const next: AutoMemory = { ...memory };
  const patch: Patch = {};
  let seen = view;
  const put = (p: Patch) => {
    Object.assign(patch, p);
    seen = mergeMarks(seen, write({}, seen, p));
  };

  const dead = live.me?.dead === true;
  const died = live.phase === 'level' && dead && memory.dead === false; // only a death we watched happen
  next.dead = dead;
  if (live.phase !== 'level') return { patch, memory: next, newLevel: false, died };

  const level = `${live.levelsCompleted ?? '?'}|${live.map ?? '?'}`;
  const changed = level !== memory.level;
  const newLevel = changed && memory.level != null;
  next.level = level;
  if (newLevel) put(resetForNewLevel(seen, card));

  const met = new Set((live.seen ?? []).map(matchMonster).filter(Boolean));
  const found = (live.layout?.valuables ?? []).filter((v) => collect === 'found' || v.inHaul).map((v) => v.name);

  for (const g of card) {
    if (isDone(seen, g) || seen[key.done(g.id)]?.v === false) continue;
    const ticks: Patch = {};
    (g.items ?? []).forEach((item, i) => {
      if (seen[key.item(g.id, i)]?.v != null) return;
      const hit = g.itemKind === 'monster' ? !!who[item] && met.has(who[item]) : g.itemKind === 'valuable' && found.some((f) => valuableMatches(item, f));
      if (hit) ticks[key.item(g.id, i)] = true;
    });
    if (Object.keys(ticks).length) put(withParts(seen, g, ticks));

    // "Get to round N": the game's level counter, raised when a level starts.
    if (g.auto === 'round' && typeof live.levelsCompleted === 'number' && (changed || !seen[key.count(g.id)])) {
      const round = live.levelsCompleted + 1;
      if (round > countOf(seen, g)) put(withParts(seen, g, { [key.count(g.id)]: round }));
    }

    // "All maps one after another": each new level either continues the order or starts over.
    if (g.ordered && changed) {
      const order = g.items!.map((m) => m.toLowerCase());
      const map = matchMap(live.map) ?? '';
      const isMap = (i: number) =>
        !!map &&
        ({ arctic: 'mcjannek-station', manor: 'headman-manor', museum: 'museum-of-human-art', desert: 'sunstone-valley-resort', wizard: 'swiftbroom-academy' } as Record<string, string>)[order[i]] === map;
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
  return { patch, memory: next, newLevel, died };
}
