/**
 * PerpFund MVP acceptance runner.
 *
 * Runs the fund-core flow end-to-end on devnet and executes every negative test
 * that does not require the Drift market to be operable. Drift-dependent steps
 * (collateral deposit / trade) are reported as BLOCKED when the deployed Drift
 * program rejects its own accounts.
 *
 * Usage:
 *   node scripts/acceptance.js
 *   RPC=http://localhost:8899 node scripts/acceptance.js
 */
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");
const {
  Connection,
  Keypair,
  PublicKey,
  Transaction,
  TransactionInstruction,
  SystemProgram,
  SYSVAR_RENT_PUBKEY,
  sendAndConfirmTransaction,
} = require("@solana/web3.js");

const RPC = process.env.RPC || "https://api.devnet.solana.com";
const PROGRAM_ID = new PublicKey("EGtFcbHSZSG22ESqdjG9n9oRba9DnB43KGoriRB3iJvT");
const TOKEN_PROGRAM = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA_PROGRAM = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

const DRIFT_PROGRAM_ID = new PublicKey("dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH");
const DRIFT_STATE = new PublicKey("5zpq7DvB6UdFFvpmBPspGPNfUGoBRRCE2HHg5u3gxcsN");
const SOL_PERP_MARKET = new PublicKey("8UJgxaiQx5nTrdDgph5FiahMmzduuLTLf5WmsPegYA6W");
const USDC_SPOT_MARKET = new PublicKey("6gMq3mRCKf8aP3ttTyYhuijVZ2LGi14oDsBbkgubfLB3");
const USDC_SPOT_VAULT = new PublicKey("GXWqPpjQpdz7KZw9p7f5PX2eGxHAhvpNXiviFkAB8zXg");
const SOL_ORACLE = new PublicKey("3m6i4RFWEDw2Ft4tFHPJtYgmpPe21k56M3FHeWYrgGBz");
const USDC_ORACLE = new PublicKey("9VCioxmni2gDLv11qufWzT3RDERhQE4iY5Gf7NTfYyAV");
const DRIFT_SIGNER = new PublicKey("JCNCMFXo5M5qwUPg2Utu1u6YWp3MbygxqBsBeXXJfrw");
const DEVNET_USDC_MINT = new PublicKey("8zGuJQqwhZafTah7Uc7Z4tXRnguqkn5KLFAP8oV6PHe2");
const FAUCET_PROGRAM_ID = new PublicKey("V4v1mQiAdLz4qwckEb45WqHYceYizoib39cDBHSWfaB");
const FAUCET_CONFIG = new PublicKey("A5TtJFy3PgCSg9MdBHLCHtewa7Sx613heaJ5atjNZCtJ");
const FAUCET_MINT_AUTHORITY = new PublicKey("7GWXZ5esgVjUek9zDapKN5QAXPFLT2E7MafLb1p7zF6U");

const connection = new Connection(RPC, "confirmed");

function loadWallet() {
  const p = process.env.ANCHOR_WALLET || path.join(process.env.HOME, ".config/solana/id.json");
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(p, "utf8"))));
}
const disc = (n) => crypto.createHash("sha256").update(`global:${n}`).digest().subarray(0, 8);
const u64 = (n) => { const b = Buffer.alloc(8); b.writeBigUInt64LE(BigInt(n)); return b; };
const u16 = (n) => { const b = Buffer.alloc(2); b.writeUInt16LE(Number(n)); return b; };
const bool = (v) => Buffer.from([v ? 1 : 0]);
const meta = (pubkey, isSigner, isWritable) => ({ pubkey, isSigner, isWritable });
const ix = (name, keys, data = Buffer.alloc(0)) =>
  new TransactionInstruction({ programId: PROGRAM_ID, keys, data: Buffer.concat([disc(name), data]) });
const pda = (seeds, pid = PROGRAM_ID) => PublicKey.findProgramAddressSync(seeds, pid)[0];
const ata = (mint, owner) =>
  PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), mint.toBuffer()], ATA_PROGRAM)[0];

const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

async function rpcRetry(fn, tries = 6) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      return await fn();
    } catch (e) {
      last = e;
      log(`rpc retry ${i + 1}/${tries}: ${String(e.message || e).split("\n")[0].slice(0, 80)}`);
      await new Promise((r) => setTimeout(r, 1500));
    }
  }
  throw last;
}
const results = [];
function record(name, ok, detail = "") {
  results.push({ name, ok, detail });
  log(`${ok ? "PASS" : "FAIL"}  ${name}${detail ? " — " + detail : ""}`);
}

