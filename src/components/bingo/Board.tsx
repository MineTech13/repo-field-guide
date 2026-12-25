import { useState } from 'preact/hooks';
import { MAX_PLAYERS, MODE_HELP, MODE_LABEL, rerollChoice, type Config, type Goal } from '../../bingo/card';
import { monsterId } from '../../bingo/auto';
import { loadLibrary, mergeCustom, saveLibrary } from '../../bingo/library';
import { countOf, isDone, itemTicked, itemsDone, key, lossText, resetForNewLevel, setCount, toggleDone, toggleItem, type Marks } from '../../bingo/progress';
import { BROKER_NAME } from '../../bingo/sync';
import bingoData from '../../data/bingo.json';
import { MONSTERS } from '../../data';
import { Reel } from './Reel';
import { useBingo, type Bingo, type Player, type Saved } from './useBingo';

const MAP_TAG: Record<string, string> = { MA: 'Manor', MU: 'Museum', A: 'Arctic', D: 'Desert', W: 'Wizard', All: 'Any map' };
const monsterName = (id?: string) => MONSTERS.find((m) => m.id === id)?.name;

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function score(p: Player, cfg: Config): string {
  const squares = plural(p.done.filter((d, i) => d && p.card[i].id !== 'free').length, 'square');
  return cfg.mode === 'lockout' ? squares : `${squares} · ${plural(p.lines, 'line')}`;
}

function progressText(marks: Marks, g: Goal): string {
  if (g.items?.length) return `${itemsDone(marks, g)}/${g.items.length}`;
  if (g.target != null) return `${countOf(marks, g)}/${g.target}`;
  return '';
}

