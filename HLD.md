# PerpFund — 完整 HLD

Version: 2.1
Date: 2026-12-05
Status: 已按链上事实校正；待 0–1h Spike 验证后进入实现
Target: Solana Perps and Prediction Markets Hackathon（提交截止 2026-12-09 早）
Build Window: 4 个自然日，关键路径按 12–14h 设计，其余为缓冲

---

## 0. v2.1 修订摘要（相对 v2.0）

| # | 项目 | v2.0 说法 | v2.1 修正 | 依据 |
|---|---|---|---|---|
| 1 | Drift User 地址 | `["drift_user", fund_state]` 由本程序派生 | Drift User 是 **Drift 程序**的 PDA：`["user", fund_authority, u16_le(sub_account_id)]`；本程序只存地址 | Drift 源码 `InitializeUser` 账户约束 |
| 2 | 初始化 | 一条 `initialize_user` | 必须先 `initialize_user_stats`，再 `initialize_user`（handler 对 `user_stats` 用 `load_mut!`，未初始化直接失败） | Drift 源码 `handle_initialize_user` |
| 3 | NAV | 直接读取 User 的 `equity` 字段 | Drift User **没有 equity 字段**。equity = 托管 USDC 价值 + 未实现盈亏（`settled_perp_pnl` / `cumulative_perp_funding` 是累计统计计数器，已结算金额已进 spot balance，不能再加）；未实现盈亏需 SOL-PERP market + oracle 价格 | Drift 源码 `User` / `Position` |
| 4 | CPI 依赖 | 引入 `drift-interface`（bulk-trade） | crates.io 无此 crate，仓库 404；Drift 仓库快照中 instruction 全被注释、无 anchor `cpi` 模块；`drift-rs` 是 alpha 且带 RPC 依赖 | crates.io / GitHub / 仓库源码 |
| 5 | 价格源 | 价格新鲜度由 Drift 负责 | SOL-PERP oracle 是 Drift 自有的 `PythLazerOracle` 账户（48 B，含 exponent/publish_time/posted_slot）；`oracle_guard_rails` 会校验新鲜度，下单交易可能需要附带 oracle 更新 | Drift 源码 `pyth_lazer_oracle.rs` + devnet 链上账户 |
| 6 | NAV 更新 | `refresh_nav` 独立刷新 | 任何改变资产的指令（deposit/withdraw/开平仓）**必须在同一 tx 内重算 NAV**，不能信任 FundState 中上一次的净值 | 防旧价铸份额套利 |
| 7 | 风控 | 校验 CPI 目标 program ID | 还需校验传入的 user/market/oracle 账户 **owner == DRIFT_PROGRAM_ID 且与 FundState 绑定的地址一致**，否则可传伪造 market 绕过杠杆限制 | 安全不变量 |
| 8 | 杠杆公式 | `notional / fund_equity <= max_leverage_bps`（pre-trade） | 必须按 **post-trade** 名义仓位计算：`new_base = 当前仓位 + 本次增量` | 防增量开仓绕过 |
| 9 | 验证门 | "手动验证 Drift CPI 路径" | 必须用**最小 Anchor 程序 + invoke_signed** 验证，TS 脚本的 authority 是 keypair，证明不了 PDA 路径；且必须验到 `place_perp_order` | 本文 §13 |
| 10 | Demo 资金 | 未说明 | devnet 官方 faucet 程序可无许可 mint USDC（见 §3） | 链上推导 + 验证 |

---

## 1. 产品定位

PerpFund 是一个**链上基金托管与受限执行层**。投资者存入 USDC 获得基金份额；基金经理在链上风控约束下，通过 `invoke_signed` CPI 在 Drift devnet 上操作 SOL-PERP；**基金资产始终由 Fund Authority PDA 控制，经理钱包不能直接触碰本金**。

不实现自有 perp 交易所，不 mock 外部协议。唯一的外部协议是 Drift devnet 的真实程序。

**与 Drift Vaults 的差异（必须在 README 和演示中讲清）：** Drift Vaults 是"策略金库"，PerpFund 是"**受限执行层 + 份额化基金会计**"：多经理权限位、逐笔风控参数（杠杆/仓位/抵押品占比）、暂停开关、creator 紧急降风险路径、按份额 NAV 申赎。一句话：**给外部策略方或交易 agent 一个资金不出托管的受限执行账户**。

