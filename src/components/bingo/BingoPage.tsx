import { useEffect, useState } from 'preact/hooks';
import { CATEGORIES, CAT_LABEL, decodeCard, decodeConfig, defaultConfig, encodeCard, encodeConfig, goalPool, MAX_PLAYERS, MAX_SIDE, MIN_SIDE, MODE_HELP, MODE_LABEL, neededGoals, randomId, type Config, type Mode } from '../../bingo/card';
import { loadLibrary, saveLibrary } from '../../bingo/library';
import { isEmpty } from '../../bingo/rules';
import { useLive } from '../../live/store';
import { RulesPage } from './RulesPage';
import { CompanionPanel } from '../round/CompanionPanel';
import { Board } from './Board';
import { loadSaved, mergeSaved, save, STORE, type Saved } from './useBingo';
import './bingo.css';

export function BingoPage({ code }: { code?: string }) {
  const [saved, setState] = useState(loadSaved);
  const setSaved = (fn: (s: Saved) => Saved) =>
    setState((s) => {
      const next = fn(s);
      save(next);
      return next;
    });
  // The invite link opened a second time: both tabs keep each other's ticks.
  useEffect(() => {
    const other = (e: StorageEvent) => {
      if (e.key === STORE && e.newValue) setState((s) => mergeSaved(s, loadSaved()));
    };
    addEventListener('storage', other);
    return () => removeEventListener('storage', other);
  }, []);
  // A link with custom rules is compressed, so it takes a moment to open.
  const packed = !!code?.includes('.');
  const [opened, setOpened] = useState<{ code: string; cfg: Config | null } | null>(null);
  useEffect(() => {
    if (code && packed) void decodeCard(code).then((cfg) => setOpened({ code, cfg }));
  }, [code, packed]);
  const cfg = !code ? null : !packed ? decodeConfig(code) : opened?.code === code ? opened.cfg : undefined;
  const snap = useLive();

  if (code === 'rules') return <RulesPage />;
  if (cfg === undefined) return <p class="panel">Opening the card…</p>;
  if (code && !cfg) return <p class="panel">That card link doesn’t work. <a href="#/bingo">Make a new card</a>.</p>;
  if (!cfg || !code) return <Setup saved={saved} setSaved={setSaved} />;
  if (!saved.name) return <Join cfg={cfg} setSaved={setSaved} />;
  return (
    <>
      <Board key={code} cfg={cfg} code={code} saved={saved} setSaved={setSaved} />
      <details class="panel bingo-companion">
        <summary>Auto-tick from the game (optional companion mod)</summary>
        <CompanionPanel snap={snap} />
      </details>
    </>
  );
}

const PUBLIC_NOTE = 'Names and ticks are encrypted with a key that’s only in the invite link, so only people you send it to can read them.';

function NameField({ value, onInput }: { value: string; onInput: (v: string) => void }) {
  return (
    <label class="bingo-field">
      <span class="field-label">Your name</span>
      <input class="search" value={value} maxLength={24} placeholder="Shown to the others" onInput={(e) => onInput((e.target as HTMLInputElement).value)} />
      <span class="muted small">{PUBLIC_NOTE}</span>
    </label>
  );
}

function Join({ cfg, setSaved }: { cfg: Config; setSaved: (fn: (s: Saved) => Saved) => void }) {
  const [name, setName] = useState('');
  return (
    <form
      class="panel bingo-join"
      onSubmit={(e) => {
        e.preventDefault();
        setSaved((s) => ({ ...s, name: name.trim() || 'Player' }));
      }}
    >
      <h2>Join the bingo</h2>
      <p>
        <b>{MODE_LABEL[cfg.mode]}</b> · {cfg.size}×{cfg.rows}. {MODE_HELP[cfg.mode]}
      </p>
      <NameField value={name} onInput={setName} />
      {cfg.mode !== 'solo' && <p class="muted small">Played this card on another browser or device? Use the same name to get your ticks back.</p>}
      <button class="btn primary">Join</button>
    </form>
  );
}

