use anchor_lang::prelude::*;

#[error_code]
pub enum PerpFundError {
    #[msg("Only the fund creator/manager can perform this action")]
    Unauthorized,
    #[msg("Fund is not active")]
    FundNotActive,
    #[msg("Fund is paused")]
    FundPaused,
    #[msg("Fund is closed")]
    FundClosed,
    #[msg("Invalid Drift program or account owner")]
    InvalidDriftAccount,
    #[msg("Drift account address does not match the fund configuration")]
    DriftAccountMismatch,
    #[msg("Drift user authority is not the fund authority PDA")]
    DriftUserAuthorityMismatch,
    #[msg("Invalid token account")]
    InvalidTokenAccount,
    #[msg("Invalid mint")]
    InvalidMint,
    #[msg("Invalid oracle account")]
    InvalidOracle,
    #[msg("Oracle price is stale or invalid")]
    OracleStale,
    #[msg("Max leverage exceeded")]
    MaxLeverageExceeded,
    #[msg("Max position size exceeded")]
    MaxPositionSizeExceeded,
    #[msg("Max collateral allocation exceeded")]
    MaxCollateralExceeded,
    #[msg("Insufficient idle liquidity")]
    InsufficientLiquidity,
    #[msg("Insufficient shares")]
    InsufficientShares,
    #[msg("Fund has no shares")]
    NoShares,
    #[msg("Fund NAV is zero")]
    ZeroNav,
    #[msg("No open position")]
    NoPosition,
    #[msg("Deposit amount must be greater than zero")]
    ZeroAmount,
    #[msg("Math overflow")]
    MathOverflow,
    #[msg("Fund is already initialized")]
    FundAlreadyInitialized,
    #[msg("Drift user is already initialized")]
    DriftUserAlreadyInitialized,
    #[msg("Position exceeds max position size")]
    PositionTooLarge,
    #[msg("Manager does not have permission to open positions")]
    PositionNotAllowed,
    #[msg("Invalid sub account id")]
    InvalidSubAccountId,
    #[msg("Drift CPI failed")]
    DriftCpiFailed,
}
