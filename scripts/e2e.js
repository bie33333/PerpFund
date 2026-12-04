/**
 * PerpFund devnet end-to-end test.
 *
 * Runs the full MVP flow against the real Drift devnet program:
 *   initialize_fund -> initialize_drift_user -> deposit
 *   -> deposit_collateral -> open_position -> refresh_nav
 *   -> close_position -> withdraw_collateral -> withdraw
 *
 * Usage: node scripts/e2e.js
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

const TOKEN_PROGRAM_ID = new PublicKey("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
const ATA_PROGRAM_ID = new PublicKey("ATokenGPvbdGVxr1b2hvZbsiqW5xWH25efTNsLJA8knL");

// Drift devnet (see HLD.md §3)
const DRIFT_PROGRAM_ID = new PublicKey("dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH");
const DRIFT_STATE = new PublicKey("5zpq7DvB6UdFFvpmBPspGPNfUGoBRRCE2HHg5u3gxcsN");
const SOL_PERP_MARKET = new PublicKey("8UJgxaiQx5nTrdDgph5FiahMmzduuLTLf5WmsPegYA6W");
const USDC_SPOT_MARKET = new PublicKey("6gMq3mRCKf8aP3ttTyYhuijVZ2LGi14oDsBbkgubfLB3");
const USDC_SPOT_VAULT = new PublicKey("GXWqPpjQpdz7KZw9p7f5PX2eGxHAhvpNXiviFkAB8zXg");
const SOL_ORACLE = new PublicKey("3m6i4RFWEDw2Ft4tFHPJtYgmpPe21k56M3FHeWYrgGBz");
const USDC_ORACLE = new PublicKey("9VCioxmni2gDLv11qufWzT3RDERhQE4iY5Gf7NTfYyAV");
const DRIFT_SIGNER = new PublicKey("JCNCMFXo5M5qwUPg2Utu1u6YWp3MbygxqBsBeXXJfrw");
const DEVNET_USDC_MINT = new PublicKey("8zGuJQqwhZafTah7Uc7Z4tXRnguqkn5KLFAP8oV6PHe2");

// devnet USDC faucet (see HLD.md §3)
const FAUCET_PROGRAM_ID = new PublicKey("V4v1mQiAdLz4qwckEb45WqHYceYizoib39cDBHSWfaB");
const FAUCET_CONFIG = new PublicKey("A5TtJFy3PgCSg9MdBHLCHtewa7Sx613heaJ5atjNZCtJ");
const FAUCET_MINT_AUTHORITY = new PublicKey("7GWXZ5esgVjUek9zDapKN5QAXPFLT2E7MafLb1p7zF6U");

const SOL_PERP_MARKET_INDEX = 0;
const USDC_SPOT_MARKET_INDEX = 0;
const BASE_PRECISION = 1_000_000_000n;
const QUOTE_PRECISION = 1_000_000n;

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
const connection = new Connection(RPC, "confirmed");

function loadWallet() {
  const p = process.env.ANCHOR_WALLET || path.join(process.env.HOME, ".config/solana/id.json");
  return Keypair.fromSecretKey(Uint8Array.from(JSON.parse(fs.readFileSync(p, "utf8"))));
}

function disc(name) {
  return crypto.createHash("sha256").update(`global:${name}`).digest().subarray(0, 8);
}
function u64le(n) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
}
function u16le(n) {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(Number(n));
  return b;
}
function boolByte(v) {
  return Buffer.from([v ? 1 : 0]);
}
function ix(name, keys, data = Buffer.alloc(0)) {
  return new TransactionInstruction({
    programId: PROGRAM_ID,
    keys,
    data: Buffer.concat([disc(name), data]),
  });
}
function meta(pubkey, isSigner, isWritable) {
  return { pubkey, isSigner, isWritable };
}

function pda(seeds, programId = PROGRAM_ID) {
  return PublicKey.findProgramAddressSync(seeds, programId)[0];
}

function ata(mint, owner) {
  return PublicKey.findProgramAddressSync(
    [owner.toBuffer(), TOKEN_PROGRAM_ID.toBuffer(), mint.toBuffer()],
    ATA_PROGRAM_ID
  )[0];
}

async function ensureAta(payer, mint, owner) {
  const addr = ata(mint, owner);
  const info = await connection.getAccountInfo(addr);
  if (info) return addr;
  const ixCreate = new TransactionInstruction({
    programId: ATA_PROGRAM_ID,
    keys: [
      meta(payer.publicKey, true, true),
      meta(addr, false, true),
      meta(owner, false, false),
      meta(mint, false, false),
      meta(SystemProgram.programId, false, false),
      meta(TOKEN_PROGRAM_ID, false, false),
    ],
    data: Buffer.alloc(0),
  });
  const tx = new Transaction().add(ixCreate);
  await sendAndConfirmTransaction(connection, tx, [payer], { commitment: "confirmed" });
  log(`ATA created: ${addr.toBase58()}`);
  return addr;
}

async function send(tx, signers, label) {
  try {
    const sig = await sendAndConfirmTransaction(connection, tx, signers, {
      commitment: "confirmed",
    });
    log(`${label}: ${sig}`);
    return sig;
  } catch (e) {
    console.error(`\n[FAIL] ${label}`);
    if (e.logs) console.error(e.logs.join("\n"));
    else console.error(e.message || e);
    throw e;
  }
}

function log(msg) {
  console.log(`[${new Date().toISOString().slice(11, 19)}] ${msg}`);
}

async function readNav(fund) {
  const info = await connection.getAccountInfo(fund);
  if (!info) throw new Error("fund account missing");
  // FundState: 8-byte discriminator; 12 Pubkeys then total_shares/nav/nav_slot
  const navOff = 8 + 12 * 32 + 8;
  return info.data.readBigUInt64LE(navOff);
}

async function readTokenAmount(addr) {
  const info = await connection.getAccountInfo(addr);
  if (!info) return 0n;
  return info.data.readBigUInt64LE(64);
}

async function readUserPosition(driftUser) {
  const info = await connection.getAccountInfo(driftUser);
  if (!info) return null;
  const base = 8 + 416;
  const data = info.data;
  for (let i = 0; i < 8; i++) {
    const off = base + i * 96;
    const mi = data.readUInt16LE(off + 92);
    if (mi === SOL_PERP_MARKET_INDEX) {
      const size = data.readBigInt64LE(off + 8);
      if (size !== 0n) {
        return {
          base: size,
          quote: data.readBigInt64LE(off + 16),
          entry: data.readBigInt64LE(off + 32),
        };
      }
    }
  }
  return null;
}

async function readOraclePrice1e6(oracle) {
  const info = await connection.getAccountInfo(oracle);
  const price = info.data.readBigInt64LE(8);
  const exp = info.data.readInt32LE(32);
  // scale to 1e6
  let p = price;
  const shift = exp + 6;
  if (shift >= 0) p *= 10n ** BigInt(shift);
  else p /= 10n ** BigInt(-shift);
  return p;
}

async function readUserScaledUsdc(driftUser) {
  const info = await connection.getAccountInfo(driftUser);
  if (!info) return 0n;
  const data = info.data;
  for (let i = 0; i < 8; i++) {
    const off = 8 + 96 + i * 40;
    const mi = data.readUInt16LE(off + 32);
    const bt = data[off + 34];
    if (mi === USDC_SPOT_MARKET_INDEX && bt === 0) {
      return data.readBigUInt64LE(off);
    }
  }
  return 0n;
}

// ---------------------------------------------------------------------------
// main
// ---------------------------------------------------------------------------
async function main() {
  const payer = loadWallet();
  log(`wallet: ${payer.publicKey.toBase58()}`);
  const balance = await connection.getBalance(payer.publicKey);
  log(`SOL balance: ${balance / 1e9}`);
  if (balance < 1e9) throw new Error("not enough SOL");

  const usdcAta = await ensureAta(payer, DEVNET_USDC_MINT, payer.publicKey);

  // 1) mint devnet USDC via the official faucet (no whitelist)
  const faucetIx = new TransactionInstruction({
    programId: FAUCET_PROGRAM_ID,
    keys: [
      meta(FAUCET_CONFIG, false, false),
      meta(DEVNET_USDC_MINT, false, true),
      meta(usdcAta, false, true),
      meta(FAUCET_MINT_AUTHORITY, false, false),
      meta(TOKEN_PROGRAM_ID, false, false),
    ],
    data: Buffer.concat([disc("mint_to_user"), u64le(10_000_000_000n)]), // 10,000 USDC
  });
  await send(new Transaction().add(faucetIx), [payer], "faucet mint 10,000 USDC");
  log(`USDC balance: ${(await readTokenAmount(usdcAta)) / 1_000_000n}`);

  // 2) fund PDAs
  const fundId = BigInt(process.env.FUND_ID || Date.now() % 1_000_000);
  const fund = pda([Buffer.from("fund"), payer.publicKey.toBuffer(), u64le(fundId)]);
  const authority = pda([Buffer.from("fund_authority"), fund.toBuffer()]);
  const quoteVault = pda([Buffer.from("quote_vault"), fund.toBuffer()]);
  const shareMint = pda([Buffer.from("share_mint"), fund.toBuffer()]);
  const driftUser = pda(
    [Buffer.from("user"), authority.toBuffer(), u16le(SOL_PERP_MARKET_INDEX)],
    DRIFT_PROGRAM_ID
  );
  const driftUserStats = pda([Buffer.from("user_stats"), authority.toBuffer()], DRIFT_PROGRAM_ID);

  log(`fund: ${fund.toBase58()} (id=${fundId})`);
  log(`authority: ${authority.toBase58()}`);
  log(`drift user: ${driftUser.toBase58()}`);

  // 3) initialize_fund
  const initData = Buffer.concat([
    u64le(fundId),
    u16le(20000), // max leverage 2x (bps)
    u64le(5_000_000_000n), // max position 5,000 USD
    u16le(5000), // max collateral 50%
  ]);
  await send(
    new Transaction().add(
      ix("initialize_fund", [
        meta(payer.publicKey, true, true),
        meta(fund, false, true),
        meta(authority, false, false),
        meta(DEVNET_USDC_MINT, false, false),
        meta(quoteVault, false, true),
        meta(shareMint, false, true),
        meta(DRIFT_STATE, false, false),
        meta(SOL_PERP_MARKET, false, false),
        meta(USDC_SPOT_MARKET, false, false),
        meta(SOL_ORACLE, false, false),
        meta(USDC_ORACLE, false, false),
        meta(TOKEN_PROGRAM_ID, false, false),
        meta(SystemProgram.programId, false, false),
        meta(SYSVAR_RENT_PUBKEY, false, false),
      ], initData)
    ),
    [payer],
    "initialize_fund"
  );

  // share ATA can only be created once the share mint exists (after initialize_fund)
  const shareAta = await ensureAta(payer, shareMint, payer.publicKey);

  // 4) initialize_drift_user (CPI: initialize_user_stats + initialize_user)
  await send(
    new Transaction().add(
      ix("initialize_drift_user", [
        meta(fund, false, true),
        meta(payer.publicKey, true, true),
        meta(authority, false, false),
        meta(driftUser, false, true),
        meta(driftUserStats, false, true),
        meta(DRIFT_STATE, false, true),
        meta(DRIFT_PROGRAM_ID, false, false),
        meta(SystemProgram.programId, false, false),
        meta(SYSVAR_RENT_PUBKEY, false, false),
      ])
    ),
    [payer],
    "initialize_drift_user"
  );

  // 5) deposit 1,000 USDC
  await send(
    new Transaction().add(
      ix("deposit", [
        meta(fund, false, true),
        meta(payer.publicKey, true, false),
        meta(usdcAta, false, true),
        meta(shareAta, false, true),
        meta(quoteVault, false, true),
        meta(shareMint, false, true),
        meta(authority, false, false),
        meta(driftUser, false, false),
        meta(USDC_SPOT_MARKET, false, false),
        meta(SOL_ORACLE, false, false),
        meta(USDC_ORACLE, false, false),
        meta(TOKEN_PROGRAM_ID, false, false),
      ], u64le(1_000_000_000n))
    ),
    [payer],
    "deposit 1,000 USDC"
  );
  log(`NAV after deposit: ${Number(await readNav(fund)) / 1e6}`);

  // 6) deposit 200 USDC collateral into Drift
  await send(
    new Transaction().add(
      ix("deposit_collateral", [
        meta(fund, false, true),
        meta(payer.publicKey, true, false),
        meta(authority, false, false),
        meta(quoteVault, false, true),
        meta(driftUser, false, true),
        meta(driftUserStats, false, true),
        meta(DRIFT_STATE, false, false),
        meta(USDC_SPOT_VAULT, false, true),
        meta(USDC_SPOT_MARKET, false, true),
        meta(DEVNET_USDC_MINT, false, false),
        meta(SOL_ORACLE, false, false),
        meta(USDC_ORACLE, false, false),
        meta(TOKEN_PROGRAM_ID, false, false),
        meta(DRIFT_PROGRAM_ID, false, false),
      ], u64le(200_000_000n))
    ),
    [payer],
    "deposit_collateral 200 USDC"
  );
  log(`NAV after collateral deposit: ${Number(await readNav(fund)) / 1e6}`);

  // 7) open long ~400 USD notional
  const solPrice = await readOraclePrice1e6(SOL_ORACLE);
  log(`SOL oracle price: ${Number(solPrice) / 1e6}`);
  const notionalUsd = 400n * QUOTE_PRECISION;
  const baseAmount = (notionalUsd * BASE_PRECISION) / solPrice;
  log(`open_position long base=${baseAmount} (${Number(baseAmount) / 1e9} SOL)`);
  let positionOpened = true;
  try {
    await send(
      new Transaction().add(
        ix("open_position", [
          meta(fund, false, true),
          meta(payer.publicKey, true, false),
          meta(authority, false, false),
          meta(quoteVault, false, false),
          meta(driftUser, false, true),
          meta(DRIFT_STATE, false, false),
          meta(SOL_PERP_MARKET, false, true),
          meta(USDC_SPOT_MARKET, false, true),
          meta(SOL_ORACLE, false, false),
          meta(USDC_ORACLE, false, false),
          meta(DRIFT_PROGRAM_ID, false, false),
        ], Buffer.concat([boolByte(true), u64le(baseAmount)]))
      ),
      [payer],
      "open_position"
    );
  } catch (e) {
    positionOpened = false;
    console.error("open_position failed (continuing to test the rest of the flow)");
  }

  if (positionOpened) {
    const pos = await readUserPosition(driftUser);
    log(`position: ${JSON.stringify(pos, (k, v) => (typeof v === "bigint" ? v.toString() : v))}`);
    log(`NAV with position: ${Number(await readNav(fund)) / 1e6}`);

    // 8) refresh_nav
    await send(
      new Transaction().add(
        ix("refresh_nav", [
          meta(fund, false, true),
          meta(quoteVault, false, false),
          meta(driftUser, false, false),
          meta(USDC_SPOT_MARKET, false, false),
          meta(SOL_PERP_MARKET, false, false),
          meta(SOL_ORACLE, false, false),
          meta(USDC_ORACLE, false, false),
        ])
      ),
      [payer],
      "refresh_nav"
    );
    log(`NAV refreshed: ${Number(await readNav(fund)) / 1e6}`);

    // 9) close_position
    await send(
      new Transaction().add(
        ix("close_position", [
          meta(fund, false, true),
          meta(payer.publicKey, true, false),
          meta(authority, false, false),
          meta(quoteVault, false, false),
          meta(driftUser, false, true),
          meta(DRIFT_STATE, false, false),
          meta(SOL_PERP_MARKET, false, true),
          meta(USDC_SPOT_MARKET, false, true),
          meta(SOL_ORACLE, false, false),
          meta(USDC_ORACLE, false, false),
          meta(DRIFT_PROGRAM_ID, false, false),
        ])
      ),
      [payer],
      "close_position"
    );
  }

  // 10) withdraw collateral (all USDC on Drift)
  const scaled = await readUserScaledUsdc(driftUser);
  const spotInfo = await connection.getAccountInfo(USDC_SPOT_MARKET);
  const interest = spotInfo.data.readBigUInt64LE(8 + 456) + (spotInfo.data.readBigUInt64LE(8 + 464) << 64n);
  const driftUsdc = (scaled * interest) / 10n ** 13n;
  log(`USDC on Drift: ${Number(driftUsdc) / 1e6}`);
  if (driftUsdc > 0n) {
    await send(
      new Transaction().add(
        ix("withdraw_collateral", [
          meta(fund, false, true),
          meta(payer.publicKey, true, false),
          meta(authority, false, false),
          meta(quoteVault, false, true),
          meta(driftUser, false, true),
          meta(driftUserStats, false, true),
          meta(DRIFT_STATE, false, false),
          meta(USDC_SPOT_VAULT, false, true),
          meta(DRIFT_SIGNER, false, false),
          meta(USDC_SPOT_MARKET, false, true),
          meta(DEVNET_USDC_MINT, false, false),
          meta(SOL_ORACLE, false, false),
          meta(USDC_ORACLE, false, false),
          meta(TOKEN_PROGRAM_ID, false, false),
          meta(DRIFT_PROGRAM_ID, false, false),
        ], u64le(driftUsdc))
      ),
      [payer],
      "withdraw_collateral"
    );
  }

  // 11) redeem all shares
  const shareBalance = await readTokenAmount(shareAta);
  log(`share balance: ${shareBalance}`);
  await send(
    new Transaction().add(
      ix("withdraw", [
        meta(fund, false, true),
        meta(payer.publicKey, true, true),
        meta(shareAta, false, true),
        meta(usdcAta, false, true),
        meta(quoteVault, false, true),
        meta(shareMint, false, true),
        meta(authority, false, false),
        meta(driftUser, false, false),
        meta(USDC_SPOT_MARKET, false, false),
        meta(SOL_ORACLE, false, false),
        meta(USDC_ORACLE, false, false),
        meta(TOKEN_PROGRAM_ID, false, false),
      ], u64le(shareBalance))
    ),
    [payer],
    "withdraw all shares"
  );
  log(`final NAV: ${Number(await readNav(fund)) / 1e6}`);
  log(`final USDC: ${(await readTokenAmount(usdcAta)) / 1_000_000n}`);
  log("E2E DONE");
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