export function Board({ cfg, code, saved, setSaved }: { cfg: Config; code: string; saved: Saved; setSaved: (fn: (s: Saved) => Saved) => void }) {
  const b = useBingo(cfg, code, saved, setSaved);
  const [open, setOpen] = useState<number | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const [kept, setKept] = useState(false);
  const [copied, setCopied] = useState(false);
  const [who, setWho] = useState(false);
  const { mine, players, card } = b;
  const link = `${location.origin}${location.pathname}#/bingo/${code}`;

  const copy = () => {
    navigator.clipboard?.writeText(link).then(
      () => setCopied(true),
      () => setCopied(false),
    );
    setTimeout(() => setCopied(false), 2500);
  };

  // Race and separate cards can be played open or blind.
  const rivalry = cfg.mode === 'race' || cfg.mode === 'separate';
  const shown = rivalry && cfg.peek ? players.find((p) => !p.me && p.id === viewing) : undefined;

  // ---- who has won ----
  let winner: string | null = null;
  if (cfg.mode === 'lockout') {
    const scores = players.map((p) => ({ p, n: p.done.filter((d, i) => d && card[i].id !== 'free').length })).sort((x, y) => y.n - x.n);
    const claimable = card.filter((g) => g.id !== 'free').length;
    const left = claimable - scores.reduce((a, s) => a + s.n, 0);
    const second = scores[1]?.n ?? 0;
    if (players.length > 1 && scores[0].n > second + left) winner = `${scores[0].p.me ? 'You win' : `${scores[0].p.name} wins`} the lockout!`;
  } else {
    const won = players.filter((p) => (cfg.win === 'all' ? p.done.every(Boolean) : p.lines >= cfg.win));
    if (won.length) winner = cfg.mode === 'coop' ? 'BINGO! You did it together.' : won.some((p) => p.me) ? 'BINGO!' : `BINGO for ${won.map((p) => p.name).join(' and ')}.`;
  }

  const rerollsUsed = Object.values(b.rerolls).reduce((a, ids) => a + ids.length, 0);
  const rerollsLeft = Math.max(0, cfg.rerolls - rerollsUsed);
  const reroll = (index: number) => {
    const id = rerollChoice(cfg, mine.id, card, b.rerolls);
    if (id) b.apply({ [key.reroll(index, (b.rerolls[index]?.length ?? 0) + 1)]: id }, `🎲 Re-rolled ${card[index].title}.`);
  };
  const spare = rerollChoice(cfg, mine.id, card, b.rerolls, () => 0) != null;

  return (
    <div class="bingo">
      <header class="panel bingo-bar">
        <div>
          <h2>
            {MODE_LABEL[cfg.mode]} bingo <span class="muted small">{cfg.size}×{cfg.rows}</span>
          </h2>
          <p class="muted small">{MODE_HELP[cfg.mode]}</p>
        </div>
        <div class="bingo-actions">
          {b.gameOnly && (
            <span class="bingo-net online" title="Everyone on this card syncs through the game, so nothing is sent to the web server">
              ● Synced through the game
            </span>
          )}
          {b.synced && !b.gameOnly && (
            <span class={`bingo-net ${b.status}`} title={`Ticks and names are shared, encrypted, through ${BROKER_NAME}`}>
              {b.status === 'online' ? '● Synced' : b.status === 'connecting' ? '◌ Connecting…' : '○ Offline, retrying'}
            </span>
          )}
          {b.liveOn && <span class="bingo-net online">🎮 Auto-tick on</span>}
          <button class="btn primary" onClick={copy}>
            {copied ? '✓ Copied' : '🔗 Copy invite link'}
          </button>
          {cfg.pen !== 'off' && (
            <button class="btn" onClick={b.die} title="The companion mod does this by itself">
              💀 I died
            </button>
          )}
          <button
            class="btn"
            title="Unfinished one-level combos start again"
            onClick={() => b.apply(resetForNewLevel(b.view, card), 'New level: unfinished one-level combos reset.')}
          >
            ⏭ New level
          </button>
          <button class="btn" onClick={() => setWho(!who)}>
            👾 Who’s who
          </button>
          <a
            class="btn"
            href="#/bingo"
            onClick={() => {
              setSaved((s) => ({ ...s, last: code }));
            }}
          >
            New card
          </a>
        </div>
      </header>

      {cfg.custom && (
        <p class="muted small bingo-custom-note">
          This card uses custom rules.{' '}
          <button
            class="btn"
            disabled={kept}
            onClick={() => {
              saveLibrary(mergeCustom(loadLibrary(), cfg.custom!));
              setKept(true);
            }}
          >
            {kept ? 'Saved to your rules' : 'Save these rules to edit'}
          </button>
        </p>
      )}

      {winner && (
        <div class="bingo-win" role="status">
          🎉 {winner}
        </div>
      )}
      {b.twin && (
        <section class="panel bingo-rejoin" role="alert">
          <span>
            <b>{b.twin.name}</b> is already on this card. Is that you from before?
          </span>
          <button class="btn primary" onClick={() => void b.takeOver(b.twin!.id)}>
            Yes, take my ticks back
          </button>
          <button class="btn" onClick={b.notMe}>
            No, someone else
          </button>
        </section>
      )}
      {b.save.pending > 0 && (
        <section class="panel bingo-penalty" role="alert">
          <h3>💀 Choose what to lose{b.save.pending > 1 ? ` (${b.save.pending} deaths)` : ''}</h3>
          <div class="bingo-lose">
            {b.losses().map((loss) => (
              <button class="btn" onClick={() => b.choose(loss)}>
                {lossText(loss)}
              </button>
            ))}
            {b.losses().length === 0 && <span class="muted">Nothing left to lose.</span>}
          </div>
        </section>
      )}
      {b.hostMode && (
        <section class="panel bingo-host">
          {b.hostFeed ? (
            <label>
              <span>Auto-tick from the host’s mod. You are, in game:</span>
              <select value={b.identity ?? ''} onChange={(e) => b.pickIngame((e.target as HTMLSelectElement).value)}>
                <option value="">pick your name</option>
                {b.hostFeed.crew.map((c) => (
                  <option value={c.name}>{c.name}</option>
                ))}
              </select>
            </label>
          ) : (
            <span class="muted small">Auto-tick comes from the host’s mod. It starts once the host has this card open with the game connected, in a level.</span>
          )}
        </section>
      )}
      {who && <WhosWho b={b} setSaved={setSaved} />}

      <div class="bingo-layout">
        <div class="bingo-main">
        <div class={`bingo-grid ${cfg.size > 5 ? 'wide' : ''}`} style={{ gridTemplateColumns: `repeat(${cfg.size}, minmax(var(--sq-min, 0px), 1fr))` }}>
          {card.map((g, i) => {
            const own = cfg.mode === 'lockout' && g.id !== 'free' ? players.find((p) => p.id === b.owners[i]) : null;
            const done = cfg.mode === 'lockout' && g.id !== 'free' ? !!own : mine.done[i];
            const rivals = cfg.mode === 'race' && cfg.peek ? players.filter((p) => !p.me && p.done[i] && g.id !== 'free') : [];
            const line = players[0].done[i];
            // Each wheel lands a little after the one before it.
            const nth = card.slice(0, i).filter((x) => x.pick).length;
            return (
              <button
                class={`bingo-sq cat-${g.cat} ${done ? 'done' : ''} ${own ? `p${own.color}` : done && line ? `p${mine.color}` : ''} ${open === i ? 'open' : ''}`}
                aria-pressed={done}
                onClick={() => setOpen(open === i ? null : i)}
              >
                <span class="sq-nick">{g.nick}</span>
                <span class="sq-title">{g.title}</span>
                {g.pick && (cfg.spin ? <Reel key={g.id} pick={g.pick} pool={g.pool ?? []} delay={1100 + nth * 250} /> : <span class="sq-pick">{g.pick}</span>)}
                <span class="sq-foot">
                  {progressText(b.view, g)}
                  {own && <span class="sq-owner">{own.me ? 'yours' : own.name}</span>}
                  {rivals.map((p) => (
                    <span class={`dot p${p.color}`} title={`${p.name} has it`} />
                  ))}
                </span>
              </button>
            );
          })}
        </div>

        {shown && (
          <section class="bingo-theirs">
            <h3>
              <span class={`dot p${shown.color}`} /> {shown.name}’s card
              <button class="icon-btn" aria-label="Close their card" onClick={() => setViewing(null)}>
                ✕
              </button>
            </h3>
            <div class={`bingo-grid ${cfg.size > 5 ? 'wide' : ''}`} style={{ gridTemplateColumns: `repeat(${cfg.size}, minmax(var(--sq-min, 0px), 1fr))` }}>
              {shown.card.map((g, i) => (
                <div class={`bingo-sq read-only ${shown.done[i] ? `done p${shown.color}` : ''}`}>
                  <span class="sq-nick">{g.nick}</span>
                  <span class="sq-title">{g.title}</span>
                  {g.pick && <span class="sq-pick">{g.pick}</span>}
                  <span class="sq-foot">{progressText(shown.marks, g)}</span>
                </div>
              ))}
            </div>
          </section>
        )}
        </div>

        <aside class="bingo-side">
          {open != null && card[open] && (
            <Detail
              key={card[open].id}
              cfg={cfg}
              b={b}
              index={open}
              rerollsLeft={rerollsLeft}
              canReroll={rerollsLeft > 0 && spare}
              onReroll={() => reroll(open)}
            />
          )}

          <section class="panel">
            <h3>
              Players <span class="muted small">{players.length}/{MAX_PLAYERS}</span>
            </h3>
            {players.map((p) => (
              <div class="bingo-player">
                <span class={`dot p${p.color}`} />
                <b>{p.me ? `${p.name} (you)` : p.name}</b>
                <span class="muted small">{score(p, cfg)}</span>
                {!p.me && (
                  <button class="icon-btn" aria-label={`Remove ${p.name}`} title="Remove (for someone who left)" onClick={() => b.forget(p.id)}>
                    ✕
                  </button>
                )}
                {!p.me && rivalry && cfg.peek && (
                  <button class="bingo-peek" aria-expanded={viewing === p.id} onClick={() => setViewing(viewing === p.id ? null : p.id)}>
                    <span class="bingo-mini" style={{ gridTemplateColumns: `repeat(${cfg.size}, 1fr)` }}>
                      {p.card.map((g, i) => (
                        <span class={p.done[i] ? `p${p.color}` : ''} title={g.title} />
                      ))}
                    </span>
                    <span class="small">{viewing === p.id ? 'Hide card' : 'View card'}</span>
                  </button>
                )}
              </div>
            ))}
            {rivalry && !cfg.peek && players.length > 1 && <p class="muted small">Cards are hidden in this game. You only see the score.</p>}
            {b.synced && players.length === 1 && <p class="muted small">Send the invite link to your buddy. They show up here.</p>}
          </section>

          {b.save.log.length > 0 && (
            <section class="panel">
              <h3>What happened</h3>
              <ul class="bingo-log">
                {b.save.log.slice(0, 8).map((l) => (
                  <li>{l}</li>
                ))}
              </ul>
            </section>
          )}
        </aside>
      </div>
    </div>
  );
}

