//! Hand-written Drift CPI instruction builders.
//!
//! The Drift program's on-chain instructions are invoked through raw
//! `Instruction`s: an 8-byte discriminator followed by borsh-encoded args.
//! Account order matches the Drift `#[derive(Accounts)]` structs exactly.

use anchor_lang::prelude::*;
use anchor_lang::solana_program::instruction::{AccountMeta, Instruction};
use anchor_lang::solana_program::system_program;

use crate::constants::*;

pub fn system_program_id() -> Pubkey {
    system_program::ID
}

pub fn rent_sysvar_id() -> Pubkey {
    RENT_SYSVAR_ID
}

pub fn initialize_user_stats_ix(
    user_stats: Pubkey,
    state: Pubkey,
    authority: Pubkey,
    payer: Pubkey,
) -> Instruction {
    Instruction {
        program_id: DRIFT_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(user_stats, false),
            AccountMeta::new(state, false),
            AccountMeta::new_readonly(authority, true),
            AccountMeta::new(payer, true),
            AccountMeta::new_readonly(rent_sysvar_id(), false),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data: IX_INITIALIZE_USER_STATS.to_vec(),
    }
}

pub fn initialize_user_ix(
    user: Pubkey,
    user_stats: Pubkey,
    state: Pubkey,
    authority: Pubkey,
    payer: Pubkey,
    sub_account_id: u16,
    name: [u8; 32],
) -> Instruction {
    let mut data = IX_INITIALIZE_USER.to_vec();
    data.extend_from_slice(&sub_account_id.to_le_bytes());
    data.extend_from_slice(&name);

    Instruction {
        program_id: DRIFT_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(user, false),
            AccountMeta::new(user_stats, false),
            AccountMeta::new(state, false),
            AccountMeta::new_readonly(authority, true),
            AccountMeta::new(payer, true),
            AccountMeta::new_readonly(rent_sysvar_id(), false),
            AccountMeta::new_readonly(system_program_id(), false),
        ],
        data,
    }
}

pub fn deposit_ix(
    state: Pubkey,
    user: Pubkey,
    user_stats: Pubkey,
    authority: Pubkey,
    spot_market_vault: Pubkey,
    user_token_account: Pubkey,
    market_index: u16,
    amount: u64,
    reduce_only: bool,
    mint: Pubkey,
    spot_market: Pubkey,
    oracle: Pubkey,
) -> Instruction {
    let mut data = IX_DEPOSIT.to_vec();
    data.extend_from_slice(&market_index.to_le_bytes());
    data.extend_from_slice(&amount.to_le_bytes());
    data.push(reduce_only as u8);

    Instruction {
        program_id: DRIFT_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(state, false),
            AccountMeta::new(user, false),
            AccountMeta::new(user_stats, false),
            AccountMeta::new_readonly(authority, true),
            AccountMeta::new(spot_market_vault, false),
            AccountMeta::new(user_token_account, false),
            AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
            AccountMeta::new_readonly(oracle, false),
            AccountMeta::new(spot_market, false),
            AccountMeta::new_readonly(mint, false),
        ],
        data,
    }
}

pub fn withdraw_ix(
    state: Pubkey,
    user: Pubkey,
    user_stats: Pubkey,
    authority: Pubkey,
    spot_market_vault: Pubkey,
    drift_signer: Pubkey,
    user_token_account: Pubkey,
    market_index: u16,
    amount: u64,
    reduce_only: bool,
    mint: Pubkey,
    spot_market: Pubkey,
    oracle: Pubkey,
) -> Instruction {
    let mut data = IX_WITHDRAW.to_vec();
    data.extend_from_slice(&market_index.to_le_bytes());
    data.extend_from_slice(&amount.to_le_bytes());
    data.push(reduce_only as u8);

    Instruction {
        program_id: DRIFT_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(state, false),
            AccountMeta::new(user, false),
            AccountMeta::new(user_stats, false),
            AccountMeta::new_readonly(authority, true),
            AccountMeta::new(spot_market_vault, false),
            AccountMeta::new_readonly(drift_signer, false),
            AccountMeta::new(user_token_account, false),
            AccountMeta::new_readonly(TOKEN_PROGRAM_ID, false),
            AccountMeta::new_readonly(oracle, false),
            AccountMeta::new(spot_market, false),
            AccountMeta::new_readonly(mint, false),
        ],
        data,
    }
}

/// `place_perp_order` accounts: state + user + authority as named accounts,
/// then remaining accounts in Drift's `load_maps` order:
/// oracles first, then spot markets, then perp markets.
pub fn place_perp_order_market_ix(
    state: Pubkey,
    user: Pubkey,
    authority: Pubkey,
    sol_oracle: Pubkey,
    usdc_oracle: Pubkey,
    spot_market: Pubkey,
    perp_market: Pubkey,
    direction_long: bool,
    base_asset_amount: u64,
    reduce_only: bool,
) -> Instruction {
    let mut data = IX_PLACE_PERP_ORDER.to_vec();
    // OrderParams (borsh):
    // order_type = Market(0), market_type = Perp(1), direction, user_order_id,
    // base_asset_amount, price = 0, market_index = 0, reduce_only,
    // post_only = None(0), bit_flags = 0,
    // max_ts = None, trigger_price = None, trigger_condition = Above(0),
    // oracle_price_offset = None, auction_duration = None,
    // auction_start_price = None, auction_end_price = None
    data.push(0); // Market
    data.push(1); // Perp
    data.push(if direction_long { 0 } else { 1 });
    data.push(0); // user_order_id
    data.extend_from_slice(&base_asset_amount.to_le_bytes());
    data.extend_from_slice(&0u64.to_le_bytes()); // price
    data.extend_from_slice(&SOL_PERP_MARKET_INDEX.to_le_bytes());
    data.push(reduce_only as u8);
    data.push(0); // post_only None
    data.push(0); // bit_flags
    data.push(0); // max_ts None
    data.push(0); // trigger_price None
    data.push(0); // trigger_condition Above
    data.push(0); // oracle_price_offset None
    data.push(0); // auction_duration None
    data.push(0); // auction_start_price None
    data.push(0); // auction_end_price None

    Instruction {
        program_id: DRIFT_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new_readonly(state, false),
            AccountMeta::new(user, false),
            AccountMeta::new_readonly(authority, true),
            AccountMeta::new_readonly(sol_oracle, false),
            AccountMeta::new_readonly(usdc_oracle, false),
            AccountMeta::new(spot_market, false),
            AccountMeta::new(perp_market, false),
        ],
        data,
    }
}
