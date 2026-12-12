// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import "@openzeppelin/contracts/utils/ReentrancyGuard.sol";
import "@openzeppelin/contracts/access/Ownable2Step.sol";

/**
 * @title Staking
 * @notice Synthetix StakingRewards 风格的质押合约（质押币与奖励币为同一种 ERC20）。
 *
 * 奖励模型：
 *  - 奖励按固定周期（rewardsDuration）匀速释放：rewardRate = 奖励预算 / rewardsDuration。
 *  - 每秒释放的奖励按 totalStaked 比例分配给所有质押者（rewardPerToken 累计器）。
 *  - owner 先把奖励代币转入本合约，再调用 notifyRewardAmount(amount) 登记预算。
 *    若上一周期未结束，剩余未释放的奖励会滚入新周期（rolling leftover）。
 *  - 偿付检查：登记的奖励必须来自「未被占用的余额」
 *      = 合约代币余额 - totalStaked（用户本金） - rewardReserve（已登记但尚未被领取的奖励）
 *    因此奖励永远不会动用用户本金。
 *  - rewardRate 有上限 maxRewardRate（构造时设定，不可变）。
 *  - totalStaked == 0 的时段不会产生可领奖励，这部分预算会自动释放回「未占用余额」，可再次登记。
 *
 * 限制与风险：
 *  - 仅支持标准 ERC20 作为质押币；stake 按实际到账数量记账以兼容转账扣费代币，
 *    但不支持 rebase（余额自动变化）代币。
 *  - 本合约未经审计，仅供学习与本地/测试网演示，请勿用于真实资金。
 */
