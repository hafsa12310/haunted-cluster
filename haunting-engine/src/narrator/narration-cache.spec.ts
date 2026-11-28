import {
  CacheEntry,
  NarrationCache,
  lookupCache,
  touchEntry,
  withEntry,
} from './narration-cache';
import type { NarrationFacts } from './narrator.types';

const TTL = 600;
const facts = (t: number): NarrationFacts => ({ kind: 'forecast', service: 'payments', timeToLimitSeconds: t });
const entry = (t: number, storedAtMs = 0, text = 'x'): CacheEntry => ({ text, facts: facts(t), storedAtMs });
const keys = (c: NarrationCache): string[] => [...c.keys()];

describe('lookupCache', () => {
  const cache: NarrationCache = new Map([['k', entry(60, 1_000)]]);

  it('returns miss for an unknown key', () => {
    expect(lookupCache(cache, 'other', 2_000, TTL, facts(60))).toEqual({ kind: 'miss' });
  });

  it('returns hit with equal facts', () => {
    const r = lookupCache(cache, 'k', 2_000, TTL, facts(60));
    expect(r.kind).toBe('hit');
    expect(r.entry?.text).toBe('x');
  });

  it('returns stale-facts when facts differ', () => {
    expect(lookupCache(cache, 'k', 2_000, TTL, facts(65)).kind).toBe('stale-facts');
  });

  it('is still valid exactly at the TTL boundary and expired one ms later', () => {
    const edge = 1_000 + TTL * 1000;
    expect(lookupCache(cache, 'k', edge, TTL, facts(60)).kind).toBe('hit');
    const late = lookupCache(cache, 'k', edge + 1, TTL, facts(60));
    expect(late).toEqual({ kind: 'expired' });
  });

  it('reports expired even when facts differ', () => {
    expect(lookupCache(cache, 'k', 1_000 + TTL * 1000 + 1, TTL, facts(65)).kind).toBe('expired');
  });

  it('lets a forecast re-raise reach hit or stale-facts again after a replace', () => {
    const first = withEntry(new Map(), 'k', entry(60, 0), 10);
    expect(lookupCache(first, 'k', 1_000, TTL, facts(60)).kind).toBe('hit');
    expect(lookupCache(first, 'k', 1_000, TTL, facts(45)).kind).toBe('stale-facts');
    // Expired, then re-narrated with new facts and stored again.
    const later = TTL * 1000 + 5_000;
    expect(lookupCache(first, 'k', later, TTL, facts(45)).kind).toBe('expired');
    const second = withEntry(first, 'k', entry(45, later), 10);
    expect(lookupCache(second, 'k', later + 1_000, TTL, facts(45)).kind).toBe('hit');
    expect(lookupCache(second, 'k', later + 1_000, TTL, facts(60)).kind).toBe('stale-facts');
  });
});

describe('withEntry', () => {
  it('inserts at the most recently used position', () => {
    const c = withEntry(withEntry(new Map(), 'a', entry(1), 3), 'b', entry(2), 3);
    expect(keys(c)).toEqual(['a', 'b']);
  });

  it('replaces an existing key and moves it to the most recent position', () => {
    let c: NarrationCache = new Map();
    c = withEntry(c, 'a', entry(1, 0, 'old'), 3);
    c = withEntry(c, 'b', entry(2), 3);
    c = withEntry(c, 'a', entry(1, 5, 'new'), 3);
    expect(keys(c)).toEqual(['b', 'a']);
    expect(c.get('a')?.text).toBe('new');
    expect(c.get('a')?.storedAtMs).toBe(5);
  });

  it('evicts the least recently used entries above maxEntries', () => {
    let c: NarrationCache = new Map();
    for (const k of ['a', 'b', 'c']) c = withEntry(c, k, entry(1), 3);
    c = withEntry(c, 'd', entry(1), 3);
    expect(keys(c)).toEqual(['b', 'c', 'd']);
  });

  it('evicts by recency of use, not insertion, after touchEntry', () => {
    let c: NarrationCache = new Map();
    for (const k of ['a', 'b', 'c']) c = withEntry(c, k, entry(1), 3);
    c = touchEntry(c, 'a');
    c = withEntry(c, 'd', entry(1), 3);
    expect(keys(c)).toEqual(['c', 'a', 'd']);
  });

  it('does not grow when replacing at capacity', () => {
    let c: NarrationCache = new Map();
    for (const k of ['a', 'b']) c = withEntry(c, k, entry(1), 2);
    c = withEntry(c, 'a', entry(2), 2);
    expect(keys(c)).toEqual(['b', 'a']);
  });
});

describe('touchEntry', () => {
  it('moves the key to the most recent position and keeps storedAtMs', () => {
    let c: NarrationCache = new Map();
    c = withEntry(c, 'a', entry(1, 111), 3);
    c = withEntry(c, 'b', entry(2, 222), 3);
    const touched = touchEntry(c, 'a');
    expect(keys(touched)).toEqual(['b', 'a']);
    expect(touched.get('a')?.storedAtMs).toBe(111);
  });

  it('does not extend entry age', () => {
    const c = touchEntry(new Map([['a', entry(1, 0)]]), 'a');
    expect(lookupCache(c, 'a', TTL * 1000 + 1, TTL, facts(1)).kind).toBe('expired');
  });

  it('returns an equal map for an unknown key', () => {
    const c: NarrationCache = new Map([['a', entry(1)]]);
    expect(keys(touchEntry(c, 'zzz'))).toEqual(['a']);
  });
});

describe('immutability', () => {
  it('never mutates the input cache', () => {
    const original = new Map([
      ['a', entry(1, 1)],
      ['b', entry(2, 2)],
    ]);
    const snapshot = [...original.entries()];
    withEntry(original, 'c', entry(3), 2);
    withEntry(original, 'a', entry(9), 5);
    touchEntry(original, 'a');
    lookupCache(original, 'a', 10, TTL, facts(1));
    expect([...original.entries()]).toEqual(snapshot);
  });

  it('returns a new map instance', () => {
    const original: NarrationCache = new Map([['a', entry(1)]]);
    expect(touchEntry(original, 'a')).not.toBe(original);
    expect(withEntry(original, 'b', entry(2), 5)).not.toBe(original);
  });
});
