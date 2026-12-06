# PerpFund 工作日志

> 每次工作必须留痕：时间、做了什么、怎么验证、下一步。
> 代码仓库：`/home/luka/PerpFund`，程序：`programs/perp_fund`。

---

## 2026-12-05 00:00–00:20 — 环境勘查 & HLD v2.1

**完成**
- 核对 Drift 源码与 devnet 链上事实，产出 `HLD.md` v2.1（10 条修订摘要、已核实地址、手写 CPI 账户清单、修正后的 NAV 公式）。
- 确认工具链：solana 4.1.2 / anchor 1.2.1 / rust 1.89 / devnet 钱包 14.18 SOL。
- 创建 Anchor 工程（anchor 1.2.1 模板，Rust + litesvm 测试），program id `EGtFcbHSZSG22ESqdjG9n9oRba9DnB43KGoriRB3iJvT`。
- 确认离线构建可行：`CARGO_NET_OFFLINE=true anchor build`（缓存有 anchor-lang 1.2.2 等 648 个 crate）。

**关键发现（待验证）**
- devnet Drift State 的 `oracle_guard_rails` 解出 `slots_before_stale_for_amm = 1`、`for_margin = 10`，而 SOL-PERP oracle 的 `posted_slot` 比当前 slot 落后约 9.3M。
- 如果该配置属实，**任何依赖外部 oracle 的下单都会被判 stale**，除非同一 tx 内带 oracle 更新（Pyth Lazer 签名消息，需要 API token）。
- 结论：先用一个最小 on-chain 测试确认 `place_perp_order` 的真实错误；如果确实 OracleStale，需要备用方案（Pyth Lazer 更新 / 换 market / 本地 fork），这会改变 demo 叙事。

**下一步**
1. 解析 User/SpotMarket 布局偏移（已完成，见 HLD §7）。
2. 搭最小 Anchor 程序，跑通 `initialize_user_stats` → `initialize_user` → `deposit` → `place_perp_order`。
3. 记录 CPI 账户清单与真实错误码。

---

## 2026-12-05 00:20–00:30 — MVP 程序骨架 + devnet 部署

**完成**
- 新 Anchor 工程 `programs/perp_fund`（Anchor 1.2.2 / Solana 3.x），实现 10 条指令：
  `initialize_fund` / `initialize_drift_user` / `deposit` / `withdraw` / `refresh_nav` /
  `deposit_collateral` / `withdraw_collateral` / `open_position` / `close_position` / `pause_fund`。
- 手写 Drift CPI：
  - `initialize_user_stats` + `initialize_user`（authority = Fund Authority PDA，payer = manager）
  - `deposit` / `withdraw`（含 `drift_signer`）
  - `place_perp_order`（market order；remaining accounts 顺序 = oracles → spot markets → perp markets）
- 自研 SPL Token helper（不依赖 anchor-spl）：创建 vault/mint、transfer/mint_to/burn。
- Drift 账户按字节偏移解析（User 4376 / SpotMarket 776 / PerpMarket 1216 / PythLazerOracle 48），
  offset 与 Drift 自身 `SpotMarketMap`(684) / `PerpMarketMap`(1160) 交叉验证一致。
- NAV：`idle + USDC@Drift + unrealized pnl`，明确不加 settled/funding 计数器。
- 程序已部署 devnet：`EGtFcbHSZSG22ESqdjG9n9oRba9DnB43KGoriRB3iJvT`（anchor deploy --no-idl，IDL 上传被 npm 网络阻断）。

**踩坑记录**
- `anchor deploy` 默认上传 IDL 会走 npm 网络，报 `ECONNRESET`；用 `--no-idl`。
- devnet token program 的 `InitializeAccount3` 实际要求 **2 个账户（account + mint）**，只传 account 会报 `NotEnoughAccountKeys`；JS 直接调用复现后确认。
- 该 devnet 的 `initialize_mint2` 传 1 个 account 正常。
- devnet 钱包 `7dGf4...`，SOL 13.3。

**进行中**
- 重部署后跑 `scripts/e2e.js`（initialize_fund → initialize_drift_user → deposit → deposit_collateral → open/close → withdraw），验证真实 CPI 与 oracle 可用性。

---

## 2026-12-05 00:20–01:15 — MVP 实现、devnet 验收、Drift 阻塞定位

**完成**
- 实现 10 条指令（见 README），手写 Drift CPI（initialize_user_stats / initialize_user / deposit / withdraw / place_perp_order），
  自研 SPL token helper（devnet 的 `InitializeAccount3` 需要 `[account, mint]` 两个账户，已适配）。
