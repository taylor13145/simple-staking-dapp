// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/access/Ownable.sol";

/**
 * @title Staking
 * @notice 简单质押合约：用户质押 StakeToken，按时间线性累积奖励（同一种代币）。
 *
 * 奖励公式（按「每秒每 1e18 质押代币」计息）：
 *   rewardPerToken = rewardPerTokenStored + timeDelta * rewardRate
 *   earned(user)   = balance * (rewardPerToken - userRewardPerTokenPaid) / 1e18
 *                  + rewards[user]
 *
 * 例：rewardRate = 1e15 时，每质押 1 枚代币，约每秒累积 0.001 枚奖励。
 *
 * 奖励支付：部署脚本向本合约预存奖励池。claimRewards 从合约余额中转出，
 * 且保证不会动用用户已质押本金（available = balance - totalStaked）。
 */
contract Staking is ReentrancyGuard, Ownable {
    using SafeERC20 for IERC20;

    IERC20 public immutable stakingToken;

    /// @notice 每秒每 1e18 个质押代币发放的奖励数量
    uint256 public rewardRate;

    uint256 public lastUpdateTime;
    uint256 public rewardPerTokenStored;
    uint256 public totalStaked;

    mapping(address => uint256) public balances;
    mapping(address => uint256) public userRewardPerTokenPaid;
    mapping(address => uint256) public rewards;

    event Staked(address indexed user, uint256 amount);
    event Unstaked(address indexed user, uint256 amount);
    event RewardClaimed(address indexed user, uint256 reward);
    event RewardRateUpdated(uint256 newRate);
    event RewardDeposited(address indexed from, uint256 amount);

    constructor(address stakingToken_, uint256 rewardRate_) Ownable(msg.sender) {
        require(stakingToken_ != address(0), "Invalid token");
        stakingToken = IERC20(stakingToken_);
        rewardRate = rewardRate_;
        lastUpdateTime = block.timestamp;
    }

    modifier updateReward(address account) {
        rewardPerTokenStored = rewardPerToken();
        lastUpdateTime = block.timestamp;
        if (account != address(0)) {
            rewards[account] = earned(account);
            userRewardPerTokenPaid[account] = rewardPerTokenStored;
        }
        _;
    }

    function rewardPerToken() public view returns (uint256) {
        if (totalStaked == 0) {
            return rewardPerTokenStored;
        }
        return rewardPerTokenStored + (block.timestamp - lastUpdateTime) * rewardRate;
    }

    function earned(address account) public view returns (uint256) {
        return
            (balances[account] *
                (rewardPerToken() - userRewardPerTokenPaid[account])) /
            1e18 +
            rewards[account];
    }

    function stake(uint256 amount) external nonReentrant updateReward(msg.sender) {
        require(amount > 0, "Cannot stake 0");
        totalStaked += amount;
        balances[msg.sender] += amount;
        stakingToken.safeTransferFrom(msg.sender, address(this), amount);
        emit Staked(msg.sender, amount);
    }

    function unstake(uint256 amount) external nonReentrant updateReward(msg.sender) {
        require(amount > 0, "Cannot unstake 0");
        require(balances[msg.sender] >= amount, "Insufficient staked");
        totalStaked -= amount;
        balances[msg.sender] -= amount;
        stakingToken.safeTransfer(msg.sender, amount);
        emit Unstaked(msg.sender, amount);
    }

    function claimRewards() external nonReentrant updateReward(msg.sender) {
        uint256 reward = rewards[msg.sender];
        require(reward > 0, "No rewards");
        uint256 available = stakingToken.balanceOf(address(this)) - totalStaked;
        require(available >= reward, "Insufficient reward pool");
        rewards[msg.sender] = 0;
        stakingToken.safeTransfer(msg.sender, reward);
        emit RewardClaimed(msg.sender, reward);
    }

    /// @notice 向奖励池注入代币（任何人可转入，部署时由部署者注入）
    function depositReward(uint256 amount) external {
        require(amount > 0, "Cannot deposit 0");
        stakingToken.safeTransferFrom(msg.sender, address(this), amount);
        emit RewardDeposited(msg.sender, amount);
    }

    function setRewardRate(uint256 newRate) external onlyOwner updateReward(address(0)) {
        rewardRate = newRate;
        emit RewardRateUpdated(newRate);
    }

    function rewardPoolBalance() public view returns (uint256) {
        uint256 bal = stakingToken.balanceOf(address(this));
        return bal > totalStaked ? bal - totalStaked : 0;
    }

    function getUserInfo(address account)
        external
        view
        returns (uint256 staked, uint256 pendingRewards, uint256 walletBalance)
    {
        staked = balances[account];
        pendingRewards = earned(account);
        walletBalance = stakingToken.balanceOf(account);
    }
}
