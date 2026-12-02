// Requirement R1.5: the browser bundle and the frontend source never contain the Narrator API key
// variable, a provider endpoint or a provider SDK. Usage: `node scripts/check-no-secrets.mjs [build]`.
// The forbidden strings are assembled from parts so this file never contains them literally.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const FORBIDDEN_LITERALS = [
  'NARRATOR_' + 'API_KEY',
  'api.open' + 'ai.com',
  'chat/' + 'completions',
];

// Provider SDK package names, matched only as a quoted specifier (import, require or package.json key).
const SDK_PACKAGES = [
  'open' + 'ai',
  '@anthropic-ai/' + 'sdk',
  '@anthropic-ai/' + 'bedrock-sdk',
  '@google/' + 'generative-ai',
  '@google/' + 'genai',
  '@ai-sdk/[\\w.-]+',
  '@mistralai/' + 'mistralai',
  'cohere-' + 'ai',
  'groq-' + 'sdk',
  '@langchain/[\\w.-]+',
  'lang' + 'chain',
];
const SDK_SPECIFIER = new RegExp(`['"\`](?:${SDK_PACKAGES.join('|')})(?:/[^'"\`\\s]*)?['"\`]`);

const SOURCE_FILE = /\.(?:ts|tsx|js|jsx|mjs|mts|cjs|json|css)$|(?:^|\/)(?:\.env[\w.]*|Dockerfile)$/;
const SOURCE_SKIP_DIRS = new Set(['node_modules', '.next', '.swc', 'scripts']);
const BUILD_SKIP_DIRS = new Set(['cache']);
const SKIP_FILES = new Set(['package-lock.json', 'tsconfig.tsbuildinfo', '.env.local']);

export const isSpecFile = (rel) => /\.(?:spec|test)\.[a-z]+$/.test(rel) || /(?:^|\/)(?:test|__tests__)\//.test(rel);

/** Returns a violation message for each forbidden item found in the text. */
export function findForbidden(text) {
  const found = FORBIDDEN_LITERALS.filter((literal) => text.includes(literal)).map((l) => `contains "${l}"`);
  const sdk = SDK_SPECIFIER.exec(text);
  if (sdk) found.push(`references provider SDK ${sdk[0]}`);
  return found;
}

function* walk(dir, base, skipDirs, include) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const rel = base ? `${base}/${entry.name}` : entry.name;
    if (entry.isDirectory()) {
      if (!skipDirs.has(entry.name)) yield* walk(path.join(dir, entry.name), rel, skipDirs, include);
    } else if (!SKIP_FILES.has(entry.name) && include(rel)) {
      yield rel;
    }
  }
}

function scan(root, skipDirs, include) {
  const violations = [];
  for (const rel of walk(root, '', skipDirs, include)) {
    const text = readFileSync(path.join(root, rel), 'utf8');
    for (const message of findForbidden(text)) violations.push(`${rel}: ${message}`);
  }
  return violations;
}

/** Scans non-spec source files under the frontend root. */
export function scanSource(root) {
  return scan(root, SOURCE_SKIP_DIRS, (rel) => SOURCE_FILE.test(rel) && !isSpecFile(rel));
}

/** Scans the Next.js build output (every file except the build cache). Throws if it does not exist. */
export function scanBuildOutput(root) {
  const dir = path.join(root, '.next');
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    throw new Error(`no build output at ${dir} (run "npm run build" first)`);
  }
  return scan(dir, BUILD_SKIP_DIRS, () => true);
}

if (path.basename(process.argv[1] ?? '') === 'check-no-secrets.mjs') {
  const root = path.resolve(path.dirname(process.argv[1]), '..');
  try {
    const violations = scanBuildOutput(root);
    if (violations.length > 0) {
      console.error(`check-no-secrets: ${violations.length} violation(s) in .next\n${violations.join('\n')}`);
      process.exit(1);
    }
    console.log('check-no-secrets: .next output is clean');
  } catch (error) {
    console.error(`check-no-secrets: ${error instanceof Error ? error.message : String(error)}`);
    process.exit(1);
  }
}
