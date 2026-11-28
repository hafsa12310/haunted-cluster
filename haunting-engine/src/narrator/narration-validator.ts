// Pure honesty check for a candidate narration. No I/O, no mutation.
// Requirements: 4.1-4.7, 9.3
import { allowedNumbers, findNumbers } from './number-words';
import type { NarrationFacts, ValidationResult } from './narrator.types';

const MAX_SENTENCES = 3;

const CERTAINTY_PHRASES: readonly string[] = [
  'is the cause',
  'is the culprit',
  'is definitely',
  'certainly',
  'caused by',
  'the root cause is',
  'without doubt',
];

const HEDGE_WORDS = /\b(?:suspect|may|might|possibly|seems|appears|perhaps)\b/i;
const ESTIMATE_WORDS = /\b(?:estimate|estimated|about|around|roughly|approximately)\b|~/i;

const MARKUP_PATTERNS: readonly RegExp[] = [
  /```/, // code fence
  /<\/?[A-Za-z][^>]*>/, // HTML tag
  /\[[^\]]*\]\([^)]*\)/, // markdown link
  /\bhttps?:\/\//i, // bare link
  /\bwww\./i,
];

const reject = (reason: string): ValidationResult => ({ accepted: false, reason });

/** Sentences end at . ! ? followed by whitespace or end of text, so "45.5" stays whole. */
function splitSentences(text: string): string[] {
  return text
    .split(/[.!?]+(?=\s|$)/)
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function hasMarkup(text: string): boolean {
  return MARKUP_PATTERNS.some((pattern) => pattern.test(text));
}

function namesRootWithoutHedge(rootService: string, sentences: readonly string[]): boolean {
  const needle = rootService.toLowerCase();
  return sentences.some((s) => s.toLowerCase().includes(needle) && !HEDGE_WORDS.test(s));
}

export function validateNarration(
  facts: NarrationFacts,
  text: string,
  maxChars: number,
): ValidationResult {
  if (text.trim() === '') return reject('empty text');
  if (hasMarkup(text)) return reject('contains markup');

  const sentences = splitSentences(text);
  if (sentences.length < 1 || sentences.length > MAX_SENTENCES) {
    return reject(`sentence count must be 1 to ${MAX_SENTENCES}`);
  }
  if (text.length > maxChars) return reject(`text longer than ${maxChars} characters`);

  const lower = text.toLowerCase();
  if (CERTAINTY_PHRASES.some((phrase) => lower.includes(phrase))) {
    return reject('contains a certainty phrase');
  }

  if (
    (facts.kind === 'opened' || facts.kind === 'resolved') &&
    facts.rootService !== undefined &&
    facts.rootService !== '' &&
    namesRootWithoutHedge(facts.rootService, sentences)
  ) {
    return reject('root service named without a hedge word in the same sentence');
  }

  const numbers = findNumbers(text);

  if (facts.kind === 'forecast' && facts.timeToLimitSeconds !== undefined) {
    const limit = facts.timeToLimitSeconds;
    const mentionsLimit = numbers.some((n) => n === limit || n === Math.round(limit));
    if (mentionsLimit && !ESTIMATE_WORDS.test(text)) {
      return reject('time to limit stated without an estimate word');
    }
  }

  const allowed = allowedNumbers(facts);
  if (numbers.some((n) => !allowed.has(n))) return reject('contains a number not in the facts');

  return { accepted: true };
}
