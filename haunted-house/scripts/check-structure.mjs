// Structural checks for haunted-house source (design.md, "Build order and structural checks").
// Each rule takes a repo-relative posix path and the file text, and returns violation messages.
// The scan skips scripts/ because the rule definitions necessarily contain the patterns they forbid.
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';

const SOURCE_EXT = /\.(?:ts|tsx|js|jsx|mjs|mts|cjs)$/;
const SKIP_DIRS = new Set(['node_modules', '.next', 'scripts', '.swc']);

const isTestFile = (rel) => /\.(?:spec|test)\.[a-z]+$/.test(rel) || /(?:^|\/)(?:test|__tests__)\//.test(rel);

function eachLine(text, fn) {
  const out = [];
  text.split('\n').forEach((line, i) => {
    const msg = fn(line, i, text);
    if (msg) out.push(`line ${i + 1}: ${msg}`);
  });
  return out;
}

/** 13.2: shared/ must be imported from dist, never from shared/src. */
export function checkSharedSrcImport(rel, text) {
  return eachLine(text, (line) => (/shared\/src/.test(line) ? 'import path contains shared/src' : null));
}

/** 13.4: an `any` type needs a // comment on the same or previous line. */
export function checkAnyWithoutComment(rel, text) {
  const lines = text.split('\n');
  return eachLine(text, (line, i) => {
    if (!/:\s*any\b|\bas\s+any\b|<any>|\bany\[\]/.test(line)) return null;
    if (line.includes('//') || (i > 0 && lines[i - 1].includes('//'))) return null;
    return '`any` without an adjacent // justification';
  });
}

/** 13.5: no React, JSX or hooks under audio/. */
export function checkAudioFramework(rel, text) {
  if (!rel.startsWith('audio/')) return [];
  const found = [];
  if (/\.(?:tsx|jsx)$/.test(rel)) found.push('JSX file under audio/');
  const reactImport = /(?:from\s*|import\s*\(\s*|require\s*\(\s*|import\s+)['"]react(?:-dom)?(?:\/[^'"]*)?['"]/;
  found.push(...eachLine(text, (line) => (reactImport.test(line) ? 'react import under audio/' : null)));
  return found;
}

/** 6.16: tone is imported only by audio/audio-engine.ts. */
export function checkToneImport(rel, text) {
  if (rel === 'audio/audio-engine.ts') return [];
  const toneImport = /(?:from\s*|import\s*\(\s*|require\s*\(\s*|import\s+)['"]tone(?:\/[^'"]*)?['"]/;
  return eachLine(text, (line) => (toneImport.test(line) ? 'tone imported outside audio/audio-engine.ts' : null));
}

/** 13.6: no class components. */
export function checkClassComponent(rel, text) {
  return eachLine(text, (line) =>
    /\bextends\s+(?:React\.)?(?:Pure)?Component\b/.test(line) ? 'class component' : null,
  );
}

/** 12.6: colour literals live in design/tokens.ts only. */
export function checkColourLiteral(rel, text) {
  if (rel === 'design/tokens.ts' || rel === 'design/tokens.spec.ts') return [];
  const colour = /(?:^|[^\w&])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})\b|\b(?:rgba?|hsla?)\(/;
  return eachLine(text, (line) => (colour.test(line) ? 'colour literal outside design/tokens.ts' : null));
}

/** 13.7: no LLM provider names or credentials in non-test source. */
export function checkSecretsAndProviders(rel, text) {
  if (isTestFile(rel)) return [];
  return eachLine(text, (line) =>
    /openai|anthropic|api_?key/i.test(line) || /Bearer /.test(line)
      ? 'LLM provider name, API key or Bearer literal in source'
      : null,
  );
}

/** 8.4: chaos calls go through the Engine's /api/chaos proxy only. */
export function checkChaosPath(rel, text) {
  return eachLine(text, (line) => (/(?<!\/api)\/chaos\//.test(line) ? '/chaos/ URL not preceded by /api' : null));
}

/** 15.3: test-support modules are imported by test files only. */
export function checkTestSupportImport(rel, text) {
  if (isTestFile(rel) || /(?:^|\/)test-support\.[a-z]+$/.test(rel)) return [];
  const specifier = /(?:from\s*|import\s*\(\s*|require\s*\(\s*|import\s+)['"][^'"]*test-support(?:\.[a-z]+)?['"]/;
  return eachLine(text, (line) => (specifier.test(line) ? 'test-support imported from non-test source' : null));
}
export const RULES = [
  checkSharedSrcImport,
  checkAnyWithoutComment,
  checkAudioFramework,
  checkToneImport,
  checkClassComponent,
  checkColourLiteral,
  checkSecretsAndProviders,
  checkChaosPath,
  checkTestSupportImport,
];

/** Runs every rule on one file; returns "<file>: <rule>: <message>" strings. */
export function checkFile(rel, text) {
  return RULES.flatMap((rule) => rule(rel, text).map((m) => `${rel}: ${rule.name}: ${m}`));
}

function* walk(dir, base) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* walk(path.join(dir, entry.name), rel);
    } else if (SOURCE_EXT.test(entry.name)) {
      yield rel;
    }
  }
}

/** Scans every source and test file under root; returns all violations. */
export function scanTree(root) {
  const violations = [];
  for (const rel of walk(root, '')) {
    violations.push(...checkFile(rel, readFileSync(path.join(root, rel), 'utf8')));
  }
  return violations;
}

if (path.basename(process.argv[1] ?? '') === 'check-structure.mjs') {
  const root = path.resolve(path.dirname(process.argv[1]), '..');
  const violations = scanTree(root);
  if (violations.length > 0) {
    console.error(`check-structure: ${violations.length} violation(s)\n${violations.join('\n')}`);
    process.exit(1);
  }
}
