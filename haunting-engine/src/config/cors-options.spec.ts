import { buildCorsOptions } from './cors-options';

describe('buildCorsOptions', () => {
  it('returns the origin, methods and exposed Retry-After header', () => {
    expect(buildCorsOptions('http://localhost:3100')).toEqual({
      origin: 'http://localhost:3100',
      methods: ['GET', 'POST', 'OPTIONS'],
      exposedHeaders: ['Retry-After'],
    });
  });
});