---

## 2. 核心授权模型（源码级依据）

Fund Authority PDA 直接作为 **Drift User 账户的 authority**。

```text
Fund Authority PDA
  seeds: ["fund_authority", fund_state]
        |
        | 作为 authority 持有
        v
Drift User（authority = Fund Authority PDA，地址由 Drift 程序派生）
        |
        | invoke_signed CPI
        v
Drift Program (dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH)
```

依据（Drift 源码，`programs/drift/src/instructions/`）：

1. `handle_initialize_user` 只要求 `ctx.accounts.authority.is_signer || authority == payer`。CPI 中由 `invoke_signed` 签名的 PDA 就是 signer。
2. `can_sign_for_user` 只校验 `user.authority == signer.key`（或 delegate），配合 Anchor 的 `Signer` 类型（即 `is_signer`）。
3. `deposit` 的 `authority: Signer<'info>` 且 `user_token_account` 的 `token::authority = authority`。因此 **USDC 托管账户必须是 Fund Authority PDA 持有的 token account**。
4. `initialize_user` 中 `user_stats` 带 `has_one = authority`；`deposit` 中 `is_stats_for_user` 要求 `user_stats.authority == user.authority`。

> v2.0 引用的 `drift-labs/vaults` 在当前环境 404，结论改为直接引用 Drift 主程序源码，不依赖第三方 vault 代码。

**经理的角色：** 经理是 PerpFund 程序内的授权操作者，可以提交 `deposit_collateral` / `open_position` / `close_position` / `withdraw_collateral`。这些指令只有通过 Fund Core 的风控检查后，才由 Fund Authority PDA 签名发出 CPI。经理签名只用于授权 PerpFund 指令，**不进入任何 Drift CPI 上下文**。

---

## 3. Devnet 关键地址（已链上验证）

```rust
// 程序
pub const DRIFT_PROGRAM_ID: Pubkey =
    pubkey!("dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH");

// 报价资产
pub const DEVNET_USDC_MINT: Pubkey =
    pubkey!("8zGuJQqwhZafTah7Uc7Z4tXRnguqkn5KLFAP8oV6PHe2"); // 6 decimals

// Drift 全局账户（seeds: ["drift_state"]）
pub const DRIFT_STATE: Pubkey =
    pubkey!("5zpq7DvB6UdFFvpmBPspGPNfUGoBRRCE2HHg5u3gxcsN");

// SOL-PERP market 0（seeds: ["perp_market", u16_le(0)]）
pub const SOL_PERP_MARKET: Pubkey =
    pubkey!("8UJgxaiQx5nTrdDgph5FiahMmzduuLTLf5WmsPegYA6W");
pub const SOL_PERP_MARKET_INDEX: u16 = 0;

// USDC spot market 0（seeds: ["spot_market", u16_le(0)]）
pub const USDC_SPOT_MARKET: Pubkey =
    pubkey!("6gMq3mRCKf8aP3ttTyYhuijVZ2LGi14oDsBbkgubfLB3");
pub const USDC_SPOT_MARKET_INDEX: u16 = 0;

// spot market vault 0（seeds: ["spot_market_vault", u16_le(0)]）
pub const USDC_SPOT_VAULT: Pubkey =
    pubkey!("GXWqPpjQpdz7KZw9p7f5PX2eGxHAhvpNXiviFkAB8zXg");

// oracle：Drift 自有的 PythLazerOracle（48 B: price i64, publish_time u64,
//         posted_slot u64, exponent i32, padding[4], conf u64）
pub const SOL_PERP_ORACLE: Pubkey =
    pubkey!("3m6i4RFWEDw2Ft4tFHPJtYgmpPe21k56M3FHeWYrgGBz");
pub const USDC_SPOT_ORACLE: Pubkey =
    pubkey!("9VCioxmni2gDLv11qufWzT3RDERhQE4iY5Gf7NTfYyAV");

// Drift 签名 PDA（seeds: ["drift_signer"]），withdraw 需要
pub const DRIFT_SIGNER: Pubkey =
    pubkey!("JCNCMFXo5M5qwUPg2Utu1u6YWp3MbygxqBsBeXXJfrw");
```

**devnet USDC faucet（demo 资金来源）：**

