// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.36;

import {Script} from "forge-std/Script.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ARLJobs} from "../src/ARLJobs.sol";
import {
    ARLVerifiedEvaluator,
    IERC8004Identity,
    IERC8004Reputation
} from "../src/ARLVerifiedEvaluator.sol";
import {ARLDeployPlan} from "./ARLDeployPlan.sol";
import {CreateSafes, ISafe, ISafeProxyFactory} from "./CreateSafes.s.sol";

/// @title Jobs escrow and verified evaluator on Celo, BNB Chain, Arbitrum, Optimism, Polygon and
/// Ethereum
/// @notice Celo (42220), BNB Smart Chain (56), Arbitrum One (42161), OP Mainnet (10), Polygon
/// PoS (137) and Ethereum (1) only. Deploys the same
/// `ARLJobs` (ERC-8183 escrow) and `ARLVerifiedEvaluator` code that runs on Base Mainnet, paid in
/// the chain's USDC with validator bonds in the same USDC (ARL itself stays on Base). The arbiter
/// is the same 2-of-3 Safe v1.5.0 as on Base, at the same address: when it has no code yet on
/// the chain, the script creates it first with the canonical Safe contracts, the same owners,
/// threshold and salt, and checks that it lands on that address. The evaluator writes job
/// outcomes to the canonical ERC-8004 registries, which have the same addresses on every
/// chain. Neither contract has an owner: the deployer keeps no role, and every parameter is
/// fixed at deployment.
///
/// Inputs (environment), all optional: `ARL_MIN_CHALLENGE_WINDOW` (seconds, default 24 hours)
/// and `ARL_MIN_BOND` (smallest unit of USDC, default 20 USDC).
///   forge script script/DeployChainJobs.s.sol:DeployChainJobs \
///     --rpc-url https://forno.celo.org --sender <deployer>
/// (a dry run; the owner signs the run file on the app's Deploy screen).
contract DeployChainJobs is Script {
    uint256 public constant CELO = 42_220;
    uint256 public constant BSC = 56;
    uint256 public constant ARBITRUM = 42_161;
    uint256 public constant OPTIMISM = 10;
    uint256 public constant POLYGON = 137;
    uint256 public constant ETHEREUM = 1;

    /// @notice Circle's native USDC on Celo (6 decimals).
    address public constant CELO_USDC = 0xcebA9300f2b948710d2653dD7B07f33A8B32118C;
    /// @notice USDC on BNB Smart Chain, Binance-Peg (18 decimals).
    address public constant BSC_USDC = 0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d;
    /// @notice Circle's native USDC on Arbitrum One, OP Mainnet and Polygon PoS (6 decimals).
    address public constant ARBITRUM_USDC = 0xaf88d065e77c8cC2239327C5EDb3A432268e5831;
    address public constant OPTIMISM_USDC = 0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85;
    address public constant POLYGON_USDC = 0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359;
    /// @notice Circle's USDC on Ethereum (6 decimals).
    address public constant ETHEREUM_USDC = 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    /// @notice Canonical ERC-8004 registries, at the same addresses on Base and on every chain here.
    address public constant IDENTITY_REGISTRY = 0x8004A169FB4a3325136EB29fA0ceB6D2e539a432;
    address public constant REPUTATION_REGISTRY = 0x8004BAa17C55a88189AE136b182e5fdA19dE9b63;

    /// @notice The arbiter Safe of the Base Mainnet escrows, and how it was created there
    /// (`CreateArbiterSafe` with the default salt): owners in this order, two signatures.
    address public constant ARBITER = 0x8FF6c3aD0991Ac848BFf5d0acD78BBc5e190466f;
    address public constant ARBITER_OWNER_1 = 0x6dcBD851E982C4f2196D85005A7A9a104C4C9DAd;
    address public constant ARBITER_OWNER_2 = 0x5598E36b61b8F513e163D289E3092DF0F9f990a4;
    address public constant ARBITER_OWNER_3 = 0x9065d7e4E5e63e91174A275Aae1a693082Edd0a1;
    uint256 public constant ARBITER_THRESHOLD = 2;
    string public constant ARBITER_SALT = "arl";

    uint64 public constant DEFAULT_MIN_CHALLENGE_WINDOW = 24 hours;
    /// @notice Bond floor in whole USDC, the same 20 USD as the 100 ARL floor on Base.
    uint256 public constant DEFAULT_MIN_BOND_USDC = 20;

    error ChainNotAllowed(uint256 chainId);
    error NoCode(string what, address account);
    error ArbiterNotASafe(address arbiter);
    error ArbiterThresholdTooLow(uint256 threshold);
    error ArbiterAddressMismatch(address created);

    /// @notice The chain's USDC and its decimals.
    function usdc() public view returns (address token, uint8 decimals) {
        if (block.chainid == CELO) return (CELO_USDC, 6);
        if (block.chainid == BSC) return (BSC_USDC, 18);
        if (block.chainid == ARBITRUM) return (ARBITRUM_USDC, 6);
        if (block.chainid == OPTIMISM) return (OPTIMISM_USDC, 6);
        if (block.chainid == POLYGON) return (POLYGON_USDC, 6);
        if (block.chainid == ETHEREUM) return (ETHEREUM_USDC, 6);
        revert ChainNotAllowed(block.chainid);
    }

    function arbiterOwners() public pure returns (address[] memory owners) {
        owners = new address[](3);
        owners[0] = ARBITER_OWNER_1;
        owners[1] = ARBITER_OWNER_2;
        owners[2] = ARBITER_OWNER_3;
    }

    function run() external returns (ARLJobs jobs, ARLVerifiedEvaluator evaluator) {
        (address token, uint8 decimals) = usdc();
        uint64 window =
            uint64(vm.envOr("ARL_MIN_CHALLENGE_WINDOW", uint256(DEFAULT_MIN_CHALLENGE_WINDOW)));
        uint96 minBond =
            uint96(vm.envOr("ARL_MIN_BOND", DEFAULT_MIN_BOND_USDC * 10 ** uint256(decimals)));
        return deploy(token, window, minBond);
    }

    /// @notice The deployment with every input explicit (`run` reads them from the environment):
    /// the arbiter Safe when missing, then the escrow and its evaluator, in one broadcast.
    function deploy(address token, uint64 window, uint96 minBond)
        public
        returns (ARLJobs jobs, ARLVerifiedEvaluator evaluator)
    {
        usdc(); // reverts on any other chain
        if (token.code.length == 0) revert NoCode("USDC", token);
        if (IDENTITY_REGISTRY.code.length == 0) revert NoCode("identity", IDENTITY_REGISTRY);
        if (REPUTATION_REGISTRY.code.length == 0) revert NoCode("reputation", REPUTATION_REGISTRY);
        bool createArbiter = ARBITER.code.length == 0;
        // Read before the broadcast: the helper contract only exists in the simulation.
        CreateSafes.SafeContracts memory c = createArbiter
            ? new CreateSafes().safeContracts(false)
            : CreateSafes.SafeContracts(address(0), address(0), address(0));

        vm.startBroadcast();
        if (createArbiter) {
            address created = ISafeProxyFactory(c.factory)
                .createProxyWithNonce(c.singleton, arbiterSetup(c.fallbackHandler), arbiterSalt());
            if (created != ARBITER) revert ArbiterAddressMismatch(created);
        }
        jobs = new ARLJobs(IERC20(token), IDENTITY_REGISTRY, REPUTATION_REGISTRY, address(0));
        evaluator = new ARLVerifiedEvaluator(
            jobs,
            ARBITER,
            window,
            minBond,
            IERC8004Identity(IDENTITY_REGISTRY),
            IERC8004Reputation(REPUTATION_REGISTRY),
            IERC20(address(0)),
            address(0),
            address(0)
        );
        vm.stopBroadcast();
        checkArbiter(ARBITER);
    }

    function arbiterSetup(address fallbackHandler) public pure returns (bytes memory) {
        return abi.encodeCall(
            ISafe.setup,
            (
                arbiterOwners(),
                ARBITER_THRESHOLD,
                address(0),
                "",
                fallbackHandler,
                address(0),
                0,
                payable(address(0))
            )
        );
    }

    function arbiterSalt() public pure returns (uint256) {
        return uint256(keccak256(abi.encodePacked(ARBITER_SALT, ".arbiter")));
    }

    /// @notice Reverts unless `arbiter` runs the Safe v1.5.0 proxy code over one of the two
    /// canonical singletons and requires at least two signatures.
    function checkArbiter(address arbiter) public view {
        address[] memory singletons = new address[](2);
        singletons[0] = ARLDeployPlan.SAFE_SINGLETON_V150;
        singletons[1] = ARLDeployPlan.SAFE_L2_SINGLETON_V150;
        if (!ARLDeployPlan.isSafeProxy(arbiter, singletons, ARLDeployPlan.SAFE_PROXY_V150_CODEHASH))
        {
            revert ArbiterNotASafe(arbiter);
        }
        uint256 threshold = ISafe(arbiter).getThreshold();
        if (threshold < ARBITER_THRESHOLD) revert ArbiterThresholdTooLow(threshold);
    }
}
