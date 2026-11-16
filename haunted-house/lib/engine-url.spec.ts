import { parseEngineUrl } from './engine-url.mjs';

describe('parseEngineUrl', () => {
  it.each([
    ['http://localhost:4000', 'http://localhost:4000'],
    ['https://engine.example.com', 'https://engine.example.com'],
    ['http://localhost:4000/', 'http://localhost:4000'],
    ['https://engine.example.com///', 'https://engine.example.com'],
  ])('accepts %s', (raw, expected) => {
    expect(parseEngineUrl(raw)).toBe(expected);
  });

  it.each([
    ['empty', ''],
    ['whitespace', '   '],
    ['undefined', undefined],
    ['relative', '/api'],
    ['host only', 'localhost:4000'],
    ['ftp', 'ftp://example.com'],
    ['garbage', 'not a url'],
    ['no host', 'http://'],
  ])('rejects %s with an error naming the variable', (_label, raw) => {
    expect(() => parseEngineUrl(raw)).toThrow(/NEXT_PUBLIC_ENGINE_URL/);
  });

  it('is idempotent', () => {
    const once = parseEngineUrl('https://engine.example.com//');
    expect(parseEngineUrl(once)).toBe(once);
  });
});
