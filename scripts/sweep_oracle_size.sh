#!/usr/bin/env bash
set -uo pipefail
ROOT="$(cd "$(dirname "$0")/.." && pwd)"; cd "$ROOT"
for osize in 56 64 72 80 96; do
  pkill -f 'solana-test-validato[r]' 2>/dev/null; sleep 1
  SPOT_SIZE=816 ORACLE_SIZE="$osize" ./scripts/localnet_setup.sh > "/tmp/osweep_$osize.log" 2>&1 &
  up=0
  for _ in $(seq 1 60); do
    if timeout 2 curl -s http://localhost:8899 -X POST -H 'Content-Type: application/json' -d '{"jsonrpc":"2.0","id":1,"method":"getHealth"}' 2>/dev/null | grep -q '"ok"'; then up=1; break; fi
    sleep 1
  done
  [ "$up" = 0 ] && { echo "ORACLE $osize: validator failed"; continue; }
  out=$(RPC=http://localhost:8899 timeout 90 node scripts/test_drift_deposit.js 2>&1)
  ok=$(echo "$out" | grep -c '^OK deposit' || true)
  first=$(echo "$out" | grep -E '^OK deposit|Panicked|SpotMarketNotFound|OracleNotFound|Error Code' | tail -2 | tr '\n' ' ')
  echo "ORACLE $osize: successes=$ok | $first"
done
pkill -f 'solana-test-validato[r]' 2>/dev/null
