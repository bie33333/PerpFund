#!/usr/bin/env bash
# Sweep the spot-market account padding size against the local Drift fork and
# report the first size at which a direct Drift deposit gets past the map load.
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
cd "$ROOT"

for size in 792 800 816 832 848 864 896; do
  pkill -f 'solana-test-validato[r]' 2>/dev/null
  sleep 1
  SPOT_SIZE="$size" ./scripts/localnet_setup.sh > "/tmp/sweep_$size.log" 2>&1 &
  setup_pid=$!
  up=0
  for _ in $(seq 1 60); do
    if timeout 2 curl -s http://localhost:8899 -X POST -H 'Content-Type: application/json' \
      -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' 2>/dev/null | grep -q '"ok"'; then
      up=1; break
    fi
    sleep 1
  done
  if [ "$up" = 0 ]; then echo "SIZE $size: validator failed"; cat "/tmp/sweep_$size.log" | tail -2; continue; fi
  out=$(RPC=http://localhost:8899 timeout 90 node scripts/test_drift_deposit.js 2>&1)
  ok=$(echo "$out" | grep -c '^OK deposit' || true)
  first=$(echo "$out" | grep -E '^OK deposit|Panicked|SpotMarketNotFound|OracleNotFound' | head -1)
  echo "SIZE $size: deposit_success_layouts=$ok | $first"
done
pkill -f 'solana-test-validato[r]' 2>/dev/null
