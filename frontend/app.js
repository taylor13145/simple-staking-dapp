(() => {
  const $ = (id) => document.getElementById(id);

  const els = {
    connectBtn: $("connectBtn"),
    stakeBtn: $("stakeBtn"),
    unstakeBtn: $("unstakeBtn"),
    claimBtn: $("claimBtn"),
    exitBtn: $("exitBtn"),
    refreshBtn: $("refreshBtn"),
    amountInput: $("amountInput"),
    walletAddress: $("walletAddress"),
    walletBalance: $("walletBalance"),
    stakedBalance: $("stakedBalance"),
    pendingRewards: $("pendingRewards"),
    totalStaked: $("totalStaked"),
    rewardRate: $("rewardRate"),
    periodEnd: $("periodEnd"),
    amountLabel: $("amountLabel"),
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
  let decimals = 18;
  let symbol = "STK";
  // 最近一次读取到的余额（最小单位），用于输入校验
  let last = { wallet: 0n, staked: 0n };

  // 合约自定义错误 -> 中文提示
  const ERROR_MESSAGES = {
    ZeroAmount: "金额不能为 0",
    InsufficientStaked: "取消质押数量超过已质押数量",
    NoRewards: "当前没有可领取的奖励",
    InsufficientRewardBalance: "奖励池余额不足",
    ERC20InsufficientBalance: "钱包余额不足",
    ERC20InsufficientAllowance: "授权额度不足",
  };

  function setStatus(msg, kind = "") {
    els.status.textContent = msg;
    els.status.className = "status" + (kind ? " " + kind : "");
  }

  function shortAddr(addr) {
    return addr ? `${addr.slice(0, 6)}…${addr.slice(-4)}` : "未连接";
  }

  function fmt(value) {
    try {
      const s = ethers.formatUnits(value, decimals);
      const v = Number(s);
      if (!Number.isFinite(v)) return s;
      return v.toLocaleString("zh-CN", { maximumFractionDigits: 6 });
    } catch {
      return "—";
    }
  }

  function describeError(err) {
    const name = err && err.revert && err.revert.name;
    if (name && ERROR_MESSAGES[name]) return ERROR_MESSAGES[name];
    if (err && err.code === "ACTION_REJECTED") return "你在钱包中取消了操作";
    return (err && (err.shortMessage || err.reason || err.message)) || String(err);
  }

  function requireConfig() {
    if (!window.DAPP_CONFIG || !window.DAPP_ABIS) {
      throw new Error("缺少 frontend/config.js 或 abis.js，请先部署合约（npx hardhat run scripts/deploy.js --network localhost）");
    }
  }

  function setConnectedUi(connected) {
    for (const b of [els.stakeBtn, els.unstakeBtn, els.claimBtn, els.exitBtn, els.refreshBtn]) {
      b.disabled = !connected;
    }
    els.connectBtn.textContent = connected ? "已连接" : "连接钱包";
  }

  async function ensureNetwork() {
    const { chainId } = window.DAPP_CONFIG;
    const net = await provider.getNetwork();
    if (Number(net.chainId) !== Number(chainId)) {
      els.networkHint.textContent =
        `当前网络 chainId=${net.chainId}，请切换到 chainId ${chainId}`;
      try {
        await window.ethereum.request({
          method: "wallet_switchEthereumChain",
          params: [{ chainId: "0x" + Number(chainId).toString(16) }],
        });
      } catch (err) {
        if (err.code === 4902 && window.DAPP_CONFIG.rpcUrl) {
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
        } else {
          throw err;
        }
      }
      // 切换后重建 provider，确保后续读取的是新网络
      provider = new ethers.BrowserProvider(window.ethereum);
    }
    els.networkHint.textContent = "";
  }

  // 校验配置的地址上确实有合约代码（例如重启 hardhat node 后旧地址会失效）
  async function ensureContractsExist() {
    const { stakeToken, staking: stakingAddr } = window.DAPP_CONFIG;
    for (const [name, addr] of [["StakeToken", stakeToken], ["Staking", stakingAddr]]) {
      const code = await provider.getCode(addr);
      if (!code || code === "0x") {
        throw new Error(
          `在当前网络的 ${addr} 上没有找到 ${name} 合约。请确认本地节点正在运行、已重新执行部署脚本，并刷新页面。`
        );
      }
    }
  }

  async function bindContracts() {
    token = new ethers.Contract(window.DAPP_CONFIG.stakeToken, window.DAPP_ABIS.StakeToken, signer);
    staking = new ethers.Contract(window.DAPP_CONFIG.staking, window.DAPP_ABIS.Staking, signer);
    [decimals, symbol] = await Promise.all([token.decimals(), token.symbol()]);
    decimals = Number(decimals);
    els.amountLabel.textContent = `金额（${symbol}）`;
    els.contractInfo.textContent =
      `${symbol}: ${window.DAPP_CONFIG.stakeToken}\nStaking: ${window.DAPP_CONFIG.staking}`;
  }

  function fmtTime(ts) {
    const t = Number(ts);
    if (!t) return "尚未开始";
    const d = new Date(t * 1000).toLocaleString("zh-CN");
    return t * 1000 < Date.now() ? `${d}（已结束）` : d;
  }

  async function refreshBalances() {
    if (!staking || !account) return;
    const [info, total, rate, finish] = await Promise.all([
      staking.getUserInfo(account),
      staking.totalStaked(),
      staking.rewardRate(),
      staking.periodFinish(),
    ]);
    last = { wallet: info.walletBalance, staked: info.staked };
    els.walletBalance.textContent = `${fmt(info.walletBalance)} ${symbol}`;
    els.stakedBalance.textContent = `${fmt(info.staked)} ${symbol}`;
    els.pendingRewards.textContent = `${fmt(info.pendingRewards)} ${symbol}`;
    els.totalStaked.textContent = `${fmt(total)} ${symbol}`;
    els.rewardRate.textContent = `${fmt(rate)} ${symbol}/秒（全体质押者共享）`;
    els.periodEnd.textContent = fmtTime(finish);
  }

  function startAutoRefresh() {
    if (refreshTimer) clearInterval(refreshTimer);
    refreshTimer = setInterval(() => {
      refreshBalances().catch(() => {});
    }, 5000);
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
      await ensureContractsExist();
      signer = await provider.getSigner();
      account = await signer.getAddress();
      els.walletAddress.textContent = account;
      await bindContracts();
      setConnectedUi(true);
      await refreshBalances();
      startAutoRefresh();
      setStatus(`已连接 ${shortAddr(account)}，可以开始质押。`, "ok");
    } catch (err) {
      console.error(err);
      setStatus(describeError(err), "err");
      setConnectedUi(false);
    }
  }

  // 解析并校验输入金额；max 为允许的最大值（最小单位），可选
  function parseAmount(max, maxLabel) {
    const raw = els.amountInput.value.trim();
    if (!raw) throw new Error("请输入金额");
    if (!/^\d+(\.\d+)?$/.test(raw)) throw new Error("金额格式不正确，请输入正数，例如 10 或 0.5");
    const frac = raw.split(".")[1];
    if (frac && frac.length > decimals) throw new Error(`最多支持 ${decimals} 位小数`);
    const amount = ethers.parseUnits(raw, decimals);
    if (amount === 0n) throw new Error("金额必须大于 0");
    if (max !== undefined && amount > max) throw new Error(`金额超过${maxLabel}（${fmt(max)} ${symbol}）`);
    return amount;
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
      setStatus(`${label} 失败：${describeError(err)}`, "err");
    }
  }

  async function onStake() {
    await refreshBalances();
    const amount = parseAmount(last.wallet, "钱包余额");
    await withTx("质押", async () => {
      const allowance = await token.allowance(account, window.DAPP_CONFIG.staking);
      if (allowance < amount) {
        setStatus(`质押：需要先授权 ${fmt(amount)} ${symbol}（仅授权本次金额）…`);
        const approveTx = await token.approve(window.DAPP_CONFIG.staking, amount);
        await approveTx.wait();
      }
      return staking.stake(amount);
    });
  }

  async function onUnstake() {
    await refreshBalances();
    const amount = parseAmount(last.staked, "已质押数量");
    await withTx("取消质押", () => staking.unstake(amount));
  }

  const onClaim = () => withTx("领取奖励", () => staking.claimRewards());
  const onExit = () => withTx("退出（取回本金并领取奖励）", () => staking.exit());

  const guard = (fn) => () => fn().catch((e) => setStatus(describeError(e), "err"));
  els.connectBtn.addEventListener("click", connect);
  els.stakeBtn.addEventListener("click", guard(onStake));
  els.unstakeBtn.addEventListener("click", guard(onUnstake));
  els.claimBtn.addEventListener("click", guard(onClaim));
  els.exitBtn.addEventListener("click", guard(onExit));
  els.refreshBtn.addEventListener("click", () =>
    refreshBalances()
      .then(() => setStatus("已刷新", "ok"))
      .catch((e) => setStatus(describeError(e), "err"))
  );

  if (window.ethereum) {
    window.ethereum.on("accountsChanged", () => {
      account = null;
      if (refreshTimer) clearInterval(refreshTimer);
      setConnectedUi(false);
      els.walletAddress.textContent = "未连接";
      setStatus("账户已变更，请重新连接钱包。");
    });
    window.ethereum.on("chainChanged", () => window.location.reload());
  }

  if (!window.DAPP_CONFIG) {
    setStatus("尚未部署：请先启动 Hardhat 节点并运行 deploy 脚本，生成 config.js / abis.js。");
  } else {
    els.contractInfo.textContent =
      `STK: ${window.DAPP_CONFIG.stakeToken}\nStaking: ${window.DAPP_CONFIG.staking}`;
  }
})();
