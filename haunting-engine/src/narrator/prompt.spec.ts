import { buildPrompt } from './prompt';
import type { NarrationFacts } from './narrator.types';

const opened: NarrationFacts = {
  kind: 'opened',
  rootService: 'payments',
  kinds: ['latency'],
  affected: [{ service: 'orders', kinds: ['errors'] }],
};
const forecast: NarrationFacts = { kind: 'forecast', service: 'orders', timeToLimitSeconds: 45 };
const withChaos: NarrationFacts = {
  kind: 'resolved',
  rootService: 'gateway',
  kinds: ['errors'],
  durationSeconds: 90,
  chaos: [{ service: 'gateway', action: 'error' }],
};

describe('buildPrompt', () => {
  const { system } = buildPrompt(opened);

  it.each([
    ['sentence count', /1 to 3 sentences/],
    ['word limit', /at most 30 words/],
    ['ghost voice', /ghost's voice/],
    ['only given facts', /only the facts given/i],
    ['root service suspicion', /root service is only a suspicion that the engine may get wrong/],
    ['hedge in same sentence', /same sentence that names the root service/],
    ['time to limit approximate', /time to limit is an approximate estimate/],
    ['earlier or later', /earlier or later/],
    ['no foreign numbers', /Never write a number that is not in the facts/],
    ['spelled-out ranges', /two to twenty and from thirty to ninety/],
    ['hyphen forms', /forty-five/],
    ['no chaos without fact', /no chaos entry, do not mention chaos commands or any other cause/],
  ])('system contains clause: %s', (_name, pattern) => {
    expect(system).toMatch(pattern);
  });

  it('system is identical across different facts', () => {
    for (const facts of [opened, forecast, withChaos]) {
      expect(buildPrompt(facts).system).toBe(system);
    }
  });

  it('system never contains event data', () => {
    expect(system).not.toContain('payments');
    expect(system).not.toContain('orders');
  });

  it('user is the serialized facts plus one kind reminder line', () => {
    for (const facts of [opened, forecast, withChaos]) {
      const lines = buildPrompt(facts).user.split('\n');
      expect(lines).toHaveLength(2);
      expect(lines[0]).toBe(JSON.stringify(facts));
      expect(lines[1]).toContain(facts.kind);
    }
  });
});
