import { spawnSync } from 'node:child_process';
import { readFileSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { parseYaml, type YamlValue } from '../../scripts/deploy/yaml';

const root = resolve(__dirname, '../..');
const script = resolve(root, 'scripts/deploy/rehearse.sh');

type Obj = { [key: string]: YamlValue };
const workflow = parseYaml(readFileSync(resolve(root, '.github/workflows/pages.yml'), 'utf8')) as Obj;
const buildSteps = ((workflow.jobs as Obj).build as Obj).steps as Obj[];
const workflowRuns = buildSteps.filter((s) => typeof s.run === 'string').map((s) => s.run as string);

const rehearse = (...args: string[]) =>
  spawnSync('bash', [script, ...args], { cwd: root, encoding: 'utf8', env: { ...process.env } });

const dryRun = rehearse('--branch', 'some-branch', '--dry-run');
const field = (name: string) =>
  dryRun.stdout
    .split('\n')
    .filter((l) => l.startsWith(`${name}: `))
    .map((l) => l.slice(name.length + 2));

describe('the fresh-clone rehearsal', () => {
  test('is executable, so it runs as scripts/deploy/rehearse.sh', () => {
    expect(statSync(script).mode & 0o111).not.toBe(0);
  });

  test('prints its plan and stops on --dry-run', () => {
    expect(dryRun.status, dryRun.stderr).toBe(0);
    expect(field('branch')).toEqual(['some-branch']);
    expect(field('source')).toHaveLength(1);
    expect(dryRun.stdout).not.toMatch(/^clone: /m);
  });

  test('runs the same commands as the build job of pages.yml, in the same order', () => {
    // The only difference allowed is a worker limit on the test run.
    const steps = field('step').map((s) => s.replace(/ --maxWorkers=\d+$/, ''));
    expect(steps).toEqual(workflowRuns);
    expect(steps.length).toBeGreaterThanOrEqual(5);
  });

  test('passes SITE_URL to the same steps as pages.yml', () => {
    const withSiteUrl = buildSteps.filter((s) => s.env && 'SITE_URL' in (s.env as Obj)).map((s) => s.run);
    expect(withSiteUrl.length).toBeGreaterThan(0);
    expect(field('site url step')).toEqual(withSiteUrl);
    expect(field('site url')).toEqual(['https://example.github.io/nilas']);
    const custom = rehearse('--branch', 'x', '--site-url', 'https://someone.github.io/lakes', '--dry-run');
    expect(custom.stdout).toMatch(/^site url: https:\/\/someone\.github\.io\/lakes$/m);
  });

  test('reads the Node version from pages.yml', () => {
    const setup = buildSteps.find((s) => String(s.uses).startsWith('actions/setup-node@'));
    expect(field('node in pages.yml')).toEqual([String((setup?.with as Obj)['node-version'])]);
  });

  test('runs every step in UTC as CI, so the Mac time zone cannot hide a failure', () => {
    const source = readFileSync(script, 'utf8');
    expect(source).toMatch(/env TZ=UTC CI=true /);
    expect(source).toMatch(/^set -euo pipefail$/m);
  });

  test('refuses an argument it does not know', () => {
    const run = rehearse('--push');
    expect(run.status).toBe(2);
    expect(run.stderr).toMatch(/unknown argument: --push/);
  });
});
