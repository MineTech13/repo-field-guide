import { describe, expect, it } from 'vitest';
import data from '../src/data/bingo.json';
import { applyAuto, DEFAULT_WHO, valuableMatches } from '../src/bingo/auto';
import { CATEGORIES, decodeConfig, defaultConfig, encodeConfig, FREE, generateCard, goalPool, neededGoals, type Goal } from '../src/bingo/card';
import { completedLines, countOf, isDone, key, losable, lose, mergeMarks, owner, resetForNewLevel, setCount, toggleDone, toggleItem, write, type Marks } from '../src/bingo/progress';
import { connectPacket, parsePlayer, publishPacket, readPackets, readPublish } from '../src/bingo/sync';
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

  it('maps nicknames only to real monsters', () => {
    for (const id of Object.values(DEFAULT_WHO)) expect(MONSTERS.some((m) => m.id === id)).toBe(true);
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
    const c = cfg({ free: true, size: 3 as const });
    expect(generateCard(c)[4]).toBe(FREE);
    expect(neededGoals(c)).toBe(8);
  });

  it('re-rolls one square to something not already on the card', () => {
    const before = generateCard(cfg());
    const after = generateCard(cfg(), '', { 3: 1 });
    expect(after[3].id).not.toBe(before[3].id);
    expect(before.map((g) => g.id)).not.toContain(after[3].id);
    expect(after.filter((_, i) => i !== 3)).toEqual(before.filter((_, i) => i !== 3));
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
    expect(applyAuto(level({ layout } as never), [tech], {}, DEFAULT_WHO, {}, 'found').patch[key.item('v', 1)]).toBe(true);
  });

  it('never overrides what was unticked by hand or taken by a death', () => {
    const view: Marks = { [key.done('m')]: { v: false, t: 1 } };
    expect(applyAuto(level(), [monsterGoal], view, DEFAULT_WHO, {}).patch).toEqual({});
  });

  it('notices a death it watched happen, not one from before', () => {
    const dead = level({ me: { dead: true } } as never);
    expect(applyAuto(dead, [], {}, DEFAULT_WHO, {}).died).toBe(false);
    const alive = applyAuto(level(), [], {}, DEFAULT_WHO, {});
    expect(applyAuto(dead, [], {}, DEFAULT_WHO, alive.memory).died).toBe(true);
  });

  it('knows the game’s names for the doc’s valuables', () => {
    expect(valuableMatches('Popcorn Merch', 'Desert Popcorn stand')).toBe(true);
    expect(valuableMatches('Zero Gravity Crystal', 'Desert Zero Grav crystal')).toBe(true);
    expect(valuableMatches('Buttplug', 'Butt Plug')).toBe(true);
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
    expect(parsePlayer('a', 'not json')).toBeNull();
    expect(parsePlayer('a', '{"name":1}')).toBeNull();
    const p = parsePlayer('a', JSON.stringify({ name: 'x'.repeat(99), marks: { ok: { v: true, t: 1 }, bad: { v: { a: 1 }, t: 1 } } }));
    expect(p!.name).toHaveLength(24);
    expect(Object.keys(p!.marks)).toEqual(['ok']);
  });
});