async function ensureAta(payer, mint, owner) {
  const addr = ata(mint, owner);
  if (await rpcRetry(() => connection.getAccountInfo(addr))) return addr;
  await sendAndConfirmTransaction(
    connection,
    new Transaction().add(
      new TransactionInstruction({
        programId: ATA_PROGRAM,
        keys: [meta(payer.publicKey, 1, 1), meta(addr, 0, 1), meta(owner, 0, 0), meta(mint, 0, 0), meta(SystemProgram.programId, 0, 0), meta(TOKEN_PROGRAM, 0, 0)],
        data: Buffer.alloc(0),
      })
    ),
    [payer],
    { commitment: "confirmed" }
  );
  return addr;
}

const txs = {};
async function send(tx, signers, label) {
  const sig = await sendAndConfirmTransaction(connection, tx, signers, { commitment: "confirmed" });
  txs[label] = sig;
  log(`${label}: ${sig}`);
  return sig;
}

function logsOf(e) {
  return (e.logs || []).join("\n") || e.message || String(e);
}

async function expectFailure(name, fn, expectedCode) {
  try {
    await fn();
    record(name, false, "expected failure but succeeded");
  } catch (e) {
    const logs = logsOf(e);
    const hit = expectedCode ? logs.includes(expectedCode) : true;
    record(name, hit, hit ? expectedCode || "rejected" : `expected ${expectedCode}, got: ${logs.split("\n")[0].slice(0, 140)}`);
    return { hit, logs };
  }
}

async function readNav(fund) {
  const info = await rpcRetry(() => connection.getAccountInfo(fund));
  const navOff = 8 + 12 * 32 + 8;
  return info.data.readBigUInt64LE(navOff);
}

async function readTokenAmount(addr) {
  const info = await rpcRetry(() => connection.getAccountInfo(addr));
  return info ? info.data.readBigUInt64LE(64) : 0n;
}

async function readOraclePrice1e6(oracle) {
  const info = await rpcRetry(() => connection.getAccountInfo(oracle));
  const price = info.data.readBigInt64LE(8);
  const exp = info.data.readInt32LE(32);
  const shift = exp + 6;
  return shift >= 0 ? price * 10n ** BigInt(shift) : price / 10n ** BigInt(-shift);
}

