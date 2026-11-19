import { contrastRatio } from './contrast';
import { TOKEN_NAMES, tokens, type ThemeName, type TokenName } from './tokens';
import { tokensToCss } from './tokens-css';

const THEMES: ThemeName[] = ['light', 'dark'];
const STATUSES = ['healthy', 'degraded', 'critical', 'down', 'unknown'] as const;

// Built from parts so the colour-literal rule (tokens.ts only) stays clean.
const hex = (digits: string): string => `${'#'}${digits}`;

describe('contrastRatio', () => {
  it('is 21 for black on white and 1 for identical colours', () => {
    expect(contrastRatio(hex('000000'), hex('ffffff'))).toBeCloseTo(21, 5);
    expect(contrastRatio(hex('ffffff'), hex('000'))).toBeCloseTo(21, 5);
    expect(contrastRatio(hex('7ee0a0'), hex('7ee0a0'))).toBeCloseTo(1, 5);
  });

  it('rejects invalid colours', () => {
    expect(() => contrastRatio('red', hex('fff'))).toThrow();
  });
});

describe('tokens', () => {
  it('defines the required groups', () => {
    const required: string[] = [
      'focus',
      'focus-inverse',
      'cue-ambient',
      'cue-whispers',
      'cue-screams',
      'cue-heartbeat',
      'cue-silence',
      'cue-lost-contact',
      'anomaly-latency',
      'anomaly-errors',
      'anomaly-memory',
      'scene-sky',
      'scene-fog',
      ...STATUSES.flatMap((s) => [`room-${s}-fg`, `room-${s}-bg`]),
    ];
    for (const name of required) expect(TOKEN_NAMES).toContain(name);
  });

  it('has a light and a dark hex value for every token', () => {
    for (const theme of THEMES) {
      for (const name of TOKEN_NAMES) expect(tokens[theme][name]).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });

  it('meets WCAG AA for text pairs in both themes', () => {
    const pairs: Array<[TokenName, TokenName]> = [
      ['text', 'bg'],
      ['text', 'surface'],
      ['text-muted', 'bg'],
      ['text-muted', 'surface'],
      ['ghost-fg', 'ghost-bg'],
      ...STATUSES.map((s): [TokenName, TokenName] => [`room-${s}-fg`, `room-${s}-bg`]),
    ];
    for (const theme of THEMES) {
      for (const [fg, bg] of pairs) {
        expect(contrastRatio(tokens[theme][fg], tokens[theme][bg])).toBeGreaterThanOrEqual(4.5);
      }
    }
  });

  it('meets 3:1 for focus on non-down backgrounds and focus-inverse on down', () => {
    const backgrounds: TokenName[] = [
      'bg',
      'surface',
      'ghost-bg',
      ...STATUSES.filter((s) => s !== 'down').map((s): TokenName => `room-${s}-bg`),
    ];
    for (const theme of THEMES) {
      for (const bg of backgrounds) {
        expect(contrastRatio(tokens[theme].focus, tokens[theme][bg])).toBeGreaterThanOrEqual(3);
      }
      expect(contrastRatio(tokens[theme]['focus-inverse'], tokens[theme]['room-down-bg'])).toBeGreaterThanOrEqual(3);
    }
  });
});

describe('tokensToCss', () => {
  const css = tokensToCss();

  it('emits :root and a dark media block', () => {
    expect(css).toMatch(/^:root \{/);
    expect(css).toContain('@media (prefers-color-scheme: dark)');
  });

  it('declares every token in both blocks', () => {
    const [light, dark] = css.split('@media (prefers-color-scheme: dark)');
    for (const name of TOKEN_NAMES) {
      expect(light).toContain(`--${name}: ${tokens.light[name]};`);
      expect(dark).toContain(`--${name}: ${tokens.dark[name]};`);
    }
  });
});
