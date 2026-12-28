// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.36;

import {Ownable} from "@openzeppelin/contracts/access/Ownable.sol";
import {Ownable2Step} from "@openzeppelin/contracts/access/Ownable2Step.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuard} from "@openzeppelin/contracts/utils/ReentrancyGuard.sol";

/// @notice The part of a Uniswap v3 swap router this contract calls.
interface IGasTankRouter {
    struct ExactOutputSingleParams {
        address tokenIn;
        address tokenOut;
        uint24 fee;
        address recipient;
        uint256 amountOut;
        uint256 amountInMaximum;
        uint160 sqrtPriceLimitX96;
    }

    function exactOutputSingle(ExactOutputSingleParams calldata params)
        external
        payable
        returns (uint256 amountIn);
}

/// @notice The part of wrapped ether this contract calls.
interface IGasTankWeth {
    function deposit() external payable;

    function withdraw(uint256 amount) external;
}

/// @notice The part of a Chainlink price feed this contract reads.
interface IGasTankFeed {
    function decimals() external view returns (uint8);

    function latestRoundData()
        external
        view
        returns (
            uint80 roundId,
            int256 answer,
            uint256 startedAt,
            uint256 updatedAt,
            uint80 answeredInRound
        );
}

/// @title ARLGasTank
/// @notice Keeps the gas of listed wallets (validators and other service accounts) topped up from
/// fee income. The tank holds the stablecoin the fees arrive in. When a listed wallet's ether falls
/// under the low mark, anyone may call `refill` for it: the tank buys just enough ether on a
/// Uniswap v3 pool to bring the wallet to the full mark and sends it there. Nobody signs anything
/// by hand and no server holds a key.
/// @dev What can go wrong is bounded by the constants fixed at deployment: a wallet is filled only
/// while it is under `lowMark`, only up to `fullMark`, and at most once in `MIN_INTERVAL`; a swap
/// may cost at most the price of a Chainlink feed plus `maxSlippageBps`, and is refused when that
/// price is older than `maxPriceAge`. The owner lists and unlists wallets and may take the
/// stablecoin back; it cannot change a limit, send ether anywhere, or fill an unlisted wallet.
contract ARLGasTank is Ownable2Step, ReentrancyGuard {
    using SafeERC20 for IERC20;

    /// @notice The shortest time between two refills of one wallet.
    uint256 public constant MIN_INTERVAL = 1 days;
    uint256 private constant BPS = 10_000;

    event Listed(address indexed wallet, bool listed);
    event Refilled(address indexed wallet, uint256 etherSent, uint256 stableSpent);
    event Withdrawn(address indexed to, uint256 amount);

    error ZeroAddress();
    error BadMarks();
    error BadSlippage();
    error NotListed();
    error NotLow();
    error TooSoon();
    error StalePrice();
    error BadPrice();
    error EtherNotSent();
    error UnexpectedEther();

    /// @notice The stablecoin the tank holds and spends (6 decimals on Base for USDC).
    IERC20 public immutable stable;
    /// @notice Wrapped ether, the token bought and then unwrapped.
    IGasTankWeth public immutable weth;
    IGasTankRouter public immutable router;
    /// @notice The fee tier of the stablecoin/ether pool the swap goes through.
    uint24 public immutable poolFee;
    /// @notice The price of one ether in the stablecoin's unit of account.
    IGasTankFeed public immutable feed;
    /// @notice A wallet under this many wei may be refilled.
    uint256 public immutable lowMark;
    /// @notice A refill brings the wallet to this many wei.
    uint256 public immutable fullMark;
    /// @notice The most a swap may cost above the feed price, in basis points.
    uint256 public immutable maxSlippageBps;
    /// @notice The oldest feed price a refill accepts, in seconds.
    uint256 public immutable maxPriceAge;
    /// @dev 10 ** (18 + feed decimals - stablecoin decimals): wei times price, in stablecoin.
    uint256 private immutable scale;

    mapping(address wallet => bool) public listed;
    mapping(address wallet => uint256) public lastRefill;

    struct Limits {
        uint256 lowMark;
        uint256 fullMark;
        uint256 maxSlippageBps;
        uint256 maxPriceAge;
    }

    constructor(
        address owner_,
        IERC20 stable_,
        uint8 stableDecimals,
        IGasTankWeth weth_,
        IGasTankRouter router_,
        uint24 poolFee_,
        IGasTankFeed feed_,
        Limits memory limits
    ) Ownable(owner_) {
        if (
            address(stable_) == address(0) || address(weth_) == address(0)
                || address(router_) == address(0) || address(feed_) == address(0)
        ) revert ZeroAddress();
        if (limits.lowMark == 0 || limits.fullMark <= limits.lowMark) revert BadMarks();
        if (limits.maxSlippageBps > 1_000 || limits.maxPriceAge == 0) revert BadSlippage();
        stable = stable_;
        weth = weth_;
        router = router_;
        poolFee = poolFee_;
        feed = feed_;
        lowMark = limits.lowMark;
        fullMark = limits.fullMark;
        maxSlippageBps = limits.maxSlippageBps;
        maxPriceAge = limits.maxPriceAge;
        scale = 10 ** (18 + uint256(feed_.decimals()) - uint256(stableDecimals));
    }

    /// @notice Ether arrives only from unwrapping; anything else is refused so none gets stuck.
    receive() external payable {
        if (msg.sender != address(weth)) revert UnexpectedEther();
    }

    /// @notice List or unlist a wallet whose gas the tank keeps up.
    function setListed(address wallet, bool isListed) external onlyOwner {
        if (wallet == address(0)) revert ZeroAddress();
        listed[wallet] = isListed;
        emit Listed(wallet, isListed);
    }

    /// @notice Take stablecoin back out, to `to`.
    function withdraw(address to, uint256 amount) external onlyOwner {
        if (to == address(0)) revert ZeroAddress();
        stable.safeTransfer(to, amount);
        emit Withdrawn(to, amount);
    }

    /// @notice The most stablecoin a refill may spend to buy `etherOut` wei now.
    function maxCost(uint256 etherOut) public view returns (uint256) {
        // Only the price and its time are used.
        // slither-disable-next-line unused-return
        (, int256 answer,, uint256 updatedAt,) = feed.latestRoundData();
        if (answer <= 0) revert BadPrice();
        // slither-disable-next-line timestamp
        if (block.timestamp - updatedAt > maxPriceAge) revert StalePrice();
        return (etherOut * uint256(answer) * (BPS + maxSlippageBps)) / (scale * BPS) + 1;
    }

    /// @notice Bring a listed wallet that is under the low mark up to the full mark. Anyone may
    /// call it; the ether goes to `wallet` only.
    function refill(address wallet) external nonReentrant returns (uint256 etherSent) {
        if (!listed[wallet]) revert NotListed();
        uint256 balance = wallet.balance;
        if (balance >= lowMark) revert NotLow();
        uint256 last = lastRefill[wallet];
        // slither-disable-next-line timestamp
        if (last != 0 && block.timestamp - last < MIN_INTERVAL) revert TooSoon();
        lastRefill[wallet] = block.timestamp;

        etherSent = fullMark - balance;
        uint256 cap = maxCost(etherSent);
        stable.forceApprove(address(router), cap);
        uint256 spent = router.exactOutputSingle(
            IGasTankRouter.ExactOutputSingleParams({
                tokenIn: address(stable),
                tokenOut: address(weth),
                fee: poolFee,
                recipient: address(this),
                amountOut: etherSent,
                amountInMaximum: cap,
                sqrtPriceLimitX96: 0
            })
        );
        stable.forceApprove(address(router), 0);
        weth.withdraw(etherSent);
        // slither-disable-next-line reentrancy-events
        emit Refilled(wallet, etherSent, spent);
        // The wallet is one the owner listed, and the amount is bounded by the full mark.
        // slither-disable-next-line arbitrary-send-eth,low-level-calls
        (bool ok,) = wallet.call{value: etherSent}("");
        if (!ok) revert EtherNotSent();
    }
}