```text
faucet program : V4v1mQiAdLz4qwckEb45WqHYceYizoib39cDBHSWfaB
faucet_config  : A5TtJFy3PgCSg9MdBHLCHtewa7Sx613heaJ5atjNZCtJ
                 seeds: ["faucet_config", usdc_mint]
mint authority : 7GWXZ5esgVjUek9zDapKN5QAXPFLT2E7MafLb1p7zF6U
                 seeds: ["mint_authority", usdc_mint]
```

链上 USDC mint 的 mint authority 正是上面这个 PDA，因此可以直接调用 `mint_to_user(amount)` 给测试钱包/基金铸 USDC，不需要白名单。

> 所有地址都应由脚本在构造交易前做一次 `owner == DRIFT_PROGRAM_ID` 与账户长度校验；本文地址若与 SDK 最新 config 不符，以 `@drift-labs/sdk` devnet config 为准。JIT Proxy（`J1TnP8...`）与本项目无关。

---

## 4. 架构

```text
Investors / Manager
        |
        v
  Next.js Minimal UI（只构造指令、展示状态，不是权威）
        |
        v
+-------------------------------+
|          Fund Core            |
|-------------------------------|
| initialize_fund               |
| deposit / withdraw            |
| set_manager / revoke_manager  |
| pause_fund / resume_fund      |
| refresh_nav                   |
| risk checks                   |
+-------------------------------+
        |
        v
+-------------------------------+
|        Fund PDA Layer         |
|-------------------------------|
| FundState PDA                 |
| Fund Authority PDA            |
| USDC Vault（PDA 持有）        |
| Share Mint PDA                |
| ManagerConfig PDA             |
+-------------------------------+
        |
        v
+-------------------------------+
|      DriftAdapter（手写 CPI） |
|  invoke_signed via FundAuth   |
+-------------------------------+
        |
        v
+-------------------------------+
|     Drift Program（devnet）   |
|  SOL-PERP market 0            |
+-------------------------------+
```

代码分层（建议）：

```text
programs/perp-fund/src/
  lib.rs
  state.rs            // FundState / ManagerConfig / FundStatus / 权限位
  instructions/       // initialize / deposit / withdraw / manager / drift ops / nav
  drift/
    accounts.rs       // 手工抄写的 Drift 账户布局（User / UserStats / PythLazerOracle / PerpMarket 所需字段）
    cpi.rs            // 手写 Instruction 构造 + invoke_signed
    math.rs           // 从 Drift 源码拷入的 PnL / 精度换算（Apache-2.0，注明来源）
tests/
scripts/              // 一次性运维脚本：mint USDC、初始化 Drift 账户、跑 demo
```

Fund Core 不依赖 Drift 内部账户布局；所有 Drift 交互封装在 `drift/` 模块。

---

## 5. PDA Seeds

**本程序（PerpFund）的 PDA：**

```rust
fund_state:       ["fund", creator, fund_id_le]
fund_authority:   ["fund_authority", fund_state]
quote_vault:      ["quote_vault", fund_state]      // token account，authority = fund_authority
share_mint:       ["share_mint", fund_state]       // mint authority = fund_authority
manager_config:   ["manager", fund_state, manager]
```

**Drift 程序的 PDA（用 `DRIFT_PROGRAM_ID` 作为 program id 派生并校验；本程序只保存地址，不定义自己的 seeds）：**

```rust
drift_user:        ["user", fund_authority, u16_le(sub_account_id)]   // Drift 程序 ID 下
drift_user_stats:  ["user_stats", fund_authority]                      // Drift 程序 ID 下
```

> 这是 v2.0 最大的事实错误：`find_program_address` 必须用 `DRIFT_PROGRAM_ID` 作为 program id，不能用自己的 seeds 前缀。

---

## 6. 核心账户

