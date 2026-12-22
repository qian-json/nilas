// The date and network gate: the clock shim, the network block, and the runner
// that runs the suite on later days and with outside hosts blocked.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import {
  CLOCK_SHIM,
  GATE_DATES,
  NET_SHIM,
  childEnv,
  gateRuns,
  importFlag,
  outsideCalls,
  parseGateArgs,
  runGate,
  runLine,
  summarize,
} from '../../scripts/deploy/gate';

const root = resolve(__dirname, '../..');
const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true });
});
function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), 'nilas-gate-test-'));
  dirs.push(d);
  return d;
}

/** Runs a short Node script with only the given settings (none of this process's gate settings). */
function node(code: string, env: Record<string, string>): { out: string; err: string; status: number | null } {
  const base: NodeJS.ProcessEnv = { PATH: process.env.PATH, HOME: process.env.HOME, ...env };
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', code], { env: base, encoding: 'utf8', timeout: 20_000 });
  return { out: r.stdout, err: r.stderr, status: r.status };
}

describe('clock shim', () => {
  const probe = `console.log(JSON.stringify({
    iso: new Date().toISOString(), now: Date.now(), text: Date(), epoch: new Date(0).toISOString(),
    inst: new Date() instanceof Date, utc: Date.UTC(2027, 0, 1), parse: Date.parse('2027-01-01T00:00:00Z'),
    parts: new Date(2027, 2, 1).toISOString(), year: new Date().getFullYear() }))`;

  test('moves new Date(), Date() and Date.now() to the given day and leaves dates built from a value alone', () => {
    const r = node(probe, { NODE_OPTIONS: importFlag(CLOCK_SHIM), NILAS_FAKE_NOW: '2027-01-15T12:00:00Z', TZ: 'UTC' });
    expect(r.err).toBe('');
    const p = JSON.parse(r.out);
    expect(p.iso.slice(0, 16)).toBe('2027-01-15T12:00');
    expect(Math.abs(p.now - Date.parse('2027-01-15T12:00:00Z'))).toBeLessThan(60_000);
    expect(p.text).toContain('Jan 15 2027');
    expect(p.epoch).toBe('1970-01-01T00:00:00.000Z');
    expect(p.inst).toBe(true);
    expect(p.utc).toBe(Date.parse('2027-01-01T00:00:00Z'));
    expect(p.parse).toBe(p.utc);
    expect(p.parts).toBe('2027-03-01T00:00:00.000Z');
  });

  test('changes nothing without a readable NILAS_FAKE_NOW', () => {
    for (const env of [{}, { NILAS_FAKE_NOW: 'push day' }] as Record<string, string>[]) {
      const r = node(probe, { NODE_OPTIONS: importFlag(CLOCK_SHIM), TZ: 'UTC', ...env });
      const p = JSON.parse(r.out);
      expect(Math.abs(p.now - Date.now())).toBeLessThan(60_000);
    }
  });
});

describe('network block', () => {
  test('fetch and sockets to outside hosts fail at once and are recorded; this machine still answers', () => {
    const log = join(tempDir(), 'net.jsonl');
    writeFileSync(log, '');
    const code = `
      import http from 'node:http'; import https from 'node:https'; import net from 'node:net';
      const out = {};
      const server = http.createServer((q, s) => s.end('ok')).listen(0, '127.0.0.1');
      await new Promise((r) => server.once('listening', r));
      out.local = await (await fetch('http://127.0.0.1:' + server.address().port + '/')).text();
      const t0 = Date.now();
      try { await fetch('https://nilas-gate-test.invalid/v1/forecast'); out.fetch = 'reached'; }
      catch (e) { out.fetch = e.name + ' ' + e.cause?.code; }
      out.https = await new Promise((r) => { const q = https.get('https://nilas-gate-test.invalid/x', () => r('reached')); q.on('error', (e) => r(e.code)); });
      out.socket = await new Promise((r) => { const s = net.connect({ host: '192.0.2.1', port: 80 }); s.on('connect', () => r('reached')); s.on('error', (e) => r(e.code)); });
      out.ms = Date.now() - t0;
      server.close();
      console.log(JSON.stringify(out));`;
    const r = node(code, { NODE_OPTIONS: importFlag(NET_SHIM), NILAS_NETLOG: log });
    expect(r.err).toBe('');
    const p = JSON.parse(r.out);
    expect(p.local).toBe('ok');
    expect(p.fetch).toBe('TypeError ENOTFOUND');
    expect(p.https).toBe('ENOTFOUND');
    expect(p.socket).toBe('ENOTFOUND');
    expect(p.ms).toBeLessThan(2_000);
    const hosts = readFileSync(log, 'utf8').trim().split('\n').map((l) => JSON.parse(l).host);
    expect(hosts).toEqual(['nilas-gate-test.invalid', 'nilas-gate-test.invalid', '192.0.2.1']);
  });
});

