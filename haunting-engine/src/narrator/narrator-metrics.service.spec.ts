import { OUTCOMES, type NarrationOutcome } from './narrator.types';
import { NarratorMetricsService } from './narrator-metrics.service';

/** Parses `narrator_requests_total{outcome="x"} N` lines into a map. */
function series(text: string): Record<string, number> {
  const result: Record<string, number> = {};
  for (const line of text.split('\n')) {
    const m = /^narrator_requests_total\{outcome="([^"]+)"\} (\S+)$/.exec(line);
    if (m) result[m[1]] = Number(m[2]);
  }
  return result;
}

describe('NarratorMetricsService (Requirements 10.1, 10.2, 10.3)', () => {
  it('has all seven outcome series at 0 after construction', async () => {
    const service = new NarratorMetricsService();
    const s = series(await service.getMetrics());
    expect(OUTCOMES).toHaveLength(7);
    expect(Object.keys(s).sort()).toEqual([...OUTCOMES].sort());
    for (const outcome of OUTCOMES) expect(s[outcome]).toBe(0);
  });

  it.each(OUTCOMES.map((o) => [o] as [NarrationOutcome]))(
    'increment(%s) changes exactly that series by exactly 1',
    async (outcome) => {
      const service = new NarratorMetricsService();
      const before = series(await service.getMetrics());
      service.increment(outcome);
      const after = series(await service.getMetrics());
      for (const o of OUTCOMES) {
        expect(after[o]).toBe(before[o] + (o === outcome ? 1 : 0));
      }
    },
  );

  it('keeps registries private per instance', async () => {
    const a = new NarratorMetricsService();
    const b = new NarratorMetricsService();
    a.increment('ai');
    expect(series(await b.getMetrics()).ai).toBe(0);
  });
});
