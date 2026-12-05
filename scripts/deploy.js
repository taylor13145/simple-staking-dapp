const fs = require("fs");
const path = require("path");
const hre = require("hardhat");

async function main() {
  const [deployer] = await hre.ethers.getSigners();
  console.log("Deployer:", deployer.address);

  // 奖励速率：每秒每 1e18 质押代币发放 1e15 奖励（约 0.001 / 秒 / 代币）
  // 本地演示会很快看到奖励增长；生产环境务必改小。
  const rewardRate = hre.ethers.parseUnits("0.001", 18); // 1e15

  const StakeToken = await hre.ethers.getContractFactory("StakeToken");
  const token = await StakeToken.deploy("Stake Token", "STK");
  await token.waitForDeployment();
  const tokenAddress = await token.getAddress();
  console.log("StakeToken:", tokenAddress);

  const Staking = await hre.ethers.getContractFactory("Staking");
  const staking = await Staking.deploy(tokenAddress, rewardRate);
  await staking.waitForDeployment();
  const stakingAddress = await staking.getAddress();
  console.log("Staking:", stakingAddress);

  // 铸造：部署者 1_000_000 STK；奖励池 10_000_000 STK
  const userMint = hre.ethers.parseUnits("1000000", 18);
  const rewardFund = hre.ethers.parseUnits("10000000", 18);
  await (await token.mint(deployer.address, userMint)).wait();
  await (await token.mint(deployer.address, rewardFund)).wait();
  await (await token.approve(stakingAddress, rewardFund)).wait();
  await (await staking.depositReward(rewardFund)).wait();

  console.log("Minted 1,000,000 STK to deployer");
  console.log("Deposited 10,000,000 STK into reward pool");
  console.log("Approach: pre-funded reward pool via depositReward (no minting rights on staking)");

  // 写出前端可读取的配置 + ABI
  const artifactsDir = path.join(__dirname, "..", "artifacts", "contracts");
  const tokenArtifact = JSON.parse(
    fs.readFileSync(path.join(artifactsDir, "StakeToken.sol", "StakeToken.json"), "utf8")
  );
  const stakingArtifact = JSON.parse(
    fs.readFileSync(path.join(artifactsDir, "Staking.sol", "Staking.json"), "utf8")
  );

  const frontendDir = path.join(__dirname, "..", "frontend");
  const config = {
    chainId: 31337,
    rpcUrl: "http://127.0.0.1:8545",
    stakeToken: tokenAddress,
    staking: stakingAddress,
    rewardRate: rewardRate.toString(),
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
