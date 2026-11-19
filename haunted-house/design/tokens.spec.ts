import { contrastRatio } from './contrast';
import { TOKEN_DEFINITIONS, TOKEN_NAMES, tokens, type ThemeName, type TokenName } from './tokens';
import { tokensToCss } from './tokens-css';

const THEMES: ThemeName[] = ['light', 'dark'];
const STATUSES = ['healthy', 'degraded', 'critical', 'down', 'unknown'] as const;
type Status = (typeof STATUSES)[number];

const fg = (s: Status): TokenName => `room-${s}-fg`;
const bg = (s: Status): TokenName => `room-${s}-bg`;

/** Every text token paired with each background it is rendered on. */
const TEXT_PAIRS: Array<[TokenName, TokenName]> = [
  ['text', 'bg'],
  ['text', 'surface'],
  ['text-muted', 'bg'],
  ['text-muted', 'surface'],
  ['ghost-fg', 'ghost-bg'],
  ...STATUSES.map((s): [TokenName, TokenName] => [fg(s), bg(s)]),
];

const ratio = (theme: ThemeName, a: TokenName, b: TokenName): number =>
  contrastRatio(tokens[theme][a], tokens[theme][b]);

describe('design tokens', () => {
  // Validates: Requirements 11.6, 12.5
  describe.each(THEMES)('%s theme text contrast', (theme) => {
    it.each(TEXT_PAIRS)('%s on %s is at least 4.5', (a, b) => {
      expect(ratio(theme, a, b)).toBeGreaterThanOrEqual(4.5);
    });

    it.each(STATUSES)('room status %s text is at least 4.5', (s) => {
      expect(ratio(theme, fg(s), bg(s))).toBeGreaterThanOrEqual(4.5);
    });
  });

  // Validates: Requirements 11.7, 12.8
  describe.each(THEMES)('%s theme focus contrast', (theme) => {
    const nonDown: TokenName[] = [
      'bg',
      'surface',
      'ghost-bg',
      ...STATUSES.filter((s) => s !== 'down').map(bg),
    ];

    it.each(nonDown)('focus on %s is at least 3', (b) => {
      expect(ratio(theme, 'focus', b)).toBeGreaterThanOrEqual(3);
    });

    it('focus-inverse on room-down-bg is at least 3', () => {
      expect(ratio(theme, 'focus-inverse', 'room-down-bg')).toBeGreaterThanOrEqual(3);
    });
  });

  // Validates: Requirements 12.5
  describe('light and dark values', () => {
    it('defines both values as hex colours for every token', () => {
      expect(TOKEN_NAMES.length).toBeGreaterThan(0);
      for (const name of TOKEN_NAMES) {
        const def = TOKEN_DEFINITIONS[name];
        expect(def.light).toMatch(/^#[0-9a-f]{6}$/i);
        expect(def.dark).toMatch(/^#[0-9a-f]{6}$/i);
        expect(tokens.light[name]).toBe(def.light);
        expect(tokens.dark[name]).toBe(def.dark);
      }
    });
  });

  // Validates: Requirements 12.7
  describe('tokensToCss', () => {
    const css = tokensToCss();
    const marker = '@media (prefers-color-scheme: dark)';

    it('contains a :root block and a dark media block', () => {
      expect(css).toContain(':root {');
      expect(css).toContain(marker);
    });

    it('declares every token in each block', () => {
      const idx = css.indexOf(marker);
      const light = css.slice(0, idx);
      const dark = css.slice(idx);
      for (const name of TOKEN_NAMES) {
        expect(light).toContain(`--${name}: ${tokens.light[name]};`);
        expect(dark).toContain(`--${name}: ${tokens.dark[name]};`);
      }
    });
  });
});
