// Checks a built site folder before it goes to GitHub Pages.
//
// Pages serves the site under a sub-path (https://<user>.github.io/<repo>/),
// so every file the page loads must be addressed relative to the page. A path
// that starts with "/" points at the github.io root and fails with a 404. A
// reference to ./src/ or a .ts file means the raw source was published instead
// of the build, and the browser refuses it with a MIME-type error.
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, posix, relative } from 'node:path';

/** Files the published site must contain, relative to the site folder. */
export const REQUIRED_FILES = ['index.html'];

/** One reason the folder is not ready to publish. */
export interface DistProblem {
  /** File the problem was found in, relative to the site folder. */
  file: string;
  message: string;
}

const ATTRIBUTE_REF = /\s(?:src|href)\s*=\s*["']([^"']+)["']/gi;
const CSS_URL_REF = /url\(\s*["']?([^"')]+?)["']?\s*\)/gi;
/** A quoted string in built JavaScript that names a file under /assets/ from the server root. */
const JS_ROOT_ASSET = /["'`](\/assets\/[^"'`]+)["'`]/g;

/** Every file under `dir`, as paths relative to it with forward slashes. */
export function listFiles(dir: string): string[] {
  const out: string[] = [];
  const walk = (current: string): void => {
    for (const name of readdirSync(current)) {
      const full = join(current, name);
      if (statSync(full).isDirectory()) walk(full);
      else out.push(relative(dir, full).split('\\').join('/'));
    }
  };
  walk(dir);
  return out.sort();
}

/** True for references that leave the site: other hosts, data, anchors and the like. */
function isExternal(ref: string): boolean {
  return /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(ref);
}

/** Checks one reference found in `file`; returns a problem message or null. */
function checkRef(dir: string, file: string, ref: string): string | null {
  if (isExternal(ref)) return null;
  if (ref.startsWith('/')) {
    return `"${ref}" starts with "/", so on GitHub Pages it points at the server root and not at the site folder.`;
  }
  const path = ref.split(/[?#]/)[0];
  if (path === '' || path === '.' || path === './') return null;
  if (/(^|\/)src\//.test(path) || /\.tsx?$/.test(path)) {
    return `"${ref}" points at source code, so the build was not published.`;
  }
  const target = posix.normalize(posix.join(posix.dirname(file), path));
  if (target.startsWith('..')) return `"${ref}" points outside the site folder.`;
  if (!existsSync(join(dir, target))) return `"${ref}" names a file that is not in the site folder.`;
  return null;
}

/** Returns every problem found in the built site folder `dir`; an empty list means it is ready. */
export function checkDist(dir: string, required: readonly string[] = REQUIRED_FILES): DistProblem[] {
  if (!existsSync(dir) || !statSync(dir).isDirectory()) {
    return [{ file: '.', message: `The site folder ${dir} does not exist. Run the build first.` }];
  }
  const problems: DistProblem[] = [];
  for (const file of required) {
    if (!existsSync(join(dir, file))) problems.push({ file, message: 'This required file is missing.' });
  }
  for (const file of listFiles(dir)) {
    const ext = posix.extname(file);
    if (ext === '.ts' || ext === '.tsx') {
      problems.push({ file, message: 'A TypeScript source file is in the site folder.' });
      continue;
    }
    if (ext !== '.html' && ext !== '.css' && ext !== '.js') continue;
    const text = readFileSync(join(dir, file), 'utf8');
    const refs: string[] = [];
    if (ext === '.html') for (const m of text.matchAll(ATTRIBUTE_REF)) refs.push(m[1]);
    if (ext === '.css' || ext === '.html') for (const m of text.matchAll(CSS_URL_REF)) refs.push(m[1]);
    for (const ref of refs) {
      const message = checkRef(dir, file, ref.trim());
      if (message) problems.push({ file, message });
    }
    if (ext === '.js') {
      for (const m of text.matchAll(JS_ROOT_ASSET)) {
        problems.push({ file, message: `"${m[1]}" starts with "/", so on GitHub Pages it points at the server root and not at the site folder.` });
      }
    }
  }
  return problems;
}
