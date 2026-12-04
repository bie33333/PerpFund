use anchor_lang::prelude::*;

use crate::{
    constants::*,
    drift::accounts::{DriftSpotMarket, DriftUser, PythLazerOracle},
    error::PerpFundError,
};

/// Convert a PythLazerOracle mantissa + exponent into Drift's PRICE_PRECISION (1e6).
pub fn oracle_price_1e6(price: i64, exponent: i32) -> Result<i64> {
    let shift = exponent as i64 + 6;
    let p = price as i128;
    let scaled = if shift >= 0 {
        p.checked_mul(pow10(shift as u32)?)
            .ok_or(PerpFundError::MathOverflow)?
    } else {
        p.checked_div(pow10((-shift) as u32)?)
            .ok_or(PerpFundError::MathOverflow)?
    };
    i64::try_from(scaled).map_err(|_| PerpFundError::MathOverflow.into())
}

fn pow10(exp: u32) -> Result<i128> {
    let mut v: i128 = 1;
    for _ in 0..exp {
        v = v.checked_mul(10).ok_or(PerpFundError::MathOverflow)?;
    }
    Ok(v)
}

/// Same stable-coin clamp as Drift's `get_pyth_stable_coin_price`.
pub fn stable_coin_price_1e6(price: i64, exponent: i32, conf: u64) -> Result<i64> {
    let p = oracle_price_1e6(price, exponent)?;
    let conf_1e6 = oracle_price_1e6(conf as i64, exponent)?;
    let five_bps: i64 = 500;
    if p.saturating_sub(PRICE_PRECISION as i64).abs() <= five_bps.min(conf_1e6) {
        return Ok(PRICE_PRECISION as i64);
    }
    Ok(p)
}

/// USDC held on Drift in token units (1e6) and its USD value (1e6).
pub fn drift_usdc(
    user: &DriftUser,
    spot_market: &DriftSpotMarket,
    usdc_oracle: &PythLazerOracle,
) -> Result<(u128, u128)> {
    let scaled = user.usdc_scaled_balance as u128;

    let decimals = spot_market.decimals;
    require!(decimals <= 19, PerpFundError::InvalidDriftAccount);
    let precision_decrease = pow10(19 - decimals)? as u128;
    let interest = spot_market.cumulative_deposit_interest;

    let token_amount = scaled
        .checked_mul(interest)
        .ok_or(PerpFundError::MathOverflow)?
        .checked_div(precision_decrease)
        .ok_or(PerpFundError::MathOverflow)?;

    let price = stable_coin_price_1e6(usdc_oracle.price, usdc_oracle.exponent, usdc_oracle.conf)?;
    require!(price > 0, PerpFundError::InvalidOracle);

    let usd_value = token_amount
        .checked_mul(price as u128)
        .ok_or(PerpFundError::MathOverflow)?
        .checked_div(QUOTE_PRECISION)
        .ok_or(PerpFundError::MathOverflow)?;

    Ok((token_amount, usd_value))
}

/// Unrealized PnL of the SOL-PERP position, QUOTE_PRECISION, signed.
/// Mirrors Drift's `calculate_base_asset_value_and_pnl_with_oracle_price`.
pub fn unrealized_pnl(user: &DriftUser, sol_price: i64) -> Result<i128> {
    let Some(pos) = user.perp_position else {
        return Ok(0);
    };
    let base_value = (pos.base_asset_amount as i128)
        .checked_mul(sol_price as i128)
        .ok_or(PerpFundError::MathOverflow)?
        .checked_div(BASE_PRECISION as i128)
        .ok_or(PerpFundError::MathOverflow)?;
    base_value
        .checked_add(pos.quote_asset_amount as i128)
        .ok_or(PerpFundError::MathOverflow.into())
}

/// Drift equity: USDC spot value + unrealized PnL.
///
/// `settled_perp_pnl` / `cumulative_perp_funding` are cumulative counters and
/// must NOT be added here (settled funds already moved into the spot balance).
pub fn drift_equity(
    user: &DriftUser,
    spot_market: &DriftSpotMarket,
    sol_oracle: &PythLazerOracle,
    usdc_oracle: &PythLazerOracle,
) -> Result<(i128, u128)> {
    let (_, usdc_usd) = drift_usdc(user, spot_market, usdc_oracle)?;
    let sol_price = oracle_price_1e6(sol_oracle.price, sol_oracle.exponent)?;
    let pnl = unrealized_pnl(user, sol_price)?;
    let equity = usdc_usd as i128 + pnl;
    Ok((equity, usdc_usd))
}

