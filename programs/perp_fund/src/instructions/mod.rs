pub mod close_position;
pub mod deposit;
pub mod deposit_collateral;
pub mod initialize_drift_user;
pub mod initialize_fund;
pub mod open_position;
pub mod pause_fund;
pub mod refresh_nav;
pub mod withdraw;
pub mod withdraw_collateral;

pub use close_position::*;
pub use deposit::*;
pub use deposit_collateral::*;
pub use initialize_drift_user::*;
pub use initialize_fund::*;
pub use open_position::*;
pub use pause_fund::*;
pub use refresh_nav::*;
pub use withdraw::*;
pub use withdraw_collateral::*;

use anchor_lang::prelude::*;

use crate::constants::*;
use crate::error::PerpFundError;
use crate::state::{FundState, FundStatus};

pub fn require_manager(fund: &FundState, signer: &Pubkey) -> Result<()> {
    require_keys_eq!(*signer, fund.manager, PerpFundError::Unauthorized);
    Ok(())
}

pub fn require_active(fund: &FundState) -> Result<()> {
    match fund.status {
        FundStatus::Active => Ok(()),
        FundStatus::Paused => err!(PerpFundError::FundPaused),
        FundStatus::Closed => err!(PerpFundError::FundClosed),
    }
}

pub fn require_not_closed(fund: &FundState) -> Result<()> {
    match fund.status {
        FundStatus::Closed => err!(PerpFundError::FundClosed),
        _ => Ok(()),
    }
}

/// Validate that `ai` is the fund authority PDA of `fund`.
pub fn check_fund_authority(ai: &AccountInfo, fund_key: &Pubkey, bump: u8) -> Result<()> {
    let expected = Pubkey::create_program_address(
        &[FUND_AUTHORITY_SEED, fund_key.as_ref(), &[bump]],
        &crate::ID,
    )
    .map_err(|_| PerpFundError::InvalidDriftAccount)?;
    require_keys_eq!(*ai.key, expected, PerpFundError::DriftAccountMismatch);
    Ok(())
}

pub fn check_share_mint(ai: &AccountInfo, fund_key: &Pubkey, bump: u8) -> Result<()> {
    let expected = Pubkey::create_program_address(
        &[SHARE_MINT_SEED, fund_key.as_ref(), &[bump]],
        &crate::ID,
    )
    .map_err(|_| PerpFundError::InvalidMint)?;
    require_keys_eq!(*ai.key, expected, PerpFundError::InvalidMint);
    Ok(())
}

pub fn check_quote_vault(ai: &AccountInfo, fund_key: &Pubkey, bump: u8) -> Result<()> {
    let expected =
        Pubkey::create_program_address(&[QUOTE_VAULT_SEED, fund_key.as_ref(), &[bump]], &crate::ID)
            .map_err(|_| PerpFundError::InvalidTokenAccount)?;
    require_keys_eq!(*ai.key, expected, PerpFundError::InvalidTokenAccount);
    Ok(())
}