function Choice<T extends string | number>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
  return (
    <div class="bingo-field">
      <span class="field-label">{label}</span>
      <div class="bingo-seg">
        {options.map(([v, text]) => (
          <button type="button" class={value === v ? 'on' : ''} aria-pressed={value === v} onClick={() => onChange(v)}>
            {text}
          </button>
        ))}
      </div>
    </div>
  );
}

function Toggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label class="switch small">
      <input type="checkbox" checked={checked} onChange={(e) => onChange((e.target as HTMLInputElement).checked)} />
      <span>{label}</span>
    </label>
  );
}

const SIZES = [3, 4, 5, 6, 7];

/** One side of a custom card, with − and + so it works without a keyboard. */
function Side({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  return (
    <div class="bingo-side-pick">
      <span class="field-label">{label}</span>
      <div class="bingo-seg">
        <button type="button" aria-label={`Fewer ${label.toLowerCase()}`} disabled={value <= MIN_SIDE} onClick={() => onChange(value - 1)}>
          −
        </button>
        <output>{value}</output>
        <button type="button" aria-label={`More ${label.toLowerCase()}`} disabled={value >= MAX_SIDE} onClick={() => onChange(value + 1)}>
          +
        </button>
      </div>
    </div>
  );
}

function Setup({ saved, setSaved }: { saved: Saved; setSaved: (fn: (s: Saved) => Saved) => void }) {
  const [library] = useState(loadLibrary);
  // Start from the settings of your last card.
  const [cfg, setCfg] = useState<Config>(() => {
    const id = randomId(24);
    return decodeConfig(encodeConfig({ ...defaultConfig(id), ...library.options, v: 1, id })) ?? defaultConfig(id);
  });
  const hasRules = !isEmpty(library);
  const [useRules, setUseRules] = useState(true);
  const custom_ = hasRules && useRules ? { off: library.off, rules: library.rules } : undefined;
  const [name, setName] = useState(saved.name);
  const set = (patch: Partial<Config>) => setCfg((c) => ({ ...c, ...patch }));
  const [custom, setCustom] = useState(() => cfg.size !== cfg.rows || !SIZES.includes(cfg.size));
  const pool = goalPool({ ...cfg, custom: custom_ }).length;
  const enough = pool >= neededGoals(cfg);
  // The settings part is enough to name the card; custom rules follow after the dot.
  const resume = saved.last ? decodeConfig(saved.last.split('.')[0], saved.last.includes('.') ? 2 : 1) : null;

  // Re-read, so rules edited since this page opened aren't written back over.
  const remember = () => {
    const { v: _v, id: _id, custom: _rules, ...options } = cfg;
    saveLibrary({ ...loadLibrary(), options });
  };

  const start = async () => {
    remember();
    const link = await encodeCard({ ...cfg, id: randomId(24), custom: custom_ });
    setSaved((s) => ({ ...s, name: name.trim() || 'Player' }));
    location.hash = `#/bingo/${link}`;
  };

  return (
    <div class="bingo-setup">
      <section class="panel">
        <h2>R.E.P.O. Bingo</h2>
        <p class="muted">Make a card, send the link, play. Up to {MAX_PLAYERS} players. Works by hand; the companion mod can tick things for you.</p>
        {resume && (
          <p>
            <a class="btn" href={`#/bingo/${saved.last}`}>
              ↩ Back to your {MODE_LABEL[resume.mode].toLowerCase()} card
            </a>
          </p>
        )}
        <NameField value={name} onInput={setName} />

        <div class="bingo-field">
          <span class="field-label">How to play</span>
          <div class="bingo-modes">
            {(Object.keys(MODE_LABEL) as Mode[]).map((m) => (
              <button type="button" class={cfg.mode === m ? 'on' : ''} aria-pressed={cfg.mode === m} onClick={() => set({ mode: m })}>
                <b>{MODE_LABEL[m]}</b>
                <span>{MODE_HELP[m]}</span>
              </button>
            ))}
          </div>
        </div>

        <div class="bingo-field">
          <span class="field-label">Card rules</span>
          {hasRules && (
            <Toggle
              label={`Use my rules (${library.rules.length} of my own, ${library.off.length} built-in switched off)`}
              checked={useRules}
              onChange={setUseRules}
            />
          )}
          <div>
            <a class="btn" href="#/bingo/rules" onClick={remember}>
              ✏️ Edit squares and rules
            </a>
          </div>
        </div>

        <div class="bingo-field">
          <span class="field-label">What goes on the card</span>
          <div class="bingo-cats">
            {CATEGORIES.map((c) => (
              <Toggle label={CAT_LABEL[c]} checked={cfg.cats.includes(c)} onChange={(on) => set({ cats: on ? [...cfg.cats, c] : cfg.cats.filter((x) => x !== c) })} />
            ))}
          </div>
          <Toggle label="Only monster combos our modpack can do (the underlined ones)" checked={cfg.pack} onChange={(pack) => set({ pack })} />
        </div>

        <Choice
          label="Card size"
          value={custom ? 'custom' : String(cfg.size)}
          options={[...SIZES.map((n): [string, string] => [String(n), `${n}×${n}`]), ['custom', 'Custom']]}
          onChange={(v) => {
            setCustom(v === 'custom');
            if (v !== 'custom') set({ size: Number(v), rows: Number(v) });
          }}
        />
        {custom && (
          <div class="bingo-custom">
            <Side label="Across" value={cfg.size} onChange={(size) => set({ size })} />
            <span aria-hidden="true">×</span>
            <Side label="Down" value={cfg.rows} onChange={(rows) => set({ rows })} />
            <span class="muted small">
              {cfg.size * cfg.rows} squares{cfg.size !== cfg.rows ? '. Lines are rows and columns; diagonals need a square card.' : ''}
            </span>
          </div>
        )}
        {cfg.mode !== 'lockout' && <Choice label="To win" value={cfg.win} options={[[1, '1 line'], [2, '2 lines'], [3, '3 lines'], ['all', 'Blackout']]} onChange={(win) => set({ win })} />}
        <Choice label="Numbers (doors, lids, rounds…)" value={cfg.diff} options={[['chill', 'Chill'], ['normal', 'Full range'], ['chaos', 'Chaos']]} onChange={(diff) => set({ diff })} />
        {(cfg.mode === 'race' || cfg.mode === 'separate') && (
          <Choice label="Other players’ cards" value={cfg.peek ? 'show' : 'hide'} options={[['show', 'Visible'], ['hide', 'Hidden']]} onChange={(v) => set({ peek: v === 'show' })} />
        )}
        {cfg.mode !== 'solo' && <Choice label="Auto-tick from (companion mod)" value={cfg.feed} options={[['own', 'Each player’s own mod'], ['host', 'The host’s mod is enough']]} onChange={(feed) => set({ feed })} />}
        <Choice label="Auto-tick valuables when (companion mod)" value={cfg.collect} options={[['haul', 'They’re in the extraction'], ['found', 'You find them']]} onChange={(collect) => set({ collect })} />
        <Choice label="When you die" value={cfg.pen} options={[['off', 'Nothing'], ['random', 'Lose a random one'], ['choose', 'Choose one to lose']]} onChange={(pen) => set({ pen })} />
        <Choice label="Re-rolls for squares you hate" value={cfg.rerolls} options={[[0, 'None'], [1, '1'], [2, '2'], [3, '3'], [5, '5']]} onChange={(rerolls) => set({ rerolls })} />

        <div class="bingo-field">
          <Toggle label="Spin animation for wheel squares" checked={cfg.spin} onChange={(spin) => set({ spin })} />
          <Toggle label="Unfinished combos reset on a new level (except multi-level ones)" checked={cfg.oneLevel} onChange={(oneLevel) => set({ oneLevel })} />
          {cfg.size % 2 === 1 && cfg.rows % 2 === 1 && <Toggle label="Free square in the middle" checked={cfg.free} onChange={(free) => set({ free })} />}
        </div>

        {!enough && (
          <p class="err-text">
            Those categories have {pool} goals, but this card needs {neededGoals(cfg)}. Add a category or pick a smaller card.
          </p>
        )}
        <button class="btn primary" disabled={!enough} onClick={() => void start()}>
          Make the card
        </button>
      </section>
    </div>
  );
}
