use anchor_lang::prelude::*;

use crate::constants::*;
use crate::drift::accounts::{DriftPerpMarket, DriftSpotMarket, DriftUser, PythLazerOracle};
use crate::drift::math::compute_nav;
use crate::error::PerpFundError;
use crate::instructions::{check_quote_vault, require_not_closed};
use crate::state::FundState;
use crate::token;

/// Anyone can crank the NAV so the fund's share price tracks Drift equity.
#[derive(Accounts)]
pub struct RefreshNav<'info> {
    #[account(mut)]
    pub fund_state: Account<'info, FundState>,

    /// CHECK: Fund quote vault.
    pub quote_vault: UncheckedAccount<'info>,

    /// CHECK: Drift user.
    pub drift_user: UncheckedAccount<'info>,

    /// CHECK: USDC spot market.
    pub spot_market: UncheckedAccount<'info>,

    /// CHECK: SOL-PERP perp market.
    pub perp_market: UncheckedAccount<'info>,

    /// CHECK: SOL oracle.
    pub sol_oracle: UncheckedAccount<'info>,

    /// CHECK: USDC oracle.
    pub usdc_oracle: UncheckedAccount<'info>,
}

pub fn handle_refresh_nav(ctx: Context<RefreshNav>) -> Result<()> {
    let fund_key = ctx.accounts.fund_state.key();
    let fund = &mut ctx.accounts.fund_state;
    require_not_closed(&*fund)?;
    check_quote_vault(
        &ctx.accounts.quote_vault.to_account_info(),
        &fund_key,
        fund.vault_bump,
    )?;

    require_keys_eq!(
        ctx.accounts.drift_user.key(),
        fund.drift_user,
        PerpFundError::DriftAccountMismatch
    );
    let user = DriftUser::load(&ctx.accounts.drift_user.to_account_info())?;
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
    let sol_oracle = PythLazerOracle::load(&ctx.accounts.sol_oracle.to_account_info(), &SOL_ORACLE)?;
    let usdc_oracle =
        PythLazerOracle::load(&ctx.accounts.usdc_oracle.to_account_info(), &USDC_ORACLE)?;

    let idle = token::token_amount(&ctx.accounts.quote_vault.to_account_info())?;
    let nav = compute_nav(idle, &user, &spot_market, &sol_oracle, &usdc_oracle)?;

    fund.nav = nav;
    fund.nav_slot = Clock::get()?.slot;

    msg!(
        "refresh_nav: nav={} idle={} slot={}",
        nav,
        idle,
        fund.nav_slot
    );
    Ok(())
}
