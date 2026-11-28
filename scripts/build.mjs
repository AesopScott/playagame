import { copyFile, cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = join(root, 'dist');
const legacy = join(out, 'games', 'game-of-gnomes');
await mkdir(legacy, { recursive: true });
await cp(join(root, 'site'), out, { recursive: true });

const gnomeFiles = (await readdir(root, { withFileTypes: true }))
  .filter(item => item.isFile() && /\.(?:html|js|css)$/.test(item.name))
  .map(item => item.name).sort();
await Promise.all(gnomeFiles.map(name => copyFile(join(root, name), join(legacy, name))));

const gnomeHome = join(legacy, 'index.html');
const home = await readFile(gnomeHome, 'utf8');
await writeFile(gnomeHome, home.replace('<nav class="top-nav" aria-label="Primary">', '<nav class="top-nav" aria-label="Primary"><a class="nav-btn" href="../../">← All games</a>'));

const redirects = gnomeFiles.filter(name => name !== 'index.html').flatMap(name => {
  const target = '/games/game-of-gnomes/' + name.replace(/\.html$/, '');
  return name.endsWith('.html') ? ['/' + name + ' ' + target + ' 301', '/' + name.slice(0,-5) + ' ' + target + ' 301'] : ['/' + name + ' ' + target + ' 301'];
});
await writeFile(join(out, '_redirects'), redirects.join('\n') + '\n');
const version = (await readFile(join(root, 'VERSION'), 'utf8')).trim();
await writeFile(join(out, 'version.json'), JSON.stringify({version}) + '\n');
