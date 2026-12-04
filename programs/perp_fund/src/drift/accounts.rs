//! Minimal, offset-based readers for the Drift accounts we touch.
//!
//! Drift accounts are owned by the Drift program, so Anchor's
//! `AccountLoader<T>` (which checks `owner == this program`) cannot be used.
//! Instead we validate owner + discriminator manually and copy the exact byte
//! offsets of the fields we need into small owned structs.
//!
//! Offsets are derived from the Drift program sources (v2.162) and cross-checked
//! against Drift's own `SpotMarketMap` / `PerpMarketMap` index offsets (684 / 1160
//! in account data). See HLD.md §7.5.

use anchor_lang::prelude::*;

use crate::{
    constants::{ACCOUNT_PERP_MARKET, ACCOUNT_PYTH_LAZER_ORACLE, ACCOUNT_SPOT_MARKET, ACCOUNT_USER},
    error::PerpFundError,
};

/// Drift account sizes (`Size::SIZE`, discriminator included).
pub const USER_LEN: usize = 4376;
pub const SPOT_MARKET_LEN: usize = 776;
pub const PERP_MARKET_LEN: usize = 1216;
pub const PYTH_LAZER_ORACLE_LEN: usize = 48;

// User struct offsets inside the account data (8-byte discriminator included).
pub const USER_AUTHORITY_OFF: usize = 8;
pub const USER_SPOT_POSITIONS_OFF: usize = 8 + 96;
pub const USER_SPOT_POSITION_LEN: usize = 40;
pub const USER_PERP_POSITIONS_OFF: usize = 8 + 416;
pub const USER_PERP_POSITION_LEN: usize = 96;
pub const USER_SUB_ACCOUNT_ID_OFF: usize = 8 + 4338;

// PerpPosition offsets (relative to a position entry).
pub const PERP_BASE_AMOUNT_OFF: usize = 8;
pub const PERP_QUOTE_AMOUNT_OFF: usize = 16;
pub const PERP_QUOTE_ENTRY_AMOUNT_OFF: usize = 32;
pub const PERP_POSITION_MARKET_INDEX_OFF: usize = 92;
pub const PERP_POSITION_FLAG_OFF: usize = 95;

// SpotPosition offsets.
pub const SPOT_POSITION_SCALED_BALANCE_OFF: usize = 0;
pub const SPOT_POSITION_MARKET_INDEX_OFF: usize = 32;
pub const SPOT_POSITION_BALANCE_TYPE_OFF: usize = 34;

// SpotMarket offsets.
pub const SPOT_MARKET_INTEREST_OFF: usize = 8 + 456;
pub const SPOT_MARKET_DECIMALS_OFF: usize = 8 + 672;
pub const SPOT_MARKET_INDEX_OFF: usize = 8 + 676;

// PerpMarket offset used by Drift itself.
pub const PERP_MARKET_INDEX_OFF: usize = 1160;

// PythLazerOracle offsets.
pub const ORACLE_PRICE_OFF: usize = 8;
pub const ORACLE_PUBLISH_TIME_OFF: usize = 16;
pub const ORACLE_POSTED_SLOT_OFF: usize = 24;
pub const ORACLE_EXPONENT_OFF: usize = 32;
pub const ORACLE_CONF_OFF: usize = 40;

pub fn read_u16(data: &[u8], off: usize) -> Result<u16> {
    if off + 2 > data.len() {
        return err!(PerpFundError::MathOverflow);
    }
    Ok(u16::from_le_bytes([data[off], data[off + 1]]))
}

pub fn read_u32(data: &[u8], off: usize) -> Result<u32> {
    if off + 4 > data.len() {
        return err!(PerpFundError::MathOverflow);
    }
    let mut b = [0u8; 4];
    b.copy_from_slice(&data[off..off + 4]);
    Ok(u32::from_le_bytes(b))
}

pub fn read_i32(data: &[u8], off: usize) -> Result<i32> {
    if off + 4 > data.len() {
        return err!(PerpFundError::MathOverflow);
    }
    let mut b = [0u8; 4];
    b.copy_from_slice(&data[off..off + 4]);
    Ok(i32::from_le_bytes(b))
}

pub fn read_u64(data: &[u8], off: usize) -> Result<u64> {
    if off + 8 > data.len() {
        return err!(PerpFundError::MathOverflow);
    }
    let mut b = [0u8; 8];
    b.copy_from_slice(&data[off..off + 8]);
    Ok(u64::from_le_bytes(b))
}

pub fn read_i64(data: &[u8], off: usize) -> Result<i64> {
    if off + 8 > data.len() {
        return err!(PerpFundError::MathOverflow);
    }
    let mut b = [0u8; 8];
    b.copy_from_slice(&data[off..off + 8]);
    Ok(i64::from_le_bytes(b))
}

pub fn read_u128(data: &[u8], off: usize) -> Result<u128> {
    if off + 16 > data.len() {
        return err!(PerpFundError::MathOverflow);
    }
    let mut b = [0u8; 16];
    b.copy_from_slice(&data[off..off + 16]);
    Ok(u128::from_le_bytes(b))
}

pub fn read_pubkey(data: &[u8], off: usize) -> Result<Pubkey> {
    if off + 32 > data.len() {
        return err!(PerpFundError::MathOverflow);
    }
    let mut b = [0u8; 32];
    b.copy_from_slice(&data[off..off + 32]);
    Ok(Pubkey::new_from_array(b))
}

