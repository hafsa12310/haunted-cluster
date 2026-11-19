import { TOKEN_NAMES, tokens, type ThemeName } from './tokens';

function declarations(name: ThemeName, indent: string): string {
  return TOKEN_NAMES.map((key) => `${indent}--${key}: ${tokens[name][key]};`).join('\n');
}

/** Light theme on `:root`, dark theme under `prefers-color-scheme: dark` (11.4, 11.5). */
export function tokensToCss(): string {
  return [
    ':root {',
    declarations('light', '  '),
    '  color-scheme: light dark;',
    '}',
    '@media (prefers-color-scheme: dark) {',
    '  :root {',
    declarations('dark', '    '),
    '  }',
    '}',
  ].join('\n');
}
