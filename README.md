# Simple Staking DApp（简单质押 DApp）

一个面向初学者的本地质押演示项目：仅包含 **质押（stake）**、**取消质押（unstake）**、**领取奖励（claimRewards）**。

> ⚠️ **免责声明**：本项目仅供学习与本地演示，智能合约**未经审计**，请**勿**用于真实资金或主网资产。

## 技术栈

- 智能合约：Solidity `0.8.24` + Hardhat 2 + OpenZeppelin
- 前端：静态 HTML + CSS + ethers.js v6（无 React / Next.js）
- 本地链：Hardhat Network（chainId `31337`）

## 奖励设计说明

- 用户质押演示代币 **STK**（非 ETH）。
- 奖励按时间线性累积：`rewardRate` 表示「每秒每 1e18 质押代币」发放的奖励数量。
  - 默认：`0.001 STK / 秒 / 代币`（本地演示偏高，便于立刻看到奖励变化）。
- 结算模式：每次 `stake` / `unstake` / `claimRewards` 前先 `updateReward`。
- **奖励支付方式：预存奖励池**  
  部署脚本向 `Staking` 合约 `depositReward` 注入大量 STK，`claimRewards` 从合约余额转出，**不会**给质押合约铸造权限。

## 目录结构

```
simple-staking-dapp/
├── contracts/
│   ├── StakeToken.sol   # 演示用 ERC20（Owner 可 mint）
│   └── Staking.sol      # 质押与奖励逻辑
├── scripts/deploy.js    # 部署并写入 frontend 配置
├── test/Staking.js      # stake / unstake / claimRewards 测试
├── frontend/            # 静态页面
├── hardhat.config.js
└── package.json
```

## 快速开始

### 1. 安装依赖

```bash
cd /workspace/simple-staking-dapp
npm install
```

### 2. 编译

```bash
npx hardhat compile
```

### 3. 运行测试

```bash
npx hardhat test
```

### 4. 启动本地节点（新开一个终端）

```bash
npx hardhat node
```

保持该终端运行。Hardhat 会打印 20 个测试账户私钥。

### 5. 部署到本地节点（再开一个终端）

```bash
npx hardhat run scripts/deploy.js --network localhost
```

成功后会：

- 部署 `StakeToken` 与 `Staking`
- 给部署者铸造 `1,000,000 STK`
- 向奖励池存入 `10,000,000 STK`
- 生成 `frontend/config.js` 与 `frontend/abis.js`

### 6. 配置 MetaMask

1. 添加网络：
   - 网络名称：`Hardhat Localhost`
   - RPC URL：`http://127.0.0.1:8545`
   - Chain ID：`31337`
   - 货币符号：`ETH`
2. 导入账户：把 `npx hardhat node` 输出的某个测试账户**私钥**导入 MetaMask。
3. 注意：每次重启 `hardhat node`，链状态会重置，需要重新部署，并视情况重新导入/切换账户。

### 7. 打开前端

在项目根目录执行（任选其一）：

```bash
npx --yes serve frontend -p 3000
```

或：

```bash
npx --yes http-server frontend -p 3000 -c-1
```

浏览器打开：http://127.0.0.1:3000

然后：连接钱包 → 输入金额 → 质押 / 取消质押 / 领取奖励。

## 常用 npm scripts

```bash
npm run compile
npm test
npm run node
npm run deploy:local
npm run frontend
```

## 合约要点

| 函数 | 作用 |
|------|------|
| `stake(uint256 amount)` | 质押 STK |
| `unstake(uint256 amount)` | 取回质押本金 |
| `claimRewards()` | 领取待领奖励 |
| `earned(address)` / `getUserInfo(address)` | 查询待领奖励与余额 |
| `depositReward(uint256)` | 向奖励池注资 |

安全相关：`ReentrancyGuard`、零金额拒绝、不可超额 unstake、领取时检查奖励池余额不侵占质押本金。

## GitHub

若尚未登录 `gh`，本仓库仅保留在本地，不会自动推送远程。

## License

MIT（示例代码，按需自行调整）
