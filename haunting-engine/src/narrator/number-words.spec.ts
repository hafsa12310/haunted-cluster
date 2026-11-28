import { NUMBER_WORDS, allowedNumbers, findNumbers } from './number-words';
import type { NarrationFacts } from './narrator.types';

describe('NUMBER_WORDS', () => {
  it('maps two..twenty and thirty..ninety, but not one', () => {
    expect(NUMBER_WORDS.get('two')).toBe(2);
    expect(NUMBER_WORDS.get('twenty')).toBe(20);
    expect(NUMBER_WORDS.get('thirty')).toBe(30);
    expect(NUMBER_WORDS.get('ninety')).toBe(90);
    expect(NUMBER_WORDS.has('one')).toBe(false);
    expect(NUMBER_WORDS.size).toBe(26);
  });
});

describe('findNumbers', () => {
  it('finds digit, decimal and thousands-separator numbers', () => {
    expect(findNumbers('42 then 3.5 then 1,234 and 1,234,567.25')).toEqual([42, 3.5, 1234, 1234567.25]);
  });

  it('finds number words case-insensitively', () => {
    expect(findNumbers('Seven ghosts, TWELVE rooms, ninety doors')).toEqual([7, 12, 90]);
  });

  it('treats hyphenated pairs as one number', () => {
    expect(findNumbers('twenty-one')).toEqual([21]);
    expect(findNumbers('Forty-Five seconds')).toEqual([45]);
    expect(findNumbers('ninety-nine')).toEqual([99]);
  });

  it('never treats "one" or "a few" as numbers', () => {
    expect(findNumbers('one ghost, a few rooms')).toEqual([]);
  });

  it('ignores number words inside longer words', () => {
    expect(findNumbers('often tenant seventeenth stone sixty-ish')).toEqual([60]);
    expect(findNumbers('often tenant')).toEqual([]);
  });
});

describe('allowedNumbers', () => {
  it('includes every numeric fact and whole-number forms', () => {
    const facts: NarrationFacts = {
      kind: 'opened',
      durationSeconds: 90,
      recurrenceCount: 3,
      similarPercent: 87,
      similarDurationSeconds: 120,
      timeToLimitSeconds: 44.6,
    };
    const allowed = allowedNumbers(facts);
    for (const n of [90, 3, 87, 120, 44.6, 45]) expect(allowed.has(n)).toBe(true);
    expect(allowed.has(5)).toBe(false);
  });

  it('is empty when no numeric facts exist', () => {
    expect(allowedNumbers({ kind: 'opened' }).size).toBe(0);
  });
});