```rust
pub struct FundState {
    pub creator: Pubkey,
    pub manager: Pubkey,
    pub share_mint: Pubkey,
    pub quote_mint: Pubkey,
    pub quote_vault: Pubkey,
    pub drift_user: Pubkey,          // Drift PDA，创建时派生并校验
    pub drift_user_stats: Pubkey,    // Drift PDA
    pub sub_account_id: u16,
    pub perp_market: Pubkey,         // 固定 SOL-PERP market 0
    pub spot_market: Pubkey,         // 固定 USDC spot 0
    pub sol_oracle: Pubkey,
    pub usdc_oracle: Pubkey,
    pub drift_signer: Pubkey,        // 从 Drift State 读取，withdraw 用
    pub total_shares: u64,
    pub nav: u64,                    // QUOTE_PRECISION(1e6)
    pub nav_slot: u64,               // 最近一次 refresh_nav 的 slot
    pub liabilities: u64,            // 预留，恒为 0
    pub max_leverage_bps: u16,
    pub max_position_size_usd: u64,  // 1e6
    pub max_collateral_bps: u16,
    pub status: FundStatus,
    pub bump: u8,
    pub authority_bump: u8,
    pub vault_bump: u8,
    pub share_mint_bump: u8,
}

pub struct ManagerConfig {
    pub fund: Pubkey,
    pub manager: Pubkey,
    pub permissions: u64,           // bit0 deposit, bit1 open, bit2 close, bit3 withdraw
    pub active: bool,
    pub bump: u8,
}

pub enum FundStatus { Active, Paused, Closed }
```

**Drift 账户由 Drift 程序拥有，本程序不定义其结构体**；新增 `drift/accounts.rs`，用 `bytemuck` 手工解析 `User` / `UserStats` / `PythLazerOracle`，并且**只读必要字段**：

```rust
// 注意：Drift 账户 owner 是 Drift 程序，
// Anchor 1.2 的 AccountLoader<T> 会校验 owner == 本程序，不能用，必须 UncheckedAccount + 手动校验 + bytemuck 解析。
pub struct User {
    // authority, delegate, name, spot_positions[8], perp_positions[8],
    // orders[32], ..., total_deposits, total_withdraws, settled_perp_pnl,
    // cumulative_perp_funding, ... （按 Drift 源码完整字段顺序抄写，保证 offset 正确）
}
```

> `User` 的字段顺序决定 offset，必须整段照抄，不能只挑字段。

---

## 7. Drift CPI（手写）

### 7.1 依赖现实

- `drift-interface` 不存在于 crates.io，`bulk-trade/drift-interface` 仓库 404。
- Drift 仓库当前快照（commit `13e8e9b`）的 `#[program]` 模块里 245 个 instruction 全部被注释，**没有 anchor 生成的 `cpi` 模块**，不能 `use drift::cpi::*`。
- `drift-rs`（crates.io）是 alpha 版，依赖 anchor 0.31 + RPC 客户端，不适合进链上程序。
- 结论：**手写 CPI**。`Instruction { program_id, accounts, data }` + `invoke_signed`，账户结构从 Drift 源码抄，discriminator 自己算。

### 7.2 指令映射

| PerpFund 操作 | Drift CPI | 签名者 | 说明 |
|---|---|---|---|
| `initialize_drift_user` | `initialize_user_stats` → `initialize_user` | Fund Authority PDA | 两条指令；authority = Fund PDA，payer = 经理（signer） |
| `deposit_collateral` | `deposit` | Fund Authority PDA | 从 USDC Vault 转入 Drift User |
| `open_position` / `close_position` | `place_perp_order` | Fund Authority PDA | SOL-PERP market 0；close 用 reduce_only |
| `withdraw_collateral` | `withdraw` | Fund Authority PDA | 从 Drift User 转回 Vault |
| `refresh_nav` | 无 CPI，只读账户 | — | 读 User + market + oracle 现算 |

### 7.3 账户清单（按 Drift 源码账户结构顺序）

**initialize_user_stats**（args: 无）
```text
user_stats(mut, init) / state / authority / payer(signer) / rent / system_program
```

**initialize_user**（args: `sub_account_id: u16, name: [u8; 32]`）
```text
user(mut, init) / user_stats(mut, has_one=authority) / state /
authority / payer(signer) / rent / system_program
```

**deposit**（args: `market_index: u16, amount: u64, reduce_only: bool`）
```text
state / user(mut) / user_stats(mut) / authority(signer) /
spot_market_vault(mut) / user_token_account(mut, token::authority=authority) / token_program
remaining: [USDC spot market, USDC oracle]      // handler 用 get_writable_spot_market_set
```

**place_perp_order**（args: `OrderParams`，从 Drift 源码抄结构体）
```text
state / user(mut) / authority(signer)
remaining: [SOL-PERP perp market, USDC spot market, SOL oracle, USDC oracle]
           // handler 用 load_maps(remaining_accounts, MarketSet::new(), MarketSet::new(), ...)
           // 具体集合与顺序以 §13 Spike 实测为准；如启用 high leverage mode，还可能有额外账户
```

