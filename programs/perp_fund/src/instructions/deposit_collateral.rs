use anchor_lang::prelude::*;
use anchor_lang::solana_program::program::invoke_signed;

use crate::constants::*;
use crate::drift::accounts::{DriftSpotMarket, DriftUser, PythLazerOracle};
use crate::drift::cpi::deposit_ix;
use crate::drift::math::{compute_nav, drift_usdc, stable_coin_price_1e6};
use crate::error::PerpFundError;
use crate::instructions::{
    check_fund_authority, check_quote_vault, require_active, require_manager,
};
use crate::state::FundState;
use crate::token;

#[derive(Accounts)]
pub struct DepositCollateral<'info> {
    #[account(mut)]
    pub fund_state: Account<'info, FundState>,

    pub manager: Signer<'info>,

    /// CHECK: Fund Authority PDA.
    pub fund_authority: UncheckedAccount<'info>,

    /// CHECK: Fund quote vault.
    #[account(mut)]
    pub quote_vault: UncheckedAccount<'info>,

    /// CHECK: Drift user.
    #[account(mut)]
    pub drift_user: UncheckedAccount<'info>,

    /// CHECK: Drift user stats.
    #[account(mut)]
    pub drift_user_stats: UncheckedAccount<'info>,

    /// CHECK: Drift state.
    pub drift_state: UncheckedAccount<'info>,

    /// CHECK: Drift USDC spot market vault.
    #[account(mut)]
    pub spot_market_vault: UncheckedAccount<'info>,

    /// CHECK: USDC spot market.
    #[account(mut)]
    pub spot_market: UncheckedAccount<'info>,

    /// CHECK: USDC mint (required as a remaining account by Drift).
    pub quote_mint: UncheckedAccount<'info>,

    /// CHECK: SOL oracle.
    pub sol_oracle: UncheckedAccount<'info>,

    /// CHECK: USDC oracle.
    pub usdc_oracle: UncheckedAccount<'info>,

    /// CHECK: SPL token program.
    pub token_program: UncheckedAccount<'info>,

    /// CHECK: Drift program.
    pub drift_program: UncheckedAccount<'info>,
}

pub fn handle_deposit_collateral(ctx: Context<DepositCollateral>, amount: u64) -> Result<()> {
    require!(amount > 0, PerpFundError::ZeroAmount);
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
    token::check_token_account(
        &ctx.accounts.quote_vault.to_account_info(),
        &fund.quote_mint,
        &ctx.accounts.fund_authority.key(),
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
        ctx.accounts.drift_user_stats.key(),
        fund.drift_user_stats,
        PerpFundError::DriftAccountMismatch
    );
    require_keys_eq!(
        ctx.accounts.spot_market_vault.key(),
        USDC_SPOT_VAULT,
        PerpFundError::DriftAccountMismatch
    );

    let idle = token::token_amount(&ctx.accounts.quote_vault.to_account_info())?;
    require!(amount <= idle, PerpFundError::InsufficientLiquidity);

    let (nav, drift_usd) = {
        let user = DriftUser::load(&ctx.accounts.drift_user.to_account_info())?;
        let spot_market = DriftSpotMarket::load(
            &ctx.accounts.spot_market.to_account_info(),
            &USDC_SPOT_MARKET,
        )?;
        let sol_oracle =
            PythLazerOracle::load(&ctx.accounts.sol_oracle.to_account_info(), &SOL_ORACLE)?;
        let usdc_oracle =
            PythLazerOracle::load(&ctx.accounts.usdc_oracle.to_account_info(), &USDC_ORACLE)?;
        let nav = compute_nav(idle, &user, &spot_market, &sol_oracle, &usdc_oracle)?;
        let (_, usd) = drift_usdc(&user, &spot_market, &usdc_oracle)?;
        (nav, usd)
    };

    // amount is USDC (6 decimals); convert to USD at the stable-coin oracle price.
    let usdc_price = {
        let usdc_oracle =
            PythLazerOracle::load(&ctx.accounts.usdc_oracle.to_account_info(), &USDC_ORACLE)?;
        stable_coin_price_1e6(
            usdc_oracle.price,
            usdc_oracle.exponent,
            usdc_oracle.conf,
        )?
    };
    let amount_usd = (amount as u128)
        .checked_mul(usdc_price as u128)
        .ok_or(PerpFundError::MathOverflow)?
        .checked_div(QUOTE_PRECISION)
        .ok_or(PerpFundError::MathOverflow)?;
    let cap = (nav as u128)
        .checked_mul(fund.max_collateral_bps as u128)
        .ok_or(PerpFundError::MathOverflow)?
        .checked_div(BPS_DENOMINATOR)
        .ok_or(PerpFundError::MathOverflow)?;
    require!(
        drift_usd
            .checked_add(amount_usd)
            .ok_or(PerpFundError::MathOverflow)?
            <= cap,
        PerpFundError::MaxCollateralExceeded
    );

    // Drift CPI: deposit(market_index = 0, amount, reduce_only = false)
    let ix = deposit_ix(
        DRIFT_STATE,
        ctx.accounts.drift_user.key(),
        ctx.accounts.drift_user_stats.key(),
        ctx.accounts.fund_authority.key(),
        ctx.accounts.spot_market_vault.key(),
        ctx.accounts.quote_vault.key(),
        USDC_SPOT_MARKET_INDEX,
        amount,
        false,
        ctx.accounts.quote_mint.key(),
        ctx.accounts.spot_market.key(),
        ctx.accounts.usdc_oracle.key(),
    );
    let infos = [
        ctx.accounts.drift_state.to_account_info(),
        ctx.accounts.drift_user.to_account_info(),
        ctx.accounts.drift_user_stats.to_account_info(),
        ctx.accounts.fund_authority.to_account_info(),
        ctx.accounts.spot_market_vault.to_account_info(),
        ctx.accounts.quote_vault.to_account_info(),
        ctx.accounts.token_program.to_account_info(),
        ctx.accounts.usdc_oracle.to_account_info(),
        ctx.accounts.spot_market.to_account_info(),
        ctx.accounts.quote_mint.to_account_info(),
    ];
    let fund_bump = fund.authority_bump;
    let seeds: &[&[u8]] = &[FUND_AUTHORITY_SEED, fund_key.as_ref(), &[fund_bump]];
    invoke_signed(&ix, &infos, &[seeds])?;

    // Recompute NAV after the CPI.
    let (new_nav, _) = {
        let user = DriftUser::load(&ctx.accounts.drift_user.to_account_info())?;
        let spot_market = DriftSpotMarket::load(
            &ctx.accounts.spot_market.to_account_info(),
            &USDC_SPOT_MARKET,
        )?;
        let sol_oracle =
            PythLazerOracle::load(&ctx.accounts.sol_oracle.to_account_info(), &SOL_ORACLE)?;
        let usdc_oracle =
            PythLazerOracle::load(&ctx.accounts.usdc_oracle.to_account_info(), &USDC_ORACLE)?;
        let idle_after = token::token_amount(&ctx.accounts.quote_vault.to_account_info())?;
        let nav = compute_nav(idle_after, &user, &spot_market, &sol_oracle, &usdc_oracle)?;
        let (_, usd) = drift_usdc(&user, &spot_market, &usdc_oracle)?;
        (nav, usd)
    };
    fund.nav = new_nav;
    fund.nav_slot = Clock::get()?.slot;

    msg!("deposit_collateral: amount={} nav={}", amount, new_nav);
    Ok(())
}
