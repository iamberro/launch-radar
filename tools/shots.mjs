// Screenshot + smoke-test driver for Launch Radar (dev tooling, NOT part of the entry).
// Rebuilds out/ with main.ts, serves it, opens the dashboard in Chromium at 1280x800, records
// console errors and failed/external requests, and writes real JPEG renders into screenshots/.
// Run from the repository root: node tools/shots.mjs
import { chromium } from 'playwright';
import { readFileSync, existsSync, mkdirSync, statSync, rmSync } from 'node:fs';
import { spawn, spawnSync } from 'node:child_process';
import { createServer } from 'node:http';
import { fileURLToPath } from 'node:url';
import { dirname, join, extname } from 'node:path';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const OUT = join(ROOT, 'out');
const PORT = 8902;

// Rebuild out/ from a clean slate (main.ts copies in but never deletes stale files).
rmSync(OUT, { recursive: true, force: true });
const build = spawnSync('node', ['main.ts', '--input', '/home/hatch/workspace/makefun/kit/token-radar-01-kit/input/snapshot.json'], {
  cwd: ROOT,
  env: { ...process.env, MAKEFUN_OUTPUT_DIR: OUT },
  encoding: 'utf8',
});
if (build.status !== 0) {
  process.stderr.write(build.stdout + build.stderr);
  process.exit(1);
}
process.stdout.write(build.stdout);

const MIME = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.json': 'application/json', '.jpg': 'image/jpeg', '.png': 'image/png' };
const server = createServer((req, res) => {
  const path = decodeURIComponent(req.url.split('?')[0].split('#')[0]);
  const file = join(OUT, path === '/' ? 'dashboard/index.html' : path);
  if (!file.startsWith(OUT) || !existsSync(file) || !statSync(file).isFile()) {
    res.writeHead(404);
    res.end('not found');
    return;
  }
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream' });
  res.end(readFileSync(file));
});
await new Promise((resolve) => server.listen(PORT, resolve));

const shots = [
  { name: '1-board.jpg', url: '/dashboard/index.html', wait: 1200 },
  { name: '2-detail.jpg', url: '/dashboard/index.html#p=steakhouse-financial', wait: 1500 },
  { name: '3-filtered.jpg', url: '/dashboard/index.html#category=Risk%20Curators', wait: 1200 },
];

mkdirSync(join(ROOT, 'screenshots'), { recursive: true });

const browser = await chromium.launch();
let failures = 0;
for (const shot of shots) {
  const page = await browser.newPage({ viewport: { width: 1280, height: 800 } });
  const errors = [];
  const badRequests = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') errors.push(msg.text());
  });
  page.on('pageerror', (err) => errors.push(String(err)));
  page.on('request', (req) => {
    const url = req.url();
    if (!url.startsWith(`http://localhost:${PORT}`) && !url.startsWith('data:')) badRequests.push(url);
  });
  page.on('requestfailed', (req) => badRequests.push(`FAILED ${req.url()}`));
  await page.goto(`http://localhost:${PORT}${shot.url}`, { waitUntil: 'load' });
  await page.waitForTimeout(shot.wait);
  const out = join(ROOT, 'screenshots', shot.name);
  await page.screenshot({ path: out, type: 'jpeg', quality: 90 });
  const size = statSync(out).size;
  const state = await page.evaluate(() => {
    const d = window.RADAR;
    return d ? { rows: d.rows.length, rendered: document.querySelectorAll('tbody tr').length, dialog: !!document.querySelector('dialog[open]') } : null;
  });
  console.log(`${shot.name}: ${Math.round(size / 1024)}KB state=${JSON.stringify(state)} consoleErrors=${errors.length} badRequests=${badRequests.length}`);
  if (errors.length) console.log('  ERRORS:', errors.slice(0, 5));
  if (badRequests.length) console.log('  BAD REQ:', badRequests.slice(0, 5));
  if (size > 512 * 1024) { console.log('  OVER 512KiB cap!'); failures += 1; }
  if (size < 250 * 1024 || size > 400 * 1024) console.log(`  NOTE: outside the 300-350KB target (quality 90); adjust if far off`);
  if (errors.length || badRequests.length) failures += 1;
  await page.close();
}
await browser.close();
server.close();
console.log(failures === 0 ? 'ALL SHOTS OK' : `${failures} SHOT(S) WITH PROBLEMS`);
process.exit(failures === 0 ? 0 : 1);
