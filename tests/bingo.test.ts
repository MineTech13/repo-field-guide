import { describe, expect, it } from 'vitest';
import data from '../src/data/bingo.json';
import { applyAuto, DEFAULT_WHO, valuableMatches } from '../src/bingo/auto';
import { CATEGORIES, builtInGoals, decodeCard, decodeConfig, defaultConfig, encodeCard, encodeConfig, FREE, generateCard, goalPool, neededGoals, rerollChoice, seeded, type Config, type Goal } from '../src/bingo/card';
import { completedLines, winningLines, countOf, isDone, key, losable, lose, mergeMarks, owner, resetForNewLevel, setCount, supersede, toggleDone, toggleItem, write, type Marks } from '../src/bingo/progress';
import { connectPacket, publishPacket, readPackets, readPublish } from '../src/bingo/sync';
import { Hub, type Peer } from '../src/bingo/hub';
import { mergeSaved, type Saved } from '../src/components/bingo/useBingo';
import { clean, openRoom, playerTag, seal, unseal, type Feed } from '../src/bingo/codec';
import { fromFeed, identify } from '../src/bingo/auto';
import { cleanCustom, cleanRule, type Rule } from '../src/bingo/rules';
import { mergeCustom } from '../src/bingo/library';
import type { GameStateV1 } from '../src/live/schema';
import { MONSTERS } from '../src/data';

const cfg = (over = {}) => ({ ...defaultConfig('abcdefgh2345'), ...over });
const monsterGoal: Goal = { id: 'm', cat: 'monster', title: 'Attention', nick: 'Mawbo', items: ['Duck', 'Doggo'], itemKind: 'monster', singleLevel: true };
const counter: Goal = { id: 'c', cat: 'random', title: 'Doors', nick: '#Doors', target: 3, singleLevel: false };
const apply = (m: Marks, patch: Record<string, unknown>) => write(m, m, patch as never);