function Detail({ cfg, b, index, rerollsLeft, canReroll, onReroll }: { cfg: Config; b: Bingo; index: number; rerollsLeft: number; canReroll: boolean; onReroll: () => void }) {
  const g = b.card[index];
  const done = isDone(b.view, g);
  const own = cfg.mode === 'lockout' && g.id !== 'free' ? b.players.find((p) => p.id === b.owners[index]) : null;
  const taken = own && !own.me;

  if (g.id === 'free') return <section class="panel">Free square. It’s yours.</section>;

  return (
    <section class="panel bingo-detail">
      <h3>{g.title}</h3>
      <p class="muted small">
        {g.nick}
        {g.maps ? ` · ${g.maps.map((m) => MAP_TAG[m] ?? m).join(', ')}` : ''}
        {g.singleLevel && (g.items || g.target) ? ' · in one level' : ''}
      </p>
      {g.note && <p class="small">{g.note}</p>}
      {taken && <p class="err-text">🔒 {own.name} got this one first.</p>}

      {g.pick && <p class="bingo-pick">{g.pick}</p>}

      {g.items && (
        <ul class="bingo-items">
          {g.items.map((item, i) => (
            <li>
              <label>
                <input type="checkbox" checked={itemTicked(b.view, g, i)} disabled={!!taken} onChange={() => b.apply(toggleItem(b.view, g, i))} />
                <span>
                  {item}
                  {g.itemKind === 'monster' && <MonsterNote name={item} who={b.who} />}
                </span>
              </label>
            </li>
          ))}
        </ul>
      )}

      {g.target != null && !g.items && (
        <div class="bingo-count">
          <button class="btn" disabled={!!taken} onClick={() => b.apply(setCount(b.view, g, countOf(b.view, g) - 1))}>
            −1
          </button>
          <input
            type="number"
            aria-label={`Count of ${g.unit ?? g.title}`}
            value={countOf(b.view, g)}
            disabled={!!taken}
            onChange={(e) => b.apply(setCount(b.view, g, Number((e.target as HTMLInputElement).value) || 0))}
          />
          <span class="muted">
            / {g.target} {g.unit}
          </span>
          <button class="btn" disabled={!!taken} onClick={() => b.apply(setCount(b.view, g, countOf(b.view, g) + 1))}>
            +1
          </button>
          <button class="btn" disabled={!!taken} onClick={() => b.apply(setCount(b.view, g, countOf(b.view, g) + 5))}>
            +5
          </button>
        </div>
      )}

      <div class="bingo-actions">
        <button class={`btn ${done ? '' : 'primary'}`} disabled={!!taken} onClick={() => b.apply(toggleDone(b.view, g), done ? undefined : `✅ You got ${g.title}.`)}>
          {done ? 'Untick' : '✓ Done'}
        </button>
        {cfg.rerolls > 0 && !done && !taken && (
          <button class="btn" disabled={!canReroll} onClick={onReroll}>
            🎲 Re-roll ({rerollsLeft} left)
          </button>
        )}
      </div>
    </section>
  );
}

