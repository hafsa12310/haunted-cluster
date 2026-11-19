/**
 * Design_Tokens (12.2, 12.5, 12.6): the only file allowed to contain colour literals.
 * Each token is defined once, with a light and a dark value.
 */

export interface TokenValue {
  readonly light: string;
  readonly dark: string;
}

const t = (light: string, dark: string): TokenValue => ({ light, dark });

export const TOKEN_DEFINITIONS = {
  // Surfaces and text
  bg: t('#f4f0fa', '#0e0b14'),
  surface: t('#ffffff', '#1a1524'),
  text: t('#1d1530', '#ece6f5'),
  'text-muted': t('#4a3f63', '#b4a9c7'),
  border: t('#c9bfdc', '#3a2f4f'),

  // Focus
  focus: t('#0b5cad', '#5cc8ff'),
  'focus-inverse': t('#8fd6ff', '#8fd6ff'),

  // Room statuses
  'room-healthy-fg': t('#0f5a33', '#7ee0a0'),
  'room-healthy-bg': t('#dff5e8', '#132a1e'),
  'room-degraded-fg': t('#6b4200', '#ffd166'),
  'room-degraded-bg': t('#fff1cc', '#33280c'),
  'room-critical-fg': t('#9c1118', '#ff9a90'),
  'room-critical-bg': t('#fde0de', '#3a1215'),
  'room-down-fg': t('#e6dff0', '#d8cfe8'),
  'room-down-bg': t('#1b1426', '#050308'),
  'room-unknown-fg': t('#3b3a4a', '#cfd0dc'),
  'room-unknown-bg': t('#e4e2ea', '#2a2a36'),

  // Ghost
  'ghost-fg': t('#2a1a4d', '#e8dcff'),
  'ghost-bg': t('#ebe3fa', '#221a33'),

  // Anomaly signals
  'anomaly-latency': t('#5b3bb5', '#b69cff'),
  'anomaly-errors': t('#b3142b', '#ff7a8a'),
  'anomaly-memory': t('#8a4b00', '#ffb454'),

  // Audio_Layer cues
  'cue-ambient': t('#4b34a0', '#9d8cff'),
  'cue-whispers': t('#5b3bb5', '#b69cff'),
  'cue-screams': t('#b3142b', '#ff7a8a'),
  'cue-heartbeat': t('#a3123a', '#ff6b88'),
  'cue-silence': t('#3b3a4a', '#cfd0dc'),
  'cue-lost-contact': t('#8a4b00', '#ffb454'),

  // Decorative scene (no text on these)
  'scene-sky': t('#d9cdf0', '#150f22'),
  'scene-sky-low': t('#efe6fa', '#2a1b3d'),
  'scene-roof': t('#5a4a78', '#2b2140'),
  'scene-wall': t('#cbbfe0', '#3a2d52'),
  'scene-ground': t('#a899c4', '#0a0711'),
  'scene-fog': t('#ffffff', '#b4a9c7'),
} as const satisfies Record<string, TokenValue>;

export type TokenName = keyof typeof TOKEN_DEFINITIONS;

export type ThemeName = 'light' | 'dark';

export const TOKEN_NAMES = Object.keys(TOKEN_DEFINITIONS) as TokenName[];

function theme(name: ThemeName): Record<TokenName, string> {
  const out = {} as Record<TokenName, string>;
  for (const key of TOKEN_NAMES) out[key] = TOKEN_DEFINITIONS[key][name];
  return out;
}

export const tokens: { readonly light: Record<TokenName, string>; readonly dark: Record<TokenName, string> } = {
  light: theme('light'),
  dark: theme('dark'),
};
