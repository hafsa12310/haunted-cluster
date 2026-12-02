import { mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { findForbidden, scanBuildOutput, scanSource } from './check-no-secrets.mjs';

// Fixtures are concatenated so scanners never see the forbidden literals in a whole file by accident.
const KEY = 'NARRATOR_' + 'API_KEY';
const HOST = 'api.open' + 'ai.com';
const PATH = 'chat/' + 'completions';
const SDK = 'open' + 'ai';

describe('no secrets or provider code in the frontend (R1.5)', () => {
  it('source files under haunted-house/ contain no key variable, provider endpoint or SDK', () => {
    expect(scanSource(path.resolve(__dirname, '..'))).toEqual([]);
  });

  it('detects each forbidden literal and SDK specifier', () => {
    expect(findForbidden(`const k = process.env.${KEY};`)).toHaveLength(1);
    expect(findForbidden(`fetch("https://${HOST}/v1")`)).toHaveLength(1);
    expect(findForbidden(`const p = "/v1/${PATH}";`)).toHaveLength(1);
    expect(findForbidden(`import X from '${SDK}';`)).toHaveLength(1);
    expect(findForbidden(`import X from '@anthropic-ai/${'sdk'}';`)).toHaveLength(1);
  });

  it('does not flag unrelated text', () => {
    expect(findForbidden("import { x } from './narrator-message';")).toEqual([]);
    expect(findForbidden('const text = "an open question";')).toEqual([]);
  });

  it('reports a clear error when the build output is missing', () => {
    const empty = mkdtempSync(path.join(os.tmpdir(), 'no-next-'));
    try {
      expect(() => scanBuildOutput(empty)).toThrow(/no build output/);
    } finally {
      rmSync(empty, { recursive: true, force: true });
    }
  });
});
