import { validateNarration } from './narration-validator';
import type { NarrationFacts } from './narrator.types';

const opened: NarrationFacts = {
  kind: 'opened',
  rootService: 'payments',
  kinds: ['latency'],
  affected: [{ service: 'payments', kinds: ['latency'] }],
};
const forecast: NarrationFacts = { kind: 'forecast', service: 'orders', timeToLimitSeconds: 45 };
const MAX = 400;

const ok = 'I suspect payments is the trouble. Orders feels it.';

describe('validateNarration', () => {
  it('accepts a hedged, grounded text', () => {
    expect(validateNarration(opened, ok, MAX)).toEqual({ accepted: true });
  });

  describe('sentence count', () => {
    it.each([
      ['0 sentences (empty)', ''],
      ['0 sentences (whitespace)', '   \n '],
      ['0 sentences (punctuation only)', '...'],
      ['4 sentences', 'It stirs. It wakes. It howls. It hungers.'],
    ])('rejects %s', (_name, text) => {
      expect(validateNarration(opened, text, MAX).accepted).toBe(false);
    });

    it.each([
      ['1 sentence', 'The house creaks'],
      ['3 sentences', 'It stirs! It wakes? It howls.'],
    ])('accepts %s', (_name, text) => {
      expect(validateNarration(opened, text, MAX).accepted).toBe(true);
    });

    it('does not split a decimal point', () => {
      const facts: NarrationFacts = { ...opened, durationSeconds: 4.5 };
      expect(validateNarration(facts, 'It lasted 4.5 seconds. Then silence. Then peace.', MAX).accepted).toBe(true);
    });
  });

  describe('length', () => {
    it('accepts exactly maxChars and rejects maxChars + 1', () => {
      const exact = 'a'.repeat(50);
      expect(validateNarration(opened, exact, 50).accepted).toBe(true);
      expect(validateNarration(opened, `${exact}a`, 50).accepted).toBe(false);
    });
  });

  describe('markup', () => {
    it.each([
      ['code fence', '```json\n{}\n```'],
      ['HTML tag', 'The <b>house</b> creaks.'],
      ['markdown link', 'See [the logs](http://x.test).'],
      ['bare link', 'Visit https://example.com now.'],
    ])('rejects %s', (_name, text) => {
      expect(validateNarration(opened, text, MAX).accepted).toBe(false);
    });

    it('allows a plain less-than sign', () => {
      expect(validateNarration(opened, 'Fewer than the usual ghosts.', MAX).accepted).toBe(true);
    });
  });

  describe('certainty phrases', () => {
    it.each([
      'Payments may fail, and it is definitely bad.',
      'It is CERTAINLY bad.',
      'Payments might be caused by load.',
      'Without Doubt the house groans.',
      'The root cause is gloom.',
    ])('rejects %s', (text) => {
      const result = validateNarration(opened, text, MAX);
      expect(result.accepted).toBe(false);
    });
  });

  describe('hedge word', () => {
    it('rejects a hedge word in a different sentence than the root service', () => {
      const result = validateNarration(opened, 'Payments is wailing. Perhaps the night is long.', MAX);
      expect(result.accepted).toBe(false);
    });

    it('accepts the hedge word in the naming sentence, any casing', () => {
      expect(validateNarration(opened, 'PAYMENTS MIGHT be wailing. The night is long.', MAX).accepted).toBe(true);
    });

    it('does not count a hedge word inside another word', () => {
      expect(validateNarration(opened, 'Payments mayhem unfolds.', MAX).accepted).toBe(false);
    });

    it('does not require a hedge when the root service is not named', () => {
      expect(validateNarration(opened, 'Something stirs below.', MAX).accepted).toBe(true);
    });

    it('applies to resolved too', () => {
      const facts: NarrationFacts = { ...opened, kind: 'resolved' };
      expect(validateNarration(facts, 'Payments is quiet now.', MAX).accepted).toBe(false);
      expect(validateNarration(facts, 'Payments appears quiet now.', MAX).accepted).toBe(true);
    });
  });

  describe('forecast estimate word', () => {
    it('rejects the time to limit without an estimate word', () => {
      expect(validateNarration(forecast, 'Orders runs out in 45 seconds.', MAX).accepted).toBe(false);
    });

    it.each(['estimate', 'estimated', 'about', 'around', 'roughly', 'approximately', '~'])(
      'accepts with %s',
      (word) => {
        const text = word === '~' ? 'Orders runs out in ~45 seconds.' : `Orders runs out in ${word} 45 seconds.`;
        expect(validateNarration(forecast, text, MAX)).toEqual({ accepted: true });
      },
    );

    it('does not demand an estimate word when the time is not stated', () => {
      expect(validateNarration(forecast, 'Orders is swelling.', MAX).accepted).toBe(true);
    });
  });

  describe('numbers', () => {
    it('rejects "three services" unless 3 is in the facts', () => {
      expect(validateNarration(opened, 'Three services groan.', MAX).accepted).toBe(false);
      expect(validateNarration({ ...opened, recurrenceCount: 3 }, 'Three services groan.', MAX).accepted).toBe(true);
    });

    it('accepts "forty-five" when 45 is in the facts, rejects otherwise', () => {
      const text = 'It lasted forty-five seconds.';
      expect(validateNarration({ ...opened, durationSeconds: 45 }, text, MAX).accepted).toBe(true);
      expect(validateNarration(opened, text, MAX).accepted).toBe(false);
    });

    it('rejects a digit not in the facts', () => {
      expect(validateNarration(opened, 'It lasted 99 seconds.', MAX).accepted).toBe(false);
    });
  });

  describe('result and purity', () => {
    it('never puts the text in the reason', () => {
      const secret = 'sk-secret-key <b>boom</b>';
      const result = validateNarration(opened, secret, MAX);
      expect(result.accepted).toBe(false);
      expect(result.reason).toBeDefined();
      expect(result.reason).not.toContain('sk-secret-key');
      expect(result.reason).not.toContain('boom');
    });

    it('does not mutate the facts', () => {
      const facts: NarrationFacts = JSON.parse(JSON.stringify(opened)) as NarrationFacts;
      const frozen = Object.freeze(facts);
      validateNarration(frozen, ok, MAX);
      expect(frozen).toEqual(opened);
    });
  });
});
