// Removes the Next.js build output so every build starts clean.
import { rmSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(process.argv[1]), '..');
rmSync(path.join(root, '.next'), { recursive: true, force: true });
