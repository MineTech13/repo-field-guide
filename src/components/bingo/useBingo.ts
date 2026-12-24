/**
 * State of the current bingo card: your marks, the other players' marks (from the sync room),
 * auto-tracking and death penalties. Saved in this browser.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { applyAuto, DEFAULT_WHO, type AutoMemory } from '../../bingo/auto';
import { generateCard, randomId, type Config, type Goal, type Rerolls } from '../../bingo/card';
import { completedLines, isDone, losable, lose, lossText, mergeMarks, owner, supersede, write, type Loss, type Marks, type Patch } from '../../bingo/progress';
import { SyncRoom, type PlayerState, type SyncStatus } from '../../bingo/sync';
import { useLive } from '../../live/store';

const STORE = 'repo-field-guide:bingo:v1';

export interface CardSave {
  code: string;
  marks: Marks;
  memory: AutoMemory;
  others: Record<string, PlayerState>;
  /** Deaths still waiting for you to choose what to lose. */
  pending: number;
  log: string[];
}

export interface Saved {
  id: string;
  name: string;
  who: Record<string, string>;
  last: string | null;
  cards: Record<string, CardSave>;
}

export function loadSaved(): Saved {
  const fresh: Saved = { id: randomId(8), name: '', who: {}, last: null, cards: {} };
  try {
    const raw = JSON.parse(localStorage.getItem(STORE) ?? 'null') as Saved | null;
    return raw && typeof raw.id === 'string' ? { ...fresh, ...raw } : fresh;
  } catch {
    return fresh;
  }
}

export function save(next: Saved) {
  try {
    // Keep the few most recent cards only.
    const cards = Object.fromEntries(Object.entries(next.cards).slice(-6));
    localStorage.setItem(STORE, JSON.stringify({ ...next, cards }));
  } catch {
    /* private window: the card still works until the tab closes */
  }
}

const emptyCard = (code: string): CardSave => ({ code, marks: {}, memory: {}, others: {}, pending: 0, log: [] });

export function rerollsOf(marks: Marks): Rerolls {
  const out: Rerolls = {};
  const found = Object.entries(marks)
    .filter(([k, m]) => k.startsWith('r:') && typeof m.v === 'string')
    .map(([k, m]) => ({ index: Number(k.split(':')[1]), n: Number(k.split(':')[2]), id: m.v as string }))
    .sort((a, b) => a.index - b.index || a.n - b.n);
  for (const r of found) (out[r.index] ??= []).push(r.id);
  return out;
}

export interface Player extends PlayerState {
  me: boolean;
  color: number;
  card: Goal[];
  /** Squares that count for this player. */
  done: boolean[];
  lines: number;
}

