import { copyFile, cp, mkdir, readFile, readdir, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { join } from 'node:path';

const root = fileURLToPath(new URL('../', import.meta.url));
const out = join(root, 'dist');
const legacy = join(out, 'games', 'game-of-gnomes');
await mkdir(legacy, { recursive: true });
await cp(join(root, 'site'), out, { recursive: true });
await copyFile(join(root, 'node_modules', 'uqr', 'dist', 'index.mjs'), join(out, 'assets', 'uqr.mjs'));
await copyFile(join(root, 'node_modules', 'uqr', 'LICENSE'), join(out, 'assets', 'uqr.LICENSE.txt'));

const gnomeFiles = (await readdir(root, { withFileTypes: true }))
  .filter(item => item.isFile() && /\.(?:html|js|css)$/.test(item.name))
  .map(item => item.name).sort();
await Promise.all(gnomeFiles.map(name => copyFile(join(root, name), join(legacy, name))));

const gnomeHome = join(legacy, 'index.html');
const home = await readFile(gnomeHome, 'utf8');
await writeFile(gnomeHome, home
  .replace('<nav class="top-nav" aria-label="Primary">', '<nav class="top-nav" aria-label="Primary"><a class="nav-btn" href="../../">← All games</a>')
  .replace('</head>', '  <link rel="stylesheet" href="../../assets/invite.css">\n</head>')
  .replace('<div class="global-summary"', '<details open class="gnomes-invite" data-gnomes-invite><summary>Share Game of Gnomes</summary><div data-invite aria-live="polite">Preparing your invite…</div></details>\n      <div class="global-summary"')
  .replace('</body>', '  <script type="module" src="../../assets/gnomes-invite.mjs"></script>\n</body>'));

const redirects = gnomeFiles.filter(name => name !== 'index.html').flatMap(name => {
  const target = '/games/game-of-gnomes/' + name.replace(/\.html$/, '');
  return name.endsWith('.html') ? ['/' + name + ' ' + target + ' 301', '/' + name.slice(0,-5) + ' ' + target + ' 301'] : ['/' + name + ' ' + target + ' 301'];
});
await writeFile(join(out, '_redirects'), redirects.join('\n') + '\n');
const version = (await readFile(join(root, 'VERSION'), 'utf8')).trim();
const release = encodeURIComponent(version);
const roomPages = ['','room','games/lost-the-plot','games/admit-it','games/not-my-president','games/id-buy-that'];
await Promise.all(roomPages.map(async page => {
  const path = join(out,page,'index.html');
  const html = await readFile(path,'utf8');
  await writeFile(path,html.replace(/(assets\/(?:room\.(?:css|js)|(?:game-themes|rebuild)\.css|browser-session\.mjs))"/g,(_,asset) => `${asset}?v=${release}"`));
}));
const roomScript = join(out,'assets','room.js');
const script = await readFile(roomScript,'utf8');
await writeFile(roomScript,script.replace(/'(\.\/(?:browser-session|write-in)\.mjs)'/g,(_,asset) => `'${asset}?v=${release}'`));
await writeFile(join(out, 'version.json'), JSON.stringify({version}) + '\n');
