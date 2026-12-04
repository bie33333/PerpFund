use anchor_lang::prelude::*;

// ---------------------------------------------------------------------------
// Drift devnet (verified on-chain, see HLD.md §3)
// ---------------------------------------------------------------------------
pub const DRIFT_PROGRAM_ID: Pubkey = pubkey!("dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH");

pub const DRIFT_STATE: Pubkey = pubkey!("5zpq7DvB6UdFFvpmBPspGPNfUGoBRRCE2HHg5u3gxcsN");

pub const SOL_PERP_MARKET: Pubkey = pubkey!("8UJgxaiQx5nTrdDgph5FiahMmzduuLTLf5WmsPegYA6W");
pub const SOL_PERP_MARKET_INDEX: u16 = 0;

pub const USDC_SPOT_MARKET: Pubkey = pubkey!("6gMq3mRCKf8aP3ttTyYhuijVZ2LGi14oDsBbkgubfLB3");
pub const USDC_SPOT_MARKET_INDEX: u16 = 0;
pub const USDC_SPOT_VAULT: Pubkey = pubkey!("GXWqPpjQpdz7KZw9p7f5PX2eGxHAhvpNXiviFkAB8zXg");

pub const SOL_ORACLE: Pubkey = pubkey!("3m6i4RFWEDw2Ft4tFHPJtYgmpPe21k56M3FHeWYrgGBz");
pub const USDC_ORACLE: Pubkey = pubkey!("9VCioxmni2gDLv11qufWzT3RDERhQE4iY5Gf7NTfYyAV");

pub const DRIFT_SIGNER: Pubkey = pubkey!("JCNCMFXo5M5qwUPg2Utu1u6YWp3MbygxqBsBeXXJfrw");

pub const DEVNET_USDC_MINT: Pubkey = pubkey!("8zGuJQqwhZafTah7Uc7Z4tXRnguqkn5KLFAP8oV6PHe2");
pub const USDC_DECIMALS: u8 = 6;

// ---------------------------------------------------------------------------
// SPL token
// ---------------------------------------------------------------------------
pub const TOKEN_PROGRAM_ID: Pubkey = pubkey!("TokenkegQfeZyiNwAJbNbGKPFXCWuBvf9Ss623VQ5DA");
pub const TOKEN_ACCOUNT_LEN: usize = 165;
pub const MINT_ACCOUNT_LEN: usize = 82;

// ---------------------------------------------------------------------------
// PerpFund PDA seeds
// ---------------------------------------------------------------------------
pub const FUND_SEED: &[u8] = b"fund";
pub const FUND_AUTHORITY_SEED: &[u8] = b"fund_authority";
pub const QUOTE_VAULT_SEED: &[u8] = b"quote_vault";
pub const SHARE_MINT_SEED: &[u8] = b"share_mint";

// ---------------------------------------------------------------------------
// Precision (Drift math/constants.rs)
// ---------------------------------------------------------------------------
pub const PRICE_PRECISION: u128 = 1_000_000;
pub const BASE_PRECISION: u128 = 1_000_000_000;
pub const QUOTE_PRECISION: u128 = 1_000_000;
pub const SPOT_CUMULATIVE_INTEREST_PRECISION: u128 = 10_000_000_000;
pub const BPS_DENOMINATOR: u128 = 10_000;

// ---------------------------------------------------------------------------
// Drift instruction discriminators: sha256("global:<ix>")[..8]
// ---------------------------------------------------------------------------
pub const IX_INITIALIZE_USER_STATS: [u8; 8] = [0xfe, 0xf3, 0x48, 0x62, 0xfb, 0x82, 0xa8, 0xd5];
pub const IX_INITIALIZE_USER: [u8; 8] = [0x6f, 0x11, 0xb9, 0xfa, 0x3c, 0x7a, 0x26, 0xfe];
pub const IX_DEPOSIT: [u8; 8] = [0xf2, 0x23, 0xc6, 0x89, 0x52, 0xe1, 0xf2, 0xb6];
pub const IX_WITHDRAW: [u8; 8] = [0xb7, 0x12, 0x46, 0x9c, 0x94, 0x6d, 0xa1, 0x22];
pub const IX_PLACE_PERP_ORDER: [u8; 8] = [0x45, 0xa1, 0x5d, 0xca, 0x78, 0x7e, 0x4c, 0xb9];

// ---------------------------------------------------------------------------
// Drift account discriminators: sha256("account:<T>")[..8]
// ---------------------------------------------------------------------------
pub const ACCOUNT_USER: [u8; 8] = [0x9f, 0x75, 0x5f, 0xe3, 0xef, 0x97, 0x3a, 0xec];
pub const ACCOUNT_USER_STATS: [u8; 8] = [0xb0, 0xdf, 0x88, 0x1b, 0x7a, 0x4f, 0x20, 0xe3];
pub const ACCOUNT_SPOT_MARKET: [u8; 8] = [0x64, 0xb1, 0x08, 0x6b, 0xa8, 0x41, 0x41, 0x27];
pub const ACCOUNT_PERP_MARKET: [u8; 8] = [0x0a, 0xdf, 0x0c, 0x2c, 0x6b, 0xf5, 0x37, 0xf7];
pub const ACCOUNT_PYTH_LAZER_ORACLE: [u8; 8] = [0x9f, 0x07, 0xa1, 0xf9, 0x22, 0x51, 0x79, 0x85];

pub const ACCOUNT_STATE: [u8; 8] = [0xd8, 0x92, 0x6b, 0x5e, 0x68, 0x4b, 0xb6, 0xb1];
pub const STATE_ACCOUNT_LEN: usize = 992;

pub const RENT_SYSVAR_ID: Pubkey = pubkey!("SysvarRent111111111111111111111111111111111");
