import { spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { answerFor, createPagesServer, normalizeBase, pagesType, parseServeArgs } from '../../scripts/deploy/pages-server';

const root = resolve(__dirname, '../..');

let dir = '';
let origin = '';
let close: () => Promise<void> = async () => {};
const logged: string[] = [];

beforeAll(async () => {
  dir = mkdtempSync(join(tmpdir(), 'nilas-serve-'));
  const files: Record<string, string> = {
    'index.html': '<!doctype html><title>home</title>',
    '404.html': '<!doctype html><title>not here</title>',
    'about.html': '<!doctype html><title>about</title>',
    'assets/app.js': 'export const x = 1;',
    'assets/app.css': 'body{}',
    'assets/font.woff2': 'w',
    'assets/frame-lake.json': '{}',
    'assets/worker.ts': 'export {}',
    'favicon.svg': '<svg/>',
    'social.png': 'p',
    'manifest.webmanifest': '{}',
    'docs/index.html': '<!doctype html><title>docs</title>',
  };
  for (const [p, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, p)), { recursive: true });
    writeFileSync(join(dir, p), text);
  }
  writeFileSync(join(tmpdir(), 'nilas-serve-outside.txt'), 'outside');
  const server = createPagesServer({ dir, base: '/nilas/', log: (l) => logged.push(l) });
  await new Promise<void>((ok) => server.listen(0, '127.0.0.1', ok));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  close = () => new Promise((ok) => server.close(() => ok()));
});

afterAll(async () => {
  await close();
  rmSync(dir, { recursive: true, force: true });
  rmSync(join(tmpdir(), 'nilas-serve-outside.txt'), { force: true });
});

async function get(path: string, method = 'GET') {
  const r = await fetch(origin + path, { method, redirect: 'manual' });
  return { status: r.status, type: r.headers.get('content-type'), location: r.headers.get('location'), cache: r.headers.get('cache-control'), body: await r.text() };
}

describe('Pages content types', () => {
  test.each([
    ['a.js', 'application/javascript; charset=utf-8'],
    ['a.mjs', 'application/javascript; charset=utf-8'],
    ['a.css', 'text/css; charset=utf-8'],
    ['a.html', 'text/html; charset=utf-8'],
    ['a.json', 'application/json; charset=utf-8'],
    ['a.woff2', 'font/woff2'],
    ['a.svg', 'image/svg+xml'],
    ['a.PNG', 'image/png'],
    ['a.webmanifest', 'application/manifest+json; charset=utf-8'],
    ['a.wasm', 'application/wasm'],
    ['a.ts', 'video/mp2t'],
    ['a.unknown', 'application/octet-stream'],
    ['noext', 'application/octet-stream'],
  ])('%s is sent as %s', (file, type) => {
    expect(pagesType(file)).toBe(type);
  });
});

describe('normalizeBase', () => {
  test.each([
    ['/nilas/', '/nilas/'],
    ['/nilas', '/nilas/'],
    ['nilas', '/nilas/'],
    ['/', '/'],
    ['', '/'],
    ['/a/b', '/a/b/'],
  ])('%s becomes %s', (input, out) => {
    expect(normalizeBase(input)).toBe(out);
  });
});

describe('answers over http, as Pages answers for a project site', () => {
  test('the site root serves index.html with status 200', async () => {
    const r = await get('/nilas/');
    expect(r.status).toBe(200);
    expect(r.type).toBe('text/html; charset=utf-8');
    expect(r.body).toContain('<title>home</title>');
    expect(r.cache).toBe('max-age=600');
  });

  test('the query string does not change the file: deep and share links load index.html', async () => {
    for (const q of ['?sample=1', '?lat=62.4574&lon=-114.3895', '?lat=1&lon=2#x']) {
      const r = await get('/nilas/' + q);
      expect(r.status, q).toBe(200);
      expect(r.body, q).toContain('<title>home</title>');
    }
  });

  test('the base without its slash redirects to the base, keeping the query', async () => {
    expect(await get('/nilas')).toMatchObject({ status: 301, location: '/nilas/' });
    expect(await get('/nilas?sample=1')).toMatchObject({ status: 301, location: '/nilas/?sample=1' });
  });

  test('a folder without a slash redirects; with a slash it serves its index.html', async () => {
    expect(await get('/nilas/docs')).toMatchObject({ status: 301, location: '/nilas/docs/' });
    const r = await get('/nilas/docs/');
    expect(r.status).toBe(200);
    expect(r.body).toContain('<title>docs</title>');
  });

  test('a path with no extension serves the .html file of that name', async () => {
    const r = await get('/nilas/about');
    expect(r.status).toBe(200);
    expect(r.body).toContain('<title>about</title>');
  });

  test('assets keep their content types', async () => {
    expect(await get('/nilas/assets/app.js')).toMatchObject({ status: 200, type: 'application/javascript; charset=utf-8' });
    expect(await get('/nilas/assets/app.css')).toMatchObject({ status: 200, type: 'text/css; charset=utf-8' });
    expect(await get('/nilas/assets/font.woff2')).toMatchObject({ status: 200, type: 'font/woff2' });
    expect(await get('/nilas/assets/frame-lake.json')).toMatchObject({ status: 200, type: 'application/json; charset=utf-8' });
    expect(await get('/nilas/manifest.webmanifest')).toMatchObject({ status: 200, type: 'application/manifest+json; charset=utf-8' });
  });

  test('a .ts file is sent as video/mp2t, the type that breaks a module script on Pages', async () => {
    expect(await get('/nilas/assets/worker.ts')).toMatchObject({ status: 200, type: 'video/mp2t' });
  });

  test('a missing path under the base answers 404 with the site 404.html', async () => {
    for (const p of ['/nilas/no/such/page', '/nilas/assets/missing.js', '/nilas/index.html/', '/nilas/src/main.ts']) {
      const r = await get(p);
      expect(r.status, p).toBe(404);
      expect(r.body, p).toContain('<title>not here</title>');
    }
  });

  test('a path outside the base answers a plain 404, as for the root of github.io', async () => {
    for (const p of ['/', '/assets/app.js', '/favicon.svg', '/nilasx/']) {
      const r = await get(p);
      expect(r.status, p).toBe(404);
      expect(r.body, p).not.toContain('<title>not here</title>');
    }
  });

  test('a path that climbs out of the folder never serves a file outside it', async () => {
    for (const p of ['/nilas/../nilas-serve-outside.txt', '/nilas/%2e%2e/nilas-serve-outside.txt', '/nilas/..%2fnilas-serve-outside.txt']) {
      const r = await get(p);
      expect(r.body, p).not.toContain('outside');
      expect([301, 404], p).toContain(r.status);
    }
  });

  test('a bad percent escape answers 400, and only GET and HEAD are served', async () => {
    expect((await get('/nilas/%E0%A4%A')).status).toBe(400);
    expect((await get('/nilas/', 'POST')).status).toBe(405);
    const head = await get('/nilas/assets/app.js', 'HEAD');
    expect(head).toMatchObject({ status: 200, type: 'application/javascript; charset=utf-8', body: '' });
  });

  test('each request is logged with status, method, address and type', () => {
    expect(logged).toContain('200 GET /nilas/assets/app.js [application/javascript; charset=utf-8]');
    expect(logged).toContain('301 GET /nilas -> /nilas/');
    expect(logged.some((l) => l.startsWith('404 GET /nilas/no/such/page'))).toBe(true);
  });
});

