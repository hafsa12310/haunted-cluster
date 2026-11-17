import path from 'node:path';
import {
  checkAnyWithoutComment,
  checkAudioFramework,
  checkChaosPath,
  checkClassComponent,
  checkColourLiteral,
  checkSecretsAndProviders,
  checkSharedSrcImport,
  checkTestSupportImport,
  checkToneImport,
  scanTree,
} from './check-structure.mjs';

// Fixtures are concatenated so this file never contains the forbidden literals itself.
const ANY = 'an' + 'y';
const HASH = '#';

describe('check-structure rules', () => {
  it('13.2 flags shared/src imports only', () => {
    expect(checkSharedSrcImport('a.ts', `import type { X } from '../shared/${'src'}/index';`)).toHaveLength(1);
    expect(checkSharedSrcImport('a.ts', "import type { X } from '@haunted-cluster/shared';")).toHaveLength(0);
  });

  it('13.4 flags any without a nearby // comment', () => {
    expect(checkAnyWithoutComment('a.ts', `const x: ${ANY} = 1;`)).toHaveLength(1);
    expect(checkAnyWithoutComment('a.ts', `const x = y as ${ANY};`)).toHaveLength(1);
    expect(checkAnyWithoutComment('a.ts', `const x: ${ANY}[] = [];`)).toHaveLength(1);
    expect(checkAnyWithoutComment('a.ts', `const x: ${ANY} = 1; // untyped lib`)).toHaveLength(0);
    expect(checkAnyWithoutComment('a.ts', `// justified\nconst x: ${ANY} = 1;`)).toHaveLength(0);
    expect(checkAnyWithoutComment('a.ts', 'const company = 1;')).toHaveLength(0);
  });

  it('13.5 flags React, JSX and hooks under audio/ only', () => {
    expect(checkAudioFramework('audio/a.ts', "import { useEffect } from 'react';")).toHaveLength(1);
    expect(checkAudioFramework('audio/a.ts', "import('react-dom')")).toHaveLength(1);
    expect(checkAudioFramework('audio/a.tsx', 'export const a = 1;')).toHaveLength(1);
    expect(checkAudioFramework('audio/a.ts', 'export const a = 1;')).toHaveLength(0);
    expect(checkAudioFramework('components/a.tsx', "import { useEffect } from 'react';")).toHaveLength(0);
  });

  it('6.16 allows tone only in audio/audio-engine.ts', () => {
    expect(checkToneImport('audio/mixer.ts', "import * as Tone from 'tone';")).toHaveLength(1);
    expect(checkToneImport('audio/mixer.ts', "const t = await import('tone');")).toHaveLength(1);
    expect(checkToneImport('audio/audio-engine.ts', "import * as Tone from 'tone';")).toHaveLength(0);
    expect(checkToneImport('audio/mixer.ts', "import { tonal } from './tonal';")).toHaveLength(0);
  });

  it('13.6 flags class components', () => {
    expect(checkClassComponent('a.tsx', 'class A extends React.Component {}')).toHaveLength(1);
    expect(checkClassComponent('a.tsx', 'class A extends Component {}')).toHaveLength(1);
    expect(checkClassComponent('a.tsx', 'class A extends PureComponent {}')).toHaveLength(1);
    expect(checkClassComponent('a.tsx', 'class A extends Base {}')).toHaveLength(0);
  });

  it('12.6 flags colour literals outside the tokens file', () => {
    const fixtures = [`c: '${HASH}fff'`, `c: '${HASH}ff00aa80'`, `c: '${HASH}abcd'`, 'c: rgb(1,2,3)', 'c: rgba(1,2,3,1)', 'c: hsl(1,2%,3%)'];
    for (const f of fixtures) expect(checkColourLiteral('components/a.tsx', f)).toHaveLength(1);
    expect(checkColourLiteral('design/tokens.ts', `c: '${HASH}fff'`)).toHaveLength(0);
    expect(checkColourLiteral('design/tokens.spec.ts', 'c: rgb(1,2,3)')).toHaveLength(0);
    expect(checkColourLiteral('components/a.tsx', "href: '#section'")).toHaveLength(0);
    expect(checkColourLiteral('components/a.tsx', 'color: tokens.blood')).toHaveLength(0);
  });

  it('13.7 flags provider names and credentials in non-test source', () => {
    for (const f of ['open' + 'ai', 'Anthro' + 'pic', 'API_' + 'KEY', 'api' + 'Key', 'Bear' + 'er abc']) {
      expect(checkSecretsAndProviders('lib/a.ts', `const s = '${f}';`)).toHaveLength(1);
    }
    expect(checkSecretsAndProviders('lib/a.spec.ts', `const s = '${'open' + 'ai'}';`)).toHaveLength(0);
    expect(checkSecretsAndProviders('lib/a.ts', 'const s = "hello";')).toHaveLength(0);
  });

  it('8.4 requires /api before /chaos/', () => {
    expect(checkChaosPath('a.ts', "fetch(`${ENGINE_URL}/chaos/payments/latency`)")).toHaveLength(1);
    expect(checkChaosPath('a.ts', "fetch('/chaos/x')")).toHaveLength(1);
    expect(checkChaosPath('a.ts', "fetch(`${ENGINE_URL}/api/chaos/payments/latency`)")).toHaveLength(0);
  });

  it('15.3 allows test-support imports from test files only', () => {
    const imp = "import { arbSnapshot } from './test-support';";
    expect(checkTestSupportImport('state/reducer.ts', imp)).toHaveLength(1);
    expect(checkTestSupportImport('components/a.tsx', "const m = await import('../state/test-support');")).toHaveLength(1);
    expect(checkTestSupportImport('state/reducer.spec.ts', imp)).toHaveLength(0);
    expect(checkTestSupportImport('state/test-support.ts', imp)).toHaveLength(0);
    expect(checkTestSupportImport('state/a.ts', "import { x } from './support';")).toHaveLength(0);
  });
  it('the real haunted-house tree has no violations', () => {
    expect(scanTree(path.resolve(__dirname, '..'))).toEqual([]);
  });
});