- 单元测试通过：`cargo test -p perp_fund`（oracle 精度换算、USDC/PnL/NAV、风控边界）。
- devnet 部署成功（网络重试 + `anchor deploy --no-idl`，IDL 上传因 npm 网络失败）。
- 验收脚本 `scripts/acceptance.js`：devnet 与本地 fork 均 **10/11 通过**。
  - 通过：基金创建、Drift User 初始化（authority == Fund Authority PDA，链上校验）、申购/赎回、NAV、pause、超杠杆、非经理、经理不能转 vault。
  - 未通过：`deposit_collateral`（Drift CPI）——外部阻塞。

**Drift devnet 阻塞（重要）**
- 直接调用 Drift `deposit`（不经过本程序、任意 remaining-account 顺序）均返回 `SpotMarketNotFound`，说明问题在 Drift 程序/账户，不在本程序。
- 账户本身有效：owner/长度 776/discriminator/ index 0 / oracle / mint / vault 全部正确。
- 本地 fork 把 spot market padding 到 2048 后：`SpotMarketNotFound` 消失，但 Drift 在 `deposit` 内部 panic（`SBF program Panicked in src/lib.rs:141:4`），说明部署的 Drift 程序与其账户布局不一致（不只是长度）。
- State guard rails：`slots_before_stale_for_amm=1`、`slots_before_stale_for_margin=10`、`confidence_interval_max_size=10`，且 SOL oracle 已 9M slot 未更新 → 即使 spot market 可用也无法真实下单。
- 复现脚本：`scripts/test_drift_deposit.js`、`scripts/probe_deposit2.js`；详细记录：`docs/DRIFT_DEVNET_BLOCKER.md`。

**额外产物**
- `scripts/localnet_setup.sh`：本地 fork（克隆 Drift devnet program/accounts，patch guard rails/oracle，可选 padding）——为后续绕过 devnet 阻塞留的入口。
- `README.md`：MVP 状态、接口、验收结果与限制。

**下一步（待用户确认）**
1. 若坚持「devnet 真实 Drift 交易」：需要 Drift 修复 devnet 部署，或拿到与账户匹配的 Drift 版本 + 部署权限（不可行）。
2. 若接受本地 fork：在 fork 中重建匹配账户布局的 Drift 程序（新 program id）跑通交易，用于视频；README 如实说明。
3. 备选：换一个 devnet 可用的 perp 协议（Phoenix 等），但会偏离 HLD。

---

## 2026-12-05 01:15–01:30 — Round 1 收尾：Drift 阻塞的 size 扫描

- 用本地 fork 对 spot market 长度做扫描：776/784 → `SpotMarketNotFound`；1024/2048 → map 通过但 Drift handler panic（`src/lib.rs:141:4`）。
  说明部署的 Drift 程序期望的账户长度 >784 且字段布局与 devnet 账户不一致，padding 无法修复。
- 结论：devnet 的 Drift 程序与账户处于不兼容状态，无法在不升级/替换 Drift 的情况下产生真实 devnet 交易。
- 已把完整证据补进 `docs/DRIFT_DEVNET_BLOCKER.md` §7，脚本 `scripts/probe_one.js` 可复现。
- MVP 交付状态不变：devnet 验收 10/11（唯一失败项是外部 Drift 阻塞）。

---

## 2026-12-05 01:20–01:25 — 验收 artifact + 网络重试

- `scripts/acceptance.js` 现在会输出 `artifacts/acceptance-<ts>.json`：结果列表 + 本次全部 devnet 交易签名，便于提交材料引用。
- devnet 公共 RPC 在夜间明显不稳定（`fetch failed` / `TransactionExpiredBlockheightExceeded`），已给读请求加指数重试；
  devnet 验收成功跑出 10/11 并生成 artifact `artifacts/acceptance-1796404932281.json`。
- 本地 fork 的 Drift 交易路径仍被「程序与账户布局不一致」阻塞；size 扫描证据见 docs/DRIFT_DEVNET_BLOCKER.md §7。

---

## 2026-12-05 01:30 — 确认 devnet Drift 全量不兼容

- `getProgramAccounts` 统计：devnet 上 Drift 的 spot market 账户**全部**是 776 字节（9 个），不存在更大尺寸的账户；
  而部署的程序在 776 下无法加载、1024 下 panic。
- 结论：devnet 快照里 Drift 程序与全部 spot market 账户不兼容（升级未迁移），无法通过客户端适配绕过。
- 已补入 `docs/DRIFT_DEVNET_BLOCKER.md` §8。
- 仓库 git 重建为单 commit、移除了误提交的 `.localnet` ledger（`.git` 从 396MB 降到 ~600KB）。

---