/// Validate that `ai` is owned by the Drift program, has the expected address,
/// is long enough and matches the expected account discriminator.
pub fn check_drift_account(
    ai: &AccountInfo,
    expected_key: &Pubkey,
    discriminator: &[u8; 8],
    min_len: usize,
) -> Result<()> {
    require_keys_eq!(*ai.key, *expected_key, PerpFundError::DriftAccountMismatch);
    require_keys_eq!(
        *ai.owner,
        crate::constants::DRIFT_PROGRAM_ID,
        PerpFundError::InvalidDriftAccount
    );
    let data = ai.try_borrow_data()?;
    require!(data.len() >= min_len, PerpFundError::InvalidDriftAccount);
    require!(&data[..8] == discriminator, PerpFundError::InvalidDriftAccount);
    Ok(())
}

#[derive(Clone, Copy, Debug, Default)]
pub struct PerpPosition {
    pub base_asset_amount: i64,
    pub quote_asset_amount: i64,
    pub quote_entry_amount: i64,
}

/// Owned snapshot of the Drift user fields we need.
#[derive(Clone, Copy, Debug, Default)]
pub struct DriftUser {
    pub authority: Pubkey,
    pub sub_account_id: u16,
    /// Scaled USDC deposit balance (may be 0 when everything is idle).
    pub usdc_scaled_balance: u64,
    pub perp_position: Option<PerpPosition>,
}

impl DriftUser {
    pub fn load(ai: &AccountInfo) -> Result<Self> {
        require_keys_eq!(
            *ai.owner,
            crate::constants::DRIFT_PROGRAM_ID,
            PerpFundError::InvalidDriftAccount
        );
        let data = ai.try_borrow_data()?;
        require!(data.len() >= USER_LEN, PerpFundError::InvalidDriftAccount);
        require!(&data[..8] == ACCOUNT_USER, PerpFundError::InvalidDriftAccount);

        let authority = read_pubkey(&data, USER_AUTHORITY_OFF)?;
        let sub_account_id = read_u16(&data, USER_SUB_ACCOUNT_ID_OFF)?;

        let mut usdc_scaled_balance = 0u64;
        for i in 0..8 {
            let off = USER_SPOT_POSITIONS_OFF + i * USER_SPOT_POSITION_LEN;
            let mi = read_u16(&data, off + SPOT_POSITION_MARKET_INDEX_OFF)?;
            let balance_type = data[off + SPOT_POSITION_BALANCE_TYPE_OFF];
            if mi == crate::constants::USDC_SPOT_MARKET_INDEX && balance_type == 0 {
                usdc_scaled_balance =
                    read_u64(&data, off + SPOT_POSITION_SCALED_BALANCE_OFF)?;
            }
        }

        let mut perp_position = None;
        for i in 0..8 {
            let off = USER_PERP_POSITIONS_OFF + i * USER_PERP_POSITION_LEN;
            let mi = read_u16(&data, off + PERP_POSITION_MARKET_INDEX_OFF)?;
            if mi == crate::constants::SOL_PERP_MARKET_INDEX {
                let base = read_i64(&data, off + PERP_BASE_AMOUNT_OFF)?;
                let flag = data[off + PERP_POSITION_FLAG_OFF];
                if base != 0 || flag != 0 {
                    perp_position = Some(PerpPosition {
                        base_asset_amount: base,
                        quote_asset_amount: read_i64(&data, off + PERP_QUOTE_AMOUNT_OFF)?,
                        quote_entry_amount: read_i64(
                            &data,
                            off + PERP_QUOTE_ENTRY_AMOUNT_OFF,
                        )?,
                    });
                }
            }
        }

        Ok(Self {
            authority,
            sub_account_id,
            usdc_scaled_balance,
            perp_position,
        })
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct DriftSpotMarket {
    pub market_index: u16,
    pub decimals: u32,
    pub cumulative_deposit_interest: u128,
}

impl DriftSpotMarket {
    pub fn load(ai: &AccountInfo, expected_key: &Pubkey) -> Result<Self> {
        check_drift_account(ai, expected_key, &ACCOUNT_SPOT_MARKET, SPOT_MARKET_LEN)?;
        let data = ai.try_borrow_data()?;
        Ok(Self {
            market_index: read_u16(&data, SPOT_MARKET_INDEX_OFF)?,
            decimals: read_u32(&data, SPOT_MARKET_DECIMALS_OFF)?,
            cumulative_deposit_interest: read_u128(&data, SPOT_MARKET_INTEREST_OFF)?,
        })
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct DriftPerpMarket {
    pub market_index: u16,
}

impl DriftPerpMarket {
    pub fn load(ai: &AccountInfo, expected_key: &Pubkey) -> Result<Self> {
        check_drift_account(ai, expected_key, &ACCOUNT_PERP_MARKET, PERP_MARKET_LEN)?;
        let data = ai.try_borrow_data()?;
        Ok(Self {
            market_index: read_u16(&data, PERP_MARKET_INDEX_OFF)?,
        })
    }
}

#[derive(Clone, Copy, Debug, Default)]
pub struct PythLazerOracle {
    pub price: i64,
    pub publish_time: u64,
    pub posted_slot: u64,
    pub exponent: i32,
    pub conf: u64,
}

impl PythLazerOracle {
    pub fn load(ai: &AccountInfo, expected_key: &Pubkey) -> Result<Self> {
        check_drift_account(
            ai,
            expected_key,
            &ACCOUNT_PYTH_LAZER_ORACLE,
            PYTH_LAZER_ORACLE_LEN,
        )?;
        let data = ai.try_borrow_data()?;
        Ok(Self {
            price: read_i64(&data, ORACLE_PRICE_OFF)?,
            publish_time: read_u64(&data, ORACLE_PUBLISH_TIME_OFF)?,
            posted_slot: read_u64(&data, ORACLE_POSTED_SLOT_OFF)?,
            exponent: read_i32(&data, ORACLE_EXPONENT_OFF)?,
            conf: read_u64(&data, ORACLE_CONF_OFF)?,
        })
    }
}
