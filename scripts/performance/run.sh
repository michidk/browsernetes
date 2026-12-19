#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/../.."
mkdir -p .cache/performance
export PERF_BATCH="${PERF_BATCH:-$(date -u +%Y%m%dT%H%M%SZ)}"
bun -e '
  const text = await Bun.file(".cache/performance/startup.jsonl").text().catch(() => "");
  const rows = text.trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
  if (rows.some(row => row.batch === process.env.PERF_BATCH && row.error)) throw new Error("Batch contains failures; investigate before starting a new batch");
'
for run in 1 2 3 4 5; do
  for variant in after before; do
    if PERF_ROUND="$run" PERF_VARIANT="$variant" bun -e '
      const text = await Bun.file(".cache/performance/startup.jsonl").text().catch(() => "");
      const rows = text.trim().split("\n").filter(Boolean).map(line => JSON.parse(line));
      const batch = rows.filter(row => row.batch === process.env.PERF_BATCH);
      if (batch.some(row => row.error)) throw new Error("Batch contains failures; investigate before restarting with a new batch");
      process.exit(batch.some(row => row.round === process.env.PERF_ROUND && row.variant === process.env.PERF_VARIANT && row.error === null) ? 0 : 1);
    '; then
      echo "Already complete: run $run $variant"
      continue
    fi
    free_bytes=$(df -PB1 . | awk 'NR == 2 {print $4}')
    if (( free_bytes < 60000000000 )); then
      echo 'Less than 60 GB available; stopping the benchmark.' >&2
      exit 1
    fi
    echo "Run $run $variant"
    PERF_ROUND="$run" timeout --kill-after=30s 1800 node scripts/benchmark-startup.mjs "$variant" single 2>&1 | tee ".cache/performance/$variant-$run.log"
  done
done
