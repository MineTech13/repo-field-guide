/**
 * State of the current bingo card: your marks, the other players' marks (from the sync room),
 * auto-tracking and death penalties. Saved in this browser.
 */
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import { applyAuto, DEFAULT_WHO, fromFeed, identify, type AutoMemory } from '../../bingo/auto';
import type { Feed } from '../../bingo/codec';
import { Hub, type Peer } from '../../bingo/hub';
import { generateCard, randomId, type Config, type Goal, type Rerolls } from '../../bingo/card';
import { completedLines, isDone, losable, lose, lossText, mergeMarks, owner, supersede, write, type Loss, type Marks, type Patch } from '../../bingo/progress';
import type { SyncStatus } from '../../bingo/sync';
import { useLive } from '../../live/store';

export const STORE = 'repo-field-guide:bingo:v1';
/** A host feed older than this is from an earlier session. */
const FEED_AGE = 15 * 60_000;

export interface CardSave {
  code: string;
  marks: Marks;
  memory: AutoMemory;
  others: Record<string, Peer>;
  /** Set after taking your old place back: who you play as on this card. */
  as?: { id: string; n: number };
  /** You said the player with your name is someone else. */
  notMe?: boolean;
  /** Your in-game name, when auto-tick comes from the host. */
  ingame?: string;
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

/** Another tab saved: keep the ticks of both instead of letting the last write win. */
export function mergeSaved(mine: Saved, theirs: Saved): Saved {
  const cards = { ...mine.cards };
  for (const [id, t] of Object.entries(theirs.cards)) {
    const m = cards[id];
    cards[id] = m && m.code === t.code ? { ...t, marks: mergeMarks(m.marks, t.marks) } : t;
  }
  return { ...theirs, cards };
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

export interface Player {
  id: string;
  name: string;
  marks: Marks;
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
  const hub = useRef<Hub | null>(null);
  const synced = cfg.mode !== 'solo';
  /** Auto-tick from the host's mod needs a way to receive it. */
  const hostMode = cfg.feed === 'host' && synced;
  const me = card$.as?.id ?? saved.id;
  const myName = saved.name || 'Player';

  const update = (fn: (c: CardSave) => CardSave) =>
    setSaved((s) => {
      const current = s.cards[cfg.id]?.code === code ? s.cards[cfg.id] : emptyCard(code);
      const { [cfg.id]: _old, ...rest } = s.cards;
      return { ...s, last: code, cards: { ...rest, [cfg.id]: fn(current) } };
    });

  // ---- the game link (only a real one, never the demo or a replay) ----
  const snap = useLive();
  const live = snap.status === 'live' && snap.source === 'live' && !snap.demo ? snap.data : null;
  const port = useRef<number | null>(null);
  port.current = live ? snap.port : null;

  // ---- sync ----
  useEffect(() => {
    update((c) => c); // remember this card
    if (!synced || typeof WebSocket === 'undefined' || !crypto.subtle) return;
    const known = { ...Object.fromEntries(Object.values(card$.others).map((o) => [o.id, o.n])), ...(card$.as && { [card$.as.id]: card$.as.n }) };
    const h = new Hub(cfg.id, me, known, {
      onPeer: (id, peer) =>
        update((c) => {
          const others = { ...c.others };
          if (peer) others[id] = peer;
          else delete others[id];
          return { ...c, others };
        }),
      onStatus: setStatus,
      relay: (room, tag, data) => {
        if (port.current == null) return;
        // Older mods answer "not allowed": then the web sync carries it.
        void fetch(`http://127.0.0.1:${port.current}/bingo`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ room, tag, data }) }).catch(() => {});
      },
    });
    hub.current = h;
    // Tells the mod the page is still here; it drops a card it stops hearing about.
    const beat = setInterval(() => void h.repost(), 20_000);
    return () => {
      clearInterval(beat);
      hub.current = null;
      h.close();
    };
  }, [cfg.id, code, me]); // eslint-disable-line react-hooks/exhaustive-deps

  // What the game says: your own mod, or (if this card is set up that way) the host's.
  const hostContent =
    hostMode && live?.host && live.crew && live.phase === 'level'
      ? {
          level: live.levelsCompleted ?? 0,
          map: live.map ?? null,
          valuables: (live.layout?.valuables ?? []).map((v) => ({ name: v.name, inHaul: v.inHaul === true })),
          crew: live.crew.map((c) => ({ name: c.name, seen: c.seen, dead: c.dead === true })),
          haul: live.haul?.current,
          extractions: live.haul?.extractionPointsCompleted,
          surplus: live.surplusK,
          killed: [...new Set([...(live.crewKilled ?? []), ...(live.seen ?? []).filter((e) => e.killed && e.key).map((e) => e.key!)])],
        }
      : null;
  // Re-stamped now and then even if nothing changes, so it never looks left over.
  const hostKey = hostContent && JSON.stringify([hostContent, Math.floor(Date.now() / 300_000)]);
  const myFeed = useMemo<Feed | undefined>(() => (hostContent ? { at: Date.now(), ...hostContent } : undefined), [hostKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Send shortly after your own progress, name or host feed changes.
  useEffect(() => {
    if (!synced) return;
    const t = setTimeout(() => void hub.current?.send({ name: myName, marks: card$.marks, feed: myFeed }), 300);
    return () => clearTimeout(t);
  }, [card$.marks, myName, myFeed, synced, code]); // eslint-disable-line react-hooks/exhaustive-deps

  // Through the game: take in what the others' mods passed on.
  const bingo = live?.bingo;
  const reposted = useRef(0);
  useEffect(() => {
    const h = hub.current;
    if (!h || !live) return;
    for (const p of bingo?.peers ?? []) void h.receive(p.tag, p.data);
    // The mod doesn't have our state (just started, or restarted): send it again.
    if (h.topic && (bingo?.room ?? '') !== h.topic && Date.now() - reposted.current > 5000) {
      reposted.current = Date.now();
      void h.repost();
    }
  }, [live]); // eslint-disable-line react-hooks/exhaustive-deps

  // Everyone in the lobby is on this card through the game, and nobody else is: no need for the web.
  const gamePeers = bingo?.peers ?? [];
  const gameOnly =
    !!bingo && !!hub.current && bingo.room === hub.current.topic && bingo.players > 1 && gamePeers.length === bingo.players - 1 && Object.values(card$.others).every((o) => gamePeers.some((p) => p.tag === o.tag));
  useEffect(() => hub.current?.setQuiet(gameOnly), [gameOnly, code]);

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
    return { ...p, me: p.id === me, color: ids.indexOf(p.id) % 6, card: theirs, done, lines: completedLines(done, cfg.size, cfg.rows).length };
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

  // ---- auto-tracking ----
  const hostFeed =
    hostMode
      ? (myFeed ??
        Object.values(card$.others)
          .map((o) => o.feed)
          .filter((f): f is Feed => !!f && Date.now() - f.at < FEED_AGE)
          .sort((x, y) => y.at - x.at)[0])
      : undefined;
  const gameName = live?.crew?.find((c) => c.isLocal)?.name ?? live?.team?.find((p) => p.isLocal)?.name;
  const identity = hostFeed ? identify(hostFeed, card$.ingame, gameName, myName) : null;
  const source = hostFeed ? fromFeed(hostFeed, identity, cfg.mode === 'coop') : live;
  const sourceKey = hostFeed ? `${hostFeed.at}|${identity}` : live;
  const who = { ...DEFAULT_WHO, ...saved.who };
  useEffect(() => {
    if (!source) return;
    const result = applyAuto(source, card, view, who, card$.memory, cfg);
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
  }, [sourceKey, code, JSON.stringify(who), JSON.stringify(view)]); // eslint-disable-line react-hooks/exhaustive-deps

  const pickIngame = (name: string) => update((c) => ({ ...c, ingame: name }));

  // Someone on the card has your name: probably you, from another browser or before clearing data.
  const twin = synced && !card$.notMe ? Object.values(card$.others).find((o) => o.name.toLowerCase() === myName.toLowerCase()) : undefined;
  const notMe = () => update((c) => ({ ...c, notMe: true }));
  const takeOver = async (id: string) => {
    const peer = card$.others[id];
    if (!peer) return;
    await hub.current?.leave(); // drop the player this browser had just joined as
    update((c) => {
      const { [id]: _mine, ...others } = c.others;
      return { ...c, as: { id, n: peer.n }, marks: mergeMarks(c.marks, peer.marks), others, log: log(c, `↩️ Welcome back, ${peer.name}.`) };
    });
  };

  const forget = (id: string) => {
    const tag = card$.others[id]?.tag;
    if (tag) void hub.current?.remove(id, tag);
    update((c) => {
      const next = { ...c.others };
      const gone = next[id];
      delete next[id];
      // Shared progress stays: in co-op all their ticks, on a shared card their re-rolls.
      const keep = !gone || !sharedCard ? {} : cfg.mode === 'coop' ? gone.marks : Object.fromEntries(Object.entries(gone.marks).filter(([k]) => k.startsWith('r:')));
      return { ...c, marks: mergeMarks(c.marks, keep), others: next };
    });
  };

  return { card, rerolls, view, cardMarks, players, mine, owners, status, synced, who, save: card$, apply, die, choose, losses, forget, liveOn: !!live, gameOnly, gamePeers: gamePeers.length, hostMode, twin, takeOver, notMe, hostFeed, identity, pickIngame };
}

export type Bingo = ReturnType<typeof useBingo>;
