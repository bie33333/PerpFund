# PerpFund — MVP

链上基金托管与受限执行层：投资者用 USDC 申购份额，基金经理在链上风控约束下通过 `invoke_signed` CPI 在 Drift 上操作 SOL-PERP；**资金由 Fund Authority PDA 托管，经理签名不进入任何资产转移路径**。

- 设计文档：[HLD.md](HLD.md)（v2.1，已按链上事实校正）
- 工作日志：[WORKLOG.md](WORKLOG.md)
- Drift devnet 阻塞说明与证据：[docs/DRIFT_DEVNET_BLOCKER.md](docs/DRIFT_DEVNET_BLOCKER.md)

## 当前状态

| 能力 | 状态 | 证据 |
|---|---|---|
| 基金创建（PDA / USDC Vault / Share Mint） | ✅ devnet | `scripts/acceptance.js` |
| 投资者申购 / 赎回份额 | ✅ devnet | 同上 |
| Drift User 初始化（`authority = Fund Authority PDA`） | ✅ devnet | 链上账户 authority 校验通过 |
| `refresh_nav`（idle + Drift equity，不含双算） | ✅ devnet（无仓位） | 单元测试 + e2e |
| Pause / 权限 / 杠杆 / 仓位负向测试 | ✅ devnet | 5 项负向测试通过 |
| 经理不能直接转走 Vault USDC | ✅ devnet | Token program 拒绝 |
| Drift `deposit` CPI（抵押品进入 Drift） | ⛔ BLOCKED（外部） | 见 docs/DRIFT_DEVNET_BLOCKER.md |
| Drift `place_perp_order` CPI | ⛔ BLOCKED（外部） | 同上 |

> 阻塞点不是本程序实现，而是当前 devnet 上部署的 Drift 程序与其账户不兼容（详见文档）。本程序对 Drift 的 CPI 封装、账户布局解析、NAV 公式均已实现并通过编译与单元测试。

## 目录

```
HLD.md / WORKLOG.md / README.md
programs/perp_fund/        Anchor 程序（Anchor 1.2.2 / Solana 3.x）
  src/
    constants.rs           Drift devnet 地址、discriminator、精度
    state.rs               FundState / FundStatus
    token.rs               SPL Token 指令封装（不依赖 anchor-spl）
    drift/accounts.rs      Drift 账户布局（offset 解析）
    drift/cpi.rs           手写 Drift CPI 指令构造
    drift/math.rs          NAV / PnL / 风控数学 + 单元测试
    instructions/          10 条指令
scripts/
  acceptance.js            MVP 验收脚本（devnet / localhost）
  e2e.js                   全流程脚本（含 Drift 交易路径）
  localnet_setup.sh        本地 fork 环境（克隆 Drift devnet 账户）
  test_drift_deposit.js    直接探测 Drift devnet deposit（复现阻塞）
  probe_deposit2.js        不同 remaining-account 组合的探测
docs/DRIFT_DEVNET_BLOCKER.md
```

## 快速开始

```bash
# 依赖（离线构建依赖已缓存）
CARGO_NET_OFFLINE=true anchor build
cargo test -p perp_fund

# 部署到 devnet（IDL 上传会被网络阻断，使用 --no-idl）
CARGO_NET_OFFLINE=true anchor deploy --no-idl

# 验收（devnet）
node scripts/acceptance.js

# 本地 fork（克隆 Drift devnet 程序与账户，patched guard rails）
./scripts/localnet_setup.sh          # 前台启动 validator
# 另开终端：
solana airdrop 100 -u http://localhost:8899
solana program deploy target/deploy/perp_fund.so -u http://localhost:8899 \
  --program-id target/deploy/perp_fund-keypair.json
RPC=http://localhost:8899 node scripts/acceptance.js
```

## 程序接口（MVP）