export function useBingo(cfg: Config, code: string, saved: Saved, setSaved: (fn: (s: Saved) => Saved) => void) {
  const slot = saved.cards[cfg.id];
  const card$ = slot && slot.code === code ? slot : emptyCard(code);
  const [status, setStatus] = useState<SyncStatus>('offline');
  const room = useRef<SyncRoom | null>(null);
  const synced = cfg.mode !== 'solo';
  const me = saved.id;
  const myName = saved.name || 'Player';

  const update = (fn: (c: CardSave) => CardSave) =>
    setSaved((s) => {
      const current = s.cards[cfg.id]?.code === code ? s.cards[cfg.id] : emptyCard(code);
      const { [cfg.id]: _old, ...rest } = s.cards;
      return { ...s, last: code, cards: { ...rest, [cfg.id]: fn(current) } };
    });

  // ---- sync ----
  useEffect(() => {
    update((c) => c); // remember this card
    if (!synced || typeof WebSocket === 'undefined') return;
    const r = new SyncRoom(
      cfg.id,
      me,
      (id, state) =>
        update((c) => {
          const others = { ...c.others };
          if (state) others[id] = state;
          else delete others[id];
          return { ...c, others };
        }),
      setStatus,
    );
    room.current = r;
    return () => {
      room.current = null;
      r.close();
    };
  }, [cfg.id, code, me]); // eslint-disable-line react-hooks/exhaustive-deps

  // Publish shortly after your own progress or name changes.
  useEffect(() => {
    if (!synced) return;
    const t = setTimeout(() => room.current?.publish({ id: me, name: myName, marks: card$.marks }), 300);
    return () => clearTimeout(t);
  }, [card$.marks, myName, synced, code]); // eslint-disable-line react-hooks/exhaustive-deps

  // ---- card and views ----
  const others = Object.values(card$.others);
  const everyone = [card$.marks, ...others.map((o) => o.marks)];
  const sharedCard = cfg.mode !== 'separate';
  const cardMarks = sharedCard ? mergeMarks(...everyone) : card$.marks;
  const rerolls = rerollsOf(cardMarks);
  const card = useMemo(() => generateCard(cfg, me, rerolls), [code, me, JSON.stringify(rerolls)]); // eslint-disable-line react-hooks/exhaustive-deps
  /** What your squares are judged by: everyone's marks in co-op, yours otherwise. */
  const view = cfg.mode === 'coop' ? cardMarks : card$.marks;

  const ids = [me, ...others.map((o) => o.id)].sort();
  const all = [{ id: me, name: myName, marks: card$.marks }, ...others.sort((a, b) => a.id.localeCompare(b.id))];
  const owners = cfg.mode === 'lockout' ? card.map((g) => (g.id === 'free' ? null : owner(g.id, all))) : [];
  const players: Player[] = all.map((p) => {
    const theirs = cfg.mode === 'separate' && p.id !== me ? generateCard(cfg, p.id, rerollsOf(p.marks)) : card;
    const marks = cfg.mode === 'coop' ? cardMarks : p.marks;
    const done = theirs.map((g, i) => (cfg.mode === 'lockout' && g.id !== 'free' ? owners[i] === p.id : isDone(marks, g)));
    return { ...p, me: p.id === me, color: ids.indexOf(p.id) % 6, card: theirs, done, lines: completedLines(done, cfg.size).length };
  });
  const mine = players[0];

  // ---- changes ----
  const log = (c: CardSave, line: string) => [line, ...c.log].slice(0, 30);
  const apply = (patch: Patch, line?: string) =>
    update((c) => ({ ...c, marks: write(c.marks, view, patch), log: line ? log(c, line) : c.log }));

  /** In lockout you can only lose squares you hold. */
  const losses = (): Loss[] => losable(view, card).filter((l) => cfg.mode !== 'lockout' || owners[card.indexOf(l.goal)] === me || l.kind !== 'square');

  const die = () => {
    if (cfg.pen === 'off') return;
    const options = losses();
    if (!options.length) return update((c) => ({ ...c, log: log(c, '💀 You died. Nothing to lose yet.') }));
    if (cfg.pen === 'choose') return update((c) => ({ ...c, pending: c.pending + 1, log: log(c, '💀 You died. Choose what to lose.') }));
    const loss = options[Math.floor(Math.random() * options.length)];
    apply(lose(view, loss), `💀 You died and lost ${lossText(loss)}.`);
  };

  const choose = (loss: Loss) =>
    update((c) => ({ ...c, pending: Math.max(0, c.pending - 1), marks: write(c.marks, view, lose(view, loss)), log: log(c, `💀 You gave up ${lossText(loss)}.`) }));

  // ---- auto-tracking from the game (only a real live link, never the demo or a replay) ----
  const snap = useLive();
  const live = snap.status === 'live' && snap.source === 'live' && !snap.demo ? snap.data : null;
  const who = { ...DEFAULT_WHO, ...saved.who };
  useEffect(() => {
    if (!live) return;
    const result = applyAuto(live, card, view, who, card$.memory, cfg);
    const changed = Object.keys(result.patch).length + Object.keys(result.reset).length > 0;
    const marksAfter = (own: Marks) => {
      const cleared = supersede(own, view, result.reset);
      return write(cleared, mergeMarks(view, cleared), result.patch);
    };
    if (changed || JSON.stringify(result.memory) !== JSON.stringify(card$.memory))
      update((c) => ({
        ...c,
        memory: result.memory,
        marks: changed ? marksAfter(c.marks) : c.marks,
        log: Object.keys(result.reset).length ? log(c, 'New level: unfinished one-level combos reset.') : c.log,
      }));
    if (result.died) die();
  }, [live, code, JSON.stringify(who)]); // eslint-disable-line react-hooks/exhaustive-deps

  const forget = (id: string) => {
    room.current?.forget(id);
    update((c) => {
      const next = { ...c.others };
      const gone = next[id];
      delete next[id];
      // Shared progress stays: in co-op all their ticks, on a shared card their re-rolls.
      const keep = !gone || !sharedCard ? {} : cfg.mode === 'coop' ? gone.marks : Object.fromEntries(Object.entries(gone.marks).filter(([k]) => k.startsWith('r:')));
      return { ...c, marks: mergeMarks(c.marks, keep), others: next };
    });
  };

  return { card, rerolls, view, cardMarks, players, mine, owners, status, synced, who, save: card$, apply, die, choose, losses, forget, liveOn: !!live };
}

export type Bingo = ReturnType<typeof useBingo>;
