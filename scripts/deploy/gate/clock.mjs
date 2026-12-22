// Moves the clock of a Node process to another day, for the date and network gate
// (scripts/deploy/gate.ts). Load it before any other code:
//
//   NILAS_FAKE_NOW=2026-12-26T21:00:00Z NODE_OPTIONS="--import file:///.../clock.mjs" node ...
//
// `new Date()`, `Date()` and `Date.now()` start at NILAS_FAKE_NOW, and time keeps
// running from there. Dates built from a value are not changed. Without
// NILAS_FAKE_NOW, or with a value Date.parse cannot read, nothing changes.
// Limit: code that reads the clock without the global Date (for example
// Intl.DateTimeFormat().format() with no date) still sees the real day.
const target = Date.parse(process.env.NILAS_FAKE_NOW ?? '');
if (Number.isFinite(target)) {
  const RealDate = globalThis.Date;
  const offset = target - RealDate.now();
  class MovedDate extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(RealDate.now() + offset);
      else super(...args);
    }
    static now() {
      return RealDate.now() + offset;
    }
    static [Symbol.hasInstance](value) {
      return value instanceof RealDate;
    }
  }
  // Date() called without `new` returns the time as text.
  globalThis.Date = new Proxy(MovedDate, {
    apply() {
      return new MovedDate().toString();
    },
  });
}
