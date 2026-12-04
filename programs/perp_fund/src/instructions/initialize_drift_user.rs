use anchor_lang::prelude::*;
use anchor_lang::solana_program::program::invoke_signed;

use crate::constants::*;
use crate::drift::accounts::{check_drift_account, DriftUser};
use crate::drift::cpi::{initialize_user_ix, initialize_user_stats_ix};
use crate::error::PerpFundError;
use crate::instructions::{check_fund_authority, require_manager};
use crate::state::FundState;

#[derive(Accounts)]
pub struct InitializeDriftUser<'info> {
    #[account(mut)]
    pub fund_state: Account<'info, FundState>,

    #[account(mut)]
    pub manager: Signer<'info>,

    /// CHECK: Fund Authority PDA (signs the Drift CPI).
    pub fund_authority: UncheckedAccount<'info>,

    /// CHECK: Drift user PDA.
    #[account(mut)]
    pub drift_user: UncheckedAccount<'info>,

    /// CHECK: Drift user stats PDA.
    #[account(mut)]
    pub drift_user_stats: UncheckedAccount<'info>,

    /// CHECK: Drift state account.
    #[account(mut)]
    pub drift_state: UncheckedAccount<'info>,

    /// CHECK: Drift program.
    pub drift_program: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

pub fn handle_initialize_drift_user(ctx: Context<InitializeDriftUser>) -> Result<()> {
    let fund_key = ctx.accounts.fund_state.key();
    require_manager(&ctx.accounts.fund_state, &ctx.accounts.manager.key())?;
    require!(
        !ctx.accounts.fund_state.drift_initialized,
        PerpFundError::DriftUserAlreadyInitialized
    );

    check_fund_authority(
        &ctx.accounts.fund_authority.to_account_info(),
        &fund_key,
        ctx.accounts.fund_state.authority_bump,
    )?;

    require_keys_eq!(
        ctx.accounts.drift_program.key(),
        DRIFT_PROGRAM_ID,
        PerpFundError::InvalidDriftAccount
    );
    require_keys_eq!(
        ctx.accounts.drift_user.key(),
        ctx.accounts.fund_state.drift_user,
        PerpFundError::DriftAccountMismatch
    );
    require_keys_eq!(
        ctx.accounts.drift_user_stats.key(),
        ctx.accounts.fund_state.drift_user_stats,
        PerpFundError::DriftAccountMismatch
    );
    check_drift_account(
        &ctx.accounts.drift_state.to_account_info(),
        &DRIFT_STATE,
        &ACCOUNT_STATE,
        STATE_ACCOUNT_LEN,
    )?;

    let authority = ctx.accounts.fund_authority.key();
    let fund_bump = ctx.accounts.fund_state.authority_bump;
    let seeds: &[&[u8]] = &[FUND_AUTHORITY_SEED, fund_key.as_ref(), &[fund_bump]];

    // 1) initialize_user_stats(user_stats = ["user_stats", authority])
    let ix = initialize_user_stats_ix(
        ctx.accounts.drift_user_stats.key(),
        DRIFT_STATE,
        authority,
        ctx.accounts.manager.key(),
    );
    let infos = [
        ctx.accounts.drift_user_stats.to_account_info(),
        ctx.accounts.drift_state.to_account_info(),
        ctx.accounts.fund_authority.to_account_info(),
        ctx.accounts.manager.to_account_info(),
        ctx.accounts.rent.to_account_info(),
        ctx.accounts.system_program.to_account_info(),
    ];
    invoke_signed(&ix, &infos, &[seeds])?;

    // 2) initialize_user(user = ["user", authority, sub_account_id])
    let mut name = [0u8; 32];
    let fund_name = b"PerpFund";
    name[..fund_name.len()].copy_from_slice(fund_name);
    let ix = initialize_user_ix(
        ctx.accounts.drift_user.key(),
        ctx.accounts.drift_user_stats.key(),
        DRIFT_STATE,
        authority,
        ctx.accounts.manager.key(),
        ctx.accounts.fund_state.sub_account_id,
        name,
    );
    let infos = [
        ctx.accounts.drift_user.to_account_info(),
        ctx.accounts.drift_user_stats.to_account_info(),
        ctx.accounts.drift_state.to_account_info(),
        ctx.accounts.fund_authority.to_account_info(),
        ctx.accounts.manager.to_account_info(),
        ctx.accounts.rent.to_account_info(),
        ctx.accounts.system_program.to_account_info(),
    ];
    invoke_signed(&ix, &infos, &[seeds])?;

    // 3) verify that the Drift user authority is our Fund Authority PDA
    {
        let user = DriftUser::load(&ctx.accounts.drift_user.to_account_info())?;
        require_keys_eq!(
            user.authority,
            authority,
            PerpFundError::DriftUserAuthorityMismatch
        );
        require!(
            user.sub_account_id == ctx.accounts.fund_state.sub_account_id,
            PerpFundError::InvalidSubAccountId
        );
    }

    let fund = &mut ctx.accounts.fund_state;
    fund.drift_initialized = true;
    fund.nav_slot = Clock::get()?.slot;

    msg!("Drift user initialized with authority {}", authority);
    Ok(())
}
