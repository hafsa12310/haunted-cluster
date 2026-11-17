import fc from 'fast-check';
import type { ChaosAction, ServiceName } from '@haunted-cluster/shared';
import { classifyStatus, parseRetryAfter } from './chaos-client';
import { RATE_LIMIT_DEFAULT_WAIT_S, RETRY_AFTER_MAX_S } from './constants';

const headerArb = fc.option(
  fc.oneof(
    fc.string(),
    fc.integer({ min: -10, max: RETRY_AFTER_MAX_S + 100 }).map(String),
    fc.integer({ min: 0, max: 99999 }).map((n) => String(n).padStart(6, '0')),
    fc.integer({ min: 1, max: RETRY_AFTER_MAX_S }).map((n) => `${n}.5`),
    fc.integer({ min: 1, max: RETRY_AFTER_MAX_S }).map((n) => ` ${n} `),
    fc.constantFrom('', 'Wed, 21 Oct 2015 07:28:00 GMT', '1e2', '+5', '0x10', '٣'),
  ),
  { nil: null },
);

const expected = (header: string | null): number | null => {
  if (header === null || !/^\d+$/.test(header)) return null;
  const value = Number(header);
  return value >= 1 && value <= RETRY_AFTER_MAX_S ? value : null;
};

const service: ServiceName = 'payments';
const action: ChaosAction = 'latency';

describe('chaos-client Retry-After parsing', () => {
  // Feature: haunted-house, Property 30: Retry-After parsing
  // **Validates: Requirements 10.1, 10.2**
  it('parseRetryAfter returns an integer iff the header is digits in 1..3600, else null', () => {
    fc.assert(
      fc.property(headerArb, (header) => {
        expect(parseRetryAfter(header)).toBe(expected(header));
      }),
      { numRuns: 500 },
    );
  });

  // Feature: haunted-house, Property 30: Retry-After parsing
  // **Validates: Requirements 10.1, 10.2**
  it('every valid in-range integer string is returned as that integer', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: RETRY_AFTER_MAX_S }), (n) => {
        expect(parseRetryAfter(String(n))).toBe(n);
      }),
      { numRuns: 200 },
    );
  });

  // Feature: haunted-house, Property 30: Retry-After parsing
  // **Validates: Requirements 10.1, 10.2**
  it('a 429 uses the parsed wait with waitKnown true, or the default with waitKnown false', () => {
    fc.assert(
      fc.property(headerArb, (header) => {
        const parsed = expected(header);
        const outcome = classifyStatus(429, null, header, service, action);
        expect(outcome).toEqual(
          parsed === null
            ? { kind: 'rate-limited', waitSeconds: RATE_LIMIT_DEFAULT_WAIT_S, waitKnown: false }
            : { kind: 'rate-limited', waitSeconds: parsed, waitKnown: true },
        );
      }),
      { numRuns: 300 },
    );
  });
});
