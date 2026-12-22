// Air temperature measured at agency weather stations near the lakes Nilas
// never froze, to set beside the Open-Meteo grid cell the app reads.
//   - FMI (Finnish Meteorological Institute) open data WFS: daily mean "tday".
//   - SMHI (Swedish Meteorological and Hydrological Institute) open data,
//     parameter 2: daily mean air temperature.
//   - NWS (US National Weather Service) CF6 for Madison: daily average in whole
//     °F, the mean of the day's maximum and minimum.
// Pure parsers and URL builders. The CLI that downloads and saves the replies
// is never-froze-report.ts.

export type StationAgency = 'FMI' | 'SMHI' | 'NWS';

export interface StationRef {
  agency: StationAgency;
  /** fmisid, SMHI station number, or the NWS site code. */
  id: string;
  name: string;
  lat: number;
  lon: number;
  /** Station height above sea level, m, when the agency's list gives it. */
  elevationM: number | null;
  /** Where the station's coordinates come from. */
  listUrl: string;
  /** What the daily value is, in words. */
  meanKind: string;
}

export interface StationTemp {
  date: string;
  meanC: number;
}

export const FMI_STATIONS_URL = 'https://opendata.fmi.fi/wfs?service=WFS&version=2.0.0&request=getFeature&storedquery_id=fmi::ef::stations&networkid=121';
export const SMHI_TEMP_STATIONS_URL = 'https://opendata-download-metobs.smhi.se/api/version/1.0/parameter/2.json';

export function fmiDailyUrl(fmisid: string, from: string, to: string): string {
  return (
    'https://opendata.fmi.fi/wfs?service=WFS&version=2.0.0&request=getFeature&storedquery_id=fmi::observations::weather::daily::simple' +
    `&fmisid=${fmisid}&parameters=tday&starttime=${from}T00:00:00Z&endtime=${to}T00:00:00Z`
  );
}

export function smhiDailyUrl(station: string): string {
  return `https://opendata-download-metobs.smhi.se/api/version/1.0/parameter/2/station/${station}/period/latest-months/data.csv`;
}

/** The NWS page for the latest Madison CF6 (version 1 is the newest issue). */
export const MADISON_CF6_URL = 'https://forecast.weather.gov/product.php?site=MKX&product=CF6&issuedby=MSN&format=txt&version=1&glossary=0';

const R_KM = 6371;
/** Great-circle distance, km. */
export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R_KM * Math.asin(Math.sqrt(h));
}

/** Stations in FMI's list of weather stations (fmi::ef::stations). */
export function parseFmiStations(xml: string): StationRef[] {
  const out: StationRef[] = [];
  for (const m of xml.split('<wfs:member>').slice(1)) {
    const id = /codeSpace="http:\/\/xml\.fmi\.fi\/namespace\/stationcode\/fmisid">(\d+)</.exec(m)?.[1];
    const name = /codeSpace="http:\/\/xml\.fmi\.fi\/namespace\/locationcode\/name">([^<]+)</.exec(m)?.[1];
    const pos = /<gml:pos>\s*(-?[\d.]+)\s+(-?[\d.]+)/.exec(m);
    if (!id || !name || !pos) continue;
    out.push({
      agency: 'FMI',
      id,
      name,
      lat: Number(pos[1]),
      lon: Number(pos[2]),
      elevationM: null,
      listUrl: FMI_STATIONS_URL,
      meanKind: 'FMI daily mean temperature (tday)',
    });
  }
  return out;
}

interface SmhiStationJson {
  station: { id: number; name: string; latitude: number; longitude: number; height?: number; active: boolean }[];
}

/** Active stations in SMHI's list for parameter 2 (daily mean air temperature). */
export function parseSmhiTempStations(json: unknown): StationRef[] {
  const st = (json as SmhiStationJson).station;
  if (!Array.isArray(st)) throw new Error('SMHI station list has no "station" array');
  return st
    .filter((s) => s.active)
    .map((s) => ({
      agency: 'SMHI' as const,
      id: String(s.id),
      name: s.name,
      lat: s.latitude,
      lon: s.longitude,
      elevationM: typeof s.height === 'number' ? s.height : null,
      listUrl: SMHI_TEMP_STATIONS_URL,
      meanKind: 'SMHI daily mean air temperature (parameter 2)',
    }));
}

