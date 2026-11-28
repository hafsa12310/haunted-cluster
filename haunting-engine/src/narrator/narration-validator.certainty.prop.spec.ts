// Feature: ghost-narrator, Property 5: Certainty phrases are always rejected
// Validates: Requirements R4.5
import * as fc from 'fast-check';
import { validateNarration } from './narration-validator';
import { narrationFactsArb } from './test-support';

const CERTAINTY_PHRASES = [
  'is the cause',
  'is the culprit',
  'is definitely',
  'certainly',
  'caused by',
  'the root cause is',
  'without doubt',
] as const;

// Accepted for every facts value: one sentence, hedged, no numbers, no service name.
const BASELINE_WORDS = ['The', 'ghost', 'may', 'sense', 'something', 'odd'];
const MAX_CHARS = 600;

/** A phrase with each letter independently upper or lower cased. */
const casedPhraseArb: fc.Arbitrary<string> = fc
  .constantFrom(...CERTAINTY_PHRASES)
  .chain((phrase) =>
    fc
      .array(fc.boolean(), { minLength: phrase.length, maxLength: phrase.length })
      .map((flags) =>
        [...phrase].map((ch, i) => (flags[i] ? ch.toUpperCase() : ch.toLowerCase())).join(''),
      ),
  );

describe('validateNarration certainty phrases', () => {
  it('rejects any certainty phrase, in any casing, spliced into an accepted text', () => {
    fc.assert(
      fc.property(
        narrationFactsArb,
        casedPhraseArb,
        fc.integer({ min: 0, max: BASELINE_WORDS.length }),
        (facts, phrase, position) => {
          const baseline = `${BASELINE_WORDS.join(' ')}.`;
          // Guard: the baseline passes, so a rejection below comes from the phrase.
          expect(validateNarration(facts, baseline, MAX_CHARS)).toEqual({ accepted: true });

          const words = [...BASELINE_WORDS];
          words.splice(position, 0, phrase);
          const spliced = `${words.join(' ')}.`;

          const result = validateNarration(facts, spliced, MAX_CHARS);
          expect(result.accepted).toBe(false);
          if (!result.accepted) expect(result.reason).toBe('contains a certainty phrase');
        },
      ),
      { numRuns: 200 },
    );
  });
});
