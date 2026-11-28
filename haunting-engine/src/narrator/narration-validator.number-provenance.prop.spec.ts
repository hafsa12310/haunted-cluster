// Feature: ghost-narrator, Property 1: Number provenance
// Validates: Requirements R4.3, R4.7, R4.11, R11.4
import * as fc from 'fast-check';
import { validateNarration } from './narration-validator';
import { allowedNumbers, findNumbers } from './number-words';
import { narrationFactsArb } from './test-support';

const MAX_CHARS = 100_000;

const UNITS: Record<number, string> = {
  1: 'one', 2: 'two', 3: 'three', 4: 'four', 5: 'five', 6: 'six', 7: 'seven', 8: 'eight',
  9: 'nine', 10: 'ten', 11: 'eleven', 12: 'twelve', 13: 'thirteen', 14: 'fourteen',
  15: 'fifteen', 16: 'sixteen', 17: 'seventeen', 18: 'eighteen', 19: 'nineteen',
};
const TENS: Record<number, string> = {
  20: 'twenty', 30: 'thirty', 40: 'forty', 50: 'fifty', 60: 'sixty', 70: 'seventy', 80: 'eighty', 90: 'ninety',
};

/** Spelled-out or hyphen-joined form of 2..99, or undefined when none exists. */
function spell(n: number): string | undefined {
  if (!Number.isInteger(n) || n < 2 || n > 99) return undefined;
  if (n < 20) return UNITS[n];
  if (n % 10 === 0) return TENS[n];
  return `${TENS[n - (n % 10)]}-${UNITS[n % 10]}`;
}

/** Every textual form of an integer value that the validator should recognise. */
function formsOf(n: number): string[] {
  const forms = [String(n)];
  if (Number.isInteger(n) && n >= 1000) forms.push(n.toLocaleString('en-US'));
  const word = spell(n);
  if (word !== undefined) forms.push(word, word.toUpperCase(), word[0].toUpperCase() + word.slice(1));
  return forms;
}

const foreignArb: fc.Arbitrary<string> = fc.oneof(
  fc.integer({ min: 0, max: 100_000 }).chain((n) => fc.constantFrom(...formsOf(n))),
  fc.integer({ min: 2, max: 99 }).map((n) => spell(n) as string),
  fc.double({ min: 0, max: 1000, noNaN: true }).map((d) => d.toFixed(2)),
);

const FILLERS = ['the ghost may sense', 'a draft might carry', 'it seems like', 'perhaps there were'];

let accepted = 0;
let rejected = 0;
let withNumbers = 0;

/** A candidate text built from allowed forms and, sometimes, foreign forms. */
const caseArb = narrationFactsArb.chain((facts) => {
  const allowed = [...allowedNumbers(facts)];
  const allowedFormArb: fc.Arbitrary<string> =
    allowed.length > 0
      ? fc.constantFrom(...allowed).chain((n) => fc.constantFrom(...formsOf(n)))
      : foreignArb;
  const pieceArb = fc.oneof(
    { weight: 5, arbitrary: allowedFormArb },
    { weight: 1, arbitrary: foreignArb },
  );
  const sentenceArb = fc
    .tuple(
      fc.constantFrom(...FILLERS),
      fc.array(pieceArb, { minLength: 0, maxLength: 3 }),
      fc.boolean(),
    )
    // "about" keeps forecast limit mentions legal; a hedge word is in every filler.
    .map(([filler, pieces, estimate]) => `${estimate ? 'About' : 'Roughly'}, ${filler} ${pieces.join(' and ')} omens`);
  return fc
    .array(sentenceArb, { minLength: 1, maxLength: 3 })
    .map((sentences) => ({ facts, text: `${sentences.join('. ')}.` }));
});

describe('validateNarration number provenance', () => {
  it('every number found in an accepted text is in allowedNumbers(facts)', () => {
    fc.assert(
      fc.property(caseArb, ({ facts, text }) => {
        const result = validateNarration(facts, text, MAX_CHARS);
        if (!result.accepted) {
          rejected += 1;
          return;
        }
        accepted += 1;
        const found = findNumbers(text);
        if (found.length > 0) withNumbers += 1;
        const allowed = allowedNumbers(facts);
        for (const n of found) expect(allowed.has(n)).toBe(true);
      }),
      { numRuns: 300 },
    );
  });

  it('exercised both acceptance (with numbers) and rejection', () => {
    expect(accepted).toBeGreaterThanOrEqual(30);
    expect(withNumbers).toBeGreaterThanOrEqual(15);
    expect(rejected).toBeGreaterThanOrEqual(10);
  });
});
