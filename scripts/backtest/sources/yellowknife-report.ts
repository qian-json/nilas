// Prints the Yellowknife evidence tables (markdown) for notes/research/17-yellowknife.md.
//   npx vite-node scripts/backtest/sources/yellowknife-report.ts -- [--offline] [--om <saved Open-Meteo reply> ...]
// --om takes saved replies in the live check's format ({ url, savedAt, body }); archive
// replies win over forecast replies for a day, as in the app (src/core/weather/index.ts).
// Downloads: one ECCC daily file per year (1958 to 2015 and 2026), kept in the source cache.
import { readFile } from 'node:fs/promises';
import { parseDaily } from '../../../src/core/weather/openmeteo';
import type { DayWeather } from '../../../src/core/types';
import { fetchEcccDaily, freezingDegreeDays, YELLOWKNIFE_CLIMATE, type ClimateDay } from './eccc-climate';
import { ECCC_ITP_CSV, parseItpCsv } from './eccc-itp';
import { downloader } from './http';
import { compareWeather, rankPercent, seasonRows, spread, type DailyPair, type SeasonRow, type Spread } from './yellowknife';

const DAYS = ['11-22', '11-29', '12-07'] as const;
const NOW = 2026;

const args = process.argv.slice(2).filter((a) => a !== '--');
const offline = args.includes('--offline');
const om: string[] = [];
args.forEach((a, i) => {
  if (a === '--om' && args[i + 1]) om.push(args[i + 1]);
});

const cm = (x: number | null | undefined) => (x === null || x === undefined ? 'n/a' : `${x}`);
const sp = (s: Spread | null, unit: string) =>
  s ? `${s.median} ${unit} (middle half ${s.p25} to ${s.p75}; range ${s.min} to ${s.max}; ${s.n} seasons)` : 'n/a';

