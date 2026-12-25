import { useState } from 'preact/hooks';
import { CAT_LABEL, CATEGORIES, type Category } from '../../bingo/card';
import { builtInByCategory, copyBuiltIn, exportText, importText, loadFromGame, loadLibrary, mergeCustom, saveLibrary, suggestions, type Library } from '../../bingo/library';
import { cleanRule, LIMITS, ruleId, type ListKind, type Rule, type RuleType, type Trigger } from '../../bingo/rules';
import { useLive } from '../../live/store';

const TYPES: [RuleType, string][] = [['tick', 'Tick by hand'], ['list', 'Checklist'], ['count', 'Counter'], ['wheel', 'Wheel']];
const KINDS: [ListKind, string][] = [['monster', 'Monsters'], ['valuable', 'Valuables'], ['map', 'Maps'], ['text', 'Anything']];
const AUTOS: ['' | Trigger, string][] = [['', 'By hand'], ['round', 'Round number'], ['haul', 'In the extraction (K)'], ['extractions', 'Extractions done'], ['surplus', 'Surplus (K)']];
const UNIT: Partial<Record<Trigger, string>> = { round: 'round', haul: 'K', extractions: 'extractions', surplus: 'K' };

/** Where a square goes when you don't say: with the built-ins it's most like. */
const category = (r: Rule): Category => (r.type === 'wheel' ? 'wheel' : r.type === 'list' && r.kind === 'monster' ? 'monster' : r.type === 'list' && r.kind === 'valuable' ? 'valuable' : 'random');

const summary = (r: Rule) => {
  if (r.type === 'list' || r.type === 'wheel') return `${r.type === 'wheel' ? 'Wheel: ' : r.kill ? 'Kill: ' : ''}${r.list!.join(', ')}`;
  if (r.type === 'count') return `${r.range![0]}${r.range![1] > r.range![0] ? `–${r.range![1]}` : ''} ${r.unit ?? ''}${r.auto ? ' · fills itself' : ''}`;
  return r.auto === 'died' ? 'Ticks itself when you die' : 'Ticked by hand';
};