describe('goals match the doc', () => {
  it('has every entry, with the underlines', () => {
    expect([data.monsterCombos.length, data.valuableCombos.length, data.moddedCombos.length, data.wheel.length, data.random.length]).toEqual([20, 19, 9, 11, 19]);
    expect(data.monsterCombos.filter((g) => g.modpack)).toHaveLength(12);
    expect(data.moddedCombos.filter((g) => g.multiLevel).map((g) => g.nick)).toEqual(['Lemons', 'LilGuys', 'Floofs', 'BigBois', 'Weical', 'WALL']);
  });

  it('has unique ids', () => {
    const ids = [...data.monsterCombos, ...data.valuableCombos, ...data.moddedCombos, ...data.wheel, ...data.random].map((g) => g.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('knows every nickname on the cards, and covers all 30 monsters', () => {
    const used = [...data.monsterCombos.flatMap((g) => g.items), ...data.wheel.flatMap((g) => ('hint' in g && g.hint === 'monster' ? g.pool : []))];
    expect([...new Set(used.filter((n) => !DEFAULT_WHO[n]))]).toEqual([]);
    expect([...new Set(Object.values(DEFAULT_WHO))].sort()).toEqual(MONSTERS.map((m) => m.id).sort());
  });
});

describe('card', () => {
  it('is the same for everyone with the link', () => {
    const c = cfg({ mode: 'race' as const });
    expect(decodeConfig(encodeConfig(c))).toEqual(c);
    expect(generateCard(c, 'alice')).toEqual(generateCard(c, 'bob'));
    expect(generateCard(c)).toHaveLength(25);
    expect(new Set(generateCard(c).map((g) => g.id)).size).toBe(25);
  });

  it('gives everyone their own card in separate mode', () => {
    const c = cfg({ mode: 'separate' as const });
    expect(generateCard(c, 'alice').map((g) => g.id)).not.toEqual(generateCard(c, 'bob').map((g) => g.id));
  });

  it('puts the free square in the middle', () => {
    const c = cfg({ free: true, size: 3, rows: 3 });
    expect(generateCard(c)[4]).toBe(FREE);
    expect(neededGoals(c)).toBe(8);
  });

  it('makes rectangular cards, with diagonals only on square ones', () => {
    const c = cfg({ size: 6, rows: 3, free: true });
    expect(generateCard(c)).toHaveLength(18);
    expect(generateCard(c)).not.toContain(FREE);
    expect(winningLines(6, 3)).toHaveLength(9);
    expect(winningLines(4)).toHaveLength(10);
    expect(winningLines(3, 5).every((l) => l.every((i) => i < 15))).toBe(true);
    expect(generateCard(cfg({ size: 5, rows: 3, free: true }))[7]).toBe(FREE);
  });

  it('reads sizes from the link, and treats old links as square', () => {
    expect(decodeConfig(encodeConfig(cfg({ size: 8, rows: 2 })))).toMatchObject({ size: 8, rows: 2 });
    const { rows: _rows, ...old } = cfg({ size: 4 });
    expect(decodeConfig(encodeConfig(old as Config))).toMatchObject({ size: 4, rows: 4 });
    expect(decodeConfig(encodeConfig(cfg({ size: 99, rows: 0 })))).toMatchObject({ size: 5, rows: 5 });
  });

  it('keeps the card-visibility choice in the link, visible unless said otherwise', () => {
    expect(decodeConfig(encodeConfig(cfg({ peek: false })))!.peek).toBe(false);
    const { peek: _peek, ...old } = cfg({});
    expect(decodeConfig(encodeConfig(old as Config))!.peek).toBe(true);
  });

  it('re-rolls one square without ever changing another', () => {
    for (let n = 0; n < 60; n++) {
      const c = cfg({ id: `seedseed${1000 + n}` });
      const before = generateCard(c);
      const first = rerollChoice(c, '', before, {}, seeded(`a${n}`))!;
      const once = generateCard(c, '', { 7: [first] });
      expect(once[7].id).toBe(first);
      expect(before.map((g) => g.id)).not.toContain(first);
      const second = rerollChoice(c, '', once, { 7: [first] }, seeded(`b${n}`))!;
      const twice = generateCard(c, '', { 7: [first], 3: [second] });
      expect(twice[3].id).toBe(second);
      expect(twice.filter((_, i) => i !== 3)).toEqual(once.filter((_, i) => i !== 3));
    }
  });

  it('can be limited to categories and to modpack combos', () => {
    expect(goalPool(cfg({ cats: ['monster'] }))).toHaveLength(12);
    expect(goalPool(cfg({ cats: ['monster'], pack: false }))).toHaveLength(20);
    expect(goalPool(cfg({ cats: [...CATEGORIES], pack: false }))).toHaveLength(78);
  });

  it('rejects broken links', () => {
    expect(decodeConfig('nonsense!')).toBeNull();
    expect(decodeConfig(btoa('{"v":1,"id":"../x"}'))).toBeNull();
  });
});

describe('progress', () => {
  it('completes a combo when every part is ticked', () => {
    let m: Marks = {};
    m = apply(m, toggleItem(m, monsterGoal, 0));
    expect(isDone(m, monsterGoal)).toBe(false);
    m = apply(m, toggleItem(m, monsterGoal, 1));
    expect(isDone(m, monsterGoal)).toBe(true);
    m = apply(m, toggleItem(m, monsterGoal, 1));
    expect(isDone(m, monsterGoal)).toBe(false);
  });

  it('completes a counter at its target', () => {
    let m: Marks = {};
    m = apply(m, setCount(m, counter, 3));
    expect(isDone(m, counter)).toBe(true);
  });

  it('merges co-op marks, newest wins', () => {
    const a: Marks = { x: { v: true, t: 1 }, y: { v: true, t: 5 } };
    const b: Marks = { x: { v: false, t: 2 }, y: { v: false, t: 4 } };
    expect(mergeMarks(a, b)).toEqual({ x: { v: false, t: 2 }, y: { v: true, t: 5 } });
  });

  it('gives a lockout square to whoever got it first', () => {
    const players = [
      { id: 'b', marks: { 'd:m': { v: true, t: 20 } } },
      { id: 'a', marks: { 'd:m': { v: true, t: 10 } } },
    ];
    expect(owner('m', players)).toBe('a');
  });

  it('finds lines', () => {
    const done = [true, true, true, false, false, false, false, false, false];
    expect(completedLines(done, 3)).toEqual([[0, 1, 2]]);
  });

  it('resets unfinished one-level combos on a new level, but keeps finished ones and counters', () => {
    let m: Marks = {};
    m = apply(m, toggleItem(m, monsterGoal, 0));
    m = apply(m, setCount(m, counter, 1));
    m = apply(m, resetForNewLevel(m, [monsterGoal, counter]));
    expect(m[key.item('m', 0)].v).toBeNull();
    expect(countOf(m, counter)).toBe(1);
  });
});

describe('death penalty', () => {
  it('takes a finished square first, ticks only when there is none', () => {
    let m: Marks = {};
    m = apply(m, toggleItem(m, monsterGoal, 0));
    expect(losable(m, [monsterGoal, counter]).map((l) => l.kind)).toEqual(['tick']);
    m = apply(m, toggleDone(m, counter));
    const options = losable(m, [monsterGoal, counter]);
    expect(options.map((l) => l.kind)).toEqual(['square']);
    m = apply(m, lose(m, options[0]));
    expect(isDone(m, counter)).toBe(false);
  });

  it('lets a lost square be earned again', () => {
    let m: Marks = {};
    m = apply(m, toggleItem(m, monsterGoal, 0));
    m = apply(m, toggleItem(m, monsterGoal, 1));
    m = apply(m, lose(m, { goal: monsterGoal, kind: 'square' }));
    expect(isDone(m, monsterGoal)).toBe(false);
    m = apply(m, toggleItem(m, monsterGoal, 0));
    m = apply(m, toggleItem(m, monsterGoal, 1));
    expect(isDone(m, monsterGoal)).toBe(true);
  });
});

describe('auto-tick from the companion', () => {
  const level = (over: Partial<GameStateV1> = {}): GameStateV1 =>
    ({ v: 1, phase: 'level', levelsCompleted: 2, map: 'Headman Manor', me: { dead: false }, seen: [{ key: 'ENEMY.DUCK' }, { key: 'ENEMY.ELSA' }], ...over }) as GameStateV1;

  it('ticks met monsters and valuables that reach the extraction', () => {
    const tech: Goal = { id: 'v', cat: 'valuable', title: 'Tech', nick: 'Comtek', items: ['Phone', 'Smart Watch'], itemKind: 'valuable', singleLevel: true };
    const layout = { valuables: [{ name: 'Arctic Phone', value: 1, at: [0, 0, 0], inHaul: true }, { name: 'Arctic Smartwatch', value: 1, at: [0, 0, 0] }] };
    const r = applyAuto(level({ layout } as never), [monsterGoal, tech], {}, DEFAULT_WHO, {});
    expect(r.patch[key.done('m')]).toBe(true);
    expect(r.patch[key.item('v', 0)]).toBe(true);
    expect(r.patch[key.item('v', 1)]).toBeUndefined();
    expect(applyAuto(level({ layout } as never), [tech], {}, DEFAULT_WHO, {}, { collect: 'found' }).patch[key.item('v', 1)]).toBe(true);
  });

  it('never overrides what was unticked by hand or taken by a death', () => {
    const view: Marks = { [key.done('m')]: { v: false, t: 1 } };
    expect(Object.keys(applyAuto(level(), [monsterGoal], view, DEFAULT_WHO, {}).patch)).toEqual([key.level]);
  });

  it('notices a death it watched happen, not one from before', () => {
    const dead = level({ me: { dead: true } } as never);
    expect(applyAuto(dead, [], {}, DEFAULT_WHO, {}).died).toBe(false);
    const alive = applyAuto(level(), [], {}, DEFAULT_WHO, {});
    expect(applyAuto(dead, [], {}, DEFAULT_WHO, alive.memory).died).toBe(true);
  });

  it('ticks a wheel square once its pick is met', () => {
    const hunter: Goal = { id: 'w', cat: 'wheel', title: 'Specific Monster', nick: 'Hunter', pick: 'Duck', pickKind: 'monster', singleLevel: false };
    expect(applyAuto(level(), [hunter], {}, DEFAULT_WHO, {}).patch[key.done('w')]).toBe(true);
    const map: Goal = { ...hunter, pick: 'Manor', pickKind: 'map' };
    expect(applyAuto(level(), [map], {}, DEFAULT_WHO, {}).patch[key.done('w')]).toBe(true);
  });

  it('does not wipe ticks another player already made on the new level', () => {
    const old: Marks = { [key.item('m', 0)]: { v: true, t: 100 } };
    const memory = { level: '1|Headman Manor' };
    const quiet = level({ seen: [] } as never);
    const r = applyAuto(quiet, [monsterGoal], old, DEFAULT_WHO, memory);
    expect(r.reset[key.item('m', 0)]).toBeNull();
    // A tick made later by someone else beats this late reset.
    const theirs: Marks = { [key.item('m', 0)]: { v: true, t: 500 } };
    expect(mergeMarks(supersede({}, old, r.reset), theirs)[key.item('m', 0)].v).toBe(true);
    // And if the card already moved to this level, nothing is reset at all.
    const moved: Marks = { ...old, [key.level]: { v: '2|Headman Manor', t: 200 } };
    expect(applyAuto(quiet, [monsterGoal], moved, DEFAULT_WHO, memory).reset).toEqual({});
  });

  it('knows the game’s names for the doc’s valuables', () => {
    expect(valuableMatches('Popcorn Merch', 'Desert Popcorn stand')).toBe(true);
    expect(valuableMatches('Zero Gravity Crystal', 'Desert Zero Grav crystal')).toBe(true);
    expect(valuableMatches('Buttplug', 'Butt Plug')).toBe(true);
    expect(valuableMatches('Meowscara', 'Meowscarada')).toBe(true);
    expect(valuableMatches('Double Ended Dildo', 'Double Dong')).toBe(true);
    expect(valuableMatches('Horse', 'Desert Horse on wheels')).toBe(false);
  });
});

describe('sync messages', () => {
  it('writes and reads MQTT packets, also when split', () => {
    const whole = publishPacket('a/b', 'x'.repeat(300));
    const first = readPackets(whole.slice(0, 5));
    expect(first.packets).toHaveLength(0);
    const { packets } = readPackets(new Uint8Array([...first.rest, ...whole.slice(5)]));
    expect(packets[0].type).toBe(3);
    expect(readPublish(packets[0].body)).toEqual({ topic: 'a/b', payload: 'x'.repeat(300) });
    expect(connectPacket('id')[0]).toBe(0x10);
  });

  it('drops junk from other people', () => {
    expect(clean(null)).toBeNull();
    expect(clean({ from: 'BAD/..', n: 1 })).toBeNull();
    const m = clean({ from: 'abcd', n: 1, name: 'x'.repeat(99), marks: { ok: { v: true, t: 1 }, bad: { v: { a: 1 }, t: 1 } } });
    expect(m!.name).toHaveLength(24);
    expect(Object.keys(m!.marks!)).toEqual(['ok']);
  });
});

describe('encryption', () => {
  it('gives the same room to everyone with the link, and nothing readable to others', async () => {
    const room = await openRoom('abcdefgh23456789abcdefgh');
    const sealed = await seal(room, { from: 'playerid', n: 5, name: 'SecretName', marks: { 'd:x': { v: true, t: 1 } } });
    expect(atob(sealed)).not.toContain('SecretName');
    expect(atob(sealed)).not.toContain('playerid');
    expect(room.topic).not.toContain('abcdefgh');
    const again = await openRoom('abcdefgh23456789abcdefgh');
    expect(again.topic).toBe(room.topic);
    expect((await unseal(again, sealed))?.name).toBe('SecretName');
  });

  it('rejects other keys and tampering', async () => {
    const room = await openRoom('abcdefgh23456789abcdefgh');
    const sealed = await seal(room, { from: 'playerid', n: 1 });
    expect(await unseal(await openRoom('zzzzzzzz23456789abcdefgh'), sealed)).toBeNull();
    const bytes = atob(sealed).split('');
    bytes[20] = String.fromCharCode(bytes[20].charCodeAt(0) ^ 1);
    expect(await unseal(room, btoa(bytes.join('')))).toBeNull();
    expect(await unseal(room, 'not base64 !!')).toBeNull();
  });

  it('gives a player a different slot in every room', async () => {
    expect(await playerTag('room1', 'me')).not.toBe(await playerTag('room2', 'me'));
    expect(await playerTag('room1', 'me')).toMatch(/^[a-f0-9]{16}$/);
  });
});

describe('saved players', () => {
  it('are not replaced by an older copy from the server', async () => {
    const card = 'abcdefgh23456789abcdefgh';
    const room = await openRoom(card);
    const got: (Peer | null)[] = [];
    const hub = new Hub(card, 'meeeeeee', { otherrrr: 200 }, { onPeer: (_, p) => got.push(p), onStatus: () => {}, relay: () => {} }, 'ws://127.0.0.1:1');
    const from = async (n: number) => hub.receive('0'.repeat(16), await seal(room, { from: 'otherrrr', n, name: 'B', marks: {} }));
    await from(100);
    expect(got).toHaveLength(0);
    await from(300);
    expect(got.map((p) => p?.n)).toEqual([300]);
    hub.close();
  });
});

describe('custom rules', () => {
  const rule = (patch: Partial<Rule>): Rule => ({ id: 'c-abcdefgh', cat: 'monster', title: 'Mine 🎯 “quoted”', nick: 'M', type: 'list', kind: 'monster', list: ['Machete Lady', 'Modded Beast'], ...patch });
  const only = (r: Rule, off: string[]) => cfg({ cats: [r.cat], size: 2, rows: 2, pack: false, custom: { off, rules: [r] } });

  it('travels in the link, emoji and all, and gives the same card to someone without the rules', async () => {
    const c = cfg({ size: 3, rows: 3, custom: { off: ['m-family-combo'], rules: [rule({})] } });
    const code = await encodeCard(c);
    expect(code).toContain('.');
    const read = (await decodeCard(code))!;
    expect(read.custom).toEqual(c.custom);
    expect(generateCard(read)).toEqual(generateCard(c));
    expect(decodeConfig(code)).toBeNull();
    expect(await decodeCard(encodeConfig(cfg({})))).toEqual(cfg({}));
    expect(await decodeCard('junk.junk')).toBeNull();
  });

  it('puts your squares in the pool and takes switched-off ones out', () => {
    const c = cfg({ cats: ['monster'], pack: false, custom: { off: ['m-family-combo'], rules: [rule({})] } });
    const ids = goalPool(c).map((s) => s.raw.id);
    expect(ids).toContain('c-abcdefgh');
    expect(ids).not.toContain('m-family-combo');
  });

  it('refuses rules that cannot work', () => {
    expect(cleanRule(rule({ id: 'm-family-combo' }))).toBeNull();
    expect(cleanRule(rule({ list: [] }))).toBeNull();
    expect(cleanRule(rule({ title: '  ' }))).toBeNull();
    expect(cleanRule(rule({ type: 'count', range: [9, 2] }))!.range).toEqual([2, 9]);
    expect(cleanCustom({ rules: [rule({}), rule({})], off: ['../x'] })).toMatchObject({ off: [] });
    expect(cleanCustom({ rules: [rule({}), rule({})] }).rules).toHaveLength(1);
  });

  // Every built-in of that kind switched off, so the card holds just this rule.
  const goalOf = (r: Rule) => generateCard(only(r, builtInGoals()[r.cat].map((g) => g.id)))[0];
  const level = (over: object = {}) => ({ v: 1, phase: 'level', levelsCompleted: 2, map: 'Headman Manor', me: { dead: false }, seen: [], ...over }) as GameStateV1;

  it('ticks callouts and modded monsters by name, and only kills when asked', () => {
    const seen = [{ key: 'ENEMY.REAPER', name: 'Reaper' }, { key: 'MOD.BEAST', name: 'Modded Beast' }];
    const g = goalOf(rule({}));
    const patch = applyAuto(level({ seen }), [g], {}, DEFAULT_WHO, {}).patch;
    expect(patch[key.item(g.id, 0)]).toBe(true);
    expect(patch[key.item(g.id, 1)]).toBe(true);
    const kill = goalOf(rule({ kill: true }));
    expect(applyAuto(level({ seen }), [kill], {}, DEFAULT_WHO, {}).patch[key.item(kill.id, 0)]).toBeUndefined();
    expect(applyAuto(level({ seen: [{ ...seen[0], killed: true }] }), [kill], {}, DEFAULT_WHO, {}).patch[key.item(kill.id, 0)]).toBe(true);
  });

  it('matches modded maps by name, and reads counters and deaths', () => {
    const maps = goalOf(rule({ cat: 'random', kind: 'map', list: ['Backrooms'] }));
    expect(applyAuto(level({ map: 'Backrooms' }), [maps], {}, DEFAULT_WHO, {}).patch[key.done(maps.id)]).toBe(true);
    const haul = goalOf(rule({ cat: 'random', type: 'count', range: [20, 20], auto: 'haul' }));
    const at = (current: number) => level({ haul: { current, goal: 0, extractionPoints: 1, extractionPointsCompleted: 0 } });
    expect(applyAuto(at(12_500), [haul], {}, DEFAULT_WHO, {}).patch[key.count(haul.id)]).toBe(12);
    expect(applyAuto(at(21_000), [haul], {}, DEFAULT_WHO, {}).patch[key.done(haul.id)]).toBe(true);
    expect(applyAuto(at(21_000), [haul], {}, DEFAULT_WHO, {}, { mode: 'lockout' }).patch[key.done(haul.id)]).toBeUndefined();
    const die = goalOf(rule({ cat: 'random', type: 'tick', auto: 'died' }));
    expect(applyAuto(level({ me: { dead: true } }), [die], {}, DEFAULT_WHO, { dead: false }).patch[key.done(die.id)]).toBe(true);
    expect(losable({ [key.done(die.id)]: { v: true, t: 1 } }, [die])).toEqual([]);
  });

  it('carries the new triggers through the host feed', () => {
    const feed = clean({ from: 'abcd', n: 1, feed: { at: 1, level: 0, map: null, valuables: [], haul: 30_000, extractions: 2, surplus: 7, killed: ['ENEMY.REAPER'], crew: [{ name: 'A', seen: ['ENEMY.REAPER'], dead: false }] } })!.feed!;
    const live = fromFeed(feed, 'A', false);
    expect(live.haul).toMatchObject({ current: 30_000, extractionPointsCompleted: 2 });
    expect(live.surplusK).toBe(7);
    expect(live.seen).toEqual([{ key: 'ENEMY.REAPER', killed: true }]);
  });
});

describe('importing rules', () => {
  const rule = (title: string): Rule => ({ id: 'c-abcdefgh', cat: 'random', title, nick: '', type: 'tick' });

  it('takes the newer version from an import, and keeps yours when saving from a card', () => {
    const mine = { off: [], rules: [rule('Mine')] };
    const theirs = { off: ['m-family-combo'], rules: [rule('Theirs')] };
    expect(mergeCustom(mine, theirs, 'theirs').rules.map((r) => r.title)).toEqual(['Theirs']);
    expect(mergeCustom(mine, theirs).rules.map((r) => r.title)).toEqual(['Mine']);
    expect(mergeCustom(mine, theirs).off).toEqual(['m-family-combo']);
  });
});

describe('rejoining', () => {
  it('keeps the ticks of two tabs on one card', () => {
    const card = (marks: Marks) => ({ code: 'c', marks, memory: {}, others: {}, pending: 0, log: [] });
    const saved = (marks: Marks): Saved => ({ id: 'me', name: 'n', who: {}, last: 'c', cards: { k: card(marks) } });
    const merged = mergeSaved(saved({ a: { v: true, t: 1 }, b: { v: true, t: 5 } }), saved({ b: { v: false, t: 2 }, c: { v: true, t: 3 } }));
    expect(merged.cards.k.marks).toEqual({ a: { v: true, t: 1 }, b: { v: true, t: 5 }, c: { v: true, t: 3 } });
  });

  it('counts on from the place you take over, and stops speaking as the one you left', async () => {
    const card = 'abcdefgh23456789abcdefgh';
    const room = await openRoom(card);
    const relayed: string[] = [];
    const events = { onPeer: () => {}, onStatus: () => {}, relay: (_r: string, _t: string, data: string) => relayed.push(data) };
    const hub = new Hub(card, 'oldplace', { oldplace: 9e15 }, events, 'ws://127.0.0.1:1');
    await hub.send({ name: 'N', marks: {} });
    expect((await unseal(room, relayed[0]))!.n).toBeGreaterThan(9e15 - 1);
    await hub.leave();
    await hub.send({ name: 'N', marks: {} });
    await hub.repost();
    expect(relayed).toHaveLength(1);
    hub.close();
  });
});

describe('host feed', () => {
  const feed: Feed = {
    at: 1,
    level: 2,
    map: 'Headman Manor',
    valuables: [],
    crew: [
      { name: 'Host', seen: ['ENEMY.DUCK'], dead: false },
      { name: 'Buddy', seen: ['ENEMY.ELSA'], dead: true },
    ],
  };

  it('counts everyone’s sightings in co-op but only your own death', () => {
    const coop = fromFeed(feed, 'Host', true);
    expect(coop.seen).toHaveLength(2);
    expect(coop.me?.dead).toBe(false);
    expect(fromFeed(feed, 'Buddy', false).seen).toEqual([{ key: 'ENEMY.ELSA' }]);
    expect(fromFeed(feed, null, false).seen).toEqual([]);
  });

  it('finds you by pick, game name or nickname', () => {
    expect(identify(feed, 'Buddy', 'Host', 'x')).toBe('Buddy');
    expect(identify(feed, undefined, undefined, 'buddy')).toBe('Buddy');
    expect(identify(feed, undefined, undefined, 'nobody')).toBeNull();
  });

  it('leaves team-wide goals to be claimed by hand in lockout', () => {
    const tech: Goal = { id: 'v', cat: 'valuable', title: 'Tech', nick: 'Comtek', items: ['Phone'], itemKind: 'valuable', singleLevel: true };
    const live = fromFeed({ ...feed, valuables: [{ name: 'Arctic Phone', inHaul: true }] }, 'Host', false);
    expect(applyAuto(live, [tech], {}, DEFAULT_WHO, {}, { mode: 'lockout' }).patch[key.item('v', 0)]).toBeUndefined();
    expect(applyAuto(live, [tech], {}, DEFAULT_WHO, {}, { mode: 'race' }).patch[key.item('v', 0)]).toBe(true);
  });
});
