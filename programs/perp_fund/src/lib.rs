pub mod constants;
pub mod drift;
pub mod error;
pub mod instructions;
pub mod state;
pub mod token;

use anchor_lang::prelude::*;

pub use constants::*;
pub use error::*;
pub use instructions::*;
pub use state::*;

declare_id!("EGtFcbHSZSG22ESqdjG9n9oRba9DnB43KGoriRB3iJvT");

#[program]
pub mod perp_fund {
    use super::*;

    pub fn initialize_fund(
        ctx: Context<InitializeFund>,
        fund_id: u64,
        max_leverage_bps: u16,
        max_position_size_usd: u64,
        max_collateral_bps: u16,
    ) -> Result<()> {
        crate::instructions::initialize_fund::handle_initialize_fund(
            ctx,
            fund_id,
            max_leverage_bps,
            max_position_size_usd,
            max_collateral_bps,
        )
    }

    pub fn initialize_drift_user(ctx: Context<InitializeDriftUser>) -> Result<()> {
        crate::instructions::initialize_drift_user::handle_initialize_drift_user(ctx)
    }

    pub fn deposit(ctx: Context<Deposit>, amount: u64) -> Result<()> {
        crate::instructions::deposit::handle_deposit(ctx, amount)
    }

    pub fn withdraw(ctx: Context<Withdraw>, shares: u64) -> Result<()> {
        crate::instructions::withdraw::handle_withdraw(ctx, shares)
    }

    pub fn refresh_nav(ctx: Context<RefreshNav>) -> Result<()> {
        crate::instructions::refresh_nav::handle_refresh_nav(ctx)
    }

    pub fn deposit_collateral(ctx: Context<DepositCollateral>, amount: u64) -> Result<()> {
        crate::instructions::deposit_collateral::handle_deposit_collateral(ctx, amount)
    }

    pub fn withdraw_collateral(ctx: Context<WithdrawCollateral>, amount: u64) -> Result<()> {
        crate::instructions::withdraw_collateral::handle_withdraw_collateral(ctx, amount)
    }

    pub fn open_position(
        ctx: Context<OpenPosition>,
        long: bool,
        base_asset_amount: u64,
    ) -> Result<()> {
        crate::instructions::open_position::handle_open_position(ctx, long, base_asset_amount)
    }

    pub fn close_position(ctx: Context<ClosePosition>) -> Result<()> {
        crate::instructions::close_position::handle_close_position(ctx)
    }

    pub fn pause_fund(ctx: Context<PauseFund>, paused: bool) -> Result<()> {
        crate::instructions::pause_fund::handle_pause_fund(ctx, paused)
    }
}