contract Staking is ReentrancyGuard, Ownable2Step {
    using SafeERC20 for IERC20;

    error ZeroAddress();
    error ZeroAmount();
    error InsufficientStaked();
    error NoRewards();
    error InvalidDuration();
    error PeriodNotFinished();
    error ZeroRewardRate();
    error RewardRateTooHigh();
    error InsufficientRewardBalance();
    error RenounceDisabled();

    /// @notice rewardsDuration 的上限
    uint256 public constant MAX_REWARDS_DURATION = 365 days;
    uint256 private constant PRECISION = 1e18;

    IERC20 public immutable stakingToken;
    /// @notice rewardRate 上限（每秒释放的最小单位代币数量）
    uint256 public immutable maxRewardRate;

    uint256 public rewardsDuration;
    uint256 public periodFinish;
    /// @notice 每秒释放给全体质押者的奖励总量（最小单位）
    uint256 public rewardRate;
    uint256 public lastUpdateTime;
    uint256 public rewardPerTokenStored;

    /// @notice 用户本金总额（与奖励分开记账）
    uint256 public totalStaked;
    /// @notice 已登记预算中尚未被领取的奖励总额（含未释放部分）
    uint256 public rewardReserve;

    mapping(address => uint256) public balances;
    mapping(address => uint256) public userRewardPerTokenPaid;
    mapping(address => uint256) public rewards;

    event Staked(address indexed user, uint256 amount);
    event Unstaked(address indexed user, uint256 amount);
    event RewardClaimed(address indexed user, uint256 reward);
    event RewardAdded(uint256 amount, uint256 rewardRate, uint256 periodFinish);
    event RewardsDurationUpdated(uint256 newDuration);

    constructor(
        address stakingToken_,
        uint256 rewardsDuration_,
        uint256 maxRewardRate_
    ) Ownable(msg.sender) {
        if (stakingToken_ == address(0)) revert ZeroAddress();
        if (rewardsDuration_ == 0 || rewardsDuration_ > MAX_REWARDS_DURATION) revert InvalidDuration();
        if (maxRewardRate_ == 0) revert ZeroRewardRate();
        stakingToken = IERC20(stakingToken_);
        rewardsDuration = rewardsDuration_;
        maxRewardRate = maxRewardRate_;
    }

    // ------------------------------------------------------------------
    // 奖励记账
    // ------------------------------------------------------------------

    modifier updateReward(address account) {
        _updateGlobal();
        if (account != address(0)) {
            rewards[account] = earned(account);
            userRewardPerTokenPaid[account] = rewardPerTokenStored;
        }
        _;
    }

    function _updateGlobal() private {
        uint256 applicable = lastTimeRewardApplicable();
        uint256 elapsed = applicable - lastUpdateTime;
        if (elapsed > 0) {
            if (totalStaked == 0) {
                // 没有人质押的时段不产生可领奖励，预算释放回未占用余额
                rewardReserve -= elapsed * rewardRate;
            } else {
                rewardPerTokenStored += (elapsed * rewardRate * PRECISION) / totalStaked;
            }
        }
        lastUpdateTime = applicable;
    }

    function lastTimeRewardApplicable() public view returns (uint256) {
        return block.timestamp < periodFinish ? block.timestamp : periodFinish;
    }

    function rewardPerToken() public view returns (uint256) {
        if (totalStaked == 0) {
            return rewardPerTokenStored;
        }
        return
            rewardPerTokenStored +
            ((lastTimeRewardApplicable() - lastUpdateTime) * rewardRate * PRECISION) /
            totalStaked;
    }

    function earned(address account) public view returns (uint256) {
        return
            (balances[account] * (rewardPerToken() - userRewardPerTokenPaid[account])) /
            PRECISION +
            rewards[account];
    }

    /// @notice 一个完整周期内释放的奖励总量
    function getRewardForDuration() external view returns (uint256) {
        return rewardRate * rewardsDuration;
    }

    /// @notice 合约余额中既不是用户本金、也未被登记为奖励的部分（owner 可登记为新奖励）
    function rewardPoolBalance() public view returns (uint256) {
        uint256 bal = stakingToken.balanceOf(address(this));
        uint256 committed = totalStaked + rewardReserve;
        return bal > committed ? bal - committed : 0;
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

    // ------------------------------------------------------------------
    // 用户操作
    // ------------------------------------------------------------------

    function stake(uint256 amount) external nonReentrant updateReward(msg.sender) {
        if (amount == 0) revert ZeroAmount();
        uint256 balanceBefore = stakingToken.balanceOf(address(this));
        stakingToken.safeTransferFrom(msg.sender, address(this), amount);
        // 按实际到账数量记账，兼容转账扣费代币
        uint256 received = stakingToken.balanceOf(address(this)) - balanceBefore;
        if (received == 0) revert ZeroAmount();
        totalStaked += received;
        balances[msg.sender] += received;
        emit Staked(msg.sender, received);
    }

    function unstake(uint256 amount) external nonReentrant updateReward(msg.sender) {
        _unstake(amount);
    }

    function claimRewards() external nonReentrant updateReward(msg.sender) {
        uint256 reward = rewards[msg.sender];
        if (reward == 0) revert NoRewards();
        _claim(reward);
    }

    /// @notice 取回全部本金并领取全部奖励
    function exit() external nonReentrant updateReward(msg.sender) {
        uint256 staked = balances[msg.sender];
        uint256 reward = rewards[msg.sender];
        if (staked == 0 && reward == 0) revert ZeroAmount();
        if (staked > 0) _unstake(staked);
        if (reward > 0) _claim(reward);
    }

    function _unstake(uint256 amount) private {
        if (amount == 0) revert ZeroAmount();
        if (balances[msg.sender] < amount) revert InsufficientStaked();
        totalStaked -= amount;
        balances[msg.sender] -= amount;
        stakingToken.safeTransfer(msg.sender, amount);
        emit Unstaked(msg.sender, amount);
    }

    function _claim(uint256 reward) private {
        rewards[msg.sender] = 0;
        rewardReserve -= reward;
        stakingToken.safeTransfer(msg.sender, reward);
        emit RewardClaimed(msg.sender, reward);
    }

    // ------------------------------------------------------------------
    // 管理员
    // ------------------------------------------------------------------

    /**
     * @notice 登记新的奖励预算并开启新周期。调用前需先把 amount 个代币转入本合约。
     * @dev 未释放的旧奖励（leftover）会滚入新周期。
     *      amount 必须不超过 rewardPoolBalance()，因此奖励永远不会动用用户本金，也不会重复登记。
     */
    function notifyRewardAmount(uint256 amount)
        external
        onlyOwner
        nonReentrant
        updateReward(address(0))
    {
        if (amount == 0) revert ZeroAmount();
        if (amount > rewardPoolBalance()) revert InsufficientRewardBalance();

        uint256 leftover = block.timestamp >= periodFinish
            ? 0
            : (periodFinish - block.timestamp) * rewardRate;
        uint256 newRate = (amount + leftover) / rewardsDuration;
        if (newRate == 0) revert ZeroRewardRate();
        if (newRate > maxRewardRate) revert RewardRateTooHigh();

        // newRate * rewardsDuration <= amount + leftover <= 新的 rewardReserve，必然偿付
        rewardReserve += amount;
        rewardRate = newRate;
        lastUpdateTime = block.timestamp;
        periodFinish = block.timestamp + rewardsDuration;
        emit RewardAdded(amount, newRate, periodFinish);
    }

    /// @notice 修改周期长度，仅可在当前周期结束后调用
    function setRewardsDuration(uint256 newDuration) external onlyOwner {
        if (block.timestamp <= periodFinish) revert PeriodNotFinished();
        if (newDuration == 0 || newDuration > MAX_REWARDS_DURATION) revert InvalidDuration();
        rewardsDuration = newDuration;
        emit RewardsDurationUpdated(newDuration);
    }

    /// @notice 禁用放弃所有权，避免奖励管理权永久丢失
    function renounceOwnership() public view override onlyOwner {
        revert RenounceDisabled();
    }
}