/** The stations nearest to a point, nearest first, with their distance in km. */
export function nearest(stations: StationRef[], at: { lat: number; lon: number }, n = 3): { station: StationRef; km: number }[] {
  return stations
    .map((station) => ({ station, km: distanceKm(at, station) }))
    .sort((a, b) => a.km - b.km)
    .slice(0, n);
}

/** Daily values of an FMI "simple" WFS reply. Values that are not numbers (NaN for a missing day) are left out. */
export function parseFmiDaily(xml: string): StationTemp[] {
  const out: StationTemp[] = [];
  const re = /<BsWfs:Time>(\d{4}-\d{2}-\d{2})T[^<]*<\/BsWfs:Time>[\s\S]*?<BsWfs:ParameterValue>([^<]*)<\/BsWfs:ParameterValue>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    const v = Number(m[2]);
    if (m[2].trim() !== '' && Number.isFinite(v)) out.push({ date: m[1], meanC: v });
  }
  return out;
}

/**
 * Daily rows of an SMHI metobs CSV for parameter 2. Data lines are
 * "from;to;representative day;value;quality". Header lines are skipped.
 */
export function parseSmhiDaily(csv: string): StationTemp[] {
  const out: StationTemp[] = [];
  for (const line of csv.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    const c = line.split(';');
    if (c.length < 4 || !/^\d{4}-\d{2}-\d{2}$/.test(c[2] ?? '')) continue;
    const v = Number(c[3]);
    if (c[3].trim() !== '' && Number.isFinite(v)) out.push({ date: c[2], meanC: v });
  }
  return out;
}

const MONTH_NUMBER: Record<string, number> = {
  JANUARY: 1,
  FEBRUARY: 2,
  MARCH: 3,
  APRIL: 4,
  MAY: 5,
  JUNE: 6,
  JULY: 7,
  AUGUST: 8,
  SEPTEMBER: 9,
  OCTOBER: 10,
  NOVEMBER: 11,
  DECEMBER: 12,
};

/** °F to °C, to 0.1 °C. */
export const fToC = (f: number) => Math.round(((f - 32) * 5) / 9 * 10) / 10;

/**
 * Daily rows of the first F-6 table in an NWS CF6 product: the AVG column
 * (whole °F, the mean of the day's maximum and minimum) turned into °C.
 * The month and year come from the product's own header. Days marked "M" are left out.
 */
export function parseCf6(text: string): { station: string; lat: number; lon: number; days: StationTemp[] } {
  const month = /MONTH:\s+([A-Z]+)/.exec(text)?.[1];
  const year = /YEAR:\s+(\d{4})/.exec(text)?.[1];
  const station = /STATION:\s+([^\n]+?)\s*\n/.exec(text)?.[1];
  const lat = /LATITUDE:\s+(\d+)\s+(\d+)\s+([NS])/.exec(text);
  const lon = /LONGITUDE:\s+(\d+)\s+(\d+)\s+([EW])/.exec(text);
  if (!month || !(month in MONTH_NUMBER) || !year || !station || !lat || !lon) throw new Error('CF6 text has no station, month, year or position header');
  const deg = (d: string, m: string, h: string) => (Number(d) + Number(m) / 60) * (h === 'S' || h === 'W' ? -1 : 1);
  const mm = String(MONTH_NUMBER[month]).padStart(2, '0');
  const table = text.split(/^DY MAX MIN AVG/m)[1];
  if (!table) throw new Error('CF6 text has no daily table');
  const days: StationTemp[] = [];
  for (const line of table.split('\n')) {
    if (/^SM\b/.test(line)) break;
    const m = /^\s*(\d{1,2})\s+(-?\d+|M)\s+(-?\d+|M)\s+(-?\d+|M)\s/.exec(line);
    if (!m || m[4] === 'M') continue;
    days.push({ date: `${year}-${mm}-${m[1].padStart(2, '0')}`, meanC: fToC(Number(m[4])) });
  }
  return { station, lat: deg(lat[1], lat[2], lat[3]), lon: deg(lon[1], lon[2], lon[3]), days };
}