describe('gate runs', () => {
  test('today, push day, January, March, and no network', () => {
    expect(GATE_DATES).toEqual(['2026-12-26T21:00:00Z', '2027-01-15T12:00:00Z', '2027-03-01T12:00:00Z']);
    expect(gateRuns().map((r) => [r.name, r.now, r.noNetwork])).toEqual([
      ['today', null, false],
      ['2026-12-26T21:00:00Z', '2026-12-26T21:00:00Z', false],
      ['2027-01-15T12:00:00Z', '2027-01-15T12:00:00Z', false],
      ['2027-03-01T12:00:00Z', '2027-03-01T12:00:00Z', false],
      ['no network', null, true],
    ]);
    expect(() => gateRuns(['26 Dec'])).toThrow('is not a date and time');
  });

  test('each run gets TZ=UTC, CI=true and only its own shims; gate settings from outside are dropped', () => {
    const base = { PATH: '/bin', NODE_OPTIONS: '--import /x.mjs', NILAS_FAKE_NOW: '2030-01-01T00:00:00Z', NILAS_NETLOG: '/old', TZ: 'America/Chicago' };
    const [today, push, , , noNet] = gateRuns();
    expect(childEnv(base, today, '/n.jsonl')).toEqual({ PATH: '/bin', TZ: 'UTC', CI: 'true' });
    expect(childEnv(base, push, '/n.jsonl')).toEqual({ PATH: '/bin', TZ: 'UTC', CI: 'true', NILAS_FAKE_NOW: '2026-12-26T21:00:00Z', NODE_OPTIONS: importFlag(CLOCK_SHIM) });
    expect(childEnv(base, noNet, '/n.jsonl')).toEqual({ PATH: '/bin', TZ: 'UTC', CI: 'true', NILAS_NETLOG: '/n.jsonl', NODE_OPTIONS: importFlag(NET_SHIM) });
  });

  test('the import flag is a file: address, so a folder name with a space does not split it', () => {
    expect(importFlag('/Users/a/Application Support/x/clock.mjs')).toBe('--import file:///Users/a/Application%20Support/x/clock.mjs');
  });

  test('parses --dates, --no-sandbox and passes the rest to vitest', () => {
    expect(parseGateArgs([])).toEqual({ dates: GATE_DATES, sandbox: true, vitestArgs: [] });
    expect(parseGateArgs(['--', '--dates', '2027-09-15T12:00:00Z, 2027-12-01T12:00:00Z', '--no-sandbox', 'tests/deploy'])).toEqual({
      dates: ['2027-09-15T12:00:00Z', '2027-12-01T12:00:00Z'],
      sandbox: false,
      vitestArgs: ['tests/deploy'],
    });
    expect(() => parseGateArgs(['--dates'])).toThrow('--dates needs a list of dates');
    expect(() => parseGateArgs(['--dates', 'soon'])).toThrow('is not a date and time');
  });
});

