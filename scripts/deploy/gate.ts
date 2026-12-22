// The date and network gate: runs the whole test suite as the publish workflow
// does (TZ=UTC, CI=true), once on today's clock, once on each later day in
// GATE_DATES, and once with every outside host blocked. The tests gate the
// publish, so a test that fails on push day or without a live host would stop
// the first deploy.
//
// The clock is moved by gate/clock.mjs, loaded before any other code in every
// test process. Outside hosts are blocked by gate/net.mjs (fetch and sockets),
// and on a Mac also by sandbox-exec, which stops every outgoing connection
// except to this machine. Run it with scripts/deploy/run-gate.ts.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const GATE_DIR = resolve(dirname(fileURLToPath(import.meta.url)), 'gate');
export const CLOCK_SHIM = join(GATE_DIR, 'clock.mjs');
export const NET_SHIM = join(GATE_DIR, 'net.mjs');

/** Push day (26 December 2026, 4:00 pm Eastern), the middle of the season, and its end. */
export const GATE_DATES = ['2026-12-26T21:00:00Z', '2027-01-15T12:00:00Z', '2027-03-01T12:00:00Z'];

/** sandbox-exec rule: every outgoing connection fails except to this machine and local sockets. */
export const NO_NETWORK_PROFILE = [
  '(version 1)',
  '(allow default)',
  '(deny network-outbound)',
  '(allow network-outbound (remote ip "localhost:*"))',
  '(allow network-outbound (remote unix-socket))',
].join('\n');

export interface GateRun {
  name: string;
  /** The day the clock is moved to, or null for today. */
  now: string | null;
  /** Outside hosts blocked. */
  noNetwork: boolean;
}

export function gateRuns(dates: string[] = GATE_DATES): GateRun[] {
  for (const d of dates) {
    if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?Z$/.test(d) || !Number.isFinite(Date.parse(d))) throw new Error(`"${d}" is not a date and time. Write it as 2026-12-26T21:00:00Z.`);
  }
  return [
    { name: 'today', now: null, noNetwork: false },
    ...dates.map((d) => ({ name: d, now: d, noNetwork: false })),
    { name: 'no network', now: null, noNetwork: true },
  ];
}

/** NODE_OPTIONS text that loads one file first; a file: address keeps spaces in the path from splitting it. */
export function importFlag(file: string): string {
  return `--import ${pathToFileURL(file).href}`;
}

/** The environment of one run: the caller's, without gate settings it may carry, plus TZ, CI and the shims. */
export function childEnv(base: NodeJS.ProcessEnv, run: GateRun, netLog: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(base)) {
    if (k.startsWith('NILAS_') || k === 'NODE_OPTIONS') continue;
    env[k] = v;
  }
  env.TZ = 'UTC';
  env.CI = 'true';
  const imports: string[] = [];
  if (run.now) {
    env.NILAS_FAKE_NOW = run.now;
    imports.push(importFlag(CLOCK_SHIM));
  }
  if (run.noNetwork) {
    env.NILAS_NETLOG = netLog;
    imports.push(importFlag(NET_SHIM));
  }
  if (imports.length) env.NODE_OPTIONS = imports.join(' ');
  return env;
}

export interface Failure {
  file: string;
  name: string;
  message: string;
}

export interface Summary {
  files: number;
  failedFiles: number;
  passed: number;
  failed: number;
  skipped: number;
  todo: number;
  failures: Failure[];
}

interface VitestJson {
  numPassedTests?: number;
  numFailedTests?: number;
  numPendingTests?: number;
  numTodoTests?: number;
  testResults?: {
    name: string;
    status: string;
    message?: string;
    assertionResults?: { fullName: string; status: string; failureMessages?: string[] }[];
  }[];
}

const firstLine = (s: string | undefined) => (s ?? '').split('\n').find((l) => l.trim() !== '')?.trim().slice(0, 300) ?? '';

/** Counts and failures from Vitest's JSON report. A file that fails to load counts as a failure with no test name. */
export function summarize(json: VitestJson, root: string): Summary {
  const results = json.testResults ?? [];
  const failures: Failure[] = [];
  let failedFiles = 0;
  for (const r of results) {
    const file = relative(root, r.name) || r.name;
    const failedTests = (r.assertionResults ?? []).filter((a) => a.status === 'failed');
    if (r.status === 'failed') failedFiles += 1;
    for (const a of failedTests) failures.push({ file, name: a.fullName, message: firstLine(a.failureMessages?.[0]) });
    if (r.status === 'failed' && failedTests.length === 0) failures.push({ file, name: '(the file did not load)', message: firstLine(r.message) });
  }
  return {
    files: results.length,
    failedFiles,
    passed: json.numPassedTests ?? 0,
    failed: json.numFailedTests ?? 0,
    skipped: json.numPendingTests ?? 0,
    todo: json.numTodoTests ?? 0,
    failures,
  };
}

export interface OutsideCall {
  host: string;
  file: string | null;
  test: string | null;
}