/// NAV = idle USDC in vault + Drift equity, clamped to >= 0.
pub fn compute_nav(
    idle_usdc: u64,
    user: &DriftUser,
    spot_market: &DriftSpotMarket,
    sol_oracle: &PythLazerOracle,
    usdc_oracle: &PythLazerOracle,
) -> Result<u64> {
    let (equity, _) = drift_equity(user, spot_market, sol_oracle, usdc_oracle)?;
    let nav = idle_usdc as i128 + equity;
    Ok(nav.max(0) as u64)
}

/// Post-trade leverage / position-size checks for opening (or increasing) a position.
pub fn check_open_risk(
    nav: u64,
    current_base: i64,
    delta_base: u64,
    long: bool,
    sol_price: i64,
    max_leverage_bps: u16,
    max_position_size_usd: u64,
) -> Result<()> {
    let delta = if long {
        delta_base as i128
    } else {
        -(delta_base as i128)
    };
    let new_base = current_base as i128 + delta;
    let notional = new_base
        .abs()
        .checked_mul(sol_price as i128)
        .ok_or(PerpFundError::MathOverflow)?
        .checked_div(BASE_PRECISION as i128)
        .ok_or(PerpFundError::MathOverflow)?;

    require!(
        notional <= max_position_size_usd as i128,
        PerpFundError::MaxPositionSizeExceeded
    );

    let leverage_cap = (max_leverage_bps as i128)
        .checked_mul(nav as i128)
        .ok_or(PerpFundError::MathOverflow)?
        .checked_div(BPS_DENOMINATOR as i128)
        .ok_or(PerpFundError::MathOverflow)?;
    require!(
        notional <= leverage_cap,
        PerpFundError::MaxLeverageExceeded
    );
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::drift::accounts::{DriftSpotMarket, DriftUser, PerpPosition, PythLazerOracle};

    #[test]
    fn oracle_scaling() {
        // SOL: 8_951_820_281 with exponent -8 → $89.518203
        assert_eq!(oracle_price_1e6(8_951_820_281, -8).unwrap(), 89_518_202);
        // USDC: ~1.0
        assert_eq!(stable_coin_price_1e6(99_976_462, -8, 100_000).unwrap(), 1_000_000);
    }

    #[test]
    fn usdc_and_pnl_math() {
        let user = DriftUser {
            authority: Pubkey::default(),
            sub_account_id: 0,
            usdc_scaled_balance: 200_000_000_000, // 200 USDC (scaled 1e9 per USDC at 1.0 interest)
            perp_position: None,
        };
        let spot = DriftSpotMarket {
            market_index: 0,
            decimals: 6,
            cumulative_deposit_interest: 10_000_000_000, // 1.0
        };
        let usdc_oracle = PythLazerOracle {
            price: 100_000_000,
            exponent: -8,
            ..Default::default()
        };
        let sol_oracle = PythLazerOracle {
            price: 10_000_000_000, // $100
            exponent: -8,
            ..Default::default()
        };
        let (token, usd) = drift_usdc(&user, &spot, &usdc_oracle).unwrap();
        assert_eq!(token, 200_000_000);
        assert_eq!(usd, 200_000_000);

        let (equity, _) = drift_equity(&user, &spot, &sol_oracle, &usdc_oracle).unwrap();
        assert_eq!(equity, 200_000_000);

        // long 1 SOL at $100, mark $110 → +$10
        let user2 = DriftUser {
            perp_position: Some(PerpPosition {
                base_asset_amount: 1_000_000_000,
                quote_asset_amount: -100_000_000,
                quote_entry_amount: -100_000_000,
            }),
            ..user
        };
        let (_, usd2) = drift_usdc(&user2, &spot, &usdc_oracle).unwrap();
        assert_eq!(usd2, 200_000_000);
        let pnl = unrealized_pnl(&user2, 110_000_000).unwrap();
        assert_eq!(pnl, 10_000_000);

        // NAV = idle + equity
        let nav = compute_nav(800_000_000, &user2, &spot, &sol_oracle, &usdc_oracle).unwrap();
        // equity = 200 + (base*mark/1e9 + quote) = 200 + 0 at $100
        assert_eq!(nav, 1_000_000_000);
    }

    #[test]
    fn risk_checks() {
        // NAV 1000, 2x cap → max notional 2000
        assert!(check_open_risk(1_000_000_000, 0, 10_000_000_000, true, 100_000_000, 20_000, 5_000_000_000).is_ok());
        assert!(check_open_risk(1_000_000_000, 0, 30_000_000_000, true, 100_000_000, 20_000, 5_000_000_000).is_err());
        // max position size
        assert!(check_open_risk(10_000_000_000, 0, 60_000_000_000, true, 100_000_000, 20_000, 5_000_000_000).is_err());
        // reduce-only path is not risk-checked by this helper (caller skips it)
    }
}