describe('reports', () => {
  test('counts tests and names each failure, including a file that did not load', () => {
    const s = summarize(
      {
        numPassedTests: 5,
        numFailedTests: 1,
        numPendingTests: 2,
        numTodoTests: 1,
        testResults: [
          { name: '/r/tests/a.test.ts', status: 'passed', assertionResults: [{ fullName: 'a works', status: 'passed' }] },
          { name: '/r/tests/b.test.ts', status: 'failed', assertionResults: [{ fullName: 'b counts days', status: 'failed', failureMessages: ['\nAssertionError: expected 116 to be 112\n  at x'] }] },
          { name: '/r/tests/c.test.ts', status: 'failed', message: 'Error: Cannot find module x', assertionResults: [] },
        ],
      },
      '/r',
    );
    expect(s).toEqual({
      files: 3,
      failedFiles: 2,
      passed: 5,
      failed: 1,
      skipped: 2,
      todo: 1,
      failures: [
        { file: 'tests/b.test.ts', name: 'b counts days', message: 'AssertionError: expected 116 to be 112' },
        { file: 'tests/c.test.ts', name: '(the file did not load)', message: 'Error: Cannot find module x' },
      ],
    });
  });

  test('outside calls are listed once per host, file and test; other lines are left out', () => {
    const text = [
      JSON.stringify({ host: 'api.open-meteo.com', file: '/r/tests/w.test.ts', test: 'loads' }),
      JSON.stringify({ host: 'api.open-meteo.com', file: '/r/tests/w.test.ts', test: 'loads' }),
      'not json',
      JSON.stringify({ host: 'photon.komoot.io', file: null, test: null }),
      JSON.stringify({ file: '/r/x' }),
    ].join('\n');
    expect(outsideCalls(text, '/r')).toEqual([
      { host: 'api.open-meteo.com', file: 'tests/w.test.ts', test: 'loads' },
      { host: 'photon.komoot.io', file: null, test: null },
    ]);
  });

  test('one line per run', () => {
    const [, push, , , noNet] = gateRuns();
    const s = { files: 91, failedFiles: 0, passed: 1395, failed: 0, skipped: 12, todo: 1, failures: [] };
    expect(runLine(push, s, [])).toBe('pass  clock at 2026-12-26T21:00:00Z: 91 files, 1395 passed, 0 failed, 12 skipped, 1 todo.');
    expect(runLine(noNet, s, [{ host: 'h', file: null, test: null }])).toBe(
      'FAIL  outside hosts blocked: 91 files, 1395 passed, 0 failed, 12 skipped, 1 todo, 1 attempts to reach an outside host.',
    );
  });
});

describe('the runner on a small suite', () => {
  test('passes a suite that holds on every day and fails one that reads the year or calls a live host', () => {
    const dir = tempDir();
    symlinkSync(join(root, 'node_modules'), join(dir, 'node_modules'), 'dir');
    writeFileSync(join(dir, 'package.json'), '{"type":"module","private":true}\n');
    mkdirSync(join(dir, 'tests'));
    writeFileSync(
      join(dir, 'tests', 'season.test.ts'),
      `import { test, expect } from 'vitest';
       test('the season starts on 1 September', () => { expect(new Date(Date.UTC(2026, 8, 1)).toISOString()).toBe('2026-09-01T00:00:00.000Z'); });
       test('the clock is in UTC', () => { expect(new Date().getTimezoneOffset()).toBe(0); });\n`,
    );
    const lines: string[] = [];
    const ok = runGate({ root: dir, dates: ['2027-01-15T12:00:00Z'], vitestArgs: [], sandbox: true, log: (l) => lines.push(l) });
    expect(lines.map((l) => l.replace(/ \(.*\)$/, ''))).toEqual([
      'pass  today: 1 files, 2 passed, 0 failed, 0 skipped.',
      'pass  clock at 2027-01-15T12:00:00Z: 1 files, 2 passed, 0 failed, 0 skipped.',
      'pass  outside hosts blocked: 1 files, 2 passed, 0 failed, 0 skipped, 0 attempts to reach an outside host.',
    ]);
    expect(ok).toBe(0);

    writeFileSync(
      join(dir, 'tests', 'bombs.test.ts'),
      `import { test, expect } from 'vitest';
       test('written in 2026', () => { expect(new Date().getUTCFullYear()).toBe(2026); });
       test('asks a live host', async () => { const r = await fetch('https://nilas-gate-test.invalid/'); expect(r.ok).toBe(true); });\n`,
    );
    lines.length = 0;
    const bad = runGate({ root: dir, dates: ['2027-01-15T12:00:00Z'], vitestArgs: ['tests/bombs.test.ts'], sandbox: true, log: (l) => lines.push(l) });
    expect(bad).toBe(1);
    const text = lines.join('\n');
    expect(text).toContain('FAIL  clock at 2027-01-15T12:00:00Z: 1 files, 0 passed, 2 failed');
    expect(text).toContain('failed: tests/bombs.test.ts > written in 2026: AssertionError: expected 2027 to be 2026');
    expect(text).toContain('FAIL  outside hosts blocked: 1 files, 1 passed, 1 failed, 0 skipped, 1 attempts to reach an outside host.');
    expect(text).toContain('outside host: nilas-gate-test.invalid from tests/bombs.test.ts > asks a live host');
  }, 120_000);
});
