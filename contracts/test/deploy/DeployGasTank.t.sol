// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.36;

import {Test} from "forge-std/Test.sol";

import {ARLGasTank} from "../../src/ARLGasTank.sol";
import {DeployGasTank} from "../../script/DeployGasTank.s.sol";

/// Stands in for the stablecoin: the script only reads `decimals()`.
contract TankStable {
    function decimals() external pure returns (uint8) {
        return 6;
    }
}

/// Stands in for wrapped ether: the script only needs it to have code.
contract TankWeth {
    receive() external payable {}
}

/// Stands in for the swap router: the script only reads `WETH9()`.
contract TankRouter {
    address public immutable WETH9;

    constructor(address weth) {
        WETH9 = weth;
    }
}

/// Stands in for the price feed: 2,000 USD for one ether, at the time `set` gives.
contract TankFeed {
    uint256 public updatedAt;

    function set(uint256 updatedAt_) external {
        updatedAt = updatedAt_;
    }

    function decimals() external pure returns (uint8) {
        return 8;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (1, 2_000e8, updatedAt, updatedAt, 1);
    }
}

/// Stands in for a Safe: the script only reads `getThreshold()`.
contract TankSafe {
    uint256 public immutable getThreshold;

    constructor(uint256 threshold) {
        getThreshold = threshold;
    }
}

contract DeployGasTankTest is Test {
    DeployGasTank internal script;
    DeployGasTank.Inputs internal inputs;
    TankFeed internal feed;
    address internal owner = makeAddr("owner");

    function setUp() public {
        vm.chainId(31_337);
        vm.warp(1_800_000_000);
        script = new DeployGasTank();
        feed = new TankFeed();
        feed.set(block.timestamp);
        inputs.stable = address(new TankStable());
        inputs.weth = address(new TankWeth());
        inputs.router = address(new TankRouter(inputs.weth));
        inputs.feed = address(feed);
    }

    function test_DeploysWithTheFixedLimits() public {
        ARLGasTank tank = script.deploy(owner, inputs);
        assertEq(tank.owner(), owner);
        assertEq(address(tank.stable()), inputs.stable);
        assertEq(address(tank.weth()), inputs.weth);
        assertEq(address(tank.router()), inputs.router);
        assertEq(address(tank.feed()), inputs.feed);
        assertEq(tank.poolFee(), 500);
        assertEq(tank.lowMark(), 0.0005 ether);
        assertEq(tank.fullMark(), 0.002 ether);
        assertEq(tank.maxSlippageBps(), 100);
        assertEq(tank.maxPriceAge(), 1 hours);
        // 0.002 ether at 2,000 USD is 4 USDC; with 1% on top and one unit of rounding.
        assertEq(tank.maxCost(0.002 ether), 4_040_001);
    }

    function test_RunReadsTheLocalInputsFromTheEnvironment() public {
        vm.setEnv("ARL_GAS_TANK_OWNER", vm.toString(owner));
        vm.setEnv("ARL_GAS_TANK_STABLE", vm.toString(inputs.stable));
        vm.setEnv("ARL_GAS_TANK_WETH", vm.toString(inputs.weth));
        vm.setEnv("ARL_GAS_TANK_ROUTER", vm.toString(inputs.router));
        vm.setEnv("ARL_GAS_TANK_FEED", vm.toString(inputs.feed));
        ARLGasTank tank = script.run();
        assertEq(tank.owner(), owner);
        assertEq(address(tank.feed()), inputs.feed);
    }

    function test_RevertWhen_OtherChain() public {
        vm.chainId(1);
        vm.expectRevert(abi.encodeWithSelector(DeployGasTank.ChainNotAllowed.selector, 1));
        script.deploy(owner, inputs);
    }

    function test_RevertWhen_AnInputHasNoCode() public {
        inputs.feed = makeAddr("no feed");
        vm.expectRevert(abi.encodeWithSelector(DeployGasTank.NoCode.selector, inputs.feed));
        script.deploy(owner, inputs);
    }

    function test_RevertWhen_TheRouterTradesAnotherWeth() public {
        inputs.weth = address(new TankWeth());
        vm.expectPartialRevert(DeployGasTank.RouterNotForWeth.selector);
        script.deploy(owner, inputs);
    }

    function test_RevertWhen_TheFeedIsStale() public {
        feed.set(block.timestamp - 2 hours);
        vm.expectRevert(ARLGasTank.StalePrice.selector);
        script.deploy(owner, inputs);
    }

    function test_OnBaseMainnetTheOwnerMustBeASafeOfTwo() public {
        vm.chainId(8453);
        vm.expectRevert(abi.encodeWithSelector(DeployGasTank.OwnerNotASafe.selector, owner));
        script.check(owner, inputs);
        // A contract that is not a Safe answers nothing.
        address plain = inputs.stable;
        vm.expectRevert(abi.encodeWithSelector(DeployGasTank.OwnerNotASafe.selector, plain));
        script.check(plain, inputs);
        address one = address(new TankSafe(1));
        vm.expectRevert(abi.encodeWithSelector(DeployGasTank.OwnerNotASafe.selector, one));
        script.check(one, inputs);
        script.check(address(new TankSafe(2)), inputs);
    }
}
