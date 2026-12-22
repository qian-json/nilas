// Prints the shallow, typical and deep mean depth of each area class (DEPTH_BY_CLASS in
// src/core/ice/params.ts), from the lake surveys already cached for the backtest:
//   npx vite-node scripts/backtest/depth-classes.ts
// Sources: the SYKE lake register (Vesiala, SyvyysKeski), the NSIDC LIAG lake table
// (surface_area, mean_depth) and MN DNR LakeFinder (areaAcres, meanDepthFeet) for the DNR lakes
// with ice-in records. Lakes on the held-out side of the backtest split are left out. Always
// offline: it fails if a source is not cached.
import { classDepths, type DepthRow } from './depth';
import { loadSample } from './sample-records';
import { downloader, fetchAllSources, FIRST_SEASON, LAST_SEASON } from './sources';
import { liagLakes } from './sources/liag';
import { ACRE_KM2, FOOT_M, fetchDnrLakeInfo } from './sources/mndnr';
import { eligibleDnrLakes } from './sources/sample';
import { assertSplitGroups, lakesOf, sideOf, SPLIT_SEED } from './split';

async function main(): Promise<void> {
  const dl = downloader({ offline: true });
  const raw = await fetchAllSources(dl);
  const lakes = lakesOf((await loadSample({ offline: true })).records);
  assertSplitGroups(lakes);
  const heldOut = new Set(lakes.map((l) => l.id).filter((id) => sideOf(id) === 'held-out'));

  // SYKE: the sample's lake id is the site; the register row is the site's lake number.
  const heldOutNros = new Set(
    raw.syke.sites.filter((s) => heldOut.has(`syke:${s.Paikka_Id}`)).map((s) => s.JarviNro?.trim() ?? ''),
  );
  const rows: DepthRow[] = [];
  const leftOut: string[] = [];
  for (const l of raw.syke.lakes) {
    if (l.Vesiala === null || l.SyvyysKeski === null) continue;
    if (heldOutNros.has(l.Nro.trim())) {
      leftOut.push(`syke register ${l.Nro.trim()} ${l.Nimi}`);
      continue;
    }
    rows.push({ source: 'syke', key: l.Nro.trim(), areaKm2: l.Vesiala / 100, meanDepthM: l.SyvyysKeski });
  }
  for (const l of liagLakes(raw.liag.lakes).values()) {
    if (l.areaKm2 === null || l.meanDepthM === null) continue;
    if (heldOut.has(`liag:${l.lakecode}`)) {
      leftOut.push(`liag ${l.lakecode}`);
      continue;
    }
    rows.push({ source: 'liag', key: l.lakecode, areaKm2: l.areaKm2, meanDepthM: l.meanDepthM });
  }
  const eligible = eligibleDnrLakes(raw.dnr, { firstSeason: FIRST_SEASON, lastSeason: LAST_SEASON });
  for (const d of (await fetchDnrLakeInfo(dl, eligible.map((x) => x.id))).values()) {
    if (d.areaAcres === null || d.meanDepthFeet === null) continue;
    if (heldOut.has(`mndnr:${d.id}`)) {
      leftOut.push(`mndnr ${d.id}`);
      continue;
    }
    rows.push({ source: 'mndnr', key: d.id, areaKm2: d.areaAcres * ACRE_KM2, meanDepthM: d.meanDepthFeet * FOOT_M });
  }

  console.log(`split seed ${SPLIT_SEED}; ${leftOut.length} surveyed lakes left out as held out`);
  for (const src of ['syke', 'liag', 'mndnr']) console.log(`  ${src}: ${rows.filter((r) => r.source === src).length} lakes with area and mean depth`);
  const c = classDepths(rows);
  console.log('class   n    shallow typical deep (m; 10th, 50th, 90th percentile)');
  for (const k of ['pond', 'small', 'large'] as const) {
    console.log(`${k.padEnd(7)} ${String(c[k].n).padEnd(4)} ${String(c[k].shallow).padEnd(7)} ${String(c[k].typical).padEnd(7)} ${c[k].deep}`);
  }
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
