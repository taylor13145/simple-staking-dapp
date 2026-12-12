const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

async function main() {
  const { ethers, network } = hre;
  const [deployer] = await ethers.getSigners();
  const chainId = Number((await ethers.provider.getNetwork()).chainId);
  console.log("Network:", network.name, "chainId:", chainId);
  console.log("Deployer:", deployer.address);

  // 可选环境变量（见 .env.example），均有默认值
  const rewardsDuration = BigInt(process.env.REWARDS_DURATION || 30 * 24 * 3600);
  const rewardAmount = ethers.parseUnits(process.env.REWARD_AMOUNT || "1000000", 18);
  const maxRewardRate = process.env.MAX_REWARD_RATE
    ? BigInt(process.env.MAX_REWARD_RATE)
    : ethers.parseUnits("1", 18); // 每秒最多释放 1 个代币

  const StakeToken = await ethers.getContractFactory("StakeToken");
  const token = await StakeToken.deploy("Stake Token", "STK");
  await token.waitForDeployment();
  const tokenAddress = await token.getAddress();
  console.log("StakeToken:", tokenAddress);

  const Staking = await ethers.getContractFactory("Staking");
  const staking = await Staking.deploy(tokenAddress, rewardsDuration, maxRewardRate);
  await staking.waitForDeployment();
  const stakingAddress = await staking.getAddress();
  console.log("Staking:", stakingAddress);

  // 铸造：部署者 1,000,000 STK 用于体验质押；另铸造奖励预算并转入合约后登记
  const userMint = ethers.parseUnits("1000000", 18);
  await (await token.mint(deployer.address, userMint + rewardAmount)).wait();
  await (await token.transfer(stakingAddress, rewardAmount)).wait();
  await (await staking.notifyRewardAmount(rewardAmount)).wait();

  console.log("Minted", ethers.formatUnits(userMint, 18), "STK to deployer for staking");
  console.log("Funded reward period:", ethers.formatUnits(rewardAmount, 18), "STK over", rewardsDuration.toString(), "seconds");
  console.log("rewardRate (wei/s):", (await staking.rewardRate()).toString());

  // 写出前端可读取的配置 + ABI
  const artifactsDir = path.join(__dirname, "..", "artifacts", "contracts");
  const tokenArtifact = JSON.parse(
    fs.readFileSync(path.join(artifactsDir, "StakeToken.sol", "StakeToken.json"), "utf8")
  );
  const stakingArtifact = JSON.parse(
    fs.readFileSync(path.join(artifactsDir, "Staking.sol", "Staking.json"), "utf8")
  );

  const frontendDir = path.join(__dirname, "..", "frontend");
  const rpcUrl = (network.config && network.config.url) || "http://127.0.0.1:8545";
  const config = {
    chainId,
    // 测试网 RPC 可能含密钥，仅在本地链时写入前端配置
    rpcUrl: chainId === 31337 ? rpcUrl : "",
    stakeToken: tokenAddress,
    staking: stakingAddress,
  };

  fs.writeFileSync(
    path.join(frontendDir, "config.js"),
    `// 由 scripts/deploy.js 自动生成，请勿手改\nwindow.DAPP_CONFIG = ${JSON.stringify(config, null, 2)};\n`
  );
  fs.writeFileSync(
    path.join(frontendDir, "abis.js"),
    `// 由 scripts/deploy.js 自动生成，请勿手改\nwindow.DAPP_ABIS = {\n  StakeToken: ${JSON.stringify(tokenArtifact.abi, null, 2)},\n  Staking: ${JSON.stringify(stakingArtifact.abi, null, 2)}\n};\n`
  );

  console.log("Wrote frontend/config.js and frontend/abis.js");
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