/** Which monster a name on the card stands for, if it isn't obvious. */
function MonsterNote({ name, who }: { name: string; who: Record<string, string> }) {
  const found = monsterName(monsterId(name, who) ?? undefined);
  if (found === name) return null;
  return <span class="muted small"> · {found ?? 'matched by its in-game name'}</span>;
}

/** Every monster nickname used on the cards. */
const NICKNAMES = [...new Set([...bingoData.monsterCombos.flatMap((g) => g.items), ...bingoData.wheel.flatMap((g) => (g.hint === 'monster' ? g.pool : []))])].sort();

/** Which game monster each of your nicknames means. Used by auto-tick. */
function WhosWho({ b, setSaved }: { b: Bingo; setSaved: (fn: (s: Saved) => Saved) => void }) {
  const set = (nick: string, id: string) => setSaved((s) => ({ ...s, who: { ...s.who, [nick]: id } }));
  return (
    <section class="panel">
      <h3>Who’s who</h3>
      <p class="muted small">The game monster behind each nickname, used by auto-tick. Change any that are wrong; it’s saved in this browser.</p>
      <div class="bingo-who">
        {NICKNAMES.map((nick) => (
          <label>
            <span>{nick}</span>
            <select value={monsterId(nick, b.who) ?? ''} onChange={(e) => set(nick, (e.target as HTMLSelectElement).value)}>
              <option value="">not set</option>
              {MONSTERS.map((m) => (
                <option value={m.id}>{m.name}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
    </section>
  );
}
