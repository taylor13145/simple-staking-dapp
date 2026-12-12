require("@nomicfoundation/hardhat-toolbox");
require("dotenv").config({ quiet: true });

// 可选：通过 .env 配置测试网（见 .env.example）。未配置时只使用本地 Hardhat 网络。
// 切勿提交 .env；切勿使用存有真实资产的私钥。
const { TESTNET_RPC_URL, TESTNET_PRIVATE_KEY, TESTNET_CHAIN_ID } = process.env;

const networks = {
  hardhat: { chainId: 31337 },
  localhost: { url: "http://127.0.0.1:8545", chainId: 31337 },
};

if (TESTNET_RPC_URL && TESTNET_PRIVATE_KEY) {
  networks.testnet = {
    url: TESTNET_RPC_URL,
    chainId: TESTNET_CHAIN_ID ? Number(TESTNET_CHAIN_ID) : undefined,
    accounts: [TESTNET_PRIVATE_KEY],
  };
}

/** @type import('hardhat/config').HardhatUserConfig */
module.exports = {
  solidity: {
    version: "0.8.24",
    settings: { optimizer: { enabled: true, runs: 200 } },
  },
  networks,
};