/** Distinct (host, file, test) lines from the record gate/net.mjs writes. Lines that are not JSON are left out. */
export function outsideCalls(text: string, root: string): OutsideCall[] {
  const seen = new Map<string, OutsideCall>();
  for (const line of text.split('\n')) {
    if (!line.trim()) continue;
    let rec: { host?: unknown; file?: unknown; test?: unknown };
    try {
      rec = JSON.parse(line);
    } catch {
      continue;
    }
    if (typeof rec.host !== 'string') continue;
    const call: OutsideCall = {
      host: rec.host,
      file: typeof rec.file === 'string' ? relative(root, rec.file) || rec.file : null,
      test: typeof rec.test === 'string' ? rec.test : null,
    };
    seen.set(`${call.host}\u0000${call.file}\u0000${call.test}`, call);
  }
  return [...seen.values()];
}

export function runLine(run: GateRun, s: Summary, outside: OutsideCall[]): string {
  const where = run.now ? `clock at ${run.now}` : run.noNetwork ? 'outside hosts blocked' : 'today';
  const parts = [`${s.files} files`, `${s.passed} passed`, `${s.failed} failed`, `${s.skipped} skipped`];
  if (s.todo) parts.push(`${s.todo} todo`);
  if (run.noNetwork) parts.push(`${outside.length} attempts to reach an outside host`);
  return `${s.failures.length || outside.length ? 'FAIL' : 'pass'}  ${where}: ${parts.join(', ')}.`;
}

export interface GateOptions {
  root: string;
  dates: string[];
  /** Arguments passed on to vitest run, such as test files. */
  vitestArgs: string[];
  /** Use sandbox-exec too, where it exists. */
  sandbox: boolean;
  log: (line: string) => void;
}

export const SANDBOX_EXEC = '/usr/bin/sandbox-exec';

/** Runs every gate run in turn. Returns 0 when every run passed and no test tried to reach an outside host. */
export function runGate(o: GateOptions): number {
  const tmp = mkdtempSync(join(tmpdir(), 'nilas-gate-'));
  const profile = join(tmp, 'no-network.sb');
  writeFileSync(profile, NO_NETWORK_PROFILE);
  const useSandbox = o.sandbox && process.platform === 'darwin' && existsSync(SANDBOX_EXEC);
  // Vitest reports real paths (/private/var on a Mac), so file names are made relative to the real root.
  const realRoot = realpathSync(o.root);
  let bad = 0;
  try {
    for (const [i, run] of gateRuns(o.dates).entries()) {
      const report = join(tmp, `run-${i}.json`);
      const netLog = join(tmp, `net-${i}.jsonl`);
      writeFileSync(netLog, '');
      const vitest = ['npx', 'vitest', 'run', '--maxWorkers=2', '--reporter=dot', '--reporter=json', `--outputFile.json=${report}`, ...o.vitestArgs];
      const cmd = run.noNetwork && useSandbox ? [SANDBOX_EXEC, '-f', profile, ...vitest] : vitest;
      const started = Date.now();
      const res = spawnSync(cmd[0], cmd.slice(1), { cwd: o.root, env: childEnv(process.env, run, netLog), stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' });
      const secs = Math.round((Date.now() - started) / 1000);
      if (!existsSync(report)) {
        bad += 1;
        o.log(`FAIL  ${run.name}: Vitest wrote no report (exit ${res.status}). ${firstLine(res.stderr)}`);
        continue;
      }
      const s = summarize(JSON.parse(readFileSync(report, 'utf8')) as VitestJson, realRoot);
      const outside = outsideCalls(readFileSync(netLog, 'utf8'), realRoot);
      if (s.failures.length || outside.length || (res.status !== 0 && s.failed === 0)) bad += 1;
      o.log(`${runLine(run, s, outside)} (${secs} s${run.noNetwork ? (useSandbox ? ', sandbox-exec on' : ', sandbox-exec not used') : ''})`);
      for (const f of s.failures) o.log(`      failed: ${f.file} > ${f.name}: ${f.message}`);
      for (const c of outside) o.log(`      outside host: ${c.host} from ${c.file ?? 'an unknown file'} > ${c.test ?? 'outside a test'}`);
      if (res.status !== 0 && s.failed === 0 && s.failures.length === 0) o.log(`      Vitest exited ${res.status} with no failed test. ${firstLine(res.stderr)}`);
    }
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
  return bad === 0 ? 0 : 1;
}

export const GATE_USAGE = `Usage: npx vite-node scripts/deploy/run-gate.ts [-- [--dates D1,D2] [--no-sandbox] [vitest arguments]]`;

export function parseGateArgs(argv: string[]): { dates: string[]; sandbox: boolean; vitestArgs: string[] } {
  const args = argv[0] === '--' ? argv.slice(1) : argv;
  let dates = GATE_DATES;
  let sandbox = true;
  const vitestArgs: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === '--dates') {
      const v = args[++i];
      if (!v) throw new Error(`--dates needs a list of dates. ${GATE_USAGE}`);
      dates = v.split(',').map((d) => d.trim()).filter(Boolean);
    } else if (a === '--no-sandbox') sandbox = false;
    else vitestArgs.push(a);
  }
  gateRuns(dates);
  return { dates, sandbox, vitestArgs };
}