describe('answerFor without a 404.html', () => {
  test('a missing page is a plain 404', () => {
    const bare = mkdtempSync(join(tmpdir(), 'nilas-serve-bare-'));
    try {
      writeFileSync(join(bare, 'index.html'), 'x');
      expect(answerFor(bare, '/nilas/', 'GET', '/nilas/nope')).toEqual({ kind: 'missing', status: 404 });
      expect(answerFor(bare, '/', 'GET', '/')).toMatchObject({ kind: 'file', status: 200 });
    } finally {
      rmSync(bare, { recursive: true, force: true });
    }
  });
});

describe('a file that cannot be read', () => {
  // chmod 000 does not stop root from reading, so the case cannot be made there.
  const isRoot = typeof process.getuid === 'function' && process.getuid() === 0;
  test.skipIf(isRoot)('ends that one answer and the server keeps serving', async () => {
    const locked = join(dir, 'assets/locked.js');
    writeFileSync(locked, 'export {};');
    chmodSync(locked, 0o000);
    try {
      const outcome = await fetch(`${origin}/nilas/assets/locked.js`).then(
        (r) => r.text().then(() => 'body', () => 'cut'),
        () => 'cut',
      );
      expect(outcome).toBe('cut');
      expect((await get('/nilas/')).status).toBe(200);
    } finally {
      chmodSync(locked, 0o644);
      rmSync(locked);
    }
  });
});

describe('parseServeArgs --max-minutes', () => {
  test('accepts 0 to one day and refuses more, which would overflow setTimeout and stop at once', () => {
    expect(parseServeArgs(['--dir', dir, '--max-minutes', '0']).maxMinutes).toBe(0);
    expect(parseServeArgs(['--dir', dir, '--max-minutes', '1440']).maxMinutes).toBe(1440);
    for (const bad of ['1441', '40000', '65535', '-1', '1.5']) {
      expect(() => parseServeArgs(['--dir', dir, '--max-minutes', bad]), bad).toThrow('--max-minutes needs a whole number from 0 to 1440');
    }
    expect(1440 * 60_000).toBeLessThan(2 ** 31 - 1);
  });
});

describe('parseServeArgs', () => {
  test('reads every option and fills defaults', () => {
    expect(parseServeArgs(['--', '--dir', dir, '--base', 'x', '--port', '0', '--max-minutes', '5', '--host', '::1'])).toEqual({
      dir,
      base: '/x/',
      port: 0,
      host: '::1',
      maxMinutes: 5,
    });
    expect(parseServeArgs(['--dir', dir])).toMatchObject({ base: '/nilas/', port: 5272, host: '127.0.0.1', maxMinutes: 30 });
  });

  test('refuses unknown flags, missing values, bad numbers and a folder with no index.html', () => {
    expect(() => parseServeArgs(['--dir', dir, '--bogus', '1'])).toThrow('Unknown argument: --bogus.');
    expect(() => parseServeArgs(['--dir', dir, '--port'])).toThrow('--port needs a value.');
    expect(() => parseServeArgs(['--dir', dir, '--port', 'abc'])).toThrow('whole number');
    expect(() => parseServeArgs(['--dir', dir, '--port', '65536'])).toThrow('--port needs a whole number from 0 to 65535');
    expect(() => parseServeArgs(['--dir', join(dir, 'assets')])).toThrow('has no index.html');
  });

  test('the command line exits 2 with a sentence when the folder has no index.html', () => {
    const r = spawnSync(join(root, 'node_modules/.bin/vite-node'), ['scripts/deploy/serve.ts', '--', '--dir', join(dir, 'assets')], {
      cwd: root,
      encoding: 'utf8',
    });
    expect(r.status).toBe(2);
    expect(r.stderr).toContain('has no index.html. Build the site first.');
  });
});
