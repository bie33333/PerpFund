# Drift devnet 阻塞说明（2026-12-05）

本文件记录 PerpFund MVP 在集成 Drift devnet 时遇到的外部阻塞，以及可复现的证据。结论：**阻塞不在 PerpFund 程序，而在当前 devnet 上部署的 Drift 程序与其账户不兼容。**

## 1. 现象

PerpFund 的 `deposit_collateral`（CPI → Drift `deposit`）失败：

```
Program log: Instruction: Deposit
Program log: Could not find spot market 0 at programs/drift/src/instructions/user.rs:694
AnchorError: SpotMarketNotFound (6087)
```

直接构造 Drift `deposit` 指令（不经过 PerpFund）同样失败，且与 remaining accounts 的组合无关。

## 2. 已核实的事实

### 2.1 账户本身有效

`solana account 6gMq3mRCKf8aP3ttTyYhuijVZ2LGi14oDsBbkgubfLB3 -u devnet`：

| 字段 | 值 |
|---|---|
| owner | `dRiftyHA39MWEi3m9aunc5MzRF1JYuBsbn6VPcn33UH` |
| data len | 776 |
| discriminator | `64b1086ba8414127`（= sha256("account:SpotMarket")[..8]） |
| market_index | 0 |
| decimals | 6 |
| oracle | `9VCioxmni2gDLv11qufWzT3RDERhQE4iY5Gf7NTfYyAV` |
| mint | `8zGuJQqwhZafTah7Uc7Z4tXRnguqkn5KLFAP8oV6PHe2` |
| vault | `GXWqPpjQpdz7KZw9p7f5PX2eGxHAhvpNXiviFkAB8zXg` |

### 2.2 直接调用 Drift `deposit` 失败

`scripts/test_drift_deposit.js` 用我们自己的钱包作为 authority 创建 Drift User（成功），随后用多种 remaining accounts 组合调用 `deposit`：

| remaining accounts | 结果 |
|---|---|
| `[spot, oracle]` | SpotMarketNotFound |
| `[spot, oracle, mint]` | SpotMarketNotFound |
| `[mint, spot, oracle]` | SpotMarketNotFound |
| `[oracle, spot, mint]` | SpotMarketNotFound |
| `[spot, oracle, mint, ...]`（含 perp market 等） | SpotMarketNotFound |

`scripts/probe_deposit2.js` 进一步测试了「只传 7 个命名账户」「加 spot」「加 oracle」等组合，全部返回同一个错误。

### 2.3 长度是变量，但改长度会 panic

在本地 fork 上，把 spot market 账户从 776 字节 padding 到 2048 字节后：

- `SpotMarketNotFound` 消失 → 说明 Drift 程序的 `SpotMarket::SIZE` **大于 776**；
- 随后 Drift 在 `deposit` 内部 panic（`SBF program Panicked in src/drift/lib.rs:141:4`）→ 说明程序期望的账户布局/大小与 devnet 账户不一致。

这解释了所有现象：devnet 上的 Drift 程序与它自己的 spot market 账户（776 B）版本不一致。仓库源码（v2.162）中 `SpotMarket::SIZE = 776`，与实际账户一致，因此**部署在 devnet 的二进制大概率来自另一个版本**，或者账户是旧版本遗留。

### 2.4 Oracle guard rails 也不允许下单

读取 Drift State（`5zpq7...`，992 B）的 `oracle_guard_rails`：

```
slots_before_stale_for_amm    = 1
slots_before_stale_for_margin = 10
confidence_interval_max_size  = 10
too_volatile_ratio            = 60
```

而 SOL-PERP oracle（Drift 自有 PythLazerOracle `3m6i4...`）的 `posted_slot` 比当前 slot 落后约 9M：

- publish_time: 2026-11-08
- 当前 slot 约 529M，oracle posted_slot 约 520M

即使 spot market 可用，任何真实下单也会因 oracle stale / confidence 超限被拒（除非同一 tx 内携带 Pyth Pro(Lazer) 签名更新，而更新需要 Pyth Pro API key）。

## 3. 影响

- devnet 上无法完成 `deposit_collateral` / `place_perp_order`，因此无法产生「Fund Authority PDA 在 Drift devnet 上真实开仓」的链上交易。
- 以下路径不受影响，已在 devnet 验证：
  - `initialize_drift_user`（`initialize_user_stats` + `initialize_user`，authority = Fund Authority PDA）
  - 基金份额申购/赎回、NAV（idle）、pause、权限与风控负向测试、经理不能转走 vault

## 4. 复现方式

```bash
# devnet
node scripts/test_drift_deposit.js
node scripts/probe_deposit2.js

# 本地 fork（克隆 devnet 的 Drift 程序与账户，patched guard rails）
./scripts/localnet_setup.sh
RPC=http://localhost:8899 node scripts/test_drift_deposit.js
```

## 5. 可能的解法（按优先级）