async function main() {
  const dl = downloader({ offline, gapMs: 1500 });
  const { rows } = parseItpCsv(await readFile(ECCC_ITP_CSV, 'utf8'));
  const seasons = [...new Set(rows.filter((r) => r.station === 'YZF').map((r) => (+r.date.slice(5, 7) >= 9 ? +r.date.slice(0, 4) : +r.date.slice(0, 4) - 1)))].sort((a, b) => a - b);
  const years = [...seasons, NOW];
  const climate: Map<string, ClimateDay> = await fetchEcccDaily(dl, YELLOWKNIFE_CLIMATE, years);

  const table = seasonRows(rows, 'YZF', climate, { days: DAYS });
  const out: string[] = [];
  out.push(`ECCC daily files: ${dl.fetched} downloaded, ${dl.fromDisk} from the cache.`, '');
  out.push('| Season | First reading | Ice 22 Nov | Ice 29 Nov | Ice 7 Dec | Snow on ice 7 Dec | FDD 1 Oct to 7 Dec | FDD 1 Nov to 7 Dec | Snow on ground 7 Dec (airport) | Growth a, 22 Nov to 7 Dec |');
  out.push('|---|---|---|---|---|---|---|---|---|---|');
  for (const r of table) {
    out.push(
      `| ${r.season}-${String((r.season + 1) % 100).padStart(2, '0')} | ${r.firstReading} (${r.firstIceCm} cm) | ${cm(r.on['11-22']?.iceCm)} | ${cm(r.on['11-29']?.iceCm)} | ${cm(r.on['12-07']?.iceCm)} | ${cm(r.on['12-07']?.snowCm)} | ${cm(r.fddFromOct)} | ${cm(r.fddFromNov)} | ${cm(r.stationSnowCm)} | ${cm(r.growthA)} |`,
    );
  }
  out.push('');
  const pick = (t: SeasonRow[], f: (r: SeasonRow) => number | null | undefined) =>
    t.map(f).filter((v): v is number => typeof v === 'number' && Number.isFinite(v));
  for (const [label, t] of [
    ['All seasons', table],
    ['Seasons 1979-80 to 2015-16', table.filter((r) => r.season >= 1979)],
  ] as const) {
    out.push(`**${label}**`, '');
    for (const md of DAYS) out.push(`- Ice on ${md}: ${sp(spread(pick(t, (r) => r.on[md]?.iceCm)), 'cm')}`);
    out.push(`- Snow on the ice on 12-07: ${sp(spread(pick(t, (r) => r.on['12-07']?.snowCm)), 'cm')}`);
    out.push(`- FDD 1 Oct to 7 Dec: ${sp(spread(pick(t, (r) => r.fddFromOct)), '°C·day')}`);
    out.push(`- FDD 1 Nov to 7 Dec: ${sp(spread(pick(t, (r) => r.fddFromNov)), '°C·day')}`);
    out.push(`- Snow on the ground at the airport on 7 Dec: ${sp(spread(pick(t, (r) => r.stationSnowCm)), 'cm')}`);
    out.push(`- Growth coefficient a, 22 Nov to 7 Dec: ${sp(spread(pick(t, (r) => r.growthA)), 'cm per sqrt(°C·day)')}`);
    out.push(`- First reading day of year: ${sp(spread(pick(t, (r) => dayOfSeason(r.firstReading))), 'days after 1 Oct')}`);
    out.push('');
  }

  // This winter at the airport.
  const meanOf = (d: string) => climate.get(d)?.meanC;
  const oct = freezingDegreeDays(meanOf, `${NOW}-10-01`, `${NOW}-12-07`);
  const nov = freezingDegreeDays(meanOf, `${NOW}-11-01`, `${NOW}-12-07`);
  const fddOct = pick(table, (r) => r.fddFromOct);
  const fddNov = pick(table, (r) => r.fddFromNov);
  const snow = pick(table, (r) => r.stationSnowCm);
  const snow7 = climate.get(`${NOW}-12-07`)?.snowOnGroundCm ?? null;
  out.push(`**${NOW}-27 at the airport (ECCC ${YELLOWKNIFE_CLIMATE[1].climateId})**`, '');
  out.push(`- FDD 1 Oct to 7 Dec: ${oct.sum} °C·day (${oct.missing} days missing); ${rankPercent(fddOct, oct.sum)}% of the ${fddOct.length} earlier seasons had this much or less.`);
  out.push(`- FDD 1 Nov to 7 Dec: ${nov.sum} °C·day (${nov.missing} days missing); ${rankPercent(fddNov, nov.sum)}% of the ${fddNov.length} earlier seasons had this much or less.`);
  out.push(`- Snow on the ground on 7 Dec: ${cm(snow7)} cm; ${snow7 === null ? 'n/a' : rankPercent(snow, snow7)}% of the ${snow.length} earlier seasons had this much or less.`);
  out.push('');

  // Station against the Open-Meteo replies the live check saved.
  if (om.length > 0) {
    const archive = new Map<string, DayWeather>();
    const forecast = new Map<string, DayWeather>();
    const urls: string[] = [];
    for (const file of om) {
      const saved = JSON.parse(await readFile(file, 'utf8')) as { url: string; savedAt: string; body: unknown };
      urls.push(`${saved.url} (saved ${saved.savedAt})`);
      const isArchive = saved.url.includes('archive-api');
      for (const [d, w] of parseDaily(saved.body, isArchive ? 'archive' : 'forecast')) (isArchive ? archive : forecast).set(d, w);
    }
    const pairs: DailyPair[] = [];
    for (let m = 10; m <= 12; m++) {
      for (let day = 1; day <= 31; day++) {
        const d = `${NOW}-${String(m).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        if (Number.isNaN(Date.parse(d)) || new Date(d).getUTCDate() !== day) continue;
        const w = archive.get(d) ?? forecast.get(d);
        const s = climate.get(d);
        pairs.push({
          date: d,
          stationMeanC: s?.meanC ?? null,
          modelMeanC: w?.tMean ?? null,
          stationSnowCm: s?.snowOnGroundCm ?? null,
          modelSnowCm: w?.snowDepthCm ?? null,
          stationSnowfallCm: s?.snowfallCm ?? null,
          modelSnowfallCm: w?.snowfallCm ?? null,
        });
      }
    }
    out.push('**Station against Open-Meteo (the replies Nilas read)**', '');
    for (const u of urls) out.push(`- ${u}`);
    out.push('');
    out.push('| Range | FDD station | FDD Open-Meteo | Days missing | Mean difference (Open-Meteo minus station) | Largest daily difference | Snowfall station | Snowfall Open-Meteo |');
    out.push('|---|---|---|---|---|---|---|---|');
    for (const [a, b] of [
      [`${NOW}-10-01`, `${NOW}-12-07`],
      [`${NOW}-11-01`, `${NOW}-12-07`],
      [`${NOW}-11-09`, `${NOW}-11-29`],
      [`${NOW}-11-20`, `${NOW}-12-07`],
      [`${NOW}-11-30`, `${NOW}-12-06`],
      [`${NOW}-11-30`, `${NOW}-12-07`],
    ]) {
      const c = compareWeather(pairs, a, b);
      out.push(`| ${a} to ${b} | ${c.fddStation} | ${c.fddModel} | ${c.missing} | ${c.meanDiffC} °C | ${c.maxAbsDiffC} °C on ${c.maxAbsDiffDate} | ${c.snowfallStationCm} cm | ${c.snowfallModelCm} cm |`);
    }
    out.push('');
    out.push('| Day | Snow on the ground, station | Snow depth, Open-Meteo | Mean temperature, station | Mean temperature, Open-Meteo |');
    out.push('|---|---|---|---|---|');
    for (const p of pairs) {
      if (p.date < `${NOW}-11-01` || p.date > `${NOW}-12-08`) continue;
      out.push(`| ${p.date} | ${cm(p.stationSnowCm)} | ${cm(p.modelSnowCm)} | ${cm(p.stationMeanC)} | ${cm(p.modelMeanC === null ? null : Math.round(p.modelMeanC * 10) / 10)} |`);
    }
    out.push('');
  }
  process.stdout.write(`${out.join('\n')}\n`);
}

function dayOfSeason(date: string): number {
  const y = +date.slice(5, 7) >= 9 ? +date.slice(0, 4) : +date.slice(0, 4) - 1;
  return Math.round((Date.parse(date) - Date.parse(`${y}-10-01`)) / 86_400_000);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
