// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.36;

import {Test, Vm} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ARLJobs} from "../src/ARLJobs.sol";
import {ARLVerifiedEvaluator} from "../src/ARLVerifiedEvaluator.sol";
import {DeployChainJobs} from "../script/DeployChainJobs.s.sol";
import {ISafe} from "../script/CreateSafes.s.sol";

interface IIdentity {
    function register(string calldata agentURI) external returns (uint256 agentId);
}

/// @title The multichain jobs deployment against the real chains, on forks
/// @notice The chain's USDC, the canonical ERC-8004 registries and the canonical Safe v1.5.0
/// contracts are the real ones; the arbiter Safe, the escrow and the evaluator are created on the
/// fork by `DeployChainJobs`. Nothing is broadcast.
///
/// Run: `FOUNDRY_PROFILE=fork forge test --match-path test-fork/ChainJobsFork.t.sol` with
/// `ARL_CELO_RPC`, `ARL_BSC_RPC`, `ARL_ARBITRUM_RPC`, `ARL_OPTIMISM_RPC`, `ARL_POLYGON_RPC` and
/// `ARL_ETHEREUM_RPC` set (public endpoints: https://forno.celo.org,
/// https://bsc-dataseed.bnbchain.org, https://arb1.arbitrum.io/rpc, https://mainnet.optimism.io,
/// https://polygon-bor-rpc.publicnode.com, https://ethereum-rpc.publicnode.com).
abstract contract ChainJobsForkBase is Test {
    bytes32 internal constant NEW_FEEDBACK = keccak256(
        "NewFeedback(uint256,address,uint64,int128,uint8,string,string,string,string,string,bytes32)"
    );

    DeployChainJobs internal script;
    ARLJobs internal jobs;
    ARLVerifiedEvaluator internal ev;
    IERC20 internal usdc;
    uint256 internal unit;
    address internal client = makeAddr("client");
    address internal provider = makeAddr("provider");
    address internal v1 = makeAddr("v1");
    address internal v2 = makeAddr("v2");
    address internal v3 = makeAddr("v3");

    function rpcEnv() internal pure virtual returns (string memory);
    /// The block to fork at; zero forks at the latest block (for RPCs without archive state).
    function forkBlock() internal pure virtual returns (uint256);
    function expectedUsdc() internal pure virtual returns (address);
    function expectedDecimals() internal pure virtual returns (uint8);

    function setUp() public {
        if (forkBlock() == 0) vm.createSelectFork(vm.envString(rpcEnv()));
        else vm.createSelectFork(vm.envString(rpcEnv()), forkBlock());
        script = new DeployChainJobs();
        (jobs, ev) = script.run();
        usdc = jobs.paymentToken();
        unit = 10 ** uint256(expectedDecimals());

        address[5] memory accounts = [client, provider, v1, v2, v3];
        for (uint256 i; i < accounts.length; ++i) {
            deal(address(usdc), accounts[i], 1_000 * unit);
            vm.startPrank(accounts[i]);
            usdc.approve(address(jobs), type(uint256).max);
            usdc.approve(address(ev), type(uint256).max);
            vm.stopPrank();
        }
        address[3] memory validators = [v1, v2, v3];
        for (uint256 i; i < 3; ++i) {
            vm.prank(validators[i]);
            ev.stake(100 * unit);
        }
    }

    function _job(uint256 agentId, uint256 budget) internal returns (uint256 id) {
        address[] memory committee = new address[](3);
        committee[0] = v1;
        committee[1] = v2;
        committee[2] = v3;
        vm.startPrank(client);
        id = jobs.createJob(provider, address(ev), block.timestamp + 7 days, "fork", address(0));
        ev.configure(
            id,
            ARLVerifiedEvaluator.Config({
                tier: ARLVerifiedEvaluator.Tier.Reexecution,
                threshold: 2,
                voteWindow: 1 days,
                challengeWindow: 1 days,
                bond: uint96(20 * unit),
                providerAgentId: agentId,
                specHash: keccak256("spec"),
                committee: committee
            })
        );
        vm.stopPrank();
        vm.startPrank(provider);
        ev.approveCommittee(id);
        jobs.setBudget(id, budget, "");
        vm.stopPrank();
        vm.prank(client);
        jobs.fund(id, budget, "");
        address[3] memory validators = [v1, v2, v3];
        for (uint256 i; i < 3; ++i) {
            vm.prank(validators[i]);
            ev.accept(id);
        }
        vm.startPrank(provider);
        jobs.submit(id, keccak256("work"), "");
        ev.startVoting(id);
        vm.stopPrank();
    }

    function test_deployedContracts() public view {
        assertEq(address(usdc), expectedUsdc());
        assertEq(address(ev.stakeToken()), expectedUsdc());
        assertEq(ev.arbiter(), script.ARBITER());
        assertEq(ev.minBond(), 20 * unit);
        assertEq(ev.minChallengeWindow(), 24 hours);
        assertEq(address(ev.identity()), script.IDENTITY_REGISTRY());
        assertEq(address(ev.reputation()), script.REPUTATION_REGISTRY());
        // The same arbiter Safe as on Base: same address, owners and threshold.
        address[] memory owners = ISafe(script.ARBITER()).getOwners();
        assertEq(owners.length, 3);
        assertEq(owners[0], script.ARBITER_OWNER_1());
        assertEq(owners[1], script.ARBITER_OWNER_2());
        assertEq(owners[2], script.ARBITER_OWNER_3());
        assertEq(ISafe(script.ARBITER()).getThreshold(), 2);
    }

    /// Approved by 2 of 3 and finalized after the challenge window: the provider is paid in USDC,
    /// the bonds come back, and the real ReputationRegistry records the evaluator's feedback.
    function test_approvedJobPaysInUsdcAndWritesFeedback() public {
        IIdentity identity = IIdentity(script.IDENTITY_REGISTRY());
        vm.prank(provider);
        uint256 agentId = identity.register("data:,{}");
        uint256 id = _job(agentId, 50 * unit);
        vm.prank(v1);
        ev.vote(id, true, keccak256("work"), bytes32(0));
        vm.prank(v2);
        ev.vote(id, true, keccak256("work"), bytes32(0));
        vm.warp(block.timestamp + 1 days);

        uint256 before = usdc.balanceOf(provider);
        vm.recordLogs();
        ev.finalize(id);
        Vm.Log[] memory logs = vm.getRecordedLogs();

        assertEq(usdc.balanceOf(provider), before + 50 * unit);
        assertEq(uint256(jobs.getJob(id).status), uint256(ARLJobs.JobStatus.Completed));
        assertEq(ev.lockedOf(v1), 0);
        assertEq(ev.stakeOf(v1), 100 * unit);
        bool feedback;
        for (uint256 i; i < logs.length; ++i) {
            if (logs[i].emitter == address(ev.reputation()) && logs[i].topics[0] == NEW_FEEDBACK) {
                assertEq(uint256(logs[i].topics[1]), agentId);
                feedback = true;
            }
        }
        assertTrue(feedback);
    }

    /// Two members accept and never vote: after the vote window their USDC bonds go to the burn
    /// address and the client is refunded by the escrow.
    function test_absentValidatorsSlashedAndClientRefunded() public {
        uint256 id = _job(0, 50 * unit);
        vm.prank(v1);
        ev.vote(id, true, keccak256("work"), bytes32(0));
        vm.warp(block.timestamp + 1 days);
        uint256 before = usdc.balanceOf(client);
        address sinkAddr = ev.SLASH_SINK();
        uint256 sink = usdc.balanceOf(sinkAddr);
        ev.closeUndecided(id);
        assertEq(usdc.balanceOf(client), before + 50 * unit);
        assertEq(ev.stakeOf(v2), 80 * unit);
        assertEq(ev.stakeOf(v3), 80 * unit);
        assertEq(ev.stakeOf(v1), 100 * unit);
        assertEq(usdc.balanceOf(sinkAddr), sink + 40 * unit);
        assertEq(uint256(jobs.getJob(id).status), uint256(ARLJobs.JobStatus.Rejected));
    }

    /// A second run on the same chain reuses the arbiter Safe instead of creating it again.
    function test_secondRunReusesArbiter() public {
        (, ARLVerifiedEvaluator again) = script.run();
        assertEq(again.arbiter(), script.ARBITER());
    }
}

