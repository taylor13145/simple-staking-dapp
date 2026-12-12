// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

import "@openzeppelin/contracts/token/ERC20/ERC20.sol";

interface IStakingLike {
    function stake(uint256) external;
    function unstake(uint256) external;
    function claimRewards() external;
    function exit() external;
}

/// @notice 仅用于测试：在转入/转出质押合约时回调质押合约，验证重入保护。请勿部署到真实环境。
contract ReentrantToken is ERC20 {
    address public target;
    uint8 public mode; // 0=stake 1=unstake 2=claimRewards 3=exit
    bool private busy;

    constructor() ERC20("Reentrant", "RE") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function arm(address target_, uint8 mode_) external {
        target = target_;
        mode = mode_;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (target != address(0) && !busy && (from == target || to == target)) {
            busy = true;
            if (mode == 0) IStakingLike(target).stake(1);
            else if (mode == 1) IStakingLike(target).unstake(1);
            else if (mode == 2) IStakingLike(target).claimRewards();
            else IStakingLike(target).exit();
            busy = false;
        }
    }
}
