# Simple Staking DApp（简单质押 DApp）

一个面向初学者的质押演示项目：**质押（stake）**、**取消质押（unstake）**、**领取奖励（claimRewards）**、**退出（exit）**。奖励模型参考 Synthetix StakingRewards：固定周期、按质押比例分配。

> ⚠️ **未经审计警告**：本项目的智能合约**未经任何第三方审计**，仅供学习与本地 / 测试网演示。**请勿**用于主网或任何真实资金。

## 技术栈

- 智能合约：Solidity `0.8.24` + Hardhat 2 + OpenZeppelin 5（`SafeERC20`、`ReentrancyGuard`、`Ownable2Step`）
- 前端：静态 HTML + CSS + ethers.js v6（CDN 引入并带 SRI 完整性校验，无框架）
- 本地链：Hardhat Network（chainId `31337`）

## 奖励模型

- 质押币与奖励币是同一种 ERC20（演示代币 **STK**）。
- **固定周期**：奖励按周期 `rewardsDuration` 匀速释放，`rewardRate = 奖励预算 / rewardsDuration`（单位：最小单位代币 / 秒）。
- **按比例分配**：每秒释放的奖励由所有质押者按各自质押量占 `totalStaked` 的比例分享（`rewardPerToken` 累计器），因此总质押量越大，每个人分到的越少，奖励总量始终不超过预算。
- **注资流程**：owner 先把奖励代币 **转入** 合约，再调用 `notifyRewardAmount(amount)` 登记预算并开启新周期。上一周期未释放完的奖励会滚入新周期。
- **偿付检查**：`amount` 必须不超过 `rewardPoolBalance()` = 合约代币余额 − `totalStaked`（用户本金）− `rewardReserve`（已登记未领取的奖励）。本金与奖励分开记账，奖励**不会动用用户本金**，同一笔代币也不能重复登记。
- **速率上限**：`maxRewardRate` 在部署时设定且不可变，`notifyRewardAmount` 算出的速率超过上限会回滚。
- **周期结束后停止累计**；无人质押的时段不产生奖励，对应预算会释放回奖励池，可再次登记。
- **权限**：使用 `Ownable2Step`（两步转移所有权），并禁用了 `renounceOwnership`。`setRewardsDuration` 仅在当前周期结束后可调用（1 秒 ~ 365 天）。
- 使用自定义错误（custom errors）；`stake` 按实际到账数量记账，可兼容转账扣费的代币。

### 主要函数

| 函数 | 作用 |
|------|------|
| `stake(amount)` | 质押（需先 `approve`） |
| `unstake(amount)` | 取回部分或全部本金 |
| `claimRewards()` | 领取奖励 |
| `exit()` | 取回全部本金并领取全部奖励 |
| `earned(account)` / `getUserInfo(account)` | 查询待领奖励 / 余额 |
| `notifyRewardAmount(amount)` | owner：登记已转入的奖励并开启新周期 |
| `setRewardsDuration(seconds)` | owner：周期结束后修改周期长度 |

## 风险与限制

- 合约**未经审计**，请勿用于真实资产。
- owner 权限较大：可以决定是否注资、何时开启新周期和周期长度；owner 私钥泄露会带来风险。演示代币 `StakeToken` 的 owner 还可以无限增发。
- 仅支持**标准 ERC20**。支持转账扣费代币的记账，但**不支持 rebase 代币**（余额会自动变化）。
- 奖励按整数除法计算，会有极小的取整误差（粉尘），留在合约中。
- 前端 ethers.js 来自 CDN；SRI 哈希对应 `ethers@6.13.4` 的 `ethers.umd.min.js`，升级版本时必须重新计算。
- 未做 gas 优化与形式化验证。

## 快速开始

需要 Node.js 18+。

```bash
git clone https://github.com/taylor13145/simple-staking-dapp
cd simple-staking-dapp
npm install
```

### 编译与测试

```bash
npx hardhat compile
npx hardhat test
npx hardhat coverage   # 覆盖率报告，输出到 coverage/
```

### 本地部署并体验前端

1. 启动本地节点（保持运行，终端会打印测试账户私钥——仅限本地测试）：

   ```bash
   npx hardhat node
   ```

2. 新开终端部署：

   ```bash
   npx hardhat run scripts/deploy.js --network localhost
   ```

   脚本会部署 `StakeToken` 与 `Staking`，给部署者铸造 1,000,000 STK，铸造并转入 1,000,000 STK 作为奖励预算（周期默认 30 天），并生成 `frontend/config.js` 与 `frontend/abis.js`。

   可选环境变量：`REWARDS_DURATION`（秒）、`REWARD_AMOUNT`（个）、`MAX_REWARD_RATE`（最小单位/秒），见 `.env.example`。

3. 在 MetaMask 添加网络：RPC `http://127.0.0.1:8545`，Chain ID `31337`，并导入一个 `hardhat node` 打印的测试账户私钥。每次重启节点链状态都会重置，需要重新部署。

4. 启动前端：

   ```bash
   npx --yes serve frontend -p 3000
   ```

   浏览器打开 http://127.0.0.1:3000 ，连接钱包后即可质押 / 取消质押 / 领取奖励 / 退出。页面会显示总质押量、奖励速率和本周期结束时间；授权只会授权本次质押的金额；如果配置地址上没有合约，会提示重新部署。

### 可选：部署到测试网

复制 `.env.example` 为 `.env`，填写 `TESTNET_RPC_URL`、`TESTNET_PRIVATE_KEY`（**仅使用专用测试账户，不要使用有真实资产的私钥**）。`.env` 已被 `.gitignore` 忽略，请勿提交。然后：

```bash
npx hardhat run scripts/deploy.js --network testnet
```

## 目录结构

```
simple-staking-dapp/
├── contracts/
│   ├── StakeToken.sol        # 演示用 ERC20（Owner 可 mint）
│   ├── Staking.sol           # 质押与奖励逻辑
│   └── mocks/                # 仅测试用：扣费代币、重入攻击代币
├── scripts/deploy.js         # 部署、注资并写入前端配置
├── test/Staking.js           # 单元测试
├── frontend/                 # 静态页面
├── .env.example              # 环境变量示例
├── hardhat.config.js
└── package.json
```

## License

MIT，见 [LICENSE](./LICENSE)。
