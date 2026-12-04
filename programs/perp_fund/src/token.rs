//! Minimal SPL Token helpers (no anchor-spl dependency).

use anchor_lang::prelude::*;
use anchor_lang::solana_program::{
    instruction::{AccountMeta, Instruction},
    program::{invoke, invoke_signed},
};

use crate::constants::*;
use crate::error::PerpFundError;

const IX_TRANSFER: u8 = 3;
const IX_MINT_TO: u8 = 7;
const IX_BURN: u8 = 8;
const IX_INITIALIZE_ACCOUNT3: u8 = 18;
const IX_INITIALIZE_MINT2: u8 = 20;

pub fn token_amount(ai: &AccountInfo) -> Result<u64> {
    let data = ai.try_borrow_data()?;
    require!(data.len() >= TOKEN_ACCOUNT_LEN, PerpFundError::InvalidTokenAccount);
    let mut b = [0u8; 8];
    b.copy_from_slice(&data[64..72]);
    Ok(u64::from_le_bytes(b))
}

pub fn token_mint(ai: &AccountInfo) -> Result<Pubkey> {
    let data = ai.try_borrow_data()?;
    require!(data.len() >= TOKEN_ACCOUNT_LEN, PerpFundError::InvalidTokenAccount);
    Ok(Pubkey::new_from_array(data[0..32].try_into().unwrap()))
}

pub fn token_owner(ai: &AccountInfo) -> Result<Pubkey> {
    let data = ai.try_borrow_data()?;
    require!(data.len() >= TOKEN_ACCOUNT_LEN, PerpFundError::InvalidTokenAccount);
    Ok(Pubkey::new_from_array(data[32..64].try_into().unwrap()))
}

pub fn check_token_account(ai: &AccountInfo, mint: &Pubkey, owner: &Pubkey) -> Result<()> {
    require_keys_eq!(*ai.owner, TOKEN_PROGRAM_ID, PerpFundError::InvalidTokenAccount);
    require_keys_eq!(token_mint(ai)?, *mint, PerpFundError::InvalidMint);
    require_keys_eq!(token_owner(ai)?, *owner, PerpFundError::InvalidTokenAccount);
    Ok(())
}

pub fn check_mint(ai: &AccountInfo, mint: &Pubkey) -> Result<()> {
    require_keys_eq!(*ai.key, *mint, PerpFundError::InvalidMint);
    require_keys_eq!(*ai.owner, TOKEN_PROGRAM_ID, PerpFundError::InvalidMint);
    let data = ai.try_borrow_data()?;
    require!(data.len() == MINT_ACCOUNT_LEN, PerpFundError::InvalidMint);
    Ok(())
}

pub fn initialize_account3<'info>(
    account: &AccountInfo<'info>,
    mint: &AccountInfo<'info>,
    owner: &Pubkey,
) -> Result<()> {
    let mut data = Vec::with_capacity(34);
    data.push(IX_INITIALIZE_ACCOUNT3);
    data.extend_from_slice(owner.as_ref());

    // NOTE: the devnet token program accepts (and expects) the mint as the
    // second account for InitializeAccount3.
    let ix = Instruction {
        program_id: TOKEN_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*account.key, false),
            AccountMeta::new_readonly(*mint.key, false),
        ],
        data,
    };
    invoke(&ix, &[account.clone(), mint.clone()]).map_err(Into::into)
}

pub fn initialize_mint2(mint: &AccountInfo, decimals: u8, authority: &Pubkey) -> Result<()> {
    // [20][decimals][mint_authority][freeze_authority: COption<Pubkey> = None (u32 0)]
    let mut data = Vec::with_capacity(38);
    data.push(IX_INITIALIZE_MINT2);
    data.push(decimals);
    data.extend_from_slice(authority.as_ref());
    data.extend_from_slice(&0u32.to_le_bytes());

    let ix = Instruction {
        program_id: TOKEN_PROGRAM_ID,
        accounts: vec![AccountMeta::new(*mint.key, false)],
        data,
    };
    invoke(&ix, &[mint.clone()]).map_err(Into::into)
}

pub fn transfer<'info>(
    from: &AccountInfo<'info>,
    to: &AccountInfo<'info>,
    authority: &AccountInfo<'info>,
    amount: u64,
    signer_seeds: Option<&[&[u8]]>,
) -> Result<()> {
    let mut data = Vec::with_capacity(9);
    data.push(IX_TRANSFER);
    data.extend_from_slice(&amount.to_le_bytes());

    let ix = Instruction {
        program_id: TOKEN_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*from.key, false),
            AccountMeta::new(*to.key, false),
            AccountMeta::new_readonly(*authority.key, true),
        ],
        data,
    };
    let infos = [from.clone(), to.clone(), authority.clone()];
    match signer_seeds {
        Some(seeds) => invoke_signed(&ix, &infos, &[seeds]).map_err(Into::into),
        None => invoke(&ix, &infos).map_err(Into::into),
    }
}

pub fn mint_to<'info>(
    mint: &AccountInfo<'info>,
    to: &AccountInfo<'info>,
    authority: &AccountInfo<'info>,
    amount: u64,
    signer_seeds: &[&[u8]],
) -> Result<()> {
    let mut data = Vec::with_capacity(9);
    data.push(IX_MINT_TO);
    data.extend_from_slice(&amount.to_le_bytes());

    let ix = Instruction {
        program_id: TOKEN_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*mint.key, false),
            AccountMeta::new(*to.key, false),
            AccountMeta::new_readonly(*authority.key, true),
        ],
        data,
    };
    let infos = [mint.clone(), to.clone(), authority.clone()];
    invoke_signed(&ix, &infos, &[signer_seeds]).map_err(Into::into)
}

pub fn burn<'info>(
    account: &AccountInfo<'info>,
    mint: &AccountInfo<'info>,
    owner: &AccountInfo<'info>,
    amount: u64,
) -> Result<()> {
    let mut data = Vec::with_capacity(9);
    data.push(IX_BURN);
    data.extend_from_slice(&amount.to_le_bytes());

    let ix = Instruction {
        program_id: TOKEN_PROGRAM_ID,
        accounts: vec![
            AccountMeta::new(*account.key, false),
            AccountMeta::new(*mint.key, false),
            AccountMeta::new_readonly(*owner.key, true),
        ],
        data,
    };
    let infos = [account.clone(), mint.clone(), owner.clone()];
    invoke(&ix, &infos).map_err(Into::into)
}
