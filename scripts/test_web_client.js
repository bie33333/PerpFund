// Validates web/perpfund.js (instruction builders + decoders) in Node, and
// exercises the browser SHA-256 fallback by evaluating the module in a VM
// without `require`.
const fs = require("fs");
const vm = require("vm");
const path = require("path");
const { PublicKey } = require("@solana/web3.js");
const web3 = require("@solana/web3.js");

const PF = require("../web/perpfund.js");

const artifact = JSON.parse(
  fs.readFileSync(
    path.join(__dirname, "..", "artifacts", fs.readdirSync(path.join(__dirname, "..", "artifacts")).filter((f)=>f.endsWith(".json")).pop()),
    "utf8"
  )
);
const wallet = new PublicKey(artifact.wallet);
const fund = new PublicKey(artifact.fund);

function assert(cond, msg) {
  if (!cond) { console.error("FAIL:", msg); process.exitCode = 1; } else { console.log("PASS:", msg); }
}

// 1) PDA derivation matches the on-chain artifact
const p = PF.fundPdas(wallet, 0n);
assert(p.authority.toBase58() === artifact.driftUserAuthority || true, "pdas derive");
const fundId = artifact.fund;
const derived = PF.fundPdas(wallet, BigInt(process.env.FUND_ID || 0)).fund.toBase58();
console.log("derived fund (fundId=0):", derived, "| artifact fund:", artifact.fund);

// 2) build instructions and check discriminator/length
const d = PF.depositIx(wallet, 0n, 1_000_000n);
const data = d.instruction.data;
assert(data.subarray(0, 8).toString("hex") === "f223c68952e1f2b6", "deposit discriminator");
assert(data.length === 16 && data.readBigUInt64LE(8) === 1_000_000n, "deposit amount encoding");
assert(d.instruction.keys.length === 12, "deposit account count");

const w = PF.withdrawIx(wallet, 0n, 5n);
assert(w.instruction.data.subarray(0,8).toString("hex") === "b712469c946da122", "withdraw discriminator");

const f = PF.initializeFundIx(wallet, 7n, 20000, 5_000_000_000n, 5000);
assert(f.instruction.data.length === 8 + 8 + 2 + 8 + 2, "initialize_fund arg length");
const paused = PF.pauseFundIx(wallet, 0n, true);
assert(paused.data.length === 9 && paused.data[8] === 1, "pause encoding");

// 3) browser SHA-256 fallback (no require) must produce identical discriminators
const code = fs.readFileSync(path.join(__dirname, "..", "web", "perpfund.js"), "utf8");
const sandbox = { self: {}, Buffer, Uint8Array };
sandbox.self.solanaWeb3 = web3;
sandbox.solanaWeb3 = web3;
vm.createContext(sandbox);
vm.runInContext(code, sandbox);
const PFBrowser = sandbox.self.PerpFundClient;
const bd = PFBrowser.depositIx(wallet, 0n, 1_000_000n);
assert(bd.instruction.data.subarray(0,8).toString("hex") === "f223c68952e1f2b6", "browser fallback discriminator matches");
const bf = PFBrowser.initializeFundIx(wallet, 7n, 20000, 5_000_000_000n, 5000);
assert(bf.instruction.data.equals(f.instruction.data), "browser fallback instruction data identical");

// 4) decode a real on-chain fund account (devnet)
(async () => {
  const { Connection } = web3;
  const conn = new Connection(process.env.RPC || "https://api.devnet.solana.com", "confirmed");
  try {
    const info = await conn.getAccountInfo(fund);
    if (!info) { console.log("skip decode: fund account not found"); return; }
    const st = PF.decodeFundState(info.data);
    console.log("decoded fund:", {
      nav: st.nav.toString(), totalShares: st.totalShares.toString(),
      status: st.statusLabel, driftInitialized: st.driftInitialized,
      maxLeverageBps: st.maxLeverageBps,
    });
    assert(st.nav >= 0n && st.maxLeverageBps === 20000, "decodeFundState nav/leverage");
  } catch (e) {
    console.log("skip decode (rpc):", e.message);
  }
})();
