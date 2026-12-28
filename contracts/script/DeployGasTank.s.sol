// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.36;

import {Script} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ARLGasTank, IGasTankFeed, IGasTankRouter, IGasTankWeth} from "../src/ARLGasTank.sol";

interface IGasTankSafe {
    function getThreshold() external view returns (uint256);
}

interface IGasTankRouterWeth {
    function WETH9() external view returns (address);
}

interface IGasTankDecimals {
    function decimals() external view returns (uint8);
}

/// @title Base Mainnet gas tank
/// @notice Base Mainnet (8453) and the local chain (31337) only. Deploys `ARLGasTank` in one
/// transaction from the sender, owned by the account in `ARL_GAS_TANK_OWNER`; the deployer keeps
/// no role. On Base Mainnet the tank holds USDC, buys ether in the Uniswap v3 USDC/WETH pool of
/// 0.05% through SwapRouter02, and prices it by the Chainlink ETH / USD feed; the owner must be a
/// Safe of at least two signatures. The limits are fixed here and cannot be changed afterwards: a
/// wallet under 0.0005 ether is brought to 0.002 ether, once a day at most, for no more than the
/// feed price plus 1%, by a price no older than one hour. Before deploying, every address must
/// have code and the router must trade against this wrapped ether; after deploying, the tank
/// must report these settings and read a fresh price. Nothing is funded and no wallet is listed
/// here: the owner sends USDC and lists wallets afterwards.
///
/// Inputs (environment): `ARL_GAS_TANK_OWNER`; on the local chain also `ARL_GAS_TANK_STABLE`,
/// `ARL_GAS_TANK_WETH`, `ARL_GAS_TANK_ROUTER`, `ARL_GAS_TANK_FEED`.
///   forge script script/DeployGasTank.s.sol:DeployGasTank \
///     --rpc-url https://mainnet.base.org --sender <deployer>
/// (a dry run; the owner signs the run file on the app's Deploy screen).
contract DeployGasTank is Script {
    uint256 internal constant BASE_MAINNET = 8453;
    uint256 internal constant LOCAL = 31_337;
    uint256 internal constant MIN_SAFE_THRESHOLD = 2;

    /// @notice USDC on Base.
    address public constant USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    /// @notice Wrapped ether on Base.
    address public constant WETH = 0x4200000000000000000000000000000000000006;
    /// @notice Uniswap v3 SwapRouter02 on Base.
    address public constant ROUTER = 0x2626664c2603336E57B271c5C0b26F421741e481;
    /// @notice Chainlink ETH / USD on Base (8 decimals, a new price every 20 minutes at least).
    address public constant FEED = 0x71041dddad3595F9CEd3DcCFBe3D1F4b0a16Bb70;

    /// @notice The USDC/WETH pool of 0.05%.
    uint24 public constant POOL_FEE = 500;
    uint256 public constant LOW_MARK = 0.0005 ether;
    uint256 public constant FULL_MARK = 0.002 ether;
    uint256 public constant SLIPPAGE_BPS = 100;
    uint256 public constant PRICE_AGE = 1 hours;

    struct Inputs {
        address stable;
        address weth;
        address router;
        address feed;
    }

    error ChainNotAllowed(uint256 chainId);
    error NoCode(address account);
    error OwnerNotASafe(address owner);
    error RouterNotForWeth(address router);
    error DeploymentCheckFailed();

    function run() external returns (ARLGasTank tank) {
        Inputs memory a = Inputs(USDC, WETH, ROUTER, FEED);
        if (block.chainid != BASE_MAINNET) {
            a.stable = vm.envAddress("ARL_GAS_TANK_STABLE");
            a.weth = vm.envAddress("ARL_GAS_TANK_WETH");
            a.router = vm.envAddress("ARL_GAS_TANK_ROUTER");
            a.feed = vm.envAddress("ARL_GAS_TANK_FEED");
        }
        return deploy(vm.envAddress("ARL_GAS_TANK_OWNER"), a);
    }

    /// @notice The deployment itself, with every input explicit (`run` reads them from the
    /// environment).
    function deploy(address owner_, Inputs memory a) public returns (ARLGasTank tank) {
        check(owner_, a);
        uint8 stableDecimals = IGasTankDecimals(a.stable).decimals();

        vm.startBroadcast();
        tank = new ARLGasTank(
            owner_,
            IERC20(a.stable),
            stableDecimals,
            IGasTankWeth(a.weth),
            IGasTankRouter(a.router),
            POOL_FEE,
            IGasTankFeed(a.feed),
            ARLGasTank.Limits(LOW_MARK, FULL_MARK, SLIPPAGE_BPS, PRICE_AGE)
        );
        vm.stopBroadcast();

        if (tank.owner() != owner_ || address(tank.stable()) != a.stable) {
            revert DeploymentCheckFailed();
        }
        if (address(tank.weth()) != a.weth || address(tank.router()) != a.router) {
            revert DeploymentCheckFailed();
        }
        if (address(tank.feed()) != a.feed || tank.poolFee() != POOL_FEE) {
            revert DeploymentCheckFailed();
        }
        if (tank.lowMark() != LOW_MARK || tank.fullMark() != FULL_MARK) {
            revert DeploymentCheckFailed();
        }
        if (tank.maxSlippageBps() != SLIPPAGE_BPS || tank.maxPriceAge() != PRICE_AGE) {
            revert DeploymentCheckFailed();
        }
        // Reads the feed once: a price that is stale or not positive stops the deployment here.
        if (tank.maxCost(FULL_MARK) == 0) revert DeploymentCheckFailed();
    }

    /// @notice Reverts on any other chain, when an input has no code, when the router does not
    /// trade against this wrapped ether, and on Base Mainnet when the owner is not a Safe of at
    /// least two signatures.
    function check(address owner_, Inputs memory a) public view {
        if (block.chainid != BASE_MAINNET && block.chainid != LOCAL) {
            revert ChainNotAllowed(block.chainid);
        }
        if (a.stable.code.length == 0) revert NoCode(a.stable);
        if (a.weth.code.length == 0) revert NoCode(a.weth);
        if (a.router.code.length == 0) revert NoCode(a.router);
        if (a.feed.code.length == 0) revert NoCode(a.feed);
        if (IGasTankRouterWeth(a.router).WETH9() != a.weth) revert RouterNotForWeth(a.router);
        if (block.chainid == BASE_MAINNET) {
            if (owner_.code.length == 0) revert OwnerNotASafe(owner_);
            // A low-level read: an account that answers nothing, or reverts, is not a Safe.
            (bool ok, bytes memory out) =
                owner_.staticcall(abi.encodeCall(IGasTankSafe.getThreshold, ()));
            if (!ok || out.length != 32) revert OwnerNotASafe(owner_);
            if (abi.decode(out, (uint256)) < MIN_SAFE_THRESHOLD) revert OwnerNotASafe(owner_);
        }
    }
}
