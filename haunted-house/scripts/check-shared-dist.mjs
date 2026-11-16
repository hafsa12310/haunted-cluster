// Verifies that shared/ has been built: every declaration file the frontend imports must exist.
import { existsSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(path.dirname(process.argv[1]), '..');
const distDir = path.resolve(root, '..', 'shared', 'dist');
const required = ['index', 'events', 'service-health', 'incident', 'intelligence', 'chaos'];

for (const name of required) {
  const file = path.join(distDir, `${name}.d.ts`);
  if (!existsSync(file)) {
    console.error(`check-shared-dist: missing ${file} (run "npm run build:shared")`);
    process.exit(1);
  }
}
