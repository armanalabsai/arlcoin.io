// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.36;

import {Test} from "forge-std/Test.sol";

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ARLGasTank, IGasTankFeed, IGasTankRouter, IGasTankWeth} from "../src/ARLGasTank.sol";

/// @dev A six-decimal stablecoin.
contract StableMock is ERC20 {
    constructor() ERC20("Stable", "STB") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// @dev Wrapped ether: balances the router credits, and `withdraw` pays them out in ether.
contract WethMock {
    mapping(address => uint256) public balanceOf;

    function credit(address to, uint256 amount) external {
        balanceOf[to] += amount;
    }

    function withdraw(uint256 amount) external {
        balanceOf[msg.sender] -= amount;
        (bool ok,) = msg.sender.call{value: amount}("");
        require(ok, "weth: send");
    }

    receive() external payable {}
}

/// @dev A swap router with one price: `price` stablecoin units for one whole ether. It takes the
/// cost from the caller and refuses when the cost is above the caller's maximum.
contract RouterMock {
    WethMock internal immutable weth;
    uint256 public price;

    constructor(WethMock weth_, uint256 price_) {
        weth = weth_;
        price = price_;
    }

    function setPrice(uint256 price_) external {
        price = price_;
    }

    function exactOutputSingle(IGasTankRouter.ExactOutputSingleParams calldata p)
        external
        payable
        returns (uint256 amountIn)
    {
        amountIn = (p.amountOut * price) / 1 ether;
        require(amountIn <= p.amountInMaximum, "router: too little received");
        require(IERC20(p.tokenIn).transferFrom(msg.sender, address(this), amountIn), "router: pay");
        weth.credit(p.recipient, p.amountOut);
    }
}

/// @dev A price feed with eight decimals whose answer and time the test sets.
contract FeedMock {
    int256 public answer;
    uint256 public updatedAt;

    function set(int256 answer_, uint256 updatedAt_) external {
        answer = answer_;
        updatedAt = updatedAt_;
    }

    function decimals() external pure returns (uint8) {
        return 8;
    }

    function latestRoundData() external view returns (uint80, int256, uint256, uint256, uint80) {
        return (1, answer, updatedAt, updatedAt, 1);
    }
}

/// @dev A listed wallet that refuses ether.
contract RefusesEther {
    receive() external payable {
        revert("no ether");
    }
}

/// @dev A listed wallet that asks for a second refill while it is being paid.
contract ReentersRefill {
    ARLGasTank internal tank;

    function aim(ARLGasTank tank_) external {
        tank = tank_;
    }

    receive() external payable {
        tank.refill(address(this));
    }
}

contract ARLGasTankTest is Test {
    uint256 internal constant LOW = 0.0005 ether;
    uint256 internal constant FULL = 0.002 ether;
    uint256 internal constant ETH_USD = 3_000e8; // feed, 8 decimals
    uint256 internal constant POOL_PRICE = 3_000e6; // stablecoin for one ether

    address internal owner = makeAddr("owner");
    address internal validator = makeAddr("validator");
    address internal anyone = makeAddr("anyone");

    StableMock internal stable;
    WethMock internal weth;
    RouterMock internal router;
    FeedMock internal feed;
    ARLGasTank internal tank;

    event Listed(address indexed wallet, bool listed);
    event Refilled(address indexed wallet, uint256 etherSent, uint256 stableSpent);
    event Withdrawn(address indexed to, uint256 amount);

    function setUp() public {
        vm.warp(1_800_000_000);
        stable = new StableMock();
        weth = new WethMock();
        router = new RouterMock(weth, POOL_PRICE);
        feed = new FeedMock();
        feed.set(int256(ETH_USD), block.timestamp);
        vm.deal(address(weth), 10 ether);
        tank = _deploy(ARLGasTank.Limits(LOW, FULL, 100, 1 hours));
        stable.mint(address(tank), 1_000e6);
        vm.prank(owner);
        tank.setListed(validator, true);
    }

    function _deploy(ARLGasTank.Limits memory limits) internal returns (ARLGasTank) {
        return new ARLGasTank(
            owner,
            stable,
            6,
            IGasTankWeth(address(weth)),
            IGasTankRouter(address(router)),
            500,
            IGasTankFeed(address(feed)),
            limits
        );
    }

    function testRefillBringsALowWalletToTheFullMark() public {
        vm.deal(validator, 0.0001 ether);
        uint256 need = FULL - 0.0001 ether;
        uint256 cost = (need * POOL_PRICE) / 1 ether;
        vm.expectEmit(true, false, false, true, address(tank));
        emit Refilled(validator, need, cost);
        vm.prank(anyone);
        assertEq(tank.refill(validator), need);
        assertEq(validator.balance, FULL);
        assertEq(stable.balanceOf(address(tank)), 1_000e6 - cost);
        assertEq(stable.allowance(address(tank), address(router)), 0);
        assertEq(address(tank).balance, 0);
        assertEq(tank.lastRefill(validator), block.timestamp);
    }

    function testRefillOfAnEmptyWallet() public {
        tank.refill(validator);
        assertEq(validator.balance, FULL);
    }

    function testRevertWhenWalletIsNotListed() public {
        vm.expectRevert(ARLGasTank.NotListed.selector);
        tank.refill(anyone);
    }

    function testRevertWhenWalletIsUnlisted() public {
        vm.prank(owner);
        tank.setListed(validator, false);
        vm.expectRevert(ARLGasTank.NotListed.selector);
        tank.refill(validator);
    }

    function testRevertWhenWalletIsNotLow() public {
        vm.deal(validator, LOW);
        vm.expectRevert(ARLGasTank.NotLow.selector);
        tank.refill(validator);
    }

    function testRevertWhenRefilledAgainWithinADay() public {
        tank.refill(validator);
        vm.deal(validator, 0);
        skip(1 days - 1);
        feed.set(int256(ETH_USD), block.timestamp);
        vm.expectRevert(ARLGasTank.TooSoon.selector);
        tank.refill(validator);
        skip(1);
        tank.refill(validator);
        assertEq(validator.balance, FULL);
    }

    function testRevertWhenThePoolAsksMoreThanTheFeedPlusSlippage() public {
        // 1% is allowed; the pool asks 2% more than the feed.
        router.setPrice((POOL_PRICE * 102) / 100);
        vm.expectRevert(bytes("router: too little received"));
        tank.refill(validator);
        assertEq(stable.balanceOf(address(tank)), 1_000e6);
        assertEq(validator.balance, 0);
        // Inside the allowance it goes through.
        router.setPrice((POOL_PRICE * 1005) / 1000);
        tank.refill(validator);
        assertEq(validator.balance, FULL);
    }

    function testRevertWhenThePriceIsStale() public {
        feed.set(int256(ETH_USD), block.timestamp - 1 hours - 1);
        vm.expectRevert(ARLGasTank.StalePrice.selector);
        tank.refill(validator);
        feed.set(int256(ETH_USD), block.timestamp - 1 hours);
        tank.refill(validator);
    }

    function testRevertWhenThePriceIsNotPositive() public {
        feed.set(0, block.timestamp);
        vm.expectRevert(ARLGasTank.BadPrice.selector);
        tank.refill(validator);
        feed.set(-1, block.timestamp);
        vm.expectRevert(ARLGasTank.BadPrice.selector);
        tank.maxCost(1 ether);
    }

    function testMaxCostIsTheFeedPricePlusSlippage() public view {
        // One ether at 3,000 with 1% on top, and one unit for rounding.
        assertEq(tank.maxCost(1 ether), 3_030e6 + 1);
    }

    function testRevertWhenTheWalletRefusesEther() public {
        RefusesEther wallet = new RefusesEther();
        vm.prank(owner);
        tank.setListed(address(wallet), true);
        vm.expectRevert(ARLGasTank.EtherNotSent.selector);
        tank.refill(address(wallet));
        assertEq(stable.balanceOf(address(tank)), 1_000e6);
    }

    function testAWalletCannotRefillAgainWhileItIsPaid() public {
        ReentersRefill wallet = new ReentersRefill();
        wallet.aim(tank);
        vm.prank(owner);
        tank.setListed(address(wallet), true);
        vm.expectRevert(ARLGasTank.EtherNotSent.selector);
        tank.refill(address(wallet));
    }

    function testOnlyTheOwnerListsWallets() public {
        vm.expectRevert(
            abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, anyone)
        );
        vm.prank(anyone);
        tank.setListed(anyone, true);

        vm.expectEmit(true, false, false, true, address(tank));
        emit Listed(anyone, true);
        vm.prank(owner);
        tank.setListed(anyone, true);
        assertTrue(tank.listed(anyone));

        vm.expectRevert(ARLGasTank.ZeroAddress.selector);
        vm.prank(owner);
        tank.setListed(address(0), true);
    }

    function testOnlyTheOwnerWithdrawsTheStablecoin() public {
        vm.expectRevert(
            abi.encodeWithSelector(Ownable.OwnableUnauthorizedAccount.selector, anyone)
        );
        vm.prank(anyone);
        tank.withdraw(anyone, 1);

        vm.expectEmit(true, false, false, true, address(tank));
        emit Withdrawn(owner, 400e6);
        vm.prank(owner);
        tank.withdraw(owner, 400e6);
        assertEq(stable.balanceOf(owner), 400e6);

        vm.expectRevert(ARLGasTank.ZeroAddress.selector);
        vm.prank(owner);
        tank.withdraw(address(0), 1);
    }

    function testEtherSentToTheTankIsRefused() public {
        vm.deal(anyone, 1 ether);
        vm.prank(anyone);
        (bool ok,) = address(tank).call{value: 1}("");
        assertFalse(ok);
    }

    function testConstructorRejectsBadSettings() public {
        ARLGasTank.Limits memory good = ARLGasTank.Limits(LOW, FULL, 100, 1 hours);
        IGasTankWeth w = IGasTankWeth(address(weth));
        IGasTankRouter r = IGasTankRouter(address(router));
        IGasTankFeed f = IGasTankFeed(address(feed));

        vm.expectRevert(ARLGasTank.ZeroAddress.selector);
        new ARLGasTank(owner, IERC20(address(0)), 6, w, r, 500, f, good);
        vm.expectRevert(ARLGasTank.ZeroAddress.selector);
        new ARLGasTank(owner, stable, 6, IGasTankWeth(address(0)), r, 500, f, good);
        vm.expectRevert(ARLGasTank.ZeroAddress.selector);
        new ARLGasTank(owner, stable, 6, w, IGasTankRouter(address(0)), 500, f, good);
        vm.expectRevert(ARLGasTank.ZeroAddress.selector);
        new ARLGasTank(owner, stable, 6, w, r, 500, IGasTankFeed(address(0)), good);

        vm.expectRevert(ARLGasTank.BadMarks.selector);
        _deploy(ARLGasTank.Limits(0, FULL, 100, 1 hours));
        vm.expectRevert(ARLGasTank.BadMarks.selector);
        _deploy(ARLGasTank.Limits(LOW, LOW, 100, 1 hours));
        vm.expectRevert(ARLGasTank.BadSlippage.selector);
        _deploy(ARLGasTank.Limits(LOW, FULL, 1_001, 1 hours));
        vm.expectRevert(ARLGasTank.BadSlippage.selector);
        _deploy(ARLGasTank.Limits(LOW, FULL, 100, 0));
    }

    function testSettingsAreReadable() public view {
        assertEq(address(tank.stable()), address(stable));
        assertEq(address(tank.weth()), address(weth));
        assertEq(address(tank.router()), address(router));
        assertEq(tank.poolFee(), 500);
        assertEq(address(tank.feed()), address(feed));
        assertEq(tank.lowMark(), LOW);
        assertEq(tank.fullMark(), FULL);
        assertEq(tank.maxSlippageBps(), 100);
        assertEq(tank.maxPriceAge(), 1 hours);
        assertEq(tank.MIN_INTERVAL(), 1 days);
        assertEq(tank.owner(), owner);
    }

    /// A refill never spends more than the feed price plus the allowed slippage, whatever the
    /// wallet holds and whatever the pool asks.
    function testFuzzRefillCostIsBounded(uint256 held, uint256 poolPrice) public {
        held = bound(held, 0, LOW - 1);
        poolPrice = bound(poolPrice, 1e6, 10_000e6);
        vm.deal(validator, held);
        router.setPrice(poolPrice);
        uint256 need = FULL - held;
        uint256 cap = tank.maxCost(need);
        uint256 before = stable.balanceOf(address(tank));
        try tank.refill(validator) {
            assertEq(validator.balance, FULL);
            assertLe(before - stable.balanceOf(address(tank)), cap);
        } catch {
            assertEq(validator.balance, held);
            assertEq(stable.balanceOf(address(tank)), before);
        }
    }
}