**withdraw**（args: `market_index: u16, amount: u64, reduce_only: bool`）
```text
state / user(mut) / user_stats(mut) / authority(signer) /
spot_market_vault(mut) / drift_signer / user_token_account(mut) / token_program
remaining: [USDC spot market, USDC oracle]
```

**refresh_nav**（本程序自有指令，无 CPI）
```text
fund_state(mut) / quote_vault(只读) / drift_user(只读) /
perp_market(只读) / usdc_spot_market(只读) / sol_oracle(只读) / usdc_oracle(只读)
```

### 7.4 手写 CPI 实现要点

1. **discriminator**：`sha256("global:" + ix_name)[..8]`。在 Rust 里用 `anchor_lang::solana_program::hash::hash` 计算或直接硬编码校验过的字节。
2. **参数序列化**：从 Drift 源码抄 `OrderParams` / `OrderType` / `PositionDirection` 等，derive `BorshSerialize`；enum 的 borsh 编码必须与 Drift 的 `borsh 0.10` 一致（unit variant = 1 byte）。
3. **AccountMeta**：`is_signer` / `is_writable` 必须与 Drift 源码约束一致（宁可多标 writable，但要小心 CPI 的只读升级限制；以实测为准）。
4. **invoke_signed**：
   ```rust
   let seeds: &[&[u8]] = &[b"fund_authority", fund_state.key().as_ref(), &[bump]];
   invoke_signed(&ix, &account_infos, &[seeds])?;
   ```
   每次 CPI 前**重新校验** `drift_user.authority == fund_authority`、`drift_user.owner == DRIFT_PROGRAM_ID`。
5. **订单参数**：用 market order（`OrderType::Market`），`price = 0`，`base_asset_amount` 取绝对值；平仓置 `reduce_only = true` 并带正确 direction。
6. **oracle 新鲜度**：`PythLazerOracle` 有 `publish_time` / `posted_slot`，Drift 的 `oracle_guard_rails` 会拒绝过期价格。若下单报 oracle stale，前端交易需要在我们的指令前追加 oracle 更新指令（Pyth Lazer receiver + Drift 的 update 指令）；这一条在 Spike 中必须实测。

### 7.5 读账户（NAV / 风控）

- 传入账户一律 `UncheckedAccount` 或 `AccountInfo`，手动校验：
  - `account.owner == &DRIFT_PROGRAM_ID`
  - 地址等于 `FundState` 中记录的地址
  - 账户长度 / discriminator 匹配（User、PythLazerOracle 各自有 8 字节 discriminator）
- 用 `bytemuck::from_bytes::<T>(&data[8..])` 解析，**禁止** `AccountLoader<T>`（owner 校验会失败）。

---

## 8. 份额与 NAV

### 8.1 存款

```text
空基金（TotalShares == 0 或 NAV == 0）：SharesMinted = DepositAmount
否则：SharesMinted = DepositAmount * TotalShares / NAV
```

USDC 与 share 均为 6 decimals，整数向下取整；用 u128 中间变量防溢出。**存款指令必须在同一 tx 内先重算 NAV（传入 market/oracle 账户），不能使用 FundState 里的旧 nav。**

### 8.2 赎回

```text
RedeemAmount = Shares * NAV / TotalShares
```

overnight 版本**仅从 idle USDC 赎回**。若 `RedeemAmount > idle_usdc`，返回 `InsufficientLiquidity`。不实现自动平仓赎回。

### 8.3 NAV

```text
idle_usdc      = USDC Vault 的 token 余额（1e6）
drift_usdc     = get_token_amount(scaled_balance, usdc_spot_market, Deposit)
               = scaled_balance * cumulative_deposit_interest / 10^(19 - decimals)   // USDC: 1e13
drift_usdc_usd = drift_usdc * usdc_oracle_price / 10^(-usdc_exponent)                 // 1e6
unrealized_pnl = perp_position.base_asset_amount * sol_price / BASE_PRECISION
               + perp_position.quote_asset_amount                                     // 1e6，带符号
drift_equity   = drift_usdc_usd + unrealized_pnl
NAV            = idle_usdc + drift_equity
```

