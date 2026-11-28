import type { NarrationFacts } from './narrator.types';

const UNIT_WORDS: readonly string[] = [
  'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten',
  'eleven', 'twelve', 'thirteen', 'fourteen', 'fifteen', 'sixteen',
  'seventeen', 'eighteen', 'nineteen', 'twenty',
];
const TENS_WORDS: readonly string[] = [
  'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety',
];

/** "two".."twenty" -> 2..20, "thirty".."ninety" -> 30..90 (step 10), lower case. "one" is excluded on purpose. */
export const NUMBER_WORDS: ReadonlyMap<string, number> = new Map<string, number>([
  ...UNIT_WORDS.map((word, i): [string, number] => [word, i + 2]),
  ...TENS_WORDS.map((word, i): [string, number] => [word, (i + 3) * 10]),
]);

/** Units allowed after a hyphen: "one" counts here only ("twenty-one"). */
const HYPHEN_UNITS: ReadonlyMap<string, number> = new Map<string, number>([
  ['one', 1],
  ...UNIT_WORDS.slice(0, 8).map((word, i): [string, number] => [word, i + 2]),
]);
const HYPHEN_TENS: ReadonlyMap<string, number> = new Map<string, number>([
  ['twenty', 20],
  ...TENS_WORDS.map((word, i): [string, number] => [word, (i + 3) * 10]),
]);

const NOT_LETTER_BEFORE = '(?<![A-Za-z])';
const NOT_LETTER_AFTER = '(?![A-Za-z])';
const DIGITS = '\\d{1,3}(?:,\\d{3})+(?:\\.\\d+)?|\\d+(?:\\.\\d+)?';
const PAIR = `(${[...HYPHEN_TENS.keys()].join('|')})-(${[...HYPHEN_UNITS.keys()].join('|')})`;
const WORD = `(${[...NUMBER_WORDS.keys()].join('|')})`;

function tokenPattern(): RegExp {
  return new RegExp(
    `${NOT_LETTER_BEFORE}${PAIR}${NOT_LETTER_AFTER}|${NOT_LETTER_BEFORE}${WORD}${NOT_LETTER_AFTER}|(${DIGITS})`,
    'gi',
  );
}

function valueOfMatch(match: RegExpMatchArray): number {
  const [, tens, units, word, digits] = match;
  if (tens !== undefined && units !== undefined) {
    return (HYPHEN_TENS.get(tens.toLowerCase()) ?? 0) + (HYPHEN_UNITS.get(units.toLowerCase()) ?? 0);
  }
  if (word !== undefined) return NUMBER_WORDS.get(word.toLowerCase()) ?? NaN;
  return Number((digits ?? '').replace(/,/g, ''));
}

/**
 * Every number found in `text`: digits, decimals, thousands-separator forms, number words
 * and hyphen-joined pairs ("forty-five" = 45). "one" and "a few" are never numbers.
 */
export function findNumbers(text: string): number[] {
  return [...text.matchAll(tokenPattern())].map(valueOfMatch).filter((n) => !Number.isNaN(n));
}

/** Numeric values a narration may state, taken from the facts (plus whole-percent and time-to-limit forms). */
export function allowedNumbers(facts: NarrationFacts): ReadonlySet<number> {
  const values = [
    facts.durationSeconds,
    facts.recurrenceCount,
    facts.similarPercent,
    facts.similarDurationSeconds,
    facts.timeToLimitSeconds,
  ];
  const allowed = new Set<number>();
  for (const value of values) {
    if (value === undefined || !Number.isFinite(value)) continue;
    allowed.add(value);
    allowed.add(Math.round(value));
  }
  return allowed;
}
