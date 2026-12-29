// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.36;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ARLGasTank} from "../src/ARLGasTank.sol";
import {DeployGasTank} from "../script/DeployGasTank.s.sol";

/// @title The gas tank against the real USDC, WETH, Uniswap pool and Chainlink feed of Base
/// @notice The deployment script runs on a fork of Base Mainnet with the addresses it would use
/// for the real deployment. Only the owner is a stand-in: an account that answers like a Safe of
/// two signatures. Nothing is broadcast.
///
/// Run: `FOUNDRY_PROFILE=fork ARL_BASE_RPC=https://mainnet.base.org forge test --match-path
/// test-fork/GasTankBaseFork.t.sol`. Without `ARL_BASE_RPC` the tests are skipped.
contract GasTankBaseForkTest is Test {
    DeployGasTank internal script;
    ARLGasTank internal tank;
    IERC20 internal usdc;
    address internal safe = makeAddr("safe of two");
    address internal validator = makeAddr("validator wallet");
    address internal caller = makeAddr("anyone");

    function setUp() public {
        string memory rpc = vm.envOr("ARL_BASE_RPC", string(""));
        if (bytes(rpc).length == 0) {
            vm.skip(true);
            return;
        }
        vm.createSelectFork(rpc);
        assertEq(block.chainid, 8453, "not Base Mainnet");

        vm.etch(safe, hex"00");
        vm.mockCall(safe, abi.encodeWithSignature("getThreshold()"), abi.encode(uint256(2)));

        script = new DeployGasTank();
        tank = script.deploy(
            safe, DeployGasTank.Inputs(script.USDC(), script.WETH(), script.ROUTER(), script.FEED())
        );
        usdc = IERC20(script.USDC());
        deal(address(usdc), address(tank), 100e6);
        vm.prank(safe);
        tank.setListed(validator, true);
    }

    function test_AnEmptyWalletIsFilledThroughTheRealPool() public {
        uint256 cap = tank.maxCost(script.FULL_MARK());
        uint256 before = usdc.balanceOf(address(tank));

        vm.prank(caller);
        uint256 sent = tank.refill(validator);

        uint256 spent = before - usdc.balanceOf(address(tank));
        emit log_named_decimal_uint("USDC spent for the refill", spent, 6);
        emit log_named_decimal_uint("USDC ceiling (feed price plus slippage)", cap, 6);
        assertEq(sent, script.FULL_MARK(), "ether sent");
        assertEq(validator.balance, script.FULL_MARK(), "wallet balance");
        assertGt(spent, 0, "nothing was spent");
        assertLe(spent, cap, "spent more than the feed price plus slippage");
        // The pool's price is within the allowed slippage of the feed's, both ways.
        assertGe(spent * 10_000, (cap - 1) * 9_800, "pool price far under the feed price");
        assertEq(address(tank).balance, 0, "ether left in the tank");
        assertEq(usdc.allowance(address(tank), script.ROUTER()), 0, "allowance left to the router");
        assertEq(caller.balance, 0, "the caller received ether");
    }

    function test_ALowWalletIsToppedUpToTheFullMarkOnly() public {
        vm.deal(validator, 0.0003 ether);

        uint256 sent = tank.refill(validator);

        assertEq(sent, script.FULL_MARK() - 0.0003 ether);
        assertEq(validator.balance, script.FULL_MARK());
    }

    function test_RevertWhen_RefilledAgainOnTheSameDay() public {
        tank.refill(validator);
        vm.deal(validator, 0);

        vm.expectRevert(ARLGasTank.TooSoon.selector);
        tank.refill(validator);
    }

    function test_TheOwnerTakesTheStablecoinBack() public {
        vm.prank(safe);
        tank.withdraw(safe, 100e6);

        assertEq(usdc.balanceOf(safe), 100e6);
        assertEq(usdc.balanceOf(address(tank)), 0);
    }
}