- `unrealized_pnl` 与 Drift 源码 `math/position.rs::calculate_base_asset_value_and_pnl_with_oracle_price` 完全一致，直接拷这个函数，不要自己重推符号。
- `sol_price` / `usdc_price` 必须由 `PythLazerOracle.price * 10^exponent` 换算到 PRICE_PRECISION（1e6）；devnet SOL 的 exponent 是 -8，当前约 $89.5。
- **`User.settled_perp_pnl` 与 `User.cumulative_perp_funding` 是累计统计计数器**：已结算部分已经进入 spot balance，再加一次就是双算。v2.0 的公式在这里有双算风险，以本节为准。
- 最终数值必须与 `@drift-labs/sdk` 的 equity / totalCollateral 计算交叉验证（见 §17）。
- 若 `idle_usdc + drift_equity` 为负，NAV 按 0 截断；此时禁止新存款（避免除零/份额爆炸），赎回按 0 处理并给出明确错误。

**关键提醒（必须写进代码注释和 README）：** `drift_equity` 已包含 collateral，**不得再单独加 collateral**；也不要再加 settled/funding 计数器。

### 8.4 价格与新鲜度

- 价格源：Drift 自有的 `PythLazerOracle` 账户（owner = Drift 程序）。本程序直接读它，不引入额外 oracle。
- 新鲜度：`publish_time` 与 `posted_slot` 用于 `oracle_guard_rails` 校验；演示前先跑一次 `refresh_nav`，确认 NAV 可算出且不报 stale。
- NAV 必须能被**任何人**调用（crank），并记录 `nav_slot`；读接口同时返回 slot，避免展示过期净值。

---

## 9. 风控（链上强制执行）

| 参数 | 检查逻辑 |
|---|---|
| 账户绑定 | `drift_user` / `perp_market` / `spot_market` / `sol_oracle` / `usdc_oracle` 的地址必须等于 `FundState` 中记录，owner 必须是 `DRIFT_PROGRAM_ID`；market_index 必须为 0 |
| Max Leverage | **post-trade**：`new_base = 当前 base + 本次增量`；`notional = abs(new_base) * sol_price / BASE_PRECISION`；`notional * 10000 / equity_post <= max_leverage_bps`；`equity_post <= 0` 时禁止开仓 |
| Max Position Size | `abs(new_base) * sol_price / BASE_PRECISION <= max_position_size_usd`（1e6） |
| Max Collateral Allocation | **post-trade**：`drift_usdc <= NAV_post * max_collateral_bps / 10000` |
| 资金流向 | `withdraw_collateral` 的 `user_token_account` 必须是 `FundState.quote_vault`；`deposit_collateral` 的金额不得超过 idle USDC |
| Protocol Allowlist | CPI 目标 program ID 硬编码为 `DRIFT_PROGRAM_ID` |
| Market Allowlist | `market_index == SOL_PERP_MARKET_INDEX` |
| Manager Permissions | 对应 bit 必须开启（deposit / open / close / withdraw） |
| Fund Status | `Paused` 只允许 reduce / close / withdraw，不允许 open / deposit_collateral |
| 平仓/减仓豁免 | close/reduce 路径不做杠杆与仓位上限检查（只做账户绑定、权限、状态检查） |

`revoke_manager` 后，经理不能再发起任何交易；creator 保留 emergency 路径，可执行 `close_position` 与 `withdraw_collateral`，确保仓位不因经理撤销而锁死。README 中诚实标注这是简化模型。

**演示前必须准备的三类负向测试：**

1. 经理尝试把 Vault 的 USDC 转给自己 → 失败（token account 的 authority 是 Fund Authority PDA）。
2. 经理尝试开 3x（max 2x）→ `MaxLeverageExceeded`。
3. Pause 后 open → `FundPaused`；close 仍然成功。

---

## 10. 安全不变量

