import * as fc from 'fast-check';
import { deepFreeze } from '../intelligence/test-support';
import { buildNarrationFacts } from './narration-facts';
import { buildPrompt } from './prompt';
import {
  corruptedTriggerEventArb,
  narrationFactsArb,
  validTriggerEventArb,
} from './test-support';

const NUM_RUNS = 100;

describe('narration facts properties', () => {
  // Feature: ghost-narrator, Property 3: Facts and prompt determinism
  // **Validates: Requirements 3.8, 11.4**
  it('Property 3: buildNarrationFacts is deterministic and does not mutate its input', () => {
    fc.assert(
      fc.property(fc.oneof(validTriggerEventArb, corruptedTriggerEventArb), (event) => {
        const copy = structuredClone(event);
        const frozen = deepFreeze(structuredClone(event));
        const first = buildNarrationFacts(frozen); // throws if it mutates a frozen input
        const second = buildNarrationFacts(copy);
        expect(second).toEqual(first);
        expect(copy).toEqual(event);
        expect(frozen).toEqual(event);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: ghost-narrator, Property 3: Facts and prompt determinism
  // **Validates: Requirements 3.8, 11.4**
  it('Property 3: buildPrompt is deterministic and does not mutate its input', () => {
    fc.assert(
      fc.property(narrationFactsArb, (facts) => {
        const frozen = deepFreeze(structuredClone(facts));
        const first = buildPrompt(frozen);
        const second = buildPrompt(structuredClone(facts));
        expect(second).toEqual(first);
        expect(frozen).toEqual(facts);
      }),
      { numRuns: NUM_RUNS },
    );
  });

  // Feature: ghost-narrator, Property 4: Missing or non-finite required fields never reach the AI client
  // **Validates: Requirements 3.5, 11.4**
  it('Property 4 (pure half): a corrupted event yields null facts and is left unchanged', () => {
    fc.assert(
      fc.property(corruptedTriggerEventArb, (event) => {
        const before = structuredClone(event);
        const result = buildNarrationFacts(event);
        expect(result).toBeNull();
        expect(event).toEqual(before);
      }),
      { numRuns: NUM_RUNS },
    );
  });
});