## 2026-12-05 01:30–01:50 — Round 2：离线 fork + size/oracle 扫描

- `localnet_setup.sh` 改为完全离线：从缓存的 programdata 提取 devnet Drift ELF，用 `--bpf-program` 加载到原 program id；
  其余账户用 `--account-dir` 预加载，不再依赖不稳定的 `--clone`。
- 扫描结论：
  - spot market 长度 >800 才能通过 map 加载；但 816+ 时 `[oracle, spot, mint]` 仍 panic；
  - oracle padding（56–96）不改变结果；
  - 因此是部署的 Drift 程序与账户布局不兼容（devnet 全部 spot market 都是 776B），不是本程序问题。
- 新增 `scripts/sweep_spot_size.sh` / `scripts/sweep_oracle_size.sh` 作为可复现实验。
- 证据补入 `docs/DRIFT_DEVNET_BLOCKER.md` §9。

---

## 2026-12-05 01:35–02:00 — Round 3：最小前端 + 离线 fork 收尾

- 新增 `web/` 最小前端（静态单页，vendored web3.js，无构建）：
  - 连接 Phantom、加载/创建基金、领取 devnet USDC、Deposit/Withdraw、Refresh NAV、Pause/Resume、基金详情；
  - `web/perpfund.js` 为 UMD 客户端（浏览器 + Node 复用），包含指令构造、FundState 解码、PDA/ATA 工具；
  - 自实现浏览器端同步 SHA-256 fallback（无 `crypto.subtle` 依赖），与 Node crypto 结果一致。
- 测试：
  - `scripts/test_web_client.js`：discriminator、参数编码、账户数量、浏览器 fallback 一致性、真实 devnet FundState 解码；
  - `scripts/test_web_app.js`：stub DOM 下初始化 UI 通过。
- 静态服务已验证：`python3 -m http.server 8080 --bind 127.0.0.1 --directory web`，首页/JS/CSS/vendor 均 200。
- Drift 阻塞仍为外部问题（Round 1–3 证据链完整），目标转为 blocked 等待用户决策。

---

## 2026-12-06 05:05 — 工作区迁移：workspace → PerpFund

- 目录已重命名：`/home/luka/workspace` → `/home/luka/PerpFund`。旧会话因 cwd 失效中断，本会话已在 `/home/luka/PerpFund` 接管上下文。
- 文档中的旧绝对路径已更新（本文件顶部）。
- 迁移后完整性验证（全部在新路径执行）：
  - `cargo test -p perp_fund`：3/3 通过（增量编译 2.3s）；
  - `node scripts/test_web_client.js`：指令编码 / PDA / 浏览器 SHA-256 一致性全部 PASS（链上 decode 因公共 RPC 不可达而 skip）；
  - `node scripts/test_web_app.js`：stub DOM 下 UI 初始化 PASS；
  - `git status` 干净，4 个提交完整；`artifacts/`、`.localnet/`（32M）、`target/`（2.8G）均在。
- 前端静态服务已在新路径重启并验证：http://127.0.0.1:8080（HTTP 200）。
- 业务状态未变：devnet 验收 10/11，唯一失败项仍是 Drift devnet 程序/账户不兼容（外部阻塞）；等待用户决定下一步（接受 fund-core MVP / 本地 fork 录屏 / 换协议 / 联系 Drift）。

---

## 2026-12-06 17:57 — 现状复核（距提交截止约 2 天 11 小时）

**复核证据（全部现场重跑）**
- `cargo test -p perp_fund` 3/3；`test_web_client.js` 10 项 PASS；`test_web_app.js` PASS。
- devnet 程序在线：`EGtF…iJvT`，ProgramData 330,296 B，authority `7dGf…`；钱包 12.21 SOL。
- 阻塞复测：17:58 直接用钱包调用 Drift `deposit`（4 种 remaining-account 顺序）仍返回
  `SpotMarketNotFound`（`programs/drift/src/instructions/user.rs:694`）→ 外部阻塞结论不变。
- 验收 artifact `artifacts/acceptance-1796404932281.json` 仍为 10/11（唯一失败项 `deposit_collateral`）。
- 前端静态服务 `http://127.0.0.1:8080` 可用（HTTP 200）。

**提交缺口（风险）**
- 截止：2026-12-09 05:00（HK）。提交要求至少一个链接（GitHub / live demo / video）。
- 当前**无 git remote**（没有 GitHub 链接）、**无 demo 视频**、前端只在本机 8080、无提交文案。
- 建议按此前选项 1 收尾：建 GitHub 仓库（若你提供账号/凭据）→ 托管静态前端 → 90 秒 demo → 提交文案；
  否则时间不足以再走 fork 重建 Drift 的路线。
