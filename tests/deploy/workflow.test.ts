import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, test } from 'vitest';
import { parseYaml, type YamlValue } from '../../scripts/deploy/yaml';

const root = resolve(__dirname, '../..');
const source = readFileSync(resolve(root, '.github/workflows/pages.yml'), 'utf8');

type Obj = { [key: string]: YamlValue };
interface Step {
  name?: string;
  uses?: string;
  run?: string;
  id?: string;
  with?: Obj;
  env?: Obj;
}

const doc = parseYaml(source) as Obj;
const jobs = doc.jobs as Obj;
const build = jobs.build as Obj;
const deploy = jobs.deploy as Obj;
const buildSteps = build.steps as unknown as Step[];
const deploySteps = deploy.steps as unknown as Step[];
const allSteps = [...buildSteps, ...deploySteps];

const indexOf = (steps: Step[], match: (s: Step) => boolean): number => {
  const i = steps.findIndex(match);
  expect(i, 'step not found').toBeGreaterThanOrEqual(0);
  return i;
};
const usesAction = (name: string) => (s: Step) => typeof s.uses === 'string' && s.uses.split('@')[0] === name;
const runs = (pattern: RegExp) => (s: Step) => typeof s.run === 'string' && pattern.test(s.run);

describe('the publish workflow', () => {
  test('runs on a push to main and by hand', () => {
    const on = doc.on as Obj;
    expect((on.push as Obj).branches).toEqual(['main']);
    expect('workflow_dispatch' in on).toBe(true);
  });

  test('has the permissions Pages needs and no more', () => {
    expect(doc.permissions).toEqual({ contents: 'read', pages: 'write', 'id-token': 'write' });
  });

  test('never cancels a publish that has started', () => {
    expect(doc.concurrency).toEqual({ group: 'pages', 'cancel-in-progress': false });
  });

  test('builds and publishes in separate jobs, publish after build', () => {
    expect(Object.keys(jobs)).toEqual(['build', 'deploy']);
    expect(deploy.needs).toBe('build');
    expect(deploy.environment).toEqual({ name: 'github-pages', url: '${{ steps.deploy.outputs.page_url }}' });
    for (const job of [build, deploy]) {
      expect(job['runs-on']).toBe('ubuntu-latest');
      expect(job['timeout-minutes']).toBeGreaterThan(0);
    }
  });

  test('uses the current major version of each action', () => {
    const uses = allSteps.filter((s) => s.uses).map((s) => s.uses);
    expect(uses.sort()).toEqual([
      'actions/checkout@v7',
      'actions/configure-pages@v6',
      'actions/deploy-pages@v5',
      'actions/setup-node@v7',
      'actions/upload-pages-artifact@v5',
    ]);
  });

  test('builds on Node 24 with the npm cache', () => {
    const setup = buildSteps[indexOf(buildSteps, usesAction('actions/setup-node'))];
    expect(setup.with).toEqual({ 'node-version': 24, cache: 'npm' });
  });

  test('installs, type checks, tests, sets up Pages, builds, finishes and checks dist, in that order, before the upload', () => {
    const order = [
      indexOf(buildSteps, usesAction('actions/checkout')),
      indexOf(buildSteps, usesAction('actions/setup-node')),
      indexOf(buildSteps, runs(/^npm ci$/)),
      indexOf(buildSteps, runs(/^npx tsc --noEmit -p \.$/)),
      indexOf(buildSteps, runs(/^npx vitest run$/)),
      indexOf(buildSteps, usesAction('actions/configure-pages')),
      indexOf(buildSteps, runs(/^npx vite build$/)),
      indexOf(buildSteps, runs(/^npx vite-node scripts\/deploy\/finalize\.ts -- dist$/)),
      indexOf(buildSteps, runs(/^npx vite-node scripts\/deploy\/check-dist\.ts -- dist$/)),
      indexOf(buildSteps, usesAction('actions/upload-pages-artifact')),
    ];
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(new Set(order).size).toBe(order.length);
  });

  test('the finish step and the dist check get SITE_URL from the configure-pages step, and no other step does', () => {
    const pages = buildSteps[indexOf(buildSteps, usesAction('actions/configure-pages'))];
    expect(pages.id).toBe('pages');
    const withSiteUrl = buildSteps.filter((s) => s.env && 'SITE_URL' in s.env).map((s) => s.run);
    expect(withSiteUrl).toEqual([
      'npx vite-node scripts/deploy/finalize.ts -- dist',
      'npx vite-node scripts/deploy/check-dist.ts -- dist',
    ]);
    for (const step of buildSteps.filter((s) => s.env && 'SITE_URL' in s.env)) {
      expect(step.env).toEqual({ SITE_URL: '${{ steps.pages.outputs.base_url }}' });
    }
  });

  test('uploads dist and publishes it from the deploy job', () => {
    const upload = buildSteps[indexOf(buildSteps, usesAction('actions/upload-pages-artifact'))];
    expect(upload.with).toEqual({ path: 'dist' });
    expect(deploySteps).toHaveLength(1);
    expect(deploySteps[0]).toMatchObject({ id: 'deploy', uses: 'actions/deploy-pages@v5' });
  });

  test('every step has a name', () => {
    for (const step of allSteps) expect(typeof step.name).toBe('string');
  });

  test('the finish and dist check scripts it runs exist', () => {
    expect(existsSync(resolve(root, 'scripts/deploy/finalize.ts'))).toBe(true);
    expect(existsSync(resolve(root, 'scripts/deploy/check-dist.ts'))).toBe(true);
  });
});

describe('the YAML reader', () => {
  test('reads mappings, lists of mappings, flow lists, numbers, booleans and comments', () => {
    const text = [
      'a: 1 # one',
      'b:',
      '  c: [x, y]',
      '  d: false',
      'e:',
      '  - name: first',
      '    run: echo "#1"',
      '  - plain',
      "f: 'q: r'",
      'g:',
    ].join('\n');
    expect(parseYaml(text)).toEqual({
      a: 1,
      b: { c: ['x', 'y'], d: false },
      e: [{ name: 'first', run: 'echo "#1"' }, 'plain'],
      f: 'q: r',
      g: null,
    });
  });

  test('throws on syntax it does not read, instead of guessing', () => {
    expect(() => parseYaml('a: |\n  text')).toThrow(/unsupported/);
    expect(() => parseYaml('a: { b: 1 }')).toThrow(/unsupported/);
    expect(() => parseYaml('a: 1\na: 2')).toThrow(/duplicate/);
    expect(() => parseYaml('a: 1\n    b: 2')).toThrow();
    expect(() => parseYaml('a:\n\tb: 1')).toThrow(/tab/);
  });
});
