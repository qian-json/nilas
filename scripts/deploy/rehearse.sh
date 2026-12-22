#!/usr/bin/env bash
# Rehearses the build job of .github/workflows/pages.yml on a fresh clone.
#
# The clone holds only committed files: no node_modules, no ignored folders,
# no local links. Every step runs with TZ=UTC and CI=true, as on a GitHub
# runner. If this script exits 0, the build job should pass after a push,
# apart from differences in the Node version, which the script prints.
#
# Usage:
#   scripts/deploy/rehearse.sh [--branch NAME] [--dir PARENT] [--site-url URL] [--keep] [--dry-run]
#
#   --branch NAME    branch to clone (default: the branch checked out here)
#   --dir PARENT     folder to put the clone in (default: $TMPDIR)
#   --site-url URL   the address configure-pages would give, passed as SITE_URL
#                    to the finish and check steps (default:
#                    https://example.github.io/nilas)
#   --keep           keep the clone after a pass (a failed clone is always kept)
#   --dry-run        print the source, branch and steps, then stop
#
# Environment:
#   REHEARSE_WRAPPER  a command to put in front of each step, for example a
#                     script that limits how many builds run at once
#
# tests/deploy/rehearse.test.ts checks that the steps match pages.yml.

set -euo pipefail

# The build job's run steps, in order. The test run adds --maxWorkers=2 to
# keep memory use down on a laptop; the runner has its own limit.
STEPS=(
  "npm ci"
  "npx tsc --noEmit -p ."
  "npx vitest run --maxWorkers=2"
  "npx vite build"
  "npx vite-node scripts/deploy/finalize.ts -- dist"
  "npx vite-node scripts/deploy/check-dist.ts -- dist"
)

# The steps that get SITE_URL in pages.yml (from configure-pages base_url).
needs_site_url() {
  case "$1" in
    *scripts/deploy/finalize.ts*|*scripts/deploy/check-dist.ts*) return 0 ;;
    *) return 1 ;;
  esac
}

branch=""
parent="${TMPDIR:-/tmp}"
site_url="https://example.github.io/nilas"
keep=0
dry=0

while [ $# -gt 0 ]; do
  case "$1" in
    --branch) branch="${2:?--branch needs a name}"; shift 2 ;;
    --dir) parent="${2:?--dir needs a folder}"; shift 2 ;;
    --site-url) site_url="${2:?--site-url needs an address}"; shift 2 ;;
    --keep) keep=1; shift ;;
    --dry-run) dry=1; shift ;;
    -h|--help) sed -n '2,24p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
    *) echo "rehearse: unknown argument: $1" >&2; exit 2 ;;
  esac
done

here="$(cd "$(dirname "$0")" && pwd)"
source_dir="$(cd "$here" && cd "$(git rev-parse --git-common-dir)" && pwd)"
if [ -z "$branch" ]; then
  branch="$(git -C "$here" symbolic-ref --quiet --short HEAD)" || {
    echo "rehearse: no branch is checked out here; pass --branch NAME" >&2
    exit 2
  }
fi
workflow="$here/../../.github/workflows/pages.yml"
ci_node="$(sed -n 's/^ *node-version: *\([0-9][0-9]*\).*/\1/p' "$workflow" | head -n 1)"

echo "source: $source_dir"
echo "branch: $branch"
echo "node in pages.yml: ${ci_node:-unknown}"
echo "site url: $site_url"
for step in "${STEPS[@]}"; do echo "step: $step"; done
for step in "${STEPS[@]}"; do
  if needs_site_url "$step"; then echo "site url step: $step"; fi
done
if [ "$dry" = 1 ]; then exit 0; fi

local_node="$(node -p 'process.versions.node')"
echo "node here: $local_node"
if [ -n "$ci_node" ] && [ "${local_node%%.*}" != "$ci_node" ]; then
  echo "note: the runner uses Node $ci_node; this rehearsal uses Node $local_node"
fi

now_ms() { node -e 'process.stdout.write(String(Date.now()))'; }

mkdir -p "$parent"
work="$(mktemp -d "$parent/rehearse.XXXXXX")"
repo="$work/repo"
logs="$work/logs"
mkdir -p "$logs"

if ! git clone --quiet --branch "$branch" --single-branch "$source_dir" "$repo"; then
  echo "FAIL: could not clone branch $branch from $source_dir" >&2
  rm -rf "$work"
  exit 1
fi
commit="$(git -C "$repo" rev-parse --short HEAD)"
echo "clone: $repo at $commit"

for required in package.json package-lock.json .github/workflows/pages.yml; do
  if [ ! -f "$repo/$required" ]; then
    echo "FAIL: the clone has no $required" >&2
    echo "kept: $work" >&2
    exit 1
  fi
done

wrapper=()
if [ -n "${REHEARSE_WRAPPER:-}" ]; then wrapper=("$REHEARSE_WRAPPER"); fi

esc=$'\033'
total_start="$(now_ms)"
n=0
for step in "${STEPS[@]}"; do
  n=$((n + 1))
  log="$logs/$n.log"
  start="$(now_ms)"
  step_env=()
  if needs_site_url "$step"; then step_env=("SITE_URL=$site_url"); fi
  set +e
  # shellcheck disable=SC2086 # each step is a plain command line with no quoting
  (cd "$repo" && env TZ=UTC CI=true ${step_env[@]+"${step_env[@]}"} ${wrapper[@]+"${wrapper[@]}"} $step) >"$log" 2>&1
  rc=$?
  set -e
  seconds="$(node -p "(($(now_ms) - $start) / 1000).toFixed(1)")"
  if [ "$rc" != 0 ]; then
    echo "FAIL: $step (exit $rc, ${seconds} s). Last 60 lines:" >&2
    tail -n 60 "$log" >&2
    echo "kept: $work" >&2
    exit 1
  fi
  line="pass: $step (${seconds} s)"
  case "$step" in
    *vitest*)
      counts="$(sed "s/${esc}\[[0-9;]*m//g" "$log" | grep -E '^ *(Test Files|Tests) ' | sed 's/^ *//; s/  */ /g' | tr '\n' ';' | sed 's/;$//; s/;/; /')"
      line="$line: $counts" ;;
  esac
  echo "$line"
done
total="$(node -p "(($(now_ms) - $total_start) / 1000).toFixed(1)")"

changed="$(git -C "$repo" status --porcelain)"
if [ -n "$changed" ]; then
  echo "warning: the steps changed or added files that git tracks or does not ignore:"
  echo "$changed"
fi

echo "all ${#STEPS[@]} steps passed on $branch at $commit in ${total} s"
if [ "$keep" = 1 ]; then
  echo "kept: $work"
else
  rm -rf "$work"
fi
