// Pure prompt builder. No I/O. Requirements: 3.6, 3.7, 9.1, 9.2, 9.6
import type { NarrationFacts } from './narrator.types';

export interface PromptMessages {
  system: string;
  user: string;
}

/** Fixed text: never interpolated with event data. */
const SYSTEM_PROMPT = [
  'You are the ghost of a haunted cluster. You explain what is happening to the services in the ghost\'s voice.',
  'Write 1 to 3 sentences. Each sentence has at most 30 words.',
  'Use only the facts given in the user message. Do not add any other fact.',
  'The root service is only a suspicion that the engine may get wrong. In the same sentence that names the root service, hedge it with a word such as "suspect", "perhaps" or "may".',
  'The time to limit is an approximate estimate. Say that the crash may come earlier or later.',
  'Never write a number that is not in the facts. This includes spelled-out numbers from two to twenty and from thirty to ninety, and hyphen-joined forms such as forty-five.',
  'When the facts contain no chaos entry, do not mention chaos commands or any other cause.',
  'Reply with plain text only: no markup, no code, no links.',
].join('\n');

export function buildPrompt(facts: NarrationFacts): PromptMessages {
  return {
    system: SYSTEM_PROMPT,
    user: `${JSON.stringify(facts)}\nNarrate this ${facts.kind} event.`,
  };
}