1. 只有 Fund Core 能通过 Fund Authority PDA 签名发起 Drift CPI。
2. 经理钱包的签名不进入任何 Drift CPI 上下文。
3. CPI 目标 program ID 必须硬编码为 `DRIFT_PROGRAM_ID`。
4. Drift User 的 authority 必须是 `fund_authority` PDA；每次 CPI 前重新校验（含 owner 检查）。
5. 每次开仓/增仓前必须通过全部风控检查（post-trade 口径）。
6. Pause 状态下 open / deposit_collateral 失败，close / withdraw 成功。
7. NAV 读取不得重复计算 collateral。
8. Share mint / burn 只能由 Fund Core 执行（mint authority = fund_authority PDA）。
9. `revoke_manager` 不能阻止 creator 执行风险降低操作。
10. 前端只构造指令和展示状态，不作为权限或风控权威。
11. 所有 Drift 相关账户的地址必须与 FundState 绑定，且 owner 必须是 Drift 程序（防伪造 market/oracle 绕过风控）。
12. deposit / withdraw / 开平仓必须在同一 tx 内重算 NAV，禁止使用陈旧净值。
13. oracle 价格必须来自绑定的 `PythLazerOracle` 账户，并检查其 `publish_time` 未超出 Drift guard rails 允许范围。
14. USDC Vault 的 token account authority 必须是 fund_authority PDA；manager 永远不是 token account authority。

---

## 11. 前端（最小可用）

**投资者页：** 连接钱包、基金 NAV、share price、我的份额、Deposit、Withdraw（显示 idle liquidity）、Drift 仓位暴露简表。

**经理页：** 基金 idle / Drift collateral / 当前 SOL-PERP 仓位（size、entry、unrealized PnL）、风控参数利用率、Deposit collateral、Open / Close position、Withdraw collateral、Pause / Resume。

**错误提示必须覆盖：** `ManagerPermissionDenied`、`MaxLeverageExceeded`、`MaxPositionSizeExceeded`、`MaxCollateralExceeded`、`FundPaused`、`InsufficientLiquidity`、`OracleStale`、`InvalidDriftAccount`。

**前端职责边界：** 只负责构造指令（含必要的 oracle 更新指令）和展示；任何风控/权限判断都必须能在链上复现。

---

## 12. 90 秒 Demo 脚本（v2.1 修正顺序）

1. 创建基金：USDC 报价，max leverage 2x，max position 5,000 USDC，max collateral 50%。
2. 投资者 A 存入 1,000 devnet USDC，获得 1,000 shares。
3. 经理 `initialize_drift_user`（`initialize_user_stats` + `initialize_user`），展示 Fund Authority PDA 成为 Drift User authority（读链上账户展示 authority 字段）。
4. 经理 `deposit_collateral` 200 USDC 到 Drift。
5. 经理 `open_position`：SOL-PERP long，名义约 400 USDC（≈ $89.5/SOL 时约 4.47 SOL）。
6. 展示 NAV：idle 800 + Drift equity ≈ 200 = 1000（强调不双算）。
7. 制造/等待价格变化，`refresh_nav`，展示 share price 变化。
8. 负向测试（快剪）：经理直接转走 vault → 失败；Pause 后 open → 失败；3x 开仓 → `MaxLeverageExceeded`。
9. `close_position` → `withdraw_collateral` → USDC 回到 vault（此时 idle 恢复到约 1000）。
10. 投资者按份额赎回，份额 burn，USDC 到账（必须在上一步之后再赎回，否则会 `InsufficientLiquidity`）。

**关键验证帧：** 视频中必须出现交易在 `dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH` 上的链上记录，证明真实 Drift 集成；同时出现 Fund Authority PDA 作为 Drift User authority 的账户视图。

---

## 13. 0–1h Spike 门（硬性）

**不能用 TS 脚本代替。** 必须是一个最小 Anchor 程序（`spikes/drift-cpi` 或正式工程的第一个 commit），真跑 `invoke_signed`：

1. 用 faucet mint 20 devnet USDC 到测试钱包，创建基金 USDC vault。
2. `initialize_user_stats`（authority = fund_authority PDA）。
3. `initialize_user`（sub_account_id = 0），链上确认 `user.authority == fund_authority`。
4. `deposit` 5 USDC。
5. `place_perp_order`：SOL-PERP market order 最小名义，确认成交（或至少确认下单路径的账户集合正确）。
6. `withdraw` 1 USDC 回 vault（验证 `drift_signer`）。
7. 记录每条 CPI 的实际账户清单 → 回填 §7.3。

**任一步失败即停：** 先定位是账户顺序、discriminator、剩余账户还是 oracle 新鲜度问题；只有确认 `place_perp_order` 的 PDA 签名路径不可行时，才启用 §14 降级方案。

---

## 14. 降级方案（仅在 Spike 的 `place_perp_order` 失败时使用）