| 指令 | 作用 |
|---|---|
| `initialize_fund(fund_id, max_leverage_bps, max_position_size_usd, max_collateral_bps)` | 创建 FundState、Fund Authority PDA、USDC Vault、Share Mint |
| `initialize_drift_user()` | CPI `initialize_user_stats` + `initialize_user`，User authority = Fund Authority PDA |
| `deposit(amount)` | 按 NAV 铸份额（同 tx 重算 NAV） |
| `withdraw(shares)` | 按 NAV 赎回，仅 idle 流动性 |
| `refresh_nav()` | 任何人可 crank，读 Drift User + oracle 现算，不双算 |
| `deposit_collateral(amount)` | 风控检查 + CPI `deposit` |
| `withdraw_collateral(amount)` | CPI `withdraw`（带 `drift_signer`） |
| `open_position(long, base_amount)` | 风控检查（post-trade）+ CPI `place_perp_order` |
| `close_position()` | reduce-only 平仓 |
| `pause_fund(paused)` | 暂停/恢复（暂停时禁止开仓与存入抵押品） |

### 关键实现点

1. **Drift User 是 Drift 程序的 PDA**：`["user", fund_authority, u16_le(0)]`；`drift_user_stats` = `["user_stats", fund_authority]`。
2. **手写 CPI**：Drift 无可用 Rust CPI 依赖，按 8-byte discriminator + borsh 参数构造 `Instruction`，`invoke_signed` 由 Fund Authority PDA 签名。
3. **remaining accounts 顺序**：Drift `load_maps` 先消费 oracle，再 spot market，再 perp market；`deposit`/`withdraw` 的 mint 放在最后。
4. **NAV 不双算**：`NAV = idle + USDC@Drift(USD) + unrealized_pnl`；`settled_perp_pnl` / `cumulative_perp_funding` 是累计计数器，不再相加。
5. **账户归属校验**：所有 Drift 账户校验 `owner == DRIFT_PROGRAM_ID`、地址与 `FundState` 绑定、discriminator 与长度。
6. **post-trade 风控**：按 `当前仓位 + 本次增量` 计算名义仓位，再与 NAV × 杠杆上限比较。

## 验收结果（devnet，2026-12-05）

```
PASS  initialize_fund
PASS  drift user authority == Fund Authority PDA
PASS  deposit mints shares
PASS  NAV after deposit
PASS  refresh_nav
PASS  pause blocks open_position            (FundPaused)
PASS  max leverage blocks 3x open           (MaxLeverageExceeded)
PASS  non-manager cannot open position      (Unauthorized)
PASS  manager cannot transfer vault USDC    (Token program rejected)
FAIL  deposit_collateral (Drift CPI)        BLOCKED: deployed Drift program rejects its own spot market account
PASS  withdraw burns shares and returns USDC
10/11 checks passed
```

本次运行的机器可读结果（含 8 条 devnet 交易签名）：[artifacts/acceptance-1796404932281.json](artifacts/acceptance-1796404932281.json)。

## 前端（devnet UI）

`web/` 是一个静态单页（无构建步骤，web3.js 已 vendored）：

```bash
python3 -m http.server 8080 --bind 127.0.0.1 --directory web
# 打开 http://127.0.0.1:8080
```

功能：连接 Phantom、加载/创建基金、领取 devnet USDC、Deposit / Withdraw、Refresh NAV、Pause / Resume、基金详情（NAV、share price、份额、vault idle、Drift user）。

测试（无需浏览器）：

```bash
node scripts/test_web_client.js   # 指令编码 + 浏览器 SHA-256 fallback + 链上 FundState 解码
node scripts/test_web_app.js      # stub DOM 下初始化 UI，捕获运行时错误
```

> 当前 UI 不提供 Open / Close position：Drift devnet 交易路径被上游阻塞，见下。

## 已知限制

- **Drift devnet 不可用（外部阻塞）**：当前 devnet 部署的 Drift 程序拒绝其自身的 spot market 账户（`SpotMarketNotFound`），且 State 的 oracle guard rails 极严（`slots_before_stale_for_amm = 1`、`confidence_interval_max_size = 10`），任何真实下单都会被拒。复现见 `scripts/test_drift_deposit.js`。详见 [docs/DRIFT_DEVNET_BLOCKER.md](docs/DRIFT_DEVNET_BLOCKER.md)。
- 前端尚未实现（当前用脚本驱动）；MVP 优先链上与可验证性。
- 单经理模型（manager = creator）；多经理权限位在 HLD 中设计但未实现。
- 赎回仅支持 idle USDC，不支持自动平仓赎回。
