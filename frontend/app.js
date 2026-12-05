(() => {
  const $ = (id) => document.getElementById(id);

  const els = {
    connectBtn: $("connectBtn"),
    stakeBtn: $("stakeBtn"),
    unstakeBtn: $("unstakeBtn"),
    claimBtn: $("claimBtn"),
    refreshBtn: $("refreshBtn"),
    amountInput: $("amountInput"),
    walletAddress: $("walletAddress"),
    walletBalance: $("walletBalance"),
    stakedBalance: $("stakedBalance"),
    pendingRewards: $("pendingRewards"),
    networkHint: $("networkHint"),
    status: $("status"),
    contractInfo: $("contractInfo"),
  };

  let provider = null;
  let signer = null;
  let account = null;
  let token = null;
  let staking = null;
  let refreshTimer = null;

  function setStatus(msg, kind = "") {
    els.status.textContent = msg;
    els.status.className = "status" + (kind ? " " + kind : "");
  }

  function shortAddr(addr) {
    return addr ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : "未连接";
  }

  function fmt(wei) {
    try {
      const v = Number(ethers.formatUnits(wei, 18));
      if (!Number.isFinite(v)) return ethers.formatUnits(wei, 18);
      return v.toLocaleString("zh-CN", { maximumFractionDigits: 6 });
    } catch {
      return "—";
    }
  }

  function requireConfig() {
    if (!window.DAPP_CONFIG || !window.DAPP_ABIS) {
      throw new Error("缺少 frontend/config.js 或 abis.js，请先部署合约（npx hardhat run scripts/deploy.js --network localhost）");
    }
  }

  function setConnectedUi(connected) {
    els.stakeBtn.disabled = !connected;
    els.unstakeBtn.disabled = !connected;
    els.claimBtn.disabled = !connected;
    els.refreshBtn.disabled = !connected;
    els.connectBtn.textContent = connected ? "已连接" : "连接钱包";
  }

  async function ensureNetwork() {
    const { chainId } = window.DAPP_CONFIG;
    const net = await provider.getNetwork();
    if (Number(net.chainId) !== Number(chainId)) {
      els.networkHint.textContent =
        `当前网络 chainId=${net.chainId}，请切换到 Localhost 8545（chainId ${chainId}）`;
      try {
        await window.ethereum.request({
          method: "wallet_switchEthereumChain",
          params: [{ chainId: "0x" + Number(chainId).toString(16) }],
        });
        els.networkHint.textContent = "";
      } catch (err) {
        if (err.code === 4902) {
          await window.ethereum.request({
            method: "wallet_addEthereumChain",
            params: [
              {
                chainId: "0x" + Number(chainId).toString(16),
                chainName: "Hardhat Localhost",
                nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 },
                rpcUrls: [window.DAPP_CONFIG.rpcUrl],
              },
            ],
          });
          els.networkHint.textContent = "";
        } else {
          throw err;
        }
      }
    } else {
      els.networkHint.textContent = "";
    }
  }

  function bindContracts() {
    token = new ethers.Contract(
      window.DAPP_CONFIG.stakeToken,
      window.DAPP_ABIS.StakeToken,
      signer
    );
    staking = new ethers.Contract(
      window.DAPP_CONFIG.staking,
      window.DAPP_ABIS.Staking,
      signer
    );
    els.contractInfo.textContent =
      `STK: ${window.DAPP_CONFIG.stakeToken}\nStaking: ${window.DAPP_CONFIG.staking}`;
  }

  async function refreshBalances() {
    if (!staking || !account) return;
    const info = await staking.getUserInfo(account);
    els.walletBalance.textContent = `${fmt(info.walletBalance)} STK`;
    els.stakedBalance.textContent = `${fmt(info.staked)} STK`;
    els.pendingRewards.textContent = `${fmt(info.pendingRewards)} STK`;
  }

  function startAutoRefresh() {
    if (refreshTimer) clearInterval(refreshTimer);
    refreshTimer = setInterval(() => {
      refreshBalances().catch(() => {});
    }, 3000);
  }

  async function connect() {
    try {
      requireConfig();
      if (!window.ethereum) {
        setStatus("未检测到 MetaMask / 注入钱包，请先安装 MetaMask。", "err");
        return;
      }
      provider = new ethers.BrowserProvider(window.ethereum);
      await provider.send("eth_requestAccounts", []);
      await ensureNetwork();
      signer = await provider.getSigner();
      account = await signer.getAddress();
      els.walletAddress.textContent = account;
      bindContracts();
      setConnectedUi(true);
      await refreshBalances();
      startAutoRefresh();
      setStatus(`已连接 ${shortAddr(account)}，可以开始质押。`, "ok");
    } catch (err) {
      console.error(err);
      setStatus(err.shortMessage || err.message || String(err), "err");
      setConnectedUi(false);
    }
  }

  function parseAmount() {
    const raw = els.amountInput.value.trim();
    if (!raw) throw new Error("请输入金额");
    return ethers.parseUnits(raw, 18);
  }

  async function withTx(label, fn) {
    try {
      setStatus(`${label}：等待钱包确认…`);
      const tx = await fn();
      setStatus(`${label}：交易已发送 ${tx.hash}，等待确认…`);
      await tx.wait();
      await refreshBalances();
      setStatus(`${label}：成功`, "ok");
    } catch (err) {
      console.error(err);
      setStatus(`${label} 失败：${err.shortMessage || err.reason || err.message || String(err)}`, "err");
    }
  }

  async function onStake() {
    const amount = parseAmount();
    await withTx("质押", async () => {
      const allowance = await token.allowance(account, window.DAPP_CONFIG.staking);
      if (allowance < amount) {
        setStatus("质押：需要先授权 STK…");
        const approveTx = await token.approve(window.DAPP_CONFIG.staking, ethers.MaxUint256);
        await approveTx.wait();
      }
      return staking.stake(amount);
    });
  }

  async function onUnstake() {
    const amount = parseAmount();
    await withTx("取消质押", () => staking.unstake(amount));
  }

  async function onClaim() {
    await withTx("领取奖励", () => staking.claimRewards());
  }

  els.connectBtn.addEventListener("click", connect);
  els.stakeBtn.addEventListener("click", () => onStake().catch((e) => setStatus(e.message, "err")));
  els.unstakeBtn.addEventListener("click", () => onUnstake().catch((e) => setStatus(e.message, "err")));
  els.claimBtn.addEventListener("click", () => onClaim().catch((e) => setStatus(e.message, "err")));
  els.refreshBtn.addEventListener("click", () =>
    refreshBalances()
      .then(() => setStatus("已刷新", "ok"))
      .catch((e) => setStatus(e.message, "err"))
  );

  if (window.ethereum) {
    window.ethereum.on("accountsChanged", () => {
      account = null;
      setConnectedUi(false);
      els.walletAddress.textContent = "未连接";
      setStatus("账户已变更，请重新连接钱包。");
    });
    window.ethereum.on("chainChanged", () => window.location.reload());
  }

  // 部署前占位，避免 script 404
  if (!window.DAPP_CONFIG) {
    setStatus("尚未部署：请先启动 Hardhat 节点并运行 deploy 脚本，生成 config.js / abis.js。");
  } else {
    els.contractInfo.textContent =
      `STK: ${window.DAPP_CONFIG.stakeToken}\nStaking: ${window.DAPP_CONFIG.staking}`;
  }
})();
