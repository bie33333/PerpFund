use anchor_lang::prelude::*;

#[account]
#[derive(InitSpace)]
pub struct FundState {
    /// Wallet that created the fund and acts as manager for the MVP.
    pub creator: Pubkey,
    /// Manager allowed to operate the fund (== creator in the MVP).
    pub manager: Pubkey,
    pub share_mint: Pubkey,
    pub quote_mint: Pubkey,
    pub quote_vault: Pubkey,
    /// Drift user PDA (["user", fund_authority, sub_account_id] under the Drift program).
    pub drift_user: Pubkey,
    /// Drift user stats PDA (["user_stats", fund_authority] under the Drift program).
    pub drift_user_stats: Pubkey,
    /// Drift program signer PDA (used by withdraw).
    pub drift_signer: Pubkey,
    pub perp_market: Pubkey,
    pub spot_market: Pubkey,
    pub sol_oracle: Pubkey,
    pub usdc_oracle: Pubkey,
    pub total_shares: u64,
    /// Last computed NAV, QUOTE_PRECISION (1e6 USD).
    pub nav: u64,
    /// Slot of the last NAV computation.
    pub nav_slot: u64,
    pub max_leverage_bps: u16,
    /// Max position notional in USD, QUOTE_PRECISION (1e6).
    pub max_position_size_usd: u64,
    pub max_collateral_bps: u16,
    pub status: FundStatus,
    pub sub_account_id: u16,
    pub drift_initialized: bool,
    pub authority_bump: u8,
    pub vault_bump: u8,
    pub share_mint_bump: u8,
    pub fund_bump: u8,
    pub created_at: i64,
}

#[derive(AnchorSerialize, AnchorDeserialize, Clone, Copy, PartialEq, Eq, InitSpace, Debug)]
pub enum FundStatus {
    Active,
    Paused,
    Closed,
}
