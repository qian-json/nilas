export type WeatherErrorKind =
  | 'bad-input' // bad coordinates or date range
  | 'offline' // the request never reached the server
  | 'timeout' // no answer in time
  | 'rate-limited' // HTTP 429
  | 'http' // any other non-2xx answer
  | 'bad-response' // 2xx but not the shape we expect
  | 'no-data' // the service had nothing for these days
  | 'aborted'; // the caller cancelled

const MESSAGES: Record<WeatherErrorKind, string> = {
  'bad-input': 'That place or date range does not look right.',
  offline: 'Could not reach the weather service. Check your connection and try again.',
  timeout: 'The weather service did not answer in time. Try again in one minute.',
  'rate-limited': 'The weather service is busy right now. Try again in a minute.',
  http: 'The weather service returned an error. Try again later.',
  'bad-response': 'The weather service sent something unexpected. Try again later.',
  'no-data': 'No weather data is available for this place and these days.',
  aborted: 'Weather request cancelled.',
};

/** An error whose message is plain enough to show in the UI as is. */
export class WeatherError extends Error {
  readonly kind: WeatherErrorKind;
  /** Every weather request goes to Open-Meteo. Same field as LakeError's, so the UI can name what failed. */
  readonly service = 'open-meteo' as const;
  readonly status?: number;
  /** From a 429 answer's Retry-After header. */
  readonly retryAfterMs?: number;
  /** Technical detail for logs, not for display. */
  readonly detail?: string;

  constructor(
    kind: WeatherErrorKind,
    opts: { status?: number; retryAfterMs?: number; detail?: string; cause?: unknown } = {},
  ) {
    super(MESSAGES[kind], opts.cause === undefined ? undefined : { cause: opts.cause });
    this.name = 'WeatherError';
    this.kind = kind;
    this.status = opts.status;
    this.retryAfterMs = opts.retryAfterMs;
    this.detail = opts.detail;
  }
}

export function isWeatherError(e: unknown): e is WeatherError {
  return e instanceof WeatherError;
}
