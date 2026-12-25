/**
 * Bingo progress as "marks": small timestamped values. Merging two players' marks is just
 * "newest wins" per key, so co-op needs no server logic and works after a reconnect.
 * Everything here is pure: functions return the marks to write.
 */
import type { Goal } from './card';

export type Value = boolean | number | string | null;
export interface Mark {
  v: Value;
  t: number;
}
export type Marks = Record<string, Mark>;
export type Patch = Record<string, Value>;

export const key = {
  done: (g: string) => `d:${g}`,
  item: (g: string, i: number) => `i:${g}:${i}`,
  count: (g: string) => `n:${g}`,
  reroll: (index: number, n: number) => `r:${index}:${n}`,
  level: 'lvl',
};

export function mergeMarks(...list: Marks[]): Marks {
  const out: Marks = {};
  for (const marks of list) for (const [k, m] of Object.entries(marks)) if (!out[k] || m.t > out[k].t) out[k] = m;
  return out;
}

/** Stamp a patch so it beats whatever is currently visible for those keys. */
export function write(own: Marks, view: Marks, patch: Patch, now = Date.now()): Marks {
  const next = { ...own };
  for (const [k, v] of Object.entries(patch)) next[k] = { v, t: Math.max(now, (view[k]?.t ?? 0) + 1) };
  return next;
}

/**
 * Stamp a patch just after what it replaces, not "now": anything newer (ticks another player
 * made since) still wins. Used for automatic resets.
 */
export function supersede(own: Marks, view: Marks, patch: Patch): Marks {
  const next = { ...own };
  for (const [k, v] of Object.entries(patch)) next[k] = { v, t: (view[k]?.t ?? 0) + 1 };
  return next;
}

const value = (m: Marks, k: string): Value => m[k]?.v ?? null;

export const itemTicked = (m: Marks, g: Goal, i: number) => value(m, key.item(g.id, i)) === true;
export const itemsDone = (m: Marks, g: Goal) => (g.items ?? []).filter((_, i) => itemTicked(m, g, i)).length;
export const countOf = (m: Marks, g: Goal) => Number(value(m, key.count(g.id)) ?? 0);

function completeByParts(m: Marks, g: Goal): boolean {
  if (g.items?.length) return itemsDone(m, g) === g.items.length;
  if (g.target != null) return countOf(m, g) >= g.target;
  return false;
}

export function isDone(m: Marks, g: Goal): boolean {
  if (g.id === 'free') return true;
  const d = value(m, key.done(g.id));
  return typeof d === 'boolean' ? d : completeByParts(m, g);
}

/** Change ticks or a counter; a square that becomes complete is marked done (and stays done). */
export function withParts(view: Marks, g: Goal, patch: Patch): Patch {
  const after = write({}, view, patch);
  const merged = mergeMarks(view, after);
  const complete = completeByParts(merged, g);
  const wasDone = value(view, key.done(g.id)) === true;
  return complete || wasDone ? { ...patch, [key.done(g.id)]: complete ? true : null } : patch;
}

export const toggleItem = (view: Marks, g: Goal, i: number): Patch => withParts(view, g, { [key.item(g.id, i)]: !itemTicked(view, g, i) });

export const setCount = (view: Marks, g: Goal, n: number): Patch => withParts(view, g, { [key.count(g.id)]: Math.max(0, Math.min(999, Math.round(n))) });

export const toggleDone = (view: Marks, g: Goal): Patch => ({ [key.done(g.id)]: !isDone(view, g) });

// ---- lines ----

/** Every row and column, plus both diagonals when the card is square. */
export function winningLines(size: number, rows = size): number[][] {
  const across = Array.from({ length: size }, (_, i) => i);
  const down = Array.from({ length: rows }, (_, i) => i);
  const lines = [...down.map((r) => across.map((c) => r * size + c)), ...across.map((c) => down.map((r) => r * size + c))];
  if (size === rows) lines.push(across.map((i) => i * size + i), across.map((i) => i * size + (size - 1 - i)));
  return lines;
}

export const completedLines = (done: boolean[], size: number, rows = size) => winningLines(size, rows).filter((line) => line.every((i) => done[i]));

// ---- lockout ----

/** Who holds a square: the earliest "done" among all players. */
export function owner(goalId: string, players: { id: string; marks: Marks }[]): string | null {
  let best: { id: string; t: number } | null = null;
  for (const p of players) {
    const m = p.marks[key.done(goalId)];
    if (m?.v === true && (!best || m.t < best.t || (m.t === best.t && p.id < best.id))) best = { id: p.id, t: m.t };
  }
  return best?.id ?? null;
}

// ---- death penalty ----

export type Loss = { goal: Goal; kind: 'square' | 'tick' | 'count'; item?: number };

/** What a death can take: completed squares; only if there are none, single ticks. */
export function losable(view: Marks, card: Goal[]): Loss[] {
  // A "you died" square can't be what a death takes away.
  const real = card.filter((g) => g.id !== 'free' && g.auto !== 'died');
  const squares: Loss[] = real.filter((g) => isDone(view, g)).map((goal) => ({ goal, kind: 'square' }));
  if (squares.length) return squares;
  return real.flatMap((goal): Loss[] => [
    ...(goal.items ?? []).flatMap((_, item): Loss[] => (itemTicked(view, goal, item) ? [{ goal, kind: 'tick', item }] : [])),
    ...(countOf(view, goal) > 0 ? [{ goal, kind: 'count' as const }] : []),
  ]);
}

/** Losing a square also clears its ticks; `false` (not empty) stops auto-tracking from putting them straight back. */
export function lose(view: Marks, loss: Loss): Patch {
  const g = loss.goal;
  if (loss.kind === 'tick') return { [key.item(g.id, loss.item!)]: false, [key.done(g.id)]: null };
  if (loss.kind === 'count') return { [key.count(g.id)]: countOf(view, g) - 1, [key.done(g.id)]: null };
  const patch: Patch = { [key.done(g.id)]: false };
  (g.items ?? []).forEach((_, i) => (patch[key.item(g.id, i)] = false));
  if (g.target != null) patch[key.count(g.id)] = 0;
  return patch;
}

export function lossText(loss: Loss): string {
  if (loss.kind === 'tick') return `${loss.goal.items![loss.item!]} in ${loss.goal.title}`;
  if (loss.kind === 'count') return `one from ${loss.goal.title}`;
  return loss.goal.title;
}

/** A new level: unfinished one-level squares start again. */
export function resetForNewLevel(view: Marks, card: Goal[]): Patch {
  const patch: Patch = {};
  for (const g of card) {
    if (!g.singleLevel || isDone(view, g)) continue;
    const keys = [...(g.items ?? []).map((_, i) => key.item(g.id, i)), ...(g.target != null ? [key.count(g.id)] : [])];
    const marked = keys.filter((k) => value(view, k) !== null);
    if (!marked.length) continue;
    for (const k of marked) patch[k] = null;
    if (value(view, key.done(g.id)) !== null) patch[key.done(g.id)] = null;
  }
  return patch;
}
