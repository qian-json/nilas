"""One-time conversion: ECCC Ice Thickness Program XLS files to a small CSV of lake stations.

Writes scripts/backtest/data/eccc-itp-lakes.csv. Run once by hand; the CSV is tracked.

    uv run --with xlrd python -I scripts/backtest/data/eccc-itp-convert.py \
        original_program_data_20030304.xls Ice_thickness.xls scripts/backtest/data/eccc-itp-lakes.csv

Inputs (Open Government Licence - Canada, Environment and Climate Change Canada):
  https://data-donnees.az.ec.gc.ca/api/file?path=%2Fice%2Fproducts%2Fice-thickness-program-collection%2Fice-thickness-program-collection-1947-2002%2Foriginal_program_data_20030304.xls
  https://data-donnees.az.ec.gc.ca/api/file?path=%2Fice%2Fproducts%2Fice-thickness-program-collection%2Fice-thickness-program-collection-2002%2FIce_thickness.xls

Only the stations in KEEP are written: freshwater lakes. Sea ice, harbours, docks,
canals, rivers and the St. Lawrence and Saguenay sites are left out. The reason for each
station, the lake and its area live in scripts/backtest/sources/eccc-itp.ts (ECCC_ITP_LAKES).
"""
import csv
import sys

import xlrd

KEEP = {
    # weekly series on inland lakes
    "WTL", "YBK", "YBT", "WFN", "YEI", "YPY", "YFL", "YZF", "YGM", "YIV", "WLH", "YNI", "WIQ", "WOH", "YKL",
    # weekly series on Great Lakes shores
    "YQT", "YQA", "YGK", "YZE",
    # one survey a year (about 20 February, 1977 to 1989) on Ontario lakes
    "T01", "T02", "T03", "T04", "T05", "T07", "T08", "T09", "T10", "T11", "T14", "T15", "T16", "T17",
    "T20", "T22", "T25", "T26", "T27", "T28",
}

HEADER = ["station", "date", "ice_cm", "snow_cm", "method", "file"]


def num(v):
    """A cell as an integer string, or '' when empty."""
    if v == "" or v is None:
        return ""
    f = float(v)
    return str(int(f)) if f == int(f) else str(f)


def iso(book, v):
    return xlrd.xldate_as_datetime(v, book.datemode).date().isoformat()


def rows_1947(path):
    """One sheet. Columns: id, name, date, ice, snow, method, surface, cracks."""
    book = xlrd.open_workbook(path)
    sh = book.sheet_by_index(0)
    head = [str(c) for c in sh.row_values(1)]
    assert head[0].startswith("StationID") and head[3].startswith("Ice Thickness"), head
    assert head[5].startswith("Measurement Method"), head
    for r in range(2, sh.nrows):
        v = sh.row_values(r)
        sid = str(v[0]).strip()
        if sid in KEEP and isinstance(v[2], float):
            yield [sid, iso(book, v[2]), num(v[3]), num(v[4]), num(v[5]), "1947-2002"]


def rows_2002(path):
    """One sheet per station after a legend sheet. Columns: id, name, date, ice, snow, surface, water, method."""
    book = xlrd.open_workbook(path)
    for sh in book.sheets()[1:]:
        head = [str(c) for c in sh.row_values(0)]
        assert head[0].startswith("Station ID") and head[7].startswith("Method"), head
        for r in range(1, sh.nrows):
            v = sh.row_values(r)
            sid = str(v[0]).strip()
            if sid in KEEP and isinstance(v[2], float):
                yield [sid, iso(book, v[2]), num(v[3]), num(v[4]), num(v[7]), "2002-2016"]


def main(old, new, out):
    seen = {}
    dup = 0
    for row in list(rows_1947(old)) + list(rows_2002(new)):
        key = (row[0], row[1])
        if key in seen:
            dup += 1
            continue
        seen[key] = row
    rows = sorted(seen.values(), key=lambda r: (r[0], r[1]))
    with open(out, "w", newline="", encoding="utf-8") as f:
        w = csv.writer(f, lineterminator="\n")
        w.writerow(HEADER)
        w.writerows(rows)
    missing = KEEP - {r[0] for r in rows}
    print(f"{len(rows)} rows, {len({r[0] for r in rows})} stations, {dup} same-day duplicates dropped")
    if missing:
        print("stations with no rows:", sorted(missing))


if __name__ == "__main__":
    main(*sys.argv[1:4])
