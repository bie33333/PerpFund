/**
 * PerpFund browser client (UMD).
 *
 * Works in the browser (uses window.solanaWeb3 from the vendored IIFE bundle)
 * and in Node (module.exports, requires @solana/web3.js) so the instruction
 * builders can be unit-tested.
 */
(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("@solana/web3.js"));
  } else {
    root.PerpFundClient = factory(root.solanaWeb3);
  }
})(typeof self !== "undefined" ? self : this, function (web3) {
  const { PublicKey, Transaction, TransactionInstruction, SystemProgram, SYSVAR_RENT_PUBKEY } = web3;
  const crypto = typeof require === "function" ? require("crypto") : null;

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
  const USDC_MINT = new PublicKey("8zGuJQqwhZafTah7Uc7Z4tXRnguqkn5KLFAP8oV6PHe2");

  const FAUCET_PROGRAM = new PublicKey("V4v1mQiAdLz4qwckEb45WqHYceYizoib39cDBHSWfaB");
  const FAUCET_CONFIG = new PublicKey("A5TtJFy3PgCSg9MdBHLCHtewa7Sx613heaJ5atjNZCtJ");
  const FAUCET_MINT_AUTHORITY = new PublicKey("7GWXZ5esgVjUek9zDapKN5QAXPFLT2E7MafLb1p7zF6U");

  const FUND_ID_DEFAULT = 0;

  function sha256(bytes) {
    if (crypto) return crypto.createHash("sha256").update(bytes).digest();
    // Browser: synchronous SHA-256 fallback (small inputs only).
    return sha256Sync(bytes);
  }

  function sha256Sync(bytes) {
    const K = [
      0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
      0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
      0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
      0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
      0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
      0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
      0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
      0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
    ];
    let H = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    const msg = Array.from(bytes);
    const bitLen = msg.length * 8;
    msg.push(0x80);
    while ((msg.length * 8) % 512 !== 448) msg.push(0);
    for (let i = 7; i >= 0; i--) msg.push((bitLen / Math.pow(2, i * 8)) & 0xff);
    const w = new Array(64);
    for (let off = 0; off < msg.length; off += 64) {
      for (let i = 0; i < 16; i++) {
        w[i] = (msg[off + i * 4] << 24) | (msg[off + i * 4 + 1] << 16) | (msg[off + i * 4 + 2] << 8) | msg[off + i * 4 + 3];
      }
      for (let i = 16; i < 64; i++) {
        const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
        const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
        w[i] = (w[i - 16] + s0 + w[i - 7] + s1) | 0;
      }
      let [a, b, c, d, e, f, g, h] = H;
      for (let i = 0; i < 64; i++) {
        const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const t1 = (h + S1 + ch + K[i] + w[i]) | 0;
        const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const t2 = (S0 + maj) | 0;
        h = g; g = f; f = e; e = (d + t1) | 0;
        d = c; c = b; b = a; a = (t1 + t2) | 0;
      }
      H = [H[0] + a, H[1] + b, H[2] + c, H[3] + d, H[4] + e, H[5] + f, H[6] + g, H[7] + h].map((x) => x | 0);
    }
    const out = new Uint8Array(32);
    H.forEach((x, i) => {
      out[i * 4] = (x >>> 24) & 0xff;
      out[i * 4 + 1] = (x >>> 16) & 0xff;
      out[i * 4 + 2] = (x >>> 8) & 0xff;
      out[i * 4 + 3] = x & 0xff;
    });
    return out;
  }

  const disc = (name) => Buffer.from(sha256(Buffer.from(`global:${name}`)).slice(0, 8));
  const u64 = (n) => {
    const b = Buffer.alloc(8);
    b.writeBigUInt64LE(BigInt(n));
    return b;
  };
  const u16 = (n) => {
    const b = Buffer.alloc(2);
    b.writeUInt16LE(Number(n));
    return b;
  };
  const bool = (v) => Buffer.from([v ? 1 : 0]);
  const meta = (pubkey, isSigner, isWritable) => ({ pubkey, isSigner, isWritable });
  const pda = (seeds, pid = PROGRAM_ID) => PublicKey.findProgramAddressSync(seeds, pid)[0];
  const ata = (mint, owner) =>
    PublicKey.findProgramAddressSync([owner.toBuffer(), TOKEN_PROGRAM.toBuffer(), mint.toBuffer()], ATA_PROGRAM)[0];

  function ix(programId, keys, data) {
    return new TransactionInstruction({ programId, keys, data });
  }
  function programIx(name, keys, data = Buffer.alloc(0)) {
    return ix(PROGRAM_ID, keys, Buffer.concat([disc(name), data]));
  }

  function fundPdas(wallet, fundId) {
    const fund = pda([Buffer.from("fund"), wallet.toBuffer(), u64(fundId)]);
    const authority = pda([Buffer.from("fund_authority"), fund.toBuffer()]);
    const quoteVault = pda([Buffer.from("quote_vault"), fund.toBuffer()]);
    const shareMint = pda([Buffer.from("share_mint"), fund.toBuffer()]);
    const driftUser = pda([Buffer.from("user"), authority.toBuffer(), u16(0)], DRIFT_PROGRAM_ID);
    const driftUserStats = pda([Buffer.from("user_stats"), authority.toBuffer()], DRIFT_PROGRAM_ID);
    return { fund, authority, quoteVault, shareMint, driftUser, driftUserStats };
  }

  function createAtaIx(payer, mint, owner) {
    const address = ata(mint, owner);
    return {
      address,
      instruction: ix(ATA_PROGRAM, [
        meta(payer, true, true),
        meta(address, false, true),
        meta(owner, false, false),
        meta(mint, false, false),
        meta(SystemProgram.programId, false, false),
        meta(TOKEN_PROGRAM, false, false),
      ], Buffer.alloc(0)),
    };
  }

  function faucetIx(wallet) {
    const usdcAta = ata(USDC_MINT, wallet);
    return {
      usdcAta,
      instruction: ix(FAUCET_PROGRAM, [
        meta(FAUCET_CONFIG, false, false),
        meta(USDC_MINT, false, true),
        meta(usdcAta, false, true),
        meta(FAUCET_MINT_AUTHORITY, false, false),
        meta(TOKEN_PROGRAM, false, false),
      ], Buffer.concat([disc("mint_to_user"), u64(1_000_000_000)])),
    };
  }

  function initializeFundIx(creator, fundId, maxLeverageBps, maxPositionUsd, maxCollateralBps) {
    const { fund, authority, quoteVault, shareMint } = fundPdas(creator, fundId);
    return {
      fund,
      instruction: programIx("initialize_fund", [
        meta(creator, true, true),
        meta(fund, false, true),
        meta(authority, false, false),
        meta(USDC_MINT, false, false),
        meta(quoteVault, false, true),
        meta(shareMint, false, true),
        meta(DRIFT_STATE, false, false),
        meta(SOL_PERP_MARKET, false, false),
        meta(USDC_SPOT_MARKET, false, false),
        meta(SOL_ORACLE, false, false),
        meta(USDC_ORACLE, false, false),
        meta(TOKEN_PROGRAM, false, false),
        meta(SystemProgram.programId, false, false),
        meta(SYSVAR_RENT_PUBKEY, false, false),
      ], Buffer.concat([
        u64(fundId),
        u16(maxLeverageBps),
        u64(maxPositionUsd),
        u16(maxCollateralBps),
      ])),
    };
  }

  function initializeDriftUserIx(manager, fundId) {
    const p = fundPdas(manager, fundId);
    return programIx("initialize_drift_user", [
      meta(p.fund, false, true),
      meta(manager, true, true),
      meta(p.authority, false, false),
      meta(p.driftUser, false, true),
      meta(p.driftUserStats, false, true),
      meta(DRIFT_STATE, false, true),
      meta(DRIFT_PROGRAM_ID, false, false),
      meta(SystemProgram.programId, false, false),
      meta(SYSVAR_RENT_PUBKEY, false, false),
    ]);
  }

  function depositIx(investor, fundId, amount) {
    const p = fundPdas(investor, fundId);
    const usdcAta = ata(USDC_MINT, investor);
    const shareAta = ata(p.shareMint, investor);
    return {
      usdcAta,
      shareAta,
      instruction: programIx("deposit", [
        meta(p.fund, false, true),
        meta(investor, true, false),
        meta(usdcAta, false, true),
        meta(shareAta, false, true),
        meta(p.quoteVault, false, true),
        meta(p.shareMint, false, true),
        meta(p.authority, false, false),
        meta(p.driftUser, false, false),
        meta(USDC_SPOT_MARKET, false, false),
        meta(SOL_ORACLE, false, false),
        meta(USDC_ORACLE, false, false),
        meta(TOKEN_PROGRAM, false, false),
      ], u64(amount)),
    };
  }

  function withdrawIx(investor, fundId, shares) {
    const p = fundPdas(investor, fundId);
    const usdcAta = ata(USDC_MINT, investor);
    const shareAta = ata(p.shareMint, investor);
    return {
      usdcAta,
      shareAta,
      instruction: programIx("withdraw", [
        meta(p.fund, false, true),
        meta(investor, true, true),
        meta(shareAta, false, true),
        meta(usdcAta, false, true),
        meta(p.quoteVault, false, true),
        meta(p.shareMint, false, true),
        meta(p.authority, false, false),
        meta(p.driftUser, false, false),
        meta(USDC_SPOT_MARKET, false, false),
        meta(SOL_ORACLE, false, false),
        meta(USDC_ORACLE, false, false),
        meta(TOKEN_PROGRAM, false, false),
      ], u64(shares)),
    };
  }

  function pauseFundIx(manager, fundId, paused) {
    const p = fundPdas(manager, fundId);
    return programIx("pause_fund", [
      meta(p.fund, false, true),
      meta(manager, true, false),
    ], bool(paused));
  }

  function refreshNavIx(manager, fundId) {
    const p = fundPdas(manager, fundId);
    return programIx("refresh_nav", [
      meta(p.fund, false, true),
      meta(p.quoteVault, false, false),
      meta(p.driftUser, false, false),
      meta(USDC_SPOT_MARKET, false, false),
      meta(SOL_PERP_MARKET, false, false),
      meta(SOL_ORACLE, false, false),
      meta(USDC_ORACLE, false, false),
    ]);
  }

  const FUND_STATUS = ["Active", "Paused", "Closed"];

  /** Decode the Anchor `FundState` account (Borsh, packed). */
  function decodeFundState(data) {
    if (!data || data.length < 444) return null;
    const off = 8;
    const pk = (o) => new PublicKey(data.subarray(o, o + 32));
    const u64at = (o) => data.readBigUInt64LE(o);
    const u16at = (o) => data.readUInt16LE(o);
    return {
      creator: pk(off),
      manager: pk(off + 32),
      shareMint: pk(off + 64),
      quoteMint: pk(off + 96),
      quoteVault: pk(off + 128),
      driftUser: pk(off + 160),
      driftUserStats: pk(off + 192),
      driftSigner: pk(off + 224),
      perpMarket: pk(off + 256),
      spotMarket: pk(off + 288),
      solOracle: pk(off + 320),
      usdcOracle: pk(off + 352),
      totalShares: u64at(off + 384),
      nav: u64at(off + 392),
      navSlot: u64at(off + 400),
      maxLeverageBps: u16at(off + 408),
      maxPositionSizeUsd: u64at(off + 410),
      maxCollateralBps: u16at(off + 418),
      status: data[off + 420],
      statusLabel: FUND_STATUS[data[off + 420]] || "Unknown",
      subAccountId: u16at(off + 421),
      driftInitialized: data[off + 423] === 1,
    };
  }

  function tokenAmount(data) {
    if (!data || data.length < 72) return 0n;
    return data.readBigUInt64LE(64);
  }

  function fmtUsd(v) {
    return (Number(v) / 1e6).toLocaleString(undefined, { maximumFractionDigits: 2 });
  }

  return {
    PROGRAM_ID,
    TOKEN_PROGRAM,
    ATA_PROGRAM,
    DRIFT_PROGRAM_ID,
    DRIFT_STATE,
    SOL_PERP_MARKET,
    USDC_SPOT_MARKET,
    USDC_SPOT_VAULT,
    SOL_ORACLE,
    USDC_ORACLE,
    DRIFT_SIGNER,
    USDC_MINT,
    FAUCET_PROGRAM,
    FAUCET_CONFIG,
    FAUCET_MINT_AUTHORITY,
    FUND_ID_DEFAULT,
    fundPdas,
    ata,
    pda,
    createAtaIx,
    faucetIx,
    initializeFundIx,
    initializeDriftUserIx,
    depositIx,
    withdrawIx,
    pauseFundIx,
    refreshNavIx,
    decodeFundState,
    tokenAmount,
    fmtUsd,
  };
});
