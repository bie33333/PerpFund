use anchor_lang::prelude::*;

use crate::constants::*;
use crate::drift::accounts::{DriftSpotMarket, DriftUser, PythLazerOracle};
use crate::drift::math::compute_nav;
use crate::error::PerpFundError;
use crate::instructions::{check_fund_authority, check_quote_vault, check_share_mint, require_active};
use crate::state::FundState;
use crate::token;

#[derive(Accounts)]
pub struct Deposit<'info> {
    #[account(mut)]
    pub fund_state: Account<'info, FundState>,

    pub depositor: Signer<'info>,

    /// CHECK: Depositor USDC token account.
    #[account(mut)]
    pub depositor_usdc: UncheckedAccount<'info>,

    /// CHECK: Depositor share token account.
    #[account(mut)]
    pub depositor_shares: UncheckedAccount<'info>,

    /// CHECK: Fund quote vault (USDC, authority = Fund Authority PDA).
    #[account(mut)]
    pub quote_vault: UncheckedAccount<'info>,

    /// CHECK: Fund share mint (mint authority = Fund Authority PDA).
    #[account(mut)]
    pub share_mint: UncheckedAccount<'info>,

    /// CHECK: Fund Authority PDA.
    pub fund_authority: UncheckedAccount<'info>,

    /// CHECK: Drift user.
    pub drift_user: UncheckedAccount<'info>,

    /// CHECK: USDC spot market.
    pub spot_market: UncheckedAccount<'info>,

    /// CHECK: SOL oracle.
    pub sol_oracle: UncheckedAccount<'info>,

    /// CHECK: USDC oracle.
    pub usdc_oracle: UncheckedAccount<'info>,

    /// CHECK: SPL token program.
    pub token_program: UncheckedAccount<'info>,
}

pub fn handle_deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
    require!(amount > 0, PerpFundError::ZeroAmount);
    let fund_key = ctx.accounts.fund_state.key();
    let fund = &mut ctx.accounts.fund_state;
    require_active(&*fund)?;
    require!(
        fund.drift_initialized,
        PerpFundError::DriftAccountMismatch
    );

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
    check_share_mint(
        &ctx.accounts.share_mint.to_account_info(),
        &fund_key,
        fund.share_mint_bump,
    )?;

    let depositor = ctx.accounts.depositor.key();
    token::check_token_account(
        &ctx.accounts.depositor_usdc.to_account_info(),
        &fund.quote_mint,
        &depositor,
    )?;
    token::check_token_account(
        &ctx.accounts.depositor_shares.to_account_info(),
        &fund.share_mint,
        &depositor,
    )?;
    token::check_token_account(
        &ctx.accounts.quote_vault.to_account_info(),
        &fund.quote_mint,
        &ctx.accounts.fund_authority.key(),
    )?;
    token::check_mint(&ctx.accounts.share_mint.to_account_info(), &fund.share_mint)?;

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
    let sol_oracle = PythLazerOracle::load(&ctx.accounts.sol_oracle.to_account_info(), &SOL_ORACLE)?;
    let usdc_oracle =
        PythLazerOracle::load(&ctx.accounts.usdc_oracle.to_account_info(), &USDC_ORACLE)?;

    let idle = token::token_amount(&ctx.accounts.quote_vault.to_account_info())?;
    let nav = compute_nav(idle, &user, &spot_market, &sol_oracle, &usdc_oracle)?;

    let shares = if fund.total_shares == 0 || nav == 0 {
        amount
    } else {
        (amount as u128)
            .checked_mul(fund.total_shares as u128)
            .ok_or(PerpFundError::MathOverflow)?
            .checked_div(nav as u128)
            .ok_or(PerpFundError::MathOverflow)? as u64
    };
    require!(shares > 0, PerpFundError::ZeroAmount);

    // USDC: investor -> vault
    token::transfer(
        &ctx.accounts.depositor_usdc.to_account_info(),
        &ctx.accounts.quote_vault.to_account_info(),
        &ctx.accounts.depositor.to_account_info(),
        amount,
        None,
    )?;

    // shares: mint to investor (signed by Fund Authority PDA)
    let fund_bump = fund.authority_bump;
    let seeds: &[&[u8]] = &[FUND_AUTHORITY_SEED, fund_key.as_ref(), &[fund_bump]];
    token::mint_to(
        &ctx.accounts.share_mint.to_account_info(),
        &ctx.accounts.depositor_shares.to_account_info(),
        &ctx.accounts.fund_authority.to_account_info(),
        shares,
        seeds,
    )?;

    fund.total_shares = fund
        .total_shares
        .checked_add(shares)
        .ok_or(PerpFundError::MathOverflow)?;
    fund.nav = nav
        .checked_add(amount)
        .ok_or(PerpFundError::MathOverflow)?;
    fund.nav_slot = Clock::get()?.slot;

    msg!(
        "deposit: amount={} shares={} nav={} total_shares={}",
        amount,
        shares,
        fund.nav,
        fund.total_shares
    );
    Ok(())
}
