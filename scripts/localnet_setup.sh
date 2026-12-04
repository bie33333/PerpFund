#!/usr/bin/env bash
# Starts a local solana-test-validator that forks Drift devnet.
#
# The deployed Drift devnet program does not accept the 776-byte spot market
# accounts (and its oracle guard rails are too strict), so we clone the real
# program + accounts and patch them locally:
#   - guard rails relaxed
#   - oracle posted_slot/publish_time refreshed
#   - market accounts padded (SPOT_SIZE / PERP_SIZE) to the size the deployed
#     program expects
#
# Env: RPC (source cluster), SPOT_SIZE, PERP_SIZE, LEDGER
set -euo pipefail

RPC="${RPC:-https://api.devnet.solana.com}"
ROOT="$(cd "$(dirname "$0")/.." && pwd)"
RAW="$ROOT/.localnet/raw"
PATCHED="$ROOT/.localnet/patched"
LEDGER="${LEDGER:-$ROOT/.localnet/ledger}"
SPOT_SIZE="${SPOT_SIZE:-776}"
PERP_SIZE="${PERP_SIZE:-1216}"

STATE="5zpq7DvB6UdFFvpmBPspGPNfUGoBRRCE2HHg5u3gxcsN"
SOL_ORACLE="3m6i4RFWEDw2Ft4tFHPJtYgmpPe21k56M3FHeWYrgGBz"
USDC_ORACLE="9VCioxmni2gDLv11qufWzT3RDERhQE4iY5Gf7NTfYyAV"
SPOT_MARKET="6gMq3mRCKf8aP3ttTyYhuijVZ2LGi14oDsBbkgubfLB3"
PERP_MARKET="8UJgxaiQx5nTrdDgph5FiahMmzduuLTLf5WmsPegYA6W"
USDC_VAULT="GXWqPpjQpdz7KZw9p7f5PX2eGxHAhvpNXiviFkAB8zXg"
USDC_MINT="8zGuJQqwhZafTah7Uc7Z4tXRnguqkn5KLFAP8oV6PHe2"
FAUCET_CONFIG="A5TtJFy3PgCSg9MdBHLCHtewa7Sx613heaJ5atjNZCtJ"
DRIFT_PROGRAM="dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH"
FAUCET_PROGRAM="V4v1mQiAdLz4qwckEb45WqHYceYizoib39cDBHSWfaB"

mkdir -p "$RAW"
rm -rf "$PATCHED" "$LEDGER"
mkdir -p "$PATCHED"

dump() {
  local addr="$1"
  if [ -s "$RAW/$addr.json" ]; then return 0; fi
  for i in 1 2 3 4 5 6; do
    if solana account "$addr" --url "$RPC" --output json > "$RAW/$addr.json" 2>/dev/null \
      && [ -s "$RAW/$addr.json" ]; then
      echo "dumped $addr"
      return 0
    fi
    echo "retry dump $addr ($i)"
    sleep 3
  done
  echo "failed to dump $addr"
  return 1
}

for a in "$STATE" "$SOL_ORACLE" "$USDC_ORACLE" "$SPOT_MARKET" "$PERP_MARKET"; do
  dump "$a"
done

python3 - "$RAW" "$PATCHED" "$SPOT_SIZE" "$PERP_SIZE" <<'PY'
import base64, json, os, sys
from datetime import datetime, timezone

raw, patched, spot_size, perp_size = sys.argv[1], sys.argv[2], int(sys.argv[3]), int(sys.argv[4])
STATE = "5zpq7DvB6UdFFvpmBPspGPNfUGoBRRCE2HHg5u3gxcsN"
SOL_ORACLE = "3m6i4RFWEDw2Ft4tFHPJtYgmpPe21k56M3FHeWYrgGBz"
USDC_ORACLE = "9VCioxmni2gDLv11qufWzT3RDERhQE4iY5Gf7NTfYyAV"
SPOT = "6gMq3mRCKf8aP3ttTyYhuijVZ2LGi14oDsBbkgubfLB3"
PERP = "8UJgxaiQx5nTrdDgph5FiahMmzduuLTLf5WmsPegYA6W"

def load(a):
    with open(os.path.join(raw, a + ".json")) as f:
        return json.load(f)

def data_of(obj):
    return bytearray(base64.b64decode(obj["account"]["data"][0]))

def save(a, obj):
    with open(os.path.join(patched, a + ".json"), "w") as f:
        json.dump(obj, f)

def commit(a, obj, b):
    obj["account"]["data"][0] = base64.b64encode(bytes(b)).decode()
    obj["account"]["space"] = len(b)
    save(a, obj)

# 1) guard rails
st = load(STATE); b = data_of(st)
for off in (888, 896, 904):
    b[off:off+8] = (1_000_000).to_bytes(8, "little", signed=True)
commit(STATE, st, b)

# 2) oracles: posted_slot = 0, publish_time = now (microseconds)
now_us = int(datetime.now(timezone.utc).timestamp() * 1_000_000)
for a in (SOL_ORACLE, USDC_ORACLE):
    o = load(a); b = data_of(o)
    b[16:24] = now_us.to_bytes(8, "little")
    b[24:32] = (0).to_bytes(8, "little")
    commit(a, o, b)

# 3) pad market accounts to the size the deployed program expects
for a, size in ((SPOT, spot_size), (PERP, perp_size)):
    o = load(a); b = data_of(o)
    if len(b) < size:
        b.extend(b"\x00" * (size - len(b)))
    commit(a, o, b)

print(f"patched: spot={spot_size} perp={perp_size}")
PY

QUIET_FLAG=()
if [ "${QUIET:-1}" = "1" ]; then QUIET_FLAG=(--quiet); fi

exec solana-test-validator \
  --reset \
  --ledger "$LEDGER" \
  --url "$RPC" \
  --clone-upgradeable-program "$DRIFT_PROGRAM" \
  --clone-upgradeable-program "$FAUCET_PROGRAM" \
  --clone "$USDC_VAULT" \
  --clone "$USDC_MINT" \
  --clone "$FAUCET_CONFIG" \
  --account-dir "$PATCHED" \
  "${QUIET_FLAG[@]}"
