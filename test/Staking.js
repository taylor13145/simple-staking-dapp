const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time } = require("@nomicfoundation/hardhat-network-helpers");

describe("Staking", function () {
  const REWARD_RATE = ethers.parseUnits("0.001", 18); // 1e15
  const ONE = ethers.parseUnits("1", 18);
  const HUNDRED = ethers.parseUnits("100", 18);
  const REWARD_FUND = ethers.parseUnits("1000000", 18);

  async function deployFixture() {
    const [owner, alice, bob] = await ethers.getSigners();

    const StakeToken = await ethers.getContractFactory("StakeToken");
    const token = await StakeToken.deploy("Stake Token", "STK");
    await token.waitForDeployment();

    const Staking = await ethers.getContractFactory("Staking");
    const staking = await Staking.deploy(await token.getAddress(), REWARD_RATE);
    await staking.waitForDeployment();

    await token.mint(owner.address, REWARD_FUND);
    await token.mint(alice.address, HUNDRED);
    await token.mint(bob.address, HUNDRED);

    await token.approve(await staking.getAddress(), REWARD_FUND);
    await staking.depositReward(REWARD_FUND);

    await token.connect(alice).approve(await staking.getAddress(), ethers.MaxUint256);
    await token.connect(bob).approve(await staking.getAddress(), ethers.MaxUint256);

    return { token, staking, owner, alice, bob };
  }

  it("stake: transfers tokens and updates balances", async function () {
    const { token, staking, alice } = await deployFixture();
    const amount = ethers.parseUnits("10", 18);

    await expect(staking.connect(alice).stake(amount))
      .to.emit(staking, "Staked")
      .withArgs(alice.address, amount);

    expect(await staking.balances(alice.address)).to.equal(amount);
    expect(await staking.totalStaked()).to.equal(amount);
    expect(await token.balanceOf(alice.address)).to.equal(HUNDRED - amount);
  });

  it("unstake: returns staked tokens", async function () {
    const { token, staking, alice } = await deployFixture();
    const amount = ethers.parseUnits("10", 18);
    await staking.connect(alice).stake(amount);

    await expect(staking.connect(alice).unstake(amount))
      .to.emit(staking, "Unstaked")
      .withArgs(alice.address, amount);

    expect(await staking.balances(alice.address)).to.equal(0);
    expect(await token.balanceOf(alice.address)).to.equal(HUNDRED);
  });

  it("claimRewards: pays time-based rewards", async function () {
    const { token, staking, alice } = await deployFixture();
    const amount = ethers.parseUnits("10", 18);
    await staking.connect(alice).stake(amount);

    // 前进 100 秒：理论奖励 ≈ 10 * 100 * 0.001 = 1 STK
    await time.increase(100);

    const pending = await staking.earned(alice.address);
    expect(pending).to.be.closeTo(ONE, ethers.parseUnits("0.02", 18));

    const before = await token.balanceOf(alice.address);
    await expect(staking.connect(alice).claimRewards()).to.emit(staking, "RewardClaimed");
    const after = await token.balanceOf(alice.address);
    const received = after - before;

    // claim 交易本身可能再推进 1 秒，故用 closeTo
    expect(received).to.be.gte(pending);
    expect(received).to.be.closeTo(ONE, ethers.parseUnits("0.05", 18));
    expect(await staking.earned(alice.address)).to.equal(0);
    expect(await staking.rewards(alice.address)).to.equal(0);
  });

  it("rejects zero stake and over-unstake", async function () {
    const { staking, alice } = await deployFixture();
    await expect(staking.connect(alice).stake(0)).to.be.revertedWith("Cannot stake 0");
    await staking.connect(alice).stake(ONE);
    await expect(staking.connect(alice).unstake(ONE * 2n)).to.be.revertedWith(
      "Insufficient staked"
    );
  });
});
