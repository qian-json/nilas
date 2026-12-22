import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, test } from 'vitest';
import { checkDist, listFiles } from '../../scripts/deploy/dist';

const made: string[] = [];
afterEach(() => {
  for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
});

/** Writes a site folder from a map of relative path to contents. */
function site(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'nilas-dist-'));
  made.push(dir);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), text);
  }
  return dir;
}

const goodIndex = [
  '<!doctype html><html><head>',
  '<link rel="stylesheet" href="./assets/index.css">',
  '<link rel="icon" href="./favicon.svg">',
  '<link rel="preconnect" href="https://api.open-meteo.com">',
  '<script type="module" src="./assets/index.js"></script>',
  '</head><body><a href="#main">Skip</a><a href="./?sample=1">Sample</a></body></html>',
].join('\n');

const goodSite = {
  'index.html': goodIndex,
  'favicon.svg': '<svg/>',
  'assets/index.css': '@font-face { src: url(./font.woff2) format("woff2"); } .a { background: url("data:image/png;base64,AA=="); }',
  'assets/font.woff2': 'x',
  'assets/index.js': 'import("./scene.js"); const u = new URL("./font.woff2", import.meta.url);',
  'assets/scene.js': 'export {};',
};

describe('checkDist', () => {
  test('passes a site whose references are all relative and present', () => {
    expect(checkDist(site(goodSite))).toEqual([]);
  });

  test('fails when the folder does not exist', () => {
    const problems = checkDist(join(tmpdir(), 'nilas-dist-missing-folder'));
    expect(problems).toHaveLength(1);
    expect(problems[0].message).toMatch(/does not exist/);
  });

  test('fails when a required file is missing', () => {
    const { 'index.html': _index, ...rest } = goodSite;
    const problems = checkDist(site({ ...rest, '404.html': '' }));
    expect(problems).toContainEqual({ file: 'index.html', message: 'This required file is missing.' });
    expect(checkDist(site(goodSite), ['index.html', '404.html'])).toEqual([
      { file: '404.html', message: 'This required file is missing.' },
    ]);
  });

  test('fails on an asset path that starts at the server root', () => {
    const dir = site({ ...goodSite, 'index.html': goodIndex.replace('./assets/index.js', '/assets/index.js') });
    const problems = checkDist(dir);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ file: 'index.html' });
    expect(problems[0].message).toMatch(/starts with "\/"/);
  });

  test('fails on a root path inside CSS and inside JavaScript', () => {
    const dir = site({
      ...goodSite,
      'assets/index.css': '@font-face { src: url(/assets/font.woff2); }',
      'assets/scene.js': 'const a = "/assets/font.woff2";',
    });
    expect(checkDist(dir).map((p) => p.file).sort()).toEqual(['assets/index.css', 'assets/scene.js']);
  });

  test('fails when the page loads source code, the cause of the MIME-type error', () => {
    const dir = site({ ...goodSite, 'index.html': goodIndex.replace('./assets/index.js', './src/main.ts') });
    const problems = checkDist(dir);
    expect(problems).toHaveLength(1);
    expect(problems[0].message).toMatch(/source code/);
  });

  test('fails when a TypeScript file is in the folder', () => {
    const problems = checkDist(site({ ...goodSite, 'src/main.ts': 'export {};' }));
    expect(problems).toEqual([{ file: 'src/main.ts', message: 'A TypeScript source file is in the site folder.' }]);
  });

  test('fails on a reference to a file that is not there', () => {
    const dir = site({ ...goodSite, 'assets/index.css': '@font-face { src: url(./gone.woff2); }' });
    const problems = checkDist(dir);
    expect(problems).toHaveLength(1);
    expect(problems[0]).toMatchObject({ file: 'assets/index.css' });
    expect(problems[0].message).toMatch(/not in the site folder/);
  });

  test('fails on a reference that leaves the site folder', () => {
    const dir = site({ ...goodSite, 'assets/index.css': '.a { background: url(../../outside.png); }' });
    expect(checkDist(dir)[0].message).toMatch(/outside the site folder/);
  });

  test('ignores query strings and fragments on a present file', () => {
    const dir = site({ ...goodSite, 'index.html': goodIndex.replace('./favicon.svg', './favicon.svg?v=2#x') });
    expect(checkDist(dir)).toEqual([]);
  });
});

describe('listFiles', () => {
  test('lists nested files with forward slashes, sorted', () => {
    expect(listFiles(site(goodSite))).toEqual([
      'assets/font.woff2',
      'assets/index.css',
      'assets/index.js',
      'assets/scene.js',
      'favicon.svg',
      'index.html',
    ]);
  });
});
