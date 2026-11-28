// Feature: ghost-narrator, Property 2: Validator purity
// Validates: Requirements R4.10, R11.4
import * as fc from 'fast-check';
import { deepFreeze } from '../intelligence/test-support';
import { validateNarration } from './narration-validator';
import { narrationFactsArb } from './test-support';

const SNIPPETS = [
  'The ghost may sense trouble',
  'Perhaps the orders room is restless',
  'It seems like memory is climbing',
  'About 45 requests were lost',
  'This will definitely crash',
  '**bold** markup',
  '<b>tag</b>',
  'Seven omens, twenty-three whispers',
  '',
  '   ',
];

const textArb: fc.Arbitrary<string> = fc.oneof(
  fc.array(fc.constantFrom(...SNIPPETS), { minLength: 0, maxLength: 5 }).map((p) => p.join('. ') + '.'),
  fc.string({ maxLength: 200 }),
);

describe('validateNarration purity', () => {
  it('returns deeply equal results and leaves deep-frozen inputs unchanged', () => {
    let accepted = 0;
    let rejected = 0;
    fc.assert(
      fc.property(
        narrationFactsArb,
        textArb,
        fc.integer({ min: 1, max: 700 }),
        (rawFacts, text, maxChars) => {
          const facts = deepFreeze(rawFacts);
          const snapshot = JSON.stringify(facts);
          const first = validateNarration(facts, text, maxChars);
          const second = validateNarration(facts, text, maxChars);
          expect(second).toEqual(first);
          expect(JSON.stringify(facts)).toBe(snapshot);
          expect(Object.isFrozen(facts)).toBe(true);
          if (first.accepted) accepted += 1;
          else rejected += 1;
        },
      ),
      { numRuns: 300 },
    );
    expect(rejected).toBeGreaterThan(0);
    expect(accepted + rejected).toBe(300);
  });

  it('accepts a plain hedged text at least once, so both outcomes are covered', () => {
    let sawAccepted = false;
    fc.assert(
      fc.property(narrationFactsArb, (rawFacts) => {
        const facts = deepFreeze(rawFacts);
        const result = validateNarration(facts, 'The ghost may sense something odd.', 600);
        expect(validateNarration(facts, 'The ghost may sense something odd.', 600)).toEqual(result);
        if (result.accepted) sawAccepted = true;
      }),
      { numRuns: 100 },
    );
    expect(sawAccepted).toBe(true);
  });
});
