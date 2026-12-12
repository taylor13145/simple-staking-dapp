const { expect } = require("chai");
const { ethers } = require("hardhat");
const { time, loadFixture } = require("@nomicfoundation/hardhat-network-helpers");

const e18 = (n) => ethers.parseUnits(String(n), 18);

describe("Staking", function () {
  const DURATION = 7 * 24 * 3600; // 7 天
  const BUDGET = e18(7000); // 每周期 7000 STK
  const MAX_RATE = e18(1); // 每秒最多 1 STK
  const HUNDRED = e18(100);

  async function deployFixture() {
    const [owner, alice, bob, carol] = await ethers.getSigners();

    const token = await (await ethers.getContractFactory("StakeToken")).deploy("Stake Token", "STK");
    const staking = await (
      await ethers.getContractFactory("Staking")
    ).deploy(await token.getAddress(), DURATION, MAX_RATE);

    const stakingAddr = await staking.getAddress();
    for (const u of [alice, bob, carol]) {
      await token.mint(u.address, e18(1000));
      await token.connect(u).approve(stakingAddr, ethers.MaxUint256);
    }
    await token.mint(owner.address, e18(1_000_000));
    await token.approve(stakingAddr, ethers.MaxUint256);

    // 向合约转入奖励并登记
    async function fund(amount = BUDGET) {
      await token.transfer(stakingAddr, amount);
      return staking.notifyRewardAmount(amount);
    }

    return { token, staking, stakingAddr, owner, alice, bob, carol, fund };
  }

  // 精度容差：几个 wei 的整除误差 + 区块时间误差
  const closeRel = (actual, expected, tolerance = e18("0.01")) =>
    expect(actual).to.be.closeTo(expected, tolerance);

  describe("constructor", function () {
    it("sets initial state", async function () {
      const { token, staking, owner } = await loadFixture(deployFixture);
      expect(await staking.stakingToken()).to.equal(await token.getAddress());
      expect(await staking.rewardsDuration()).to.equal(DURATION);
      expect(await staking.maxRewardRate()).to.equal(MAX_RATE);
      expect(await staking.owner()).to.equal(owner.address);
      expect(await staking.rewardRate()).to.equal(0);
      expect(await staking.rewardPerToken()).to.equal(0);
    });

    it("reverts on zero token address", async function () {
      const F = await ethers.getContractFactory("Staking");
      await expect(F.deploy(ethers.ZeroAddress, DURATION, MAX_RATE)).to.be.revertedWithCustomError(F, "ZeroAddress");
    });

    it("reverts on invalid duration or zero max rate", async function () {
      const { token } = await loadFixture(deployFixture);
      const F = await ethers.getContractFactory("Staking");
      const addr = await token.getAddress();
      await expect(F.deploy(addr, 0, MAX_RATE)).to.be.revertedWithCustomError(F, "InvalidDuration");
      await expect(F.deploy(addr, 366 * 24 * 3600, MAX_RATE)).to.be.revertedWithCustomError(F, "InvalidDuration");
      await expect(F.deploy(addr, DURATION, 0)).to.be.revertedWithCustomError(F, "ZeroRewardRate");
    });
  });

  describe("stake / unstake", function () {
    it("stake: transfers tokens and updates balances", async function () {
      const { token, staking, stakingAddr, alice } = await loadFixture(deployFixture);
      await expect(staking.connect(alice).stake(e18(10)))
        .to.emit(staking, "Staked")
        .withArgs(alice.address, e18(10));
      expect(await staking.balances(alice.address)).to.equal(e18(10));
      expect(await staking.totalStaked()).to.equal(e18(10));
      expect(await token.balanceOf(stakingAddr)).to.equal(e18(10));
      expect(await token.balanceOf(alice.address)).to.equal(e18(990));
    });

    it("stake(0) reverts", async function () {
      const { staking, alice } = await loadFixture(deployFixture);
      await expect(staking.connect(alice).stake(0)).to.be.revertedWithCustomError(staking, "ZeroAmount");
    });

    it("stake without allowance reverts", async function () {
      const { token, staking, stakingAddr, alice } = await loadFixture(deployFixture);
      await token.connect(alice).approve(stakingAddr, 0);
      await expect(staking.connect(alice).stake(e18(1))).to.be.reverted;
    });

    it("partial unstake keeps the remainder staked", async function () {
      const { token, staking, alice } = await loadFixture(deployFixture);
      await staking.connect(alice).stake(e18(10));
      await expect(staking.connect(alice).unstake(e18(4)))
        .to.emit(staking, "Unstaked")
        .withArgs(alice.address, e18(4));
      expect(await staking.balances(alice.address)).to.equal(e18(6));
      expect(await staking.totalStaked()).to.equal(e18(6));
      expect(await token.balanceOf(alice.address)).to.equal(e18(994));
    });

    it("unstake(0) and over-unstake revert", async function () {
      const { staking, alice } = await loadFixture(deployFixture);
      await staking.connect(alice).stake(e18(1));
      await expect(staking.connect(alice).unstake(0)).to.be.revertedWithCustomError(staking, "ZeroAmount");
      await expect(staking.connect(alice).unstake(e18(2))).to.be.revertedWithCustomError(staking, "InsufficientStaked");
    });

    it("credits the actually received amount for fee-on-transfer tokens", async function () {
      const [, alice] = await ethers.getSigners();
      const fee = await (await ethers.getContractFactory("FeeToken")).deploy(1000); // 10%
      const staking = await (
        await ethers.getContractFactory("Staking")
      ).deploy(await fee.getAddress(), DURATION, MAX_RATE);
      await fee.mint(alice.address, e18(100));
      await fee.connect(alice).approve(await staking.getAddress(), ethers.MaxUint256);

      await expect(staking.connect(alice).stake(e18(100)))
        .to.emit(staking, "Staked")
        .withArgs(alice.address, e18(90));
      expect(await staking.balances(alice.address)).to.equal(e18(90));
      expect(await staking.totalStaked()).to.equal(e18(90));
      expect(await fee.balanceOf(await staking.getAddress())).to.equal(e18(90));
    });

    it("reverts when nothing is received (100% fee token)", async function () {
      const [, alice] = await ethers.getSigners();
      const fee = await (await ethers.getContractFactory("FeeToken")).deploy(10000);
      const staking = await (
        await ethers.getContractFactory("Staking")
      ).deploy(await fee.getAddress(), DURATION, MAX_RATE);
      await fee.mint(alice.address, e18(100));
      await fee.connect(alice).approve(await staking.getAddress(), ethers.MaxUint256);
      await expect(staking.connect(alice).stake(e18(10))).to.be.revertedWithCustomError(staking, "ZeroAmount");
    });
  });

  describe("rewards", function () {
    it("single staker earns the whole budget over a full period", async function () {
      const { token, staking, alice, fund } = await loadFixture(deployFixture);
      await staking.connect(alice).stake(e18(10));
      await fund();
      await time.increase(DURATION + 10);

      const pending = await staking.earned(alice.address);
      closeRel(pending, BUDGET);

      const before = await token.balanceOf(alice.address);
      await expect(staking.connect(alice).claimRewards()).to.emit(staking, "RewardClaimed");
      expect((await token.balanceOf(alice.address)) - before).to.be.gte(pending);
      expect(await staking.rewards(alice.address)).to.equal(0);
      expect(await staking.earned(alice.address)).to.equal(0);
    });

    it("splits rewards proportionally between users (1:3)", async function () {
      const { staking, alice, bob, fund } = await loadFixture(deployFixture);
      await staking.connect(alice).stake(e18(100));
      await staking.connect(bob).stake(e18(300));
      await fund();
      await time.increase(DURATION + 10);

      const a = await staking.earned(alice.address);
      const b = await staking.earned(bob.address);
      closeRel(a, BUDGET / 4n, e18("0.05"));
      closeRel(b, (BUDGET * 3n) / 4n, e18("0.05"));
      expect(a + b).to.be.lte(BUDGET);
    });

    it("a late joiner only earns from when they staked", async function () {
      const { staking, alice, bob, fund } = await loadFixture(deployFixture);
      await staking.connect(alice).stake(e18(100));
      await fund();
      await time.increase(DURATION / 2);
      await staking.connect(bob).stake(e18(100));
      await time.increase(DURATION);

      // alice: 前半段独享 3500 + 后半段平分 1750 = 5250；bob: 1750
      closeRel(await staking.earned(alice.address), e18(5250), e18("0.1"));
      closeRel(await staking.earned(bob.address), e18(1750), e18("0.1"));
    });

    it("accrual stops after the period ends", async function () {
      const { staking, alice, fund } = await loadFixture(deployFixture);
      await staking.connect(alice).stake(e18(10));
      await fund();
      await time.increase(DURATION + 100);
      const e1 = await staking.earned(alice.address);
      await time.increase(DURATION);
      expect(await staking.earned(alice.address)).to.equal(e1);
      expect(await staking.lastTimeRewardApplicable()).to.equal(await staking.periodFinish());
    });

    it("no accrual while totalStaked is zero; unclaimed budget is released for re-notify", async function () {
      const { staking, alice, fund } = await loadFixture(deployFixture);
      await fund(); // 没有人质押
      expect(await staking.totalStaked()).to.equal(0);
      expect(await staking.rewardPerToken()).to.equal(0);
      await time.increase(DURATION / 2);
      expect(await staking.rewardPerToken()).to.equal(0);

      // 有人质押后触发结算，前半段预算释放回奖励池
      await staking.connect(alice).stake(e18(1));
      closeRel(await staking.rewardPoolBalance(), BUDGET / 2n, e18(5));
      expect(await staking.rewardPerTokenStored()).to.equal(0);

      await time.increase(DURATION);
      closeRel(await staking.earned(alice.address), BUDGET / 2n, e18(5));
      // 释放出的预算可以再次登记
      const free = await staking.rewardPoolBalance();
      await staking.notifyRewardAmount(free);
    });

    it("claimRewards with zero rewards reverts", async function () {
      const { staking, alice } = await loadFixture(deployFixture);
      await expect(staking.connect(alice).claimRewards()).to.be.revertedWithCustomError(staking, "NoRewards");
      await staking.connect(alice).stake(e18(1));
      await expect(staking.connect(alice).claimRewards()).to.be.revertedWithCustomError(staking, "NoRewards");
    });

    it("exit returns principal and rewards", async function () {
      const { token, staking, alice, fund } = await loadFixture(deployFixture);
      await staking.connect(alice).stake(e18(50));
      await fund();
      await time.increase(DURATION);
      await staking.connect(alice).exit();
      expect(await staking.balances(alice.address)).to.equal(0);
      expect(await staking.rewards(alice.address)).to.equal(0);
      closeRel(await token.balanceOf(alice.address), e18(1000) + BUDGET);
    });

    it("exit with only principal (no rewards) and only rewards (no principal)", async function () {
      const { staking, alice, bob, fund } = await loadFixture(deployFixture);
      // 仅本金
      await staking.connect(alice).stake(e18(5));
      await staking.connect(alice).exit();
      expect(await staking.balances(alice.address)).to.equal(0);

      // 仅奖励：先 unstake 全部本金，奖励留在 rewards 中
      await staking.connect(bob).stake(e18(5));
      await fund();
      await time.increase(1000);
      await staking.connect(bob).unstake(e18(5));
      expect(await staking.rewards(bob.address)).to.be.gt(0);
      await staking.connect(bob).exit();
      expect(await staking.rewards(bob.address)).to.equal(0);
    });

    it("exit with nothing to withdraw reverts", async function () {
      const { staking, alice } = await loadFixture(deployFixture);
      await expect(staking.connect(alice).exit()).to.be.revertedWithCustomError(staking, "ZeroAmount");
    });

    it("getUserInfo / getRewardForDuration / lastTimeRewardApplicable", async function () {
      const { staking, alice, fund } = await loadFixture(deployFixture);
      await staking.connect(alice).stake(e18(10));
      await fund();
      const info = await staking.getUserInfo(alice.address);
      expect(info.staked).to.equal(e18(10));
      expect(info.walletBalance).to.equal(e18(990));
      expect(await staking.getRewardForDuration()).to.be.lte(BUDGET);
      expect(await staking.getRewardForDuration()).to.be.gt(BUDGET - BigInt(DURATION));
    });
  });

  describe("notifyRewardAmount", function () {
    it("sets rate = amount / duration and emits RewardAdded", async function () {
      const { token, staking, stakingAddr } = await loadFixture(deployFixture);
      await token.transfer(stakingAddr, BUDGET);
      await expect(staking.notifyRewardAmount(BUDGET)).to.emit(staking, "RewardAdded");
      expect(await staking.rewardRate()).to.equal(BUDGET / BigInt(DURATION));
      expect(await staking.rewardReserve()).to.equal(BUDGET);
      expect(await staking.periodFinish()).to.equal((await time.latest()) + DURATION);
    });

    it("reverts when not funded (insolvency)", async function () {
      const { staking } = await loadFixture(deployFixture);
      await expect(staking.notifyRewardAmount(BUDGET)).to.be.revertedWithCustomError(
        staking,
        "InsufficientRewardBalance"
      );
    });

    it("cannot use staked principal as rewards", async function () {
      const { staking, alice } = await loadFixture(deployFixture);
      await staking.connect(alice).stake(e18(1000));
      expect(await staking.rewardPoolBalance()).to.equal(0);
      await expect(staking.notifyRewardAmount(e18(1000))).to.be.revertedWithCustomError(
        staking,
        "InsufficientRewardBalance"
      );
    });

    it("cannot register the same tokens twice", async function () {
      const { staking, alice, fund } = await loadFixture(deployFixture);
      await staking.connect(alice).stake(e18(1));
      await fund();
      await expect(staking.notifyRewardAmount(1n)).to.be.revertedWithCustomError(
        staking,
        "InsufficientRewardBalance"
      );
    });

    it("zero amount reverts", async function () {
      const { staking } = await loadFixture(deployFixture);
      await expect(staking.notifyRewardAmount(0)).to.be.revertedWithCustomError(staking, "ZeroAmount");
    });

    it("rate rounding to zero reverts", async function () {
      const { token, staking, stakingAddr } = await loadFixture(deployFixture);
      await token.transfer(stakingAddr, 100);
      await expect(staking.notifyRewardAmount(100)).to.be.revertedWithCustomError(staking, "ZeroRewardRate");
    });

    it("rate above the cap reverts", async function () {
      const { token, staking, stakingAddr } = await loadFixture(deployFixture);
      const tooMuch = MAX_RATE * BigInt(DURATION) + BigInt(DURATION);
      await token.transfer(stakingAddr, tooMuch);
      await expect(staking.notifyRewardAmount(tooMuch)).to.be.revertedWithCustomError(
        staking,
        "RewardRateTooHigh"
      );
      // 恰好等于上限可以通过
      await staking.notifyRewardAmount(MAX_RATE * BigInt(DURATION));
      expect(await staking.rewardRate()).to.equal(MAX_RATE);
    });

    it("non-owner reverts", async function () {
      const { staking, alice } = await loadFixture(deployFixture);
      await expect(staking.connect(alice).notifyRewardAmount(1))
        .to.be.revertedWithCustomError(staking, "OwnableUnauthorizedAccount")
        .withArgs(alice.address);
    });

    it("rolls leftover rewards into the new period", async function () {
      const { token, staking, stakingAddr, alice, fund } = await loadFixture(deployFixture);
      await staking.connect(alice).stake(e18(10));
      await fund();
      const rate1 = await staking.rewardRate();
      await time.increase(DURATION / 2);
      await token.transfer(stakingAddr, BUDGET);
      await staking.notifyRewardAmount(BUDGET);
      // 新速率 ≈ (7000 + 剩余约 3500) / 7 天
      expect(await staking.rewardRate()).to.be.gt(rate1);
      closeRel(await staking.rewardRate() * BigInt(DURATION), BUDGET + BUDGET / 2n, e18(5));

      await time.increase(DURATION + 10);
      // 总奖励 ≈ 两次预算之和，且不超过总预算
      const total = await staking.earned(alice.address);
      closeRel(total, BUDGET * 2n, e18(5));
      expect(total).to.be.lte(BUDGET * 2n);
    });
  });

  describe("setRewardsDuration", function () {
    it("only owner, only after period finished, within bounds", async function () {
      const { staking, alice, fund } = await loadFixture(deployFixture);
      await expect(staking.connect(alice).setRewardsDuration(1000)).to.be.revertedWithCustomError(
        staking,
        "OwnableUnauthorizedAccount"
      );
      await fund();
      await expect(staking.setRewardsDuration(1000)).to.be.revertedWithCustomError(staking, "PeriodNotFinished");
      await time.increase(DURATION + 1);
      await expect(staking.setRewardsDuration(0)).to.be.revertedWithCustomError(staking, "InvalidDuration");
      await expect(staking.setRewardsDuration(366 * 24 * 3600)).to.be.revertedWithCustomError(
        staking,
        "InvalidDuration"
      );
      await expect(staking.setRewardsDuration(1000)).to.emit(staking, "RewardsDurationUpdated").withArgs(1000);
      expect(await staking.rewardsDuration()).to.equal(1000);
    });
  });

  describe("Ownable2Step", function () {
    it("requires the pending owner to accept", async function () {
      const { staking, owner, alice, bob } = await loadFixture(deployFixture);
      await expect(staking.connect(alice).transferOwnership(alice.address)).to.be.revertedWithCustomError(
        staking,
        "OwnableUnauthorizedAccount"
      );
      await staking.transferOwnership(alice.address);
      expect(await staking.owner()).to.equal(owner.address);
      expect(await staking.pendingOwner()).to.equal(alice.address);

      await expect(staking.connect(bob).acceptOwnership()).to.be.revertedWithCustomError(
        staking,
        "OwnableUnauthorizedAccount"
      );
      await staking.connect(alice).acceptOwnership();
      expect(await staking.owner()).to.equal(alice.address);
      expect(await staking.pendingOwner()).to.equal(ethers.ZeroAddress);
      // 旧 owner 失去权限
      await expect(staking.notifyRewardAmount(1)).to.be.revertedWithCustomError(
        staking,
        "OwnableUnauthorizedAccount"
      );
    });

    it("renounceOwnership is disabled", async function () {
      const { staking, alice } = await loadFixture(deployFixture);
      await expect(staking.renounceOwnership()).to.be.revertedWithCustomError(staking, "RenounceDisabled");
      await expect(staking.connect(alice).renounceOwnership()).to.be.revertedWithCustomError(
        staking,
        "OwnableUnauthorizedAccount"
      );
    });
  });

  describe("principal safety", function () {
    it("everyone can exit with full principal and total payouts never exceed funded rewards", async function () {
      const { token, staking, stakingAddr, alice, bob, carol, fund } = await loadFixture(deployFixture);
      await staking.connect(alice).stake(e18(100));
      await fund();
      await time.increase(DURATION / 3);
      await staking.connect(bob).stake(e18(250));
      await time.increase(DURATION / 3);
      await staking.connect(carol).stake(e18(7));
      await time.increase(DURATION);

      // 任意时刻：合约余额 >= 本金 + 待领奖励储备
      expect(await token.balanceOf(stakingAddr)).to.be.gte(
        (await staking.totalStaked()) + (await staking.rewardReserve())
      );

      const users = [alice, bob, carol];
      const principal = [e18(100), e18(250), e18(7)];
      let totalRewards = 0n;
      for (let i = 0; i < users.length; i++) {
        const before = await token.balanceOf(users[i].address);
        await staking.connect(users[i]).exit();
        const got = (await token.balanceOf(users[i].address)) - before;
        expect(got).to.be.gte(principal[i]);
        totalRewards += got - principal[i];
      }
      expect(totalRewards).to.be.lte(BUDGET);
      expect(totalRewards).to.be.gt(BUDGET - e18("0.1"));
      expect(await staking.totalStaked()).to.equal(0);
      // 剩余（取整粉尘）仍为合约余额，且不为负
      expect(await token.balanceOf(stakingAddr)).to.equal(await staking.rewardReserve());
    });

    it("claiming early never reduces others' principal", async function () {
      const { token, staking, alice, bob, fund } = await loadFixture(deployFixture);
      await staking.connect(alice).stake(e18(100));
      await staking.connect(bob).stake(e18(100));
      await fund();
      await time.increase(DURATION / 2);
      await staking.connect(alice).claimRewards();
      await time.increase(DURATION);
      await staking.connect(bob).exit();
      await staking.connect(alice).unstake(e18(100));
      expect(await token.balanceOf(alice.address)).to.be.gte(e18(1000));
    });
  });

  describe("reentrancy protection", function () {
    async function setup() {
      const [, alice] = await ethers.getSigners();
      const token = await (await ethers.getContractFactory("ReentrantToken")).deploy();
      const staking = await (
        await ethers.getContractFactory("Staking")
      ).deploy(await token.getAddress(), DURATION, MAX_RATE);
      const addr = await staking.getAddress();
      await token.mint(alice.address, e18(100));
      await token.mint(await (await ethers.getSigners())[0].getAddress(), BUDGET);
      await token.connect(alice).approve(addr, ethers.MaxUint256);
      await staking.connect(alice).stake(e18(10));
      await token.transfer(addr, BUDGET);
      await staking.notifyRewardAmount(BUDGET);
      await time.increase(1000);
      return { token, staking, addr, alice };
    }

    const cases = [
      [0, "stake", (s, a) => s.connect(a).stake(e18(1))],
      [1, "unstake", (s, a) => s.connect(a).unstake(e18(1))],
      [2, "claimRewards", (s, a) => s.connect(a).claimRewards()],
      [3, "exit", (s, a) => s.connect(a).exit()],
    ];
    for (const [mode, name, call] of cases) {
      it(`blocks re-entry during ${name}`, async function () {
        const { token, staking, addr, alice } = await setup();
        await token.arm(addr, mode);
        await expect(call(staking, alice)).to.be.revertedWithCustomError(staking, "ReentrancyGuardReentrantCall");
      });
    }
  });

  describe("StakeToken", function () {
    it("only owner can mint", async function () {
      const { token, alice } = await loadFixture(deployFixture);
      await expect(token.connect(alice).mint(alice.address, 1))
        .to.be.revertedWithCustomError(token, "OwnableUnauthorizedAccount")
        .withArgs(alice.address);
    });
  });
});
