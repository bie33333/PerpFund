/* PerpFund minimal UI logic (devnet) */
(function () {
  const { Connection, PublicKey, Transaction } = window.solanaWeb3;
  const PF = window.PerpFundClient;
  const RPC = "https://api.devnet.solana.com";
  const conn = new Connection(RPC, "confirmed");

  let provider = window.solana || window.phantom?.solana || null;
  let wallet = null;
  let fundAddress = null;
  let fundState = null;

  const $ = (id) => document.getElementById(id);
  const logEl = $("log");

  function log(msg, kind) {
    const line = document.createElement("div");
    if (kind) line.className = kind;
    line.textContent = `[${new Date().toISOString().slice(11, 19)}] ${msg}`;
    logEl.appendChild(line);
    logEl.scrollTop = logEl.scrollHeight;
  }

  function setPill(text) {
    $("walletPill").textContent = text;
  }

  function unitsToBigInt(input, decimals) {
    const s = String(input).trim();
    if (!s) return 0n;
    const [whole, frac = ""] = s.split(".");
    const fracPadded = (frac + "0".repeat(decimals)).slice(0, decimals);
    return BigInt(whole || "0") * 10n ** BigInt(decimals) + BigInt(fracPadded || "0");
  }

  function short(pk) {
    const s = pk.toBase58();
    return s.slice(0, 4) + "…" + s.slice(-4);
  }

  async function accountExists(pubkey) {
    return (await conn.getAccountInfo(pubkey)) !== null;
  }

  async function sendTx(instructions, label) {
    const tx = new Transaction().add(...instructions);
    tx.feePayer = wallet;
    const { blockhash, lastValidBlockHeight } = await conn.getLatestBlockhash("confirmed");
    tx.recentBlockhash = blockhash;
    const signed = await provider.signTransaction(tx);
    const sig = await conn.sendRawTransaction(signed.serialize(), {
      preflightCommitment: "confirmed",
    });
    await conn.confirmTransaction({ signature: sig, blockhash, lastValidBlockHeight }, "confirmed");
    log(`${label} ✓ ${sig}`, "ok");
    return sig;
  }

  async function connect() {
    if (!provider) {
      log("未检测到浏览器钱包（Phantom）。请安装并切到 devnet。", "err");
      return;
    }
    try {
      const res = await provider.connect();
      wallet = res.publicKey || provider.publicKey;
      setPill(short(wallet));
      $("connectBtn").textContent = "已连接";
      log(`wallet ${wallet.toBase58()}`, "ok");
      await loadFund();
    } catch (e) {
      log(`连接失败: ${e.message || e}`, "err");
    }
  }

  function currentFundId() {
    const raw = $("fundId").value || "0";
    return BigInt(raw);
  }

  function resolveFund() {
    const pasted = $("fundAddr").value.trim();
    if (pasted) return new PublicKey(pasted);
    if (!wallet) throw new Error("请先连接钱包");
    return PF.fundPdas(wallet, currentFundId()).fund;
  }

  async function loadFund() {
    if (!wallet) return;
    try {
      fundAddress = resolveFund();
    } catch (e) {
      log(String(e.message || e), "err");
      return;
    }
    const info = await conn.getAccountInfo(fundAddress);
    if (!info) {
      fundState = null;
      renderEmpty();
      log(`基金不存在: ${fundAddress.toBase58()}（可点「创建基金」）`, "err");
      return;
    }
    fundState = PF.decodeFundState(info.data);
    log(`fund ${fundAddress.toBase58()} 已加载`, "ok");
    render();
    await loadBalances();
  }

  async function loadBalances() {
    if (!wallet) return;
    try {
      const usdcAta = PF.ata(PF.USDC_MINT, wallet);
      const usdcInfo = await conn.getAccountInfo(usdcAta);
      $("myUsdc").textContent = PF.fmtUsd(usdcInfo ? PF.tokenAmount(usdcInfo.data) : 0n);

      const p = PF.fundPdas(wallet, currentFundId());
      const shareAta = PF.ata(p.shareMint, wallet);
      const shareInfo = await conn.getAccountInfo(shareAta);
      $("myShares").textContent = PF.fmtUsd(shareInfo ? PF.tokenAmount(shareInfo.data) : 0n);

      if (fundState) {
        const vaultInfo = await conn.getAccountInfo(fundState.quoteVault);
        $("vaultIdle").textContent = PF.fmtUsd(vaultInfo ? PF.tokenAmount(vaultInfo.data) : 0n);
      }
    } catch (e) {
      log(`余额读取失败: ${e.message || e}`, "err");
    }
  }

  function render() {
    const f = fundState;
    $("nav").textContent = PF.fmtUsd(f.nav);
    $("navSub").textContent = `USD · slot ${f.navSlot}`;
    if (f.totalShares > 0n) {
      const price = (f.nav * 1_000_000n) / f.totalShares;
      $("price").textContent = PF.fmtUsd(price);
    } else {
      $("price").textContent = "—";
    }
    $("totalShares").textContent = PF.fmtUsd(f.totalShares);
    $("fundStatus").textContent = `${f.statusLabel}${f.driftInitialized ? " · drift ready" : " · drift not initialized"}`;
    $("fundDot").className = "dot " + (f.status === 0 ? "ok" : "");
    $("creator").textContent = short(f.creator);
    $("manager").textContent = short(f.manager);
    $("shareMint").textContent = short(f.shareMint);
    $("quoteVault").textContent = short(f.quoteVault);
    $("driftUser").textContent = short(f.driftUser);
    $("driftInit").textContent = f.driftInitialized ? "yes" : "no";
    $("navSlot").textContent = String(f.navSlot);
    $("programId").textContent = short(PF.PROGRAM_ID);
    $("managerLine").textContent =
      wallet && f.manager.equals(wallet) ? "you are manager" : "";
    $("mySharesSub").textContent = wallet ? short(wallet) : "wallet";
  }

  function renderEmpty() {
    for (const id of ["nav", "price", "totalShares", "myShares", "vaultIdle"]) $(id).textContent = "—";
    $("fundStatus").textContent = "未创建 / 未加载";
    $("fundDot").className = "dot";
    $("creator").textContent = "—";
    $("manager").textContent = "—";
    $("shareMint").textContent = "—";
    $("quoteVault").textContent = "—";
    $("driftUser").textContent = "—";
    $("driftInit").textContent = "—";
    $("navSlot").textContent = "—";
    $("programId").textContent = short(PF.PROGRAM_ID);
  }

  async function withErrors(fn) {
    try {
      await fn();
      await loadFund();
    } catch (e) {
      const msg = e && (e.message || String(e));
      log(`失败: ${msg}`, "err");
      if (e && e.logs) log(e.logs.filter((l) => l.includes("Program log") || l.includes("Error")).join("\n"), "err");
    }
  }

  // ---- actions -----------------------------------------------------------
  async function faucet() {
    if (!wallet) return log("请先连接钱包", "err");
    await withErrors(async () => {
      const usdcAta = PF.ata(PF.USDC_MINT, wallet);
      const ixs = [];
      if (!(await accountExists(usdcAta))) ixs.push(PF.createAtaIx(wallet, PF.USDC_MINT, wallet).instruction);
      ixs.push(PF.faucetIx(wallet).instruction);
      await sendTx(ixs, "领取 1,000 devnet USDC");
    });
  }

  async function createFund() {
    if (!wallet) return log("请先连接钱包", "err");
    await withErrors(async () => {
      const fundId = currentFundId();
      const lev = Math.round(parseFloat($("maxLev").value || "2") * 10_000);
      const pos = unitsToBigInt($("maxPos").value || "5000", 6);
      const col = Math.round(parseFloat($("maxCol").value || "50") * 100);
      const { instruction } = PF.initializeFundIx(wallet, fundId, lev, pos, col);
      await sendTx([instruction], "创建基金");
    });
  }

  async function initDrift() {
    if (!wallet) return log("请先连接钱包", "err");
    await withErrors(async () => {
      await sendTx([PF.initializeDriftUserIx(wallet, currentFundId())], "初始化 Drift User");
    });
  }

  async function deposit() {
    if (!wallet) return log("请先连接钱包", "err");
    await withErrors(async () => {
      const amount = unitsToBigInt($("depositAmount").value, 6);
      if (amount <= 0n) throw new Error("金额必须大于 0");
      const { instruction, usdcAta, shareAta } = PF.depositIx(wallet, currentFundId(), amount);
      const ixs = [];
      if (!(await accountExists(usdcAta))) ixs.push(PF.createAtaIx(wallet, PF.USDC_MINT, wallet).instruction);
      if (!(await accountExists(shareAta))) ixs.push(PF.createAtaIx(wallet, PF.fundPdas(wallet, currentFundId()).shareMint, wallet).instruction);
      ixs.push(instruction);
      await sendTx(ixs, `Deposit ${PF.fmtUsd(amount)} USDC`);
    });
  }

  async function withdraw() {
    if (!wallet) return log("请先连接钱包", "err");
    await withErrors(async () => {
      const shares = unitsToBigInt($("withdrawShares").value, 6);
      if (shares <= 0n) throw new Error("份额必须大于 0");
      const { instruction } = PF.withdrawIx(wallet, currentFundId(), shares);
      await sendTx([instruction], `Withdraw ${PF.fmtUsd(shares)} shares`);
    });
  }

  async function pause(paused) {
    if (!wallet) return log("请先连接钱包", "err");
    await withErrors(async () => {
      await sendTx([PF.pauseFundIx(wallet, currentFundId(), paused)], paused ? "Pause" : "Resume");
    });
  }

  async function refreshNav() {
    if (!wallet) return log("请先连接钱包", "err");
    await withErrors(async () => {
      await sendTx([PF.refreshNavIx(wallet, currentFundId())], "Refresh NAV");
    });
  }

  // ---- wiring ------------------------------------------------------------
  $("connectBtn").addEventListener("click", connect);
  $("loadBtn").addEventListener("click", loadFund);
  $("faucetBtn").addEventListener("click", faucet);
  $("createFundBtn").addEventListener("click", createFund);
  $("initDriftBtn").addEventListener("click", initDrift);
  $("depositBtn").addEventListener("click", deposit);
  $("withdrawBtn").addEventListener("click", withdraw);
  $("pauseBtn").addEventListener("click", () => pause(true));
  $("resumeBtn").addEventListener("click", () => pause(false));
  $("refreshNavBtn").addEventListener("click", refreshNav);

  renderEmpty();
  log("PerpFund devnet UI ready. 连接钱包后加载基金。");
  if (provider && provider.isConnected) {
    provider.publicKey && connect();
  }
})();
