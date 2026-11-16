import fc from 'fast-check';
import { parseEngineUrl } from './engine-url.mjs';

// Feature: haunted-house, Property 32: Engine URL parsing
// **Validates: Requirements 1.2, 14.9**
describe('parseEngineUrl properties', () => {
  const validUrl = fc.webUrl({ validSchemes: ['http', 'https'] });
  const slashes = fc.integer({ min: 0, max: 4 }).map((n) => '/'.repeat(n));

  it('accepts absolute http/https URLs, strips trailing slashes, and is idempotent', () => {
    fc.assert(
      fc.property(validUrl, slashes, (url, extra) => {
        const result = parseEngineUrl(url + extra);
        expect(result).not.toMatch(/\/$/);
        expect(parseEngineUrl(result)).toBe(result);
      }),
      { numRuns: 100 },
    );
  });

  it('rejects empty, relative, non-http(s) and garbage input with an error naming the variable', () => {
    const invalid = fc.oneof(
      fc.constantFrom('', ' ', '\n\t'),
      fc.webUrl({ validSchemes: ['ftp', 'ws', 'file'] }),
      fc.webPath().map((p) => `/${p}`),
      fc
        .string()
        .filter((s) => !/^\s*https?:\/\//i.test(s)),
    );
    fc.assert(
      fc.property(invalid, (raw) => {
        expect(() => parseEngineUrl(raw)).toThrow(/NEXT_PUBLIC_ENGINE_URL/);
      }),
      { numRuns: 100 },
    );
  });
});