**经理作为 Drift User authority，但抵押品由 Fund PDA 的 `deposit` CPI 注入。** 经理用自己的钱包初始化 Drift User 并执行 `place_perp_order`；但存入 Drift 的 USDC 来自 PerpFund `deposit_collateral` 指令内由 Fund Authority PDA 签名的手写 `deposit` CPI。这样：

- "经理不能直接触碰本金"仍然成立：vault USDC 的转移由 Fund Core 控制，经理无法把 vault 的钱转给自己。
- 但经理在 Drift 账户层面拥有 authority，可以绕过 PerpFund 的风控直接平仓/提款。**必须在 README 中用粗体说明这是 hackathon 窗口内的妥协**；生产版本应使用本文 §2 的完整 PDA 授权模型。

在 demo 视频中不要展示降级模型；优先争取 Spike 通过。

---

## 15. 验收标准

必须全部满足：

- `anchor test` 通过（本地或 devnet）。
- 投资者 deposit 获得 share，从 idle liquidity 赎回成功。
- 经理通过 Fund Authority PDA 签名在 **Drift devnet** 上执行至少一笔 `place_perp_order`。
- 视频中可验证 Drift program ID 的链上交易记录。
- 经理不能直接转走 vault USDC（负向测试通过）。
- 超杠杆或超仓位开仓失败（post-trade 口径）。
- Pause 后 open 失败、close 成功。
- `refresh_nav` 反映 Drift equity 变化，且不双算 collateral；与 TS SDK 的 equity / totalCollateral 计算交叉验证误差在允许范围内。
- README 明确：真实 Drift 集成已完成；PDA 授权路径已验证；未来 adapter 可扩展至其他协议。

---

## 16. 评审叙事（一句话）

> PerpFund 让投资者把资金交给一个**程序托管、权限受限、链上风控**的基金经理：经理只能通过 CPI 在 Drift 上操作 SOL-PERP，**Fund Authority PDA 是 Drift 账户的唯一 authority**，经理的签名不进入任何资产转移路径；基金 NAV 实时聚合闲置资金和 Drift 仓位权益，并按份额申赎。

**差异化（对着评委讲）：** 不是"又一个 vault"，而是**给策略方 / 交易 agent 的受限执行金库**：资金不出托管、风控参数链上强制、多经理权限位、NAV 份额化。负向测试是产品价值本身，不是测试细节。

---

## 17. Spike 之后必须确认的清单

- [ ] `initialize_user_stats` + `initialize_user` 的 CPI 账户顺序与权限（payer 用经理钱包）
- [ ] `deposit` / `withdraw` 的 remaining accounts 精确集合（spot market + oracle）
- [ ] `place_perp_order` 的 remaining accounts 集合与顺序、`OrderParams` borsh 编码
- [ ] oracle 新鲜度处理：是否需要同 tx 追加 Pyth Lazer 更新指令
- [ ] `User` / `UserStats` / `PythLazerOracle` 的字段顺序与 discriminator
- [ ] 订单是否能在 devnet 成交（AMM 流动性、taker fee、最小订单量）
- [ ] `refresh_nav` 与 `@drift-labs/sdk` 的 equity / totalCollateral 数值对齐（重点核对 settled pnl 是否已在 spot balance 中）
- [ ] `User.settled_perp_pnl` / `cumulative_perp_funding` 确实不应额外相加（用 SDK 交叉验证后再定稿）
- [ ] tx 大小是否超 1232 B（开仓交易）

---

## 18. 参考

- Drift 程序源码（当前仓库）：https://github.com/velocity-exchange/protocol-v2
  - `programs/drift/src/instructions/user.rs`（账户结构、handler）
  - `programs/drift/src/state/pyth_lazer_oracle.rs`（oracle 账户布局）
  - `programs/drift/src/state/user.rs`（User 字段与 PnL 公式）
- Drift SDK（devnet config / PDA 工具 / OrderParams）：`@drift-labs/sdk@2.156.0`
- Drift PnL 概念：https://docs.drift.trade/developers/drift-sdk/pnl-risk
- `drift-rs`（仅作字段参考，不进链上依赖）：https://crates.io/crates/drift-rs

---

**最终取舍：** 时间不足时按此顺序砍——前端样式 → pause/resume → revoke_manager → reduce_position → 多经理权限位；**绝不砍：真实 Drift CPI 交易、Fund PDA 授权路径、经理不能直接转 vault 的负向测试、NAV 不双算。** 这四样是这份 HLD 与"只画架构图"的本质区别。