contract CeloChainJobsForkTest is ChainJobsForkBase {
    function rpcEnv() internal pure override returns (string memory) {
        return "ARL_CELO_RPC";
    }

    function forkBlock() internal pure override returns (uint256) {
        return 84_697_000;
    }

    function expectedUsdc() internal pure override returns (address) {
        return 0xcebA9300f2b948710d2653dD7B07f33A8B32118C;
    }

    function expectedDecimals() internal pure override returns (uint8) {
        return 6;
    }

    function test_RevertWhen_OtherChain() public {
        vm.chainId(8453);
        vm.expectRevert(abi.encodeWithSelector(DeployChainJobs.ChainNotAllowed.selector, 8453));
        script.run();
    }
}

contract BscChainJobsForkTest is ChainJobsForkBase {
    function rpcEnv() internal pure override returns (string memory) {
        return "ARL_BSC_RPC";
    }

    function forkBlock() internal pure override returns (uint256) {
        // Public BNB Chain endpoints keep recent state only.
        return 0;
    }

    function expectedUsdc() internal pure override returns (address) {
        return 0x8AC76a51cc950d9822D68b83fE1Ad97B32Cd580d;
    }

    function expectedDecimals() internal pure override returns (uint8) {
        return 18;
    }
}

contract ArbitrumChainJobsForkTest is ChainJobsForkBase {
    function rpcEnv() internal pure override returns (string memory) {
        return "ARL_ARBITRUM_RPC";
    }

    function forkBlock() internal pure override returns (uint256) {
        return 0;
    }

    function expectedUsdc() internal pure override returns (address) {
        return 0xaf88d065e77c8cC2239327C5EDb3A432268e5831;
    }

    function expectedDecimals() internal pure override returns (uint8) {
        return 6;
    }
}

contract OptimismChainJobsForkTest is ChainJobsForkBase {
    function rpcEnv() internal pure override returns (string memory) {
        return "ARL_OPTIMISM_RPC";
    }

    function forkBlock() internal pure override returns (uint256) {
        return 0;
    }

    function expectedUsdc() internal pure override returns (address) {
        return 0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85;
    }

    function expectedDecimals() internal pure override returns (uint8) {
        return 6;
    }
}

contract PolygonChainJobsForkTest is ChainJobsForkBase {
    function rpcEnv() internal pure override returns (string memory) {
        return "ARL_POLYGON_RPC";
    }

    function forkBlock() internal pure override returns (uint256) {
        return 0;
    }

    function expectedUsdc() internal pure override returns (address) {
        return 0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359;
    }

    function expectedDecimals() internal pure override returns (uint8) {
        return 6;
    }
}

contract EthereumChainJobsForkTest is ChainJobsForkBase {
    function rpcEnv() internal pure override returns (string memory) {
        return "ARL_ETHEREUM_RPC";
    }

    function forkBlock() internal pure override returns (uint256) {
        return 0;
    }

    function expectedUsdc() internal pure override returns (address) {
        return 0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48;
    }

    function expectedDecimals() internal pure override returns (uint8) {
        return 6;
    }
}
