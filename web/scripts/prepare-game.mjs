import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const webRoot = resolve(here, '..');
const archive = resolve(webRoot, 'game-source.tar.gz');
const publicDir = resolve(webRoot, 'public');
const gameDir = resolve(publicDir, 'game');

if (existsSync(archive)) {
  mkdirSync(publicDir, { recursive: true });
  execFileSync('tar', ['-xzf', archive, '-C', publicDir], { stdio: 'inherit' });
  console.log('Game assets extracted to web/public/game');
} else if (!existsSync(resolve(gameDir, 'index.html'))) {
  throw new Error('Game archive or extracted web/public/game/index.html is missing');
}
