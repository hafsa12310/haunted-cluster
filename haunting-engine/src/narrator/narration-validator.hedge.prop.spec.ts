// Feature: ghost-narrator, Property 6: Hedge word must share the sentence with the root service
// Validates: Requirements R4.2, R9.3
import * as fc from 'fast-check';
import { validateNarration } from './narration-validator';
import { narrationFactsArb } from './test-support';
import type { NarrationFacts } from './narrator.types';

const HEDGE_WORDS = ['suspect', 'may', 'might', 'possibly', 'seems', 'appears', 'perhaps'] as const;
const MAX_CHARS = 600;
const EXPECTED_REASON = 'root service named without a hedge word in the same sentence';

// Neutral vocabulary: no hedge words, numbers (digits or spelled out), service names,
// estimate words, certainty phrases or markup.
const FILLER_WORDS = [
  'ghost', 'cold', 'hall', 'whispers', 'door', 'creaks', 'shadow', 'stairs', 'lingers', 'slowly',
] as const;

const fillerSentenceArb: fc.Arbitrary<string> = fc
  .array(fc.constantFrom(...FILLER_WORDS), { minLength: 2, maxLength: 5 })
  .map((words) => `The ${words.join(' ')}`);

const hedgeArb = fc.constantFrom(...HEDGE_WORDS);
const terminatorArb = fc.constantFrom('.', '!', '?');

type RootedFacts = NarrationFacts & { rootService: string };

const rootedFactsArb: fc.Arbitrary<RootedFacts> = narrationFactsArb.filter(
  (f): f is RootedFacts =>
    (f.kind === 'opened' || f.kind === 'resolved') &&
    f.rootService !== undefined &&
    f.rootService !== '',
);

interface Scenario {
  facts: RootedFacts;
  hedge: (typeof HEDGE_WORDS)[number];
  others: string[];
  position: number;
  terminators: string[];
}

const scenarioArb: fc.Arbitrary<Scenario> = fc
  .record({
    facts: rootedFactsArb,
    hedge: hedgeArb,
    others: fc.array(fillerSentenceArb, { minLength: 1, maxLength: 2 }),
    terminators: fc.array(terminatorArb, { minLength: 3, maxLength: 3 }),
  })
  .chain((s) =>
    fc.integer({ min: 0, max: s.others.length }).map((position) => ({ ...s, position })),
  );

/** Joins sentences (without terminators) into one text using the given terminators. */
function join(sentences: readonly string[], terminators: readonly string[]): string {
  return sentences.map((s, i) => `${s}${terminators[i]}`).join(' ');
}

describe('validateNarration hedge word placement', () => {
  it('rejects a hedge word in another sentence and accepts it in the naming sentence', () => {
    fc.assert(
      fc.property(scenarioArb, ({ facts, hedge, others, position, terminators }) => {
        const root = facts.rootService;

        // Rejected: the naming sentence has no hedge word; one other sentence has it.
        const naming = `The ${root} door creaks`;
        const hedged = [...others];
        hedged[0] = `${hedged[0]} and the ghost ${hedge} linger`;
        const rejectedSentences = [...hedged];
        rejectedSentences.splice(position, 0, naming);
        const rejectedText = join(rejectedSentences, terminators);

        const rejected = validateNarration(facts, rejectedText, MAX_CHARS);
        expect(rejected.accepted).toBe(false);
        if (!rejected.accepted) expect(rejected.reason).toBe(EXPECTED_REASON);

        // Accepted: the hedge word moves into the naming sentence.
        const hedgedNaming = `The ${root} ${hedge} be creaking`;
        const acceptedSentences = [...others];
        acceptedSentences.splice(position, 0, hedgedNaming);
        const acceptedText = join(acceptedSentences, terminators);

        expect(acceptedText.length).toBeLessThanOrEqual(MAX_CHARS);
        expect(validateNarration(facts, acceptedText, MAX_CHARS)).toEqual({ accepted: true });
      }),
      { numRuns: 200 },
    );
  });
});
