use anchor_lang::prelude::*;
use anchor_lang::system_program::{create_account, CreateAccount};

use crate::constants::*;
use crate::drift::accounts::{check_drift_account, DriftPerpMarket, DriftSpotMarket, PythLazerOracle};
use crate::error::PerpFundError;
use crate::instructions::{check_fund_authority, check_quote_vault, check_share_mint};
use crate::state::{FundState, FundStatus};
use crate::token;

#[derive(Accounts)]
#[instruction(fund_id: u64)]
pub struct InitializeFund<'info> {
    #[account(mut)]
    pub creator: Signer<'info>,

    #[account(
        init,
        payer = creator,
        space = 8 + FundState::INIT_SPACE,
        seeds = [FUND_SEED, creator.key().as_ref(), &fund_id.to_le_bytes()],
        bump
    )]
    pub fund_state: Account<'info, FundState>,

    /// CHECK: Fund Authority PDA, validated in the handler.
    pub fund_authority: UncheckedAccount<'info>,

    /// CHECK: USDC mint.
    pub quote_mint: UncheckedAccount<'info>,

    /// CHECK: Quote vault PDA token account, created in the handler.
    #[account(mut)]
    pub quote_vault: UncheckedAccount<'info>,

    /// CHECK: Share mint PDA, created in the handler.
    #[account(mut)]
    pub share_mint: UncheckedAccount<'info>,

    /// CHECK: Drift state account.
    pub drift_state: UncheckedAccount<'info>,
    /// CHECK: SOL-PERP perp market.
    pub perp_market: UncheckedAccount<'info>,
    /// CHECK: USDC spot market.
    pub spot_market: UncheckedAccount<'info>,
    /// CHECK: SOL oracle.
    pub sol_oracle: UncheckedAccount<'info>,
    /// CHECK: USDC oracle.
    pub usdc_oracle: UncheckedAccount<'info>,

    /// CHECK: SPL token program.
    pub token_program: UncheckedAccount<'info>,

    pub system_program: Program<'info, System>,
    pub rent: Sysvar<'info, Rent>,
}

