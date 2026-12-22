// Fails if the built site folder is not ready for GitHub Pages.
//
//   npx vite-node scripts/deploy/check-dist.ts          (checks dist)
//   npx vite-node scripts/deploy/check-dist.ts -- out   (checks another folder)
//
// It fails when the folder is missing index.html, 404.html, the favicon or the
// link-preview image that index.html names; when any src, href or url() path
// starts with "/" or points at src/ or a .ts file; and when any file a page,
// stylesheet or script refers to is not in the folder.
//
// The publish workflow runs this after the build and before the upload.
import { runCheckDist } from './dist';

process.exit(runCheckDist(process.argv.slice(2)));
