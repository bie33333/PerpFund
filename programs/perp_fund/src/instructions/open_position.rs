use anchor_lang::prelude::*;
use anchor_lang::solana_program::program::invoke_signed;

use crate::constants::*;
use crate::drift::accounts::{DriftPerpMarket, DriftSpotMarket, DriftUser, PythLazerOracle};
use crate::drift::cpi::place_perp_order_market_ix;
use crate::drift::math::{check_open_risk, compute_nav, oracle_price_1e6};
use crate::error::PerpFundError;
use crate::instructions::{check_fund_authority, check_quote_vault, require_active, require_manager};
use crate::state::FundState;
use crate::token;

#[derive(Accounts)]
pub struct OpenPosition<'info> {
    #[account(mut)]
    pub fund_state: Account<'info, FundState>,

    pub manager: Signer<'info>,

    /// CHECK: Fund Authority PDA.
    pub fund_authority: UncheckedAccount<'info>,

    /// CHECK: Fund quote vault (read-only, used for NAV).
    pub quote_vault: UncheckedAccount<'info>,

    /// CHECK: Drift user.
    #[account(mut)]
    pub drift_user: UncheckedAccount<'info>,

    /// CHECK: Drift state.
    pub drift_state: UncheckedAccount<'info>,

    /// CHECK: SOL-PERP perp market.
    #[account(mut)]
    pub perp_market: UncheckedAccount<'info>,

    /// CHECK: USDC spot market.
    #[account(mut)]
    pub spot_market: UncheckedAccount<'info>,

    /// CHECK: SOL oracle.
    pub sol_oracle: UncheckedAccount<'info>,

    /// CHECK: USDC oracle.
    pub usdc_oracle: UncheckedAccount<'info>,

    /// CHECK: Drift program.
    pub drift_program: UncheckedAccount<'info>,
}

pub fn handle_open_position(
    ctx: Context<OpenPosition>,
    long: bool,
    base_asset_amount: u64,
) -> Result<()> {
    require!(base_asset_amount > 0, PerpFundError::ZeroAmount);
    let fund_key = ctx.accounts.fund_state.key();
    let fund = &mut ctx.accounts.fund_state;
    require_manager(&*fund, &ctx.accounts.manager.key())?;
    require_active(&*fund)?;
    require!(fund.drift_initialized, PerpFundError::DriftAccountMismatch);

    check_fund_authority(
        &ctx.accounts.fund_authority.to_account_info(),
        &fund_key,
        fund.authority_bump,
    )?;
    check_quote_vault(
        &ctx.accounts.quote_vault.to_account_info(),
        &fund_key,
        fund.vault_bump,
    )?;
    require_keys_eq!(
        ctx.accounts.drift_program.key(),
        DRIFT_PROGRAM_ID,
        PerpFundError::InvalidDriftAccount
    );
    require_keys_eq!(
        ctx.accounts.drift_user.key(),
        fund.drift_user,
        PerpFundError::DriftAccountMismatch
    );
    require_keys_eq!(
        ctx.accounts.perp_market.key(),
        fund.perp_market,
        PerpFundError::DriftAccountMismatch
    );
    require_keys_eq!(
        ctx.accounts.spot_market.key(),
        fund.spot_market,
        PerpFundError::DriftAccountMismatch
    );
    require_keys_eq!(
        ctx.accounts.sol_oracle.key(),
        fund.sol_oracle,
        PerpFundError::DriftAccountMismatch
    );
    require_keys_eq!(
        ctx.accounts.usdc_oracle.key(),
        fund.usdc_oracle,
        PerpFundError::DriftAccountMismatch
    );

    let (nav, current_base, sol_price) = {
        let user = DriftUser::load(&ctx.accounts.drift_user.to_account_info())?;
        require_keys_eq!(
            user.authority,
            ctx.accounts.fund_authority.key(),
            PerpFundError::DriftUserAuthorityMismatch
        );
        let spot_market = DriftSpotMarket::load(
            &ctx.accounts.spot_market.to_account_info(),
            &USDC_SPOT_MARKET,
        )?;
        let perp_market = DriftPerpMarket::load(
            &ctx.accounts.perp_market.to_account_info(),
            &SOL_PERP_MARKET,
        )?;
        require!(
            perp_market.market_index == SOL_PERP_MARKET_INDEX,
            PerpFundError::InvalidDriftAccount
        );
        let sol_oracle =
            PythLazerOracle::load(&ctx.accounts.sol_oracle.to_account_info(), &SOL_ORACLE)?;
        let usdc_oracle =
            PythLazerOracle::load(&ctx.accounts.usdc_oracle.to_account_info(), &USDC_ORACLE)?;
        let idle = token::token_amount(&ctx.accounts.quote_vault.to_account_info())?;
        let nav = compute_nav(idle, &user, &spot_market, &sol_oracle, &usdc_oracle)?;
        let position = user.perp_position;
        let current_base = position.map(|p| p.base_asset_amount).unwrap_or(0);
        let sol_price = oracle_price_1e6(sol_oracle.price, sol_oracle.exponent)?;
        (nav, current_base, sol_price)
    };

    check_open_risk(
        nav,
        current_base,
        base_asset_amount,
        long,
        sol_price,
        fund.max_leverage_bps,
        fund.max_position_size_usd,
    )?;

    let ix = place_perp_order_market_ix(
        DRIFT_STATE,
        ctx.accounts.drift_user.key(),
        ctx.accounts.fund_authority.key(),
        ctx.accounts.sol_oracle.key(),
        ctx.accounts.usdc_oracle.key(),
        ctx.accounts.spot_market.key(),
        ctx.accounts.perp_market.key(),
        long,
        base_asset_amount,
        false,
    );
    let infos = [
        ctx.accounts.drift_state.to_account_info(),
        ctx.accounts.drift_user.to_account_info(),
        ctx.accounts.fund_authority.to_account_info(),
        ctx.accounts.sol_oracle.to_account_info(),
        ctx.accounts.usdc_oracle.to_account_info(),
        ctx.accounts.spot_market.to_account_info(),
        ctx.accounts.perp_market.to_account_info(),
    ];
    let fund_bump = fund.authority_bump;
    let seeds: &[&[u8]] = &[FUND_AUTHORITY_SEED, fund_key.as_ref(), &[fund_bump]];
    invoke_signed(&ix, &infos, &[seeds])?;

    let new_nav = {
        let user = DriftUser::load(&ctx.accounts.drift_user.to_account_info())?;
        let spot_market = DriftSpotMarket::load(
            &ctx.accounts.spot_market.to_account_info(),
            &USDC_SPOT_MARKET,
        )?;
        let sol_oracle =
            PythLazerOracle::load(&ctx.accounts.sol_oracle.to_account_info(), &SOL_ORACLE)?;
        let usdc_oracle =
            PythLazerOracle::load(&ctx.accounts.usdc_oracle.to_account_info(), &USDC_ORACLE)?;
        let idle = token::token_amount(&ctx.accounts.quote_vault.to_account_info())?;
        compute_nav(idle, &user, &spot_market, &sol_oracle, &usdc_oracle)?
    };
    fund.nav = new_nav;
    fund.nav_slot = Clock::get()?.slot;

    msg!(
        "open_position: long={} base={} nav={}",
        long,
        base_asset_amount,
        new_nav
    );
    Ok(())
}
