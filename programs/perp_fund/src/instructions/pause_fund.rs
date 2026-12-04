use anchor_lang::prelude::*;

use crate::error::PerpFundError;
use crate::instructions::{require_manager, require_not_closed};
use crate::state::{FundState, FundStatus};

#[derive(Accounts)]
pub struct PauseFund<'info> {
    #[account(mut)]
    pub fund_state: Account<'info, FundState>,

    pub manager: Signer<'info>,
}

pub fn handle_pause_fund(ctx: Context<PauseFund>, paused: bool) -> Result<()> {
    let fund = &mut ctx.accounts.fund_state;
    require_manager(&*fund, &ctx.accounts.manager.key())?;
    require_not_closed(&*fund)?;
    fund.status = if paused {
        FundStatus::Paused
    } else {
        FundStatus::Active
    };
    require!(fund.status != FundStatus::Closed, PerpFundError::FundClosed);
    msg!("fund paused = {}", paused);
    Ok(())
}