function Seg<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: [T, string][]; onChange: (v: T) => void }) {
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

function Check({ label, checked, onChange }: { label: string; checked: boolean; onChange: (v: boolean) => void }) {
  return (
    <label class="switch small">
      <input type="checkbox" checked={checked} onChange={(e) => onChange((e.target as HTMLInputElement).checked)} />
      <span>{label}</span>
    </label>
  );
}

const value = (e: Event) => (e.target as HTMLInputElement).value;

function Editor({ start, replaces, onSave, onCancel }: { start: Rule; replaces?: string; onSave: (r: Rule) => void; onCancel: () => void }) {
  const [r, setR] = useState<Rule>(start);
  const [item, setItem] = useState('');
  // The raw text of the number fields, so they can be emptied while typing.
  const [numbers, setNumbers] = useState<[string, string]>([String(start.range?.[0] ?? 1), String(start.range?.[1] ?? 1)]);
  // Once you pick a box yourself (or copy a square), changing the type no longer moves it.
  const [pinned, setPinned] = useState(!!replaces || start.cat !== category(start));
  const set = (patch: Partial<Rule>) =>
    setR((old) => {
      const next = { ...old, ...patch };
      return pinned || patch.cat ? next : { ...next, cat: category(next) };
    });

  const listed = r.type === 'list' || r.type === 'wheel';
  const kind = r.kind ?? 'text';
  const items = r.list ?? [];
  const add = (text: string) => {
    const more = text.split(',').map((s) => s.trim()).filter((s) => s && !items.includes(s));
    if (more.length) set({ list: [...items, ...more].slice(0, LIMITS.list) });
    setItem('');
  };
  // What's typed but not yet added still counts.
  const draft = { ...r, list: item.trim() && listed ? [...items, ...item.split(',')] : items, range: [Number(numbers[0]) || 1, Number(numbers[1]) || Number(numbers[0]) || 1] } as Rule;
  const ready = cleanRule(draft);

  return (
    <form
      class="panel bingo-editor"
      onSubmit={(e) => {
        e.preventDefault();
        if (ready) onSave(ready);
      }}
    >
      <h3>{replaces ? 'Your version of a built-in square' : 'Square'}</h3>
      <div class="bingo-two">
        <label class="bingo-field">
          <span class="field-label">Name</span>
          <input class="search" value={r.title} maxLength={LIMITS.title} placeholder="Family reunion" onInput={(e) => set({ title: value(e) })} />
        </label>
        <label class="bingo-field">
          <span class="field-label">Short name (optional)</span>
          <input class="search" value={r.nick} maxLength={LIMITS.nick} placeholder="Fambo" onInput={(e) => set({ nick: value(e) })} />
        </label>
      </div>

      <Seg label="How it’s completed" value={r.type} options={TYPES} onChange={(type) => set({ type })} />

      {listed && (
        <>
          <Seg label={r.type === 'wheel' ? 'The wheel lands on one of these' : 'Get all of these'} value={kind} options={KINDS} onChange={(k) => set({ kind: k })} />
          <div class="bingo-field">
            <div class="bingo-add">
              <input
                class="search"
                list="bingo-names"
                value={item}
                maxLength={200}
                placeholder={kind === 'text' ? 'Type one and press Enter' : 'Pick or type a name, then Enter (modded ones too)'}
                onInput={(e) => setItem(value(e))}
                onKeyDown={(e) => {
                  if (e.key !== 'Enter') return;
                  e.preventDefault();
                  add(item);
                }}
              />
              <button type="button" class="btn" disabled={!item.trim()} onClick={() => add(item)}>
                Add
              </button>
              <datalist id="bingo-names">
                {suggestions(kind).map((s) => (
                  <option value={s} />
                ))}
              </datalist>
            </div>
            <div class="bingo-chips">
              {items.map((i) => (
                <button type="button" class="chip" aria-label={`Remove ${i}`} onClick={() => set({ list: items.filter((x) => x !== i) })}>
                  {i} ✕
                </button>
              ))}
              {!items.length && <span class="muted small">Nothing on the list yet.</span>}
            </div>
          </div>
          {kind === 'monster' && <Seg label="Counts when (companion mod)" value={r.kill ? 'kill' : 'see'} options={[['see', 'You see it'], ['kill', 'It’s killed']]} onChange={(v) => set({ kill: v === 'kill' })} />}
          {kind === 'map' && r.type === 'list' && <Check label="In this order, one level after another" checked={!!r.ordered} onChange={(ordered) => set({ ordered })} />}
        </>
      )}

      {r.type === 'count' && (
        <>
          <div class="bingo-two">
            {(['From', 'To'] as const).map((label, n) => (
              <label class="bingo-field">
                <span class="field-label">{label}</span>
                <input class="search" type="number" min={1} max={LIMITS.number} value={numbers[n]}
                  onInput={(e) => {
                    const text = value(e);
                    setNumbers((old) => (n ? [old[0], text] : [text, old[1]]));
                  }}
                />
              </label>
            ))}
            <label class="bingo-field">
              <span class="field-label">Unit</span>
              <input class="search" value={r.unit ?? ''} maxLength={LIMITS.unit} placeholder="doors" onInput={(e) => set({ unit: value(e) })} />
            </label>
          </div>
          <Seg label="Filled in by" value={r.auto === 'died' ? '' : (r.auto ?? '')} options={AUTOS} onChange={(auto) => set({ auto: auto || undefined, unit: auto ? UNIT[auto] : r.unit })} />
          <p class="muted small">Each card rolls a number between From and To. Anything but “By hand” needs the companion mod.</p>
        </>
      )}

      {r.type === 'tick' && <Check label="Ticks itself when you die (companion mod)" checked={r.auto === 'died'} onChange={(on) => set({ auto: on ? 'died' : undefined })} />}

      {(r.type === 'list' || r.type === 'count') && !r.ordered && r.auto !== 'round' && <Check label="Must be done in one level" checked={!!r.oneLevel} onChange={(oneLevel) => set({ oneLevel })} />}

      <div class="bingo-two">
        <label class="bingo-field">
          <span class="field-label">Note (optional)</span>
          <input class="search" value={r.note ?? ''} maxLength={LIMITS.note} placeholder="Anything to remember" onInput={(e) => set({ note: value(e) })} />
        </label>
        <label class="bingo-field">
          <span class="field-label">Goes under</span>
          <select
            class="search"
            value={r.cat}
            onChange={(e) => {
              setPinned(true);
              set({ cat: value(e) as Category });
            }}
          >
            {CATEGORIES.map((c) => (
              <option value={c}>{CAT_LABEL[c]}</option>
            ))}
          </select>
        </label>
      </div>

      <div class="bingo-actions">
        <button class="btn primary" disabled={!ready}>
          Save square
        </button>
        <button type="button" class="btn" onClick={onCancel}>
          Cancel
        </button>
        {!ready && <span class="muted small">Needs a name{listed ? ' and at least one thing on the list' : ''}.</span>}
      </div>
    </form>
  );
}

const blank = (): Rule => ({ id: ruleId(), cat: 'random', title: '', nick: '', type: 'tick' });

export function RulesPage() {
  const [lib, setLib] = useState<Library>(loadLibrary);
  const [editing, setEditing] = useState<{ rule: Rule; replaces?: string } | null>(null);
  const [code, setCode] = useState('');
  const [message, setMessage] = useState('');
  const snap = useLive();

  const update = (next: Library) => {
    saveLibrary(next);
    setLib(next);
  };
  const edit = (rule: Rule, replaces?: string) => {
    setEditing({ rule, replaces });
    scrollTo({ top: 0, behavior: 'smooth' });
  };
  const save = (rule: Rule) => {
    const known = lib.rules.some((r) => r.id === rule.id);
    update({
      ...lib,
      rules: known ? lib.rules.map((r) => (r.id === rule.id ? rule : r)) : [...lib.rules, rule].slice(0, LIMITS.rules),
      // Your version takes the built-in one's place.
      off: editing?.replaces ? [...new Set([...lib.off, editing.replaces])] : lib.off,
    });
    setEditing(null);
  };
  const toggle = (id: string, on: boolean) => update({ ...lib, off: on ? lib.off.filter((x) => x !== id) : [...lib.off, id] });

  return (
    <div class="bingo-setup bingo-rules">
      <section class="panel">
        <h2>Card rules</h2>
        <p class="muted small">Your own squares, and which built-in ones can turn up. A card keeps the rules it was made with, so changes here only reach new cards. Invite links carry them: your buddy needs nothing set up.</p>
        <div class="bingo-actions">
          <a class="btn" href="#/bingo">
            ← Back
          </a>
          {!editing && (
            <button class="btn primary" onClick={() => edit(blank())}>
              + New square
            </button>
          )}
        </div>
      </section>

      {editing && <Editor key={editing.rule.id} start={editing.rule} replaces={editing.replaces} onSave={save} onCancel={() => setEditing(null)} />}

      <section class="panel">
        <h3>
          Your squares <span class="muted small">{lib.rules.length}</span>
        </h3>
        {!lib.rules.length && <p class="muted small">None yet. Make a new one, or copy a built-in square below and change it.</p>}
        {lib.rules.map((r) => (
          <div class="bingo-rule">
            <div>
              <b>{r.title}</b> <span class="muted small">{CAT_LABEL[r.cat]}</span>
              <span class="muted small bingo-summary">{summary(r)}</span>
            </div>
            <button class="btn" onClick={() => edit(r)}>
              Edit
            </button>
            <button class="btn" onClick={() => edit({ ...r, id: ruleId(), title: `${r.title} (copy)`.slice(0, LIMITS.title) })}>
              Duplicate
            </button>
            <button class="btn" aria-label={`Delete ${r.title}`} onClick={() => confirm(`Delete “${r.title}”?`) && update({ ...lib, rules: lib.rules.filter((x) => x.id !== r.id) })}>
              Delete
            </button>
          </div>
        ))}
      </section>

      <section class="panel">
        <h3>Built-in squares</h3>
        <p class="muted small">Untick one to keep it off new cards. “Copy & edit” makes your own version and switches the original off.</p>
        {builtInByCategory().map(({ cat, goals }) => (
          <details>
            <summary>
              {CAT_LABEL[cat]}{' '}
              <span class="muted small">
                {goals.filter((g) => !lib.off.includes(g.id)).length}/{goals.length} on
              </span>
            </summary>
            {goals.map((g) => (
              <div class="bingo-rule">
                <label>
                  <input type="checkbox" checked={!lib.off.includes(g.id)} onChange={(e) => toggle(g.id, (e.target as HTMLInputElement).checked)} />
                  <span>
                    <b>{g.name}</b>
                    <span class="muted small bingo-summary">{(g.items?.length ? g.items : (g.pool ?? [])).join(', ') || g.note || ''}</span>
                  </span>
                </label>
                <button class="btn" onClick={() => edit(copyBuiltIn(cat, g), g.id)}>
                  Copy & edit
                </button>
              </div>
            ))}
          </details>
        ))}
      </section>

      <section class="panel">
        <h3>Share and names</h3>
        <div class="bingo-actions">
          <button
            class="btn"
            onClick={async () => {
              const text = await exportText(lib);
              setCode(text);
              await navigator.clipboard?.writeText(text).catch(() => {});
              setMessage('Rules code copied. Send it to someone who wants to edit these rules.');
            }}
          >
            Copy my rules
          </button>
          <button
            class="btn"
            disabled={!code.trim()}
            onClick={async () => {
              try {
                const more = await importText(code);
                const next = mergeCustom(lib, more, 'theirs');
                const changed = lib.rules.filter((r) => JSON.stringify(r) !== JSON.stringify(next.rules.find((x) => x.id === r.id))).length;
                update(next);
                setMessage(`Added ${next.rules.length - lib.rules.length} squares, updated ${changed}.`);
              } catch (e) {
                setMessage((e as Error).message);
              }
            }}
          >
            Import
          </button>
          {snap.status === 'live' && snap.source === 'live' && (
            <button
              class="btn"
              onClick={() =>
                void loadFromGame(snap.port).then(
                  (n) => setMessage(`Loaded ${n.monsters} monsters, ${n.valuables} valuables and ${n.maps} maps.${n.monsters ? '' : ' Do this inside a level to get monsters too.'}`),
                  () => setMessage('Couldn’t load names. This needs companion 0.4.1 or newer.'),
                )
              }
            >
              Load names from your game
            </button>
          )}
        </div>
        <textarea class="search bingo-code" rows={2} aria-label="Rules code" placeholder="Paste a rules code (RFGR1:…) here, then Import" value={code} onInput={(e) => setCode(value(e))} />
        {message && (
          <p class="small" role="status">
            {message}
          </p>
        )}
        <p class="muted small">Names of monsters, valuables and maps the companion mod has shown you are offered when you add to a list, modded ones included.</p>
      </section>
    </div>
  );
}
