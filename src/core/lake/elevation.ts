// Ground height at a point, from Open-Meteo's elevation service (free, no
// key, the same host as the forecast). lakeAt asks it only when the map's
// tags cannot tell a bay of a lake from a bay of the sea: the sea is at 0 m.
import type { LatLon } from '../types';
import { LakeError, fetchJson } from './http';

export const ELEVATION_URL = 'https://api.open-meteo.com/v1/elevation';

/** Time limit (ms) for one elevation request. The answer is one number. */
export const ELEVATION_TIMEOUT_MS = 4000;

export function elevationUrl(p: LatLon): string {
  const q = new URLSearchParams({ latitude: p.lat.toFixed(5), longitude: p.lon.toFixed(5) });
  return `${ELEVATION_URL}?${q}`;
}

/**
 * Ground height (m) at `p` from the Copernicus 90 m elevation model, as
 * Open-Meteo serves it. Water at sea level reads 0. Throws a LakeError with
 * service 'open-meteo' if the request fails or the answer has no number.
 */
export async function groundHeightM(p: LatLon, signal?: AbortSignal, timeoutMs = ELEVATION_TIMEOUT_MS): Promise<number> {
  // A timeout is not retried: the lake lookup has its own deadline, and the
  // answer only decides between "bay of a lake" and "the sea".
  const res = await fetchJson<{ elevation?: unknown }>(elevationUrl(p), {}, timeoutMs, signal, { retryTimeouts: false });
  const v = Array.isArray(res?.elevation) ? res.elevation[0] : undefined;
  if (typeof v !== 'number' || !Number.isFinite(v)) {
    throw new LakeError('No elevation in the answer from api.open-meteo.com', undefined, {
      kind: 'bad-response',
      service: 'open-meteo',
    });
  }
  return v;
}