pub fn handle_initialize_fund(
    ctx: Context<InitializeFund>,
    _fund_id: u64,
    max_leverage_bps: u16,
    max_position_size_usd: u64,
    max_collateral_bps: u16,
) -> Result<()> {
    let creator = ctx.accounts.creator.key();
    let fund_key = ctx.accounts.fund_state.key();

    // --- stable inputs -----------------------------------------------------
    token::check_mint(&ctx.accounts.quote_mint.to_account_info(), &DEVNET_USDC_MINT)?;

    check_drift_account(
        &ctx.accounts.drift_state.to_account_info(),
        &DRIFT_STATE,
        &ACCOUNT_STATE,
        STATE_ACCOUNT_LEN,
    )?;
    let perp_market = DriftPerpMarket::load(
        &ctx.accounts.perp_market.to_account_info(),
        &SOL_PERP_MARKET,
    )?;
    require!(
        perp_market.market_index == SOL_PERP_MARKET_INDEX,
        PerpFundError::InvalidDriftAccount
    );
    let spot_market = DriftSpotMarket::load(
        &ctx.accounts.spot_market.to_account_info(),
        &USDC_SPOT_MARKET,
    )?;
    require!(
        spot_market.market_index == USDC_SPOT_MARKET_INDEX,
        PerpFundError::InvalidDriftAccount
    );
    PythLazerOracle::load(&ctx.accounts.sol_oracle.to_account_info(), &SOL_ORACLE)?;
    PythLazerOracle::load(&ctx.accounts.usdc_oracle.to_account_info(), &USDC_ORACLE)?;

    // --- PDAs --------------------------------------------------------------
    let (authority, authority_bump) =
        Pubkey::find_program_address(&[FUND_AUTHORITY_SEED, fund_key.as_ref()], &crate::ID);
    check_fund_authority(
        &ctx.accounts.fund_authority.to_account_info(),
        &fund_key,
        authority_bump,
    )?;

    let (quote_vault, vault_bump) =
        Pubkey::find_program_address(&[QUOTE_VAULT_SEED, fund_key.as_ref()], &crate::ID);
    check_quote_vault(&ctx.accounts.quote_vault.to_account_info(), &fund_key, vault_bump)?;

    let (share_mint, share_mint_bump) =
        Pubkey::find_program_address(&[SHARE_MINT_SEED, fund_key.as_ref()], &crate::ID);
    check_share_mint(&ctx.accounts.share_mint.to_account_info(), &fund_key, share_mint_bump)?;

    // Drift PDAs (owned by the Drift program, derived with the Drift program id).
    let sub_account_id: u16 = 0;
    let (drift_user, _) = Pubkey::find_program_address(
        &[b"user", authority.as_ref(), &sub_account_id.to_le_bytes()],
        &DRIFT_PROGRAM_ID,
    );
    let (drift_user_stats, _) = Pubkey::find_program_address(
        &[b"user_stats", authority.as_ref()],
        &DRIFT_PROGRAM_ID,
    );
    let (drift_signer, _) =
        Pubkey::find_program_address(&[b"drift_signer"], &DRIFT_PROGRAM_ID);

    // --- create vault token account (owned by Fund Authority PDA) ---------
    let rent = Rent::get()?;
    let vault_lamports = rent.minimum_balance(TOKEN_ACCOUNT_LEN);
    let vault_seeds: &[&[u8]] = &[QUOTE_VAULT_SEED, fund_key.as_ref(), &[vault_bump]];
    create_account(
        CpiContext::new_with_signer(
            anchor_lang::solana_program::system_program::ID,
            CreateAccount {
                from: ctx.accounts.creator.to_account_info(),
                to: ctx.accounts.quote_vault.to_account_info(),
            },
            &[vault_seeds],
        ),
        vault_lamports,
        TOKEN_ACCOUNT_LEN as u64,
        &TOKEN_PROGRAM_ID,
    )?;
    msg!("PerpFund: initialize quote vault account");
    token::initialize_account3(
        &ctx.accounts.quote_vault.to_account_info(),
        &ctx.accounts.quote_mint.to_account_info(),
        &authority,
    )?;
    msg!("PerpFund: quote vault initialized");

    // --- create share mint (mint authority = Fund Authority PDA) -----------
    let mint_lamports = rent.minimum_balance(MINT_ACCOUNT_LEN);
    let mint_seeds: &[&[u8]] = &[SHARE_MINT_SEED, fund_key.as_ref(), &[share_mint_bump]];
    create_account(
        CpiContext::new_with_signer(
            anchor_lang::solana_program::system_program::ID,
            CreateAccount {
                from: ctx.accounts.creator.to_account_info(),
                to: ctx.accounts.share_mint.to_account_info(),
            },
            &[mint_seeds],
        ),
        mint_lamports,
        MINT_ACCOUNT_LEN as u64,
        &TOKEN_PROGRAM_ID,
    )?;
    msg!("PerpFund: initialize share mint");
    token::initialize_mint2(&ctx.accounts.share_mint.to_account_info(), USDC_DECIMALS, &authority)?;
    msg!("PerpFund: share mint initialized");

    // --- persist -----------------------------------------------------------
    let fund = &mut ctx.accounts.fund_state;
    fund.creator = creator;
    fund.manager = creator;
    fund.share_mint = share_mint;
    fund.quote_mint = DEVNET_USDC_MINT;
    fund.quote_vault = quote_vault;
    fund.drift_user = drift_user;
    fund.drift_user_stats = drift_user_stats;
    fund.drift_signer = drift_signer;
    fund.perp_market = SOL_PERP_MARKET;
    fund.spot_market = USDC_SPOT_MARKET;
    fund.sol_oracle = SOL_ORACLE;
    fund.usdc_oracle = USDC_ORACLE;
    fund.total_shares = 0;
    fund.nav = 0;
    fund.nav_slot = Clock::get()?.slot;
    fund.max_leverage_bps = max_leverage_bps;
    fund.max_position_size_usd = max_position_size_usd;
    fund.max_collateral_bps = max_collateral_bps;
    fund.status = FundStatus::Active;
    fund.sub_account_id = sub_account_id;
    fund.drift_initialized = false;
    fund.authority_bump = authority_bump;
    fund.vault_bump = vault_bump;
    fund.share_mint_bump = share_mint_bump;
    fund.fund_bump = ctx.bumps.fund_state;
    fund.created_at = Clock::get()?.unix_timestamp;

    msg!(
        "PerpFund initialized: fund={} authority={} drift_user={}",
        fund_key,
        authority,
        drift_user
    );
    Ok(())
}
