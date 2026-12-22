// Prepares a LOCAL copy of the built site for the outage rehearsal.
// The command is scripts/deploy/fault-inject.ts:
//
//   npx vite-node scripts/deploy/fault-inject.ts -- dist
//
// It copies fault.js, run.html and run.js into <folder>/__fault/ and puts
// <script src="./__fault/fault.js"></script> first in index.html's <head>, so
// it runs before the app. Serve the folder with serve.ts, open
// /nilas/__fault/run.html and press Start. The rehearsal opens the app in
// frames, one outside host blocked or hanging in each (see fault/fault.js).
//
// A folder prepared this way must never be published: check-dist fails on it
// (FAULT_DIR and FAULT_TAG), and the publish workflow runs check-dist after
// the build. Run `vite build` again to get a clean folder.
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

/** Folder, inside the site folder, that holds the rehearsal files. */
export const FAULT_DIR = '__fault';
/** The tag put into index.html. */
export const FAULT_TAG = `<script src="./${FAULT_DIR}/fault.js"></script>`;
/** The rehearsal files, next to this script. */
export const FAULT_SOURCE = join(dirname(fileURLToPath(import.meta.url)), 'fault');
export const FAULT_FILES = ['fault.js', 'run.html', 'run.js'] as const;

/**
 * index.html with FAULT_TAG as the first thing in <head>. A classic script
 * there runs before the app's module scripts. Already there: unchanged.
 */
export function withFaultTag(html: string): string {
  if (html.includes(FAULT_TAG)) return html;
  const head = /<head(\s[^>]*)?>/i.exec(html);
  if (!head) throw new Error('index.html has no <head> tag, so the rehearsal script has nowhere to go.');
  const at = head.index + head[0].length;
  return `${html.slice(0, at)}\n${FAULT_TAG}${html.slice(at)}`;
}

/** Copies the rehearsal files into `dir` and adds the tag. Returns the files written. */
export function injectFault(dir: string, source = FAULT_SOURCE): string[] {
  const index = join(dir, 'index.html');
  if (!existsSync(index)) throw new Error(`${index} does not exist. Run the build first.`);
  mkdirSync(join(dir, FAULT_DIR), { recursive: true });
  const written: string[] = [];
  for (const f of FAULT_FILES) {
    copyFileSync(join(source, f), join(dir, FAULT_DIR, f));
    written.push(`${FAULT_DIR}/${f}`);
  }
  writeFileSync(index, withFaultTag(readFileSync(index, 'utf8')));
  written.push('index.html');
  return written;
}