1. **等待/联系 Drift 修复 devnet 部署**（程序与账户版本对齐），并把 guard rails 调回常规值（如 20000 / 10000）。
2. **获取 Pyth Pro（原 Lazer）API key**，在同一 tx 内更新 oracle；但这解决不了 spot market 布局不匹配的问题。
3. **在本地 fork 上重建匹配的 Drift 程序**：从与账户布局一致的 Drift 源码版本构建，部署到新的 program id，并把克隆账户的 owner 改为新 id。这样能完整跑通交易路径，但不再是「devnet 真实 Drift 程序」。
4. 若时间不足，demo 以基金核心 + Drift 授权模型（initialize_user 的链上证据）为主，交易路径以本地 fork / 单元测试呈现，并在 README 中如实说明。

## 6. 备注：其他 devnet 异常

- `InitializeAccount3`（devnet token program）需要 `[account, mint]` 两个账户；只传 account 会报 `NotEnoughAccountKeys`（本地测试 validator 的 token program 是常规版本，行为不同）。本程序已适配 devnet（多传 mint）。
- `anchor deploy` 默认会尝试上传 IDL 并调用 npm，网络不通时报 `ECONNRESET`；使用 `anchor deploy --no-idl`。

## 7. 补充证据：本地 fork 的 size 扫描（2026-12-05 01:20）

在本地 fork（克隆 devnet 的 Drift 程序与账户）上，把 spot market 账户 padding 到不同长度，直接调用 Drift `deposit`：

| spot market 长度 | `[spot, oracle, mint]` | `[oracle, spot, mint]` |
|---|---|---|
| 776（devnet 实际长度） | SpotMarketNotFound | SpotMarketNotFound |
| 784 | SpotMarketNotFound | SpotMarketNotFound |
| 1024 | 通过 map 加载 → **Panic** (`src/lib.rs:141:4`) | 通过 map 加载 → **Panic** (`src/lib.rs:141:4`) |
| 2048 | 通过 map 加载 → **Panic** | 通过 map 加载 → **Panic** |

结论：

1. 部署在 devnet 的 Drift 程序期望 spot market 账户长度 **> 784**（1024 起才能通过 `SpotMarketMap::load` 的长度检查）。
2. 通过长度检查后，handler 内部仍 panic → 账户字段布局与程序不一致（不只是长度问题，padding 无法修复）。
3. 多次 probe 均为同一 panic，且 panic 前无其他 `Program log`，因此不是账户权限/签名/代币余额问题。

`scripts/probe_one.js` 用于输出该 panic 的完整日志；`SPOT_SIZE=1024 ./scripts/localnet_setup.sh` 可复现。

## 8. 最终证据：全部 spot market 账户都是 776 字节

用 `getProgramAccounts`（Discriminator = `64b1086b…`，base58 `HqqNdyfVbzv`）遍历 Drift 拥有的 spot market 账户：

```
dataSize=776 → 9 个账户（devnet 全部 spot market）
dataSize=800 → 0 个
```

即：**所有** spot market 账户都是 776 字节，而部署的 Drift 程序在 776 时无法加载、在 1024 时 panic。
这说明 devnet 上的 Drift 程序与它自己的全部 spot market 账户都不兼容（程序升级后账户未迁移），不是单个账户的问题，也不是 PerpFund 的调用方式问题。

因此 devnet 上的 Drift 交易路径在当前快照下无法修复；需要 Drift 侧重新部署匹配版本，或使用本地 fork 重建匹配程序。

## 9. 离线 fork 与 size/oracle 扫描（Round 2）

为避免公共 devnet RPC 抖动，`scripts/localnet_setup.sh` 现在可以完全离线启动 fork：

- 从 programdata dump 中提取 devnet 部署的 Drift ELF，用 `--bpf-program` 加载到同一 program id；
- 其余账户从 `.localnet/raw` 缓存加载，patched 账户放在 `.localnet/patched`；
- 不依赖 `--clone`，启动快且可重复。

在这个离线 fork 上做了两组扫描（spot market padding / oracle padding）：

| 维度 | 结果 |
|---|---|
| spot market 长度 | 792/800 → SpotMarketNotFound；816+ → map 加载成功，但 `[oracle, spot, mint]` 布局 panic（`src/lib.rs:141:4`） |
| oracle 长度 48/56/64/72/80/96（spot=816） | 结果不变，均 panic |

结论：

1. 部署的 Drift 程序期望 spot market 长度 **> 800**，而 devnet 全部 9 个 spot market 账户都是 776 字节（§8）。
2. 即使账户长度足够，deposit handler 仍 panic，且与 oracle 账户 padding 无关 → 程序与账户的**字段布局/版本**不兼容，不是本项目调用方式问题。
3. 离线 fork 可用：`SPOT_SIZE=816 ./scripts/localnet_setup.sh`，用于后续一旦拿到匹配的 Drift 程序即可全流程验证。