async function main() {
  const payer = loadWallet();
  log(`RPC: ${RPC}`);
  log(`wallet: ${payer.publicKey.toBase58()}`);
  const balance = await rpcRetry(() => connection.getBalance(payer.publicKey));
  log(`SOL balance: ${balance / 1e9}`);
  if (balance < 500_000_000) throw new Error("not enough SOL");

  // -- setup tokens ---------------------------------------------------------
  const usdcAta = await ensureAta(payer, DEVNET_USDC_MINT, payer.publicKey);
  if ((await readTokenAmount(usdcAta)) < 5_000_000_000n) {
    await send(
      new Transaction().add(
        new TransactionInstruction({
          programId: FAUCET_PROGRAM_ID,
          keys: [meta(FAUCET_CONFIG, 0, 0), meta(DEVNET_USDC_MINT, 0, 1), meta(usdcAta, 0, 1), meta(FAUCET_MINT_AUTHORITY, 0, 0), meta(TOKEN_PROGRAM, 0, 0)],
          data: Buffer.concat([disc("mint_to_user"), u64(10_000_000_000n)]),
        })
      ),
      [payer],
      "faucet mint 10,000 USDC"
    );
  }

  const fundId = BigInt(process.env.FUND_ID || Date.now() % 1_000_000);
  const fund = pda([Buffer.from("fund"), payer.publicKey.toBuffer(), u64(fundId)]);
  const authority = pda([Buffer.from("fund_authority"), fund.toBuffer()]);
  const quoteVault = pda([Buffer.from("quote_vault"), fund.toBuffer()]);
  const shareMint = pda([Buffer.from("share_mint"), fund.toBuffer()]);
  const driftUser = pda([Buffer.from("user"), authority.toBuffer(), u16(0)], DRIFT_PROGRAM_ID);
  const driftUserStats = pda([Buffer.from("user_stats"), authority.toBuffer()], DRIFT_PROGRAM_ID);
  log(`fund: ${fund.toBase58()} (id=${fundId})`);

  // -- 1. initialize fund ---------------------------------------------------
  await send(
    new Transaction().add(
      ix("initialize_fund", [
        meta(payer.publicKey, 1, 1), meta(fund, 0, 1), meta(authority, 0, 0),
        meta(DEVNET_USDC_MINT, 0, 0), meta(quoteVault, 0, 1), meta(shareMint, 0, 1),
        meta(DRIFT_STATE, 0, 0), meta(SOL_PERP_MARKET, 0, 0), meta(USDC_SPOT_MARKET, 0, 0),
        meta(SOL_ORACLE, 0, 0), meta(USDC_ORACLE, 0, 0),
        meta(TOKEN_PROGRAM, 0, 0), meta(SystemProgram.programId, 0, 0), meta(SYSVAR_RENT_PUBKEY, 0, 0),
      ], Buffer.concat([u64(fundId), u16(20000), u64(5_000_000_000n), u16(5000)]))
    ),
    [payer],
    "initialize_fund"
  );
  record("initialize_fund", true);

  const shareAta = await ensureAta(payer, shareMint, payer.publicKey);

  // -- 2. initialize Drift user through the Fund Authority PDA --------------
  await send(
    new Transaction().add(
      ix("initialize_drift_user", [
        meta(fund, 0, 1), meta(payer.publicKey, 1, 1), meta(authority, 0, 0),
        meta(driftUser, 0, 1), meta(driftUserStats, 0, 1), meta(DRIFT_STATE, 0, 1),
        meta(DRIFT_PROGRAM_ID, 0, 0), meta(SystemProgram.programId, 0, 0), meta(SYSVAR_RENT_PUBKEY, 0, 0),
      ])
    ),
    [payer],
    "initialize_drift_user (initialize_user_stats + initialize_user via invoke_signed)"
  );
  const driftUserInfo = await connection.getAccountInfo(driftUser);
  const onchainAuthority = new PublicKey(driftUserInfo.data.subarray(8, 40));
  record("drift user authority == Fund Authority PDA", onchainAuthority.equals(authority), authority.toBase58());

  // -- 3. deposit shares ----------------------------------------------------
  await send(
    new Transaction().add(
      ix("deposit", [
        meta(fund, 0, 1), meta(payer.publicKey, 1, 0), meta(usdcAta, 0, 1), meta(shareAta, 0, 1),
        meta(quoteVault, 0, 1), meta(shareMint, 0, 1), meta(authority, 0, 0),
        meta(driftUser, 0, 0), meta(USDC_SPOT_MARKET, 0, 0), meta(SOL_ORACLE, 0, 0), meta(USDC_ORACLE, 0, 0),
        meta(TOKEN_PROGRAM, 0, 0),
      ], u64(1_000_000_000n))
    ),
    [payer],
    "deposit 1,000 USDC"
  );
  const shares = await readTokenAmount(shareAta);
  record("deposit mints shares", shares === 1_000_000_000n, `${Number(shares) / 1e6} shares`);
  record("NAV after deposit", (await readNav(fund)) === 1_000_000_000n, `${Number(await readNav(fund)) / 1e6} USD`);

  // -- 4. refresh_nav -------------------------------------------------------
  await send(
    new Transaction().add(
      ix("refresh_nav", [
        meta(fund, 0, 1), meta(quoteVault, 0, 0), meta(driftUser, 0, 0),
        meta(USDC_SPOT_MARKET, 0, 0), meta(SOL_PERP_MARKET, 0, 0), meta(SOL_ORACLE, 0, 0), meta(USDC_ORACLE, 0, 0),
      ])
    ),
    [payer],
    "refresh_nav"
  );
  record("refresh_nav", (await readNav(fund)) === 1_000_000_000n, "idle-only NAV = 1,000");

  const openIx = (signer) =>
    ix("open_position", [
      meta(fund, 0, 1), meta(signer.publicKey, 1, 0), meta(authority, 0, 0), meta(quoteVault, 0, 0),
      meta(driftUser, 0, 1), meta(DRIFT_STATE, 0, 0), meta(SOL_PERP_MARKET, 0, 1),
      meta(USDC_SPOT_MARKET, 0, 1), meta(SOL_ORACLE, 0, 0), meta(USDC_ORACLE, 0, 0), meta(DRIFT_PROGRAM_ID, 0, 0),
    ], Buffer.concat([bool(true), u64(1n)]));

  // -- 5. negative: pause blocks opening -----------------------------------
  await send(
    new Transaction().add(ix("pause_fund", [meta(fund, 0, 1), meta(payer.publicKey, 1, 0)], bool(true))),
    [payer],
    "pause_fund"
  );
  await expectFailure("pause blocks open_position", () => send(new Transaction().add(openIx(payer)), [payer], "open (paused)"), "FundPaused");
  await send(
    new Transaction().add(ix("pause_fund", [meta(fund, 0, 1), meta(payer.publicKey, 1, 0)], bool(false))),
    [payer],
    "resume_fund"
  );

  // -- 6. negative: max leverage -------------------------------------------
  const solPrice = await readOraclePrice1e6(SOL_ORACLE);
  const overBase = (BigInt(3000) * 1_000_000n * 1_000_000_000n) / solPrice; // ~3,000 USD notional
  const overIx = ix("open_position", [
    meta(fund, 0, 1), meta(payer.publicKey, 1, 0), meta(authority, 0, 0), meta(quoteVault, 0, 0),
    meta(driftUser, 0, 1), meta(DRIFT_STATE, 0, 0), meta(SOL_PERP_MARKET, 0, 1),
    meta(USDC_SPOT_MARKET, 0, 1), meta(SOL_ORACLE, 0, 0), meta(USDC_ORACLE, 0, 0), meta(DRIFT_PROGRAM_ID, 0, 0),
  ], Buffer.concat([bool(true), u64(overBase)]));
  await expectFailure("max leverage blocks 3x open (cap 2x, NAV 1,000)", () => send(new Transaction().add(overIx), [payer], "open 3x"), "MaxLeverageExceeded");

  // -- 7. negative: non-manager cannot operate ------------------------------
  const stranger = Keypair.generate();
  await send(
    new Transaction().add(
      SystemProgram.transfer({ fromPubkey: payer.publicKey, toPubkey: stranger.publicKey, lamports: 50_000_000 })
    ),
    [payer],
    "fund stranger wallet"
  );
  await expectFailure("non-manager cannot open position", () => send(new Transaction().add(openIx(stranger)), [stranger], "open as stranger"), "Unauthorized");

  // -- 8. negative: manager cannot move vault USDC -------------------------
  await expectFailure(
    "manager cannot transfer vault USDC",
    () =>
      send(
        new Transaction().add(
          new TransactionInstruction({
            programId: TOKEN_PROGRAM,
            keys: [meta(quoteVault, 0, 1), meta(usdcAta, 0, 1), meta(payer.publicKey, 1, 0)],
            data: Buffer.concat([Buffer.from([3]), u64(1n)]),
          })
        ),
        [payer],
        "direct token transfer from vault"
      ),
    null
  );

  // -- 9. Drift collateral deposit (may be BLOCKED on this devnet) ----------
  try {
    await send(
      new Transaction().add(
        ix("deposit_collateral", [
          meta(fund, 0, 1), meta(payer.publicKey, 1, 0), meta(authority, 0, 0), meta(quoteVault, 0, 1),
          meta(driftUser, 0, 1), meta(driftUserStats, 0, 1), meta(DRIFT_STATE, 0, 0),
          meta(USDC_SPOT_VAULT, 0, 1), meta(USDC_SPOT_MARKET, 0, 1), meta(DEVNET_USDC_MINT, 0, 0),
          meta(SOL_ORACLE, 0, 0), meta(USDC_ORACLE, 0, 0),
          meta(TOKEN_PROGRAM, 0, 0), meta(DRIFT_PROGRAM_ID, 0, 0),
        ], u64(200_000_000n))
      ),
      [payer],
      "deposit_collateral 200 USDC"
    );
    record("deposit_collateral (Drift CPI)", true);
  } catch (e) {
    const logs = logsOf(e);
    const blocked = logs.includes("SpotMarketNotFound") || logs.includes("UnableToLoad") || logs.includes("Panicked");
    record("deposit_collateral (Drift CPI)", false, blocked ? "BLOCKED: deployed Drift program rejects its own spot market account" : logs.split("\n")[0].slice(0, 160));
  }

  // -- 10. redeem all shares ------------------------------------------------
  const balanceShares = await readTokenAmount(shareAta);
  await send(
    new Transaction().add(
      ix("withdraw", [
        meta(fund, 0, 1), meta(payer.publicKey, 1, 1), meta(shareAta, 0, 1), meta(usdcAta, 0, 1),
        meta(quoteVault, 0, 1), meta(shareMint, 0, 1), meta(authority, 0, 0),
        meta(driftUser, 0, 0), meta(USDC_SPOT_MARKET, 0, 0), meta(SOL_ORACLE, 0, 0), meta(USDC_ORACLE, 0, 0),
        meta(TOKEN_PROGRAM, 0, 0),
      ], u64(balanceShares))
    ),
    [payer],
    "withdraw all shares"
  );
  record("withdraw burns shares and returns USDC", (await readTokenAmount(shareAta)) === 0n && (await readNav(fund)) === 0n, "NAV → 0");

  // -- summary --------------------------------------------------------------
  console.log("\n================ MVP ACCEPTANCE ================");
  for (const r of results) console.log(`${r.ok ? "PASS" : "FAIL"}  ${r.name}${r.detail ? " — " + r.detail : ""}`);
  const failed = results.filter((r) => !r.ok);
  console.log(`\n${results.length - failed.length}/${results.length} checks passed`);

  const fs = require("fs");
  fs.mkdirSync("artifacts", { recursive: true });
  const artifact = {
    runAt: new Date().toISOString(),
    rpc: RPC,
    programId: PROGRAM_ID.toBase58(),
    wallet: payer.publicKey.toBase58(),
    fund: fund.toBase58(),
    fundAuthority: authority.toBase58(),
    driftUser: driftUser.toBase58(),
    results,
    txs,
  };
  const out = `artifacts/acceptance-${Date.now()}.json`;
  fs.writeFileSync(out, JSON.stringify(artifact, null, 2));
  log(`artifact: ${out}`);
  if (failed.length) process.exitCode = 1;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
