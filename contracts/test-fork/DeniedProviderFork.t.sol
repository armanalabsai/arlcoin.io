// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.36;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ARLJobs} from "../src/ARLJobs.sol";
import {ARLVerifiedEvaluator} from "../src/ARLVerifiedEvaluator.sol";

interface IUsdc {
    function balanceOf(address) external view returns (uint256);
    function approve(address, uint256) external returns (bool);
    function blacklist(address) external;
}

/// @title A provider on USDC's deny list, against real USDC on a Base Mainnet fork
/// @notice Security report 2026-11-26 (LixtrusX): with the deployed USDC pair, a blacklisted
/// provider made `finalize` revert, so approved work was never paid and the validator bond (and
/// the stake behind it) stayed locked. This test deploys the fixed escrow and an evaluator with
/// the deployed evaluator's own parameters on a fork, blacklists the provider with USDC's real
/// blacklister, and checks that the job settles, the bonds come free and the provider takes the
/// payment to another address. Nothing is broadcast.
///
/// Run: `FOUNDRY_PROFILE=fork forge test --match-contract DeniedProviderFork` with `BASE_RPC`
/// set to a Base Mainnet RPC URL.
contract DeniedProviderForkTest is Test {
    uint256 internal constant FORK_BLOCK = 62_230_000;
    address internal constant USDC = 0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913;
    address internal constant ARL = 0xde91E6f39D50bBd875f831dcc1134A3D7f3aaDb4;
    address internal constant BLACKLISTER = 0x1f2e3A640175d20ac31ed523B6733B977173E277;
    ARLVerifiedEvaluator internal constant DEPLOYED =
        ARLVerifiedEvaluator(0x7A00D45598Da7C13feEA8962fc1110FC4Db4D850);

    ARLJobs internal jobs;
    ARLVerifiedEvaluator internal ev;
    address internal client = makeAddr("client");
    address internal provider = makeAddr("provider");
    address internal validator = makeAddr("validator");

    function setUp() public {
        vm.createSelectFork(vm.envString("BASE_RPC"), FORK_BLOCK);
        jobs = new ARLJobs(
            IERC20(USDC),
            address(DEPLOYED.identity()),
            address(DEPLOYED.reputation()),
            address(DEPLOYED.stakeToken())
        );
        ev = new ARLVerifiedEvaluator(
            jobs,
            DEPLOYED.arbiter(),
            DEPLOYED.minChallengeWindow(),
            DEPLOYED.minBond(),
            DEPLOYED.identity(),
            DEPLOYED.reputation(),
            DEPLOYED.stakeToken(),
            address(0),
            address(0)
        );
        deal(USDC, client, 1_000e6);
        deal(ARL, validator, 1_000 ether);
        vm.prank(client);
        IUsdc(USDC).approve(address(jobs), type(uint256).max);
        vm.startPrank(validator);
        IERC20(ARL).approve(address(ev), type(uint256).max);
        ev.stake(1_000 ether);
        vm.stopPrank();
    }

    function _approvedJob() internal returns (uint256 id) {
        vm.prank(client);
        id = jobs.createJob(provider, address(ev), block.timestamp + 3 days, "work", address(0));
        address[] memory committee = new address[](1);
        committee[0] = validator;
        vm.prank(client);
        ev.configure(
            id,
            ARLVerifiedEvaluator.Config({
                tier: ARLVerifiedEvaluator.Tier.Fallback,
                threshold: 1,
                voteWindow: 1 hours,
                challengeWindow: 1 days,
                bond: 100 ether,
                providerAgentId: 0,
                specHash: bytes32("spec"),
                committee: committee
            })
        );
        vm.startPrank(provider);
        ev.approveCommittee(id);
        jobs.setBudget(id, 500e6, "");
        vm.stopPrank();
        vm.prank(client);
        jobs.fund(id, 500e6, "");
        vm.prank(provider);
        jobs.submit(id, keccak256("deliverable"), "");
        vm.startPrank(validator);
        ev.accept(id);
        ev.vote(id, true, keccak256("deliverable"), bytes32(0));
        vm.stopPrank();
    }

    function test_deniedProviderIsPaidLaterAndBondsComeFree() public {
        uint256 id = _approvedJob();
        vm.prank(BLACKLISTER);
        IUsdc(USDC).blacklist(provider);
        vm.warp(block.timestamp + 2 days);

        ev.finalize(id);
        assertEq(ev.lockedOf(validator), 0);
        assertEq(uint256(jobs.getJob(id).status), uint256(ARLJobs.JobStatus.Completed));
        assertEq(jobs.unpaidOf(id), 500e6);

        address other = makeAddr("providerOther");
        vm.prank(provider);
        jobs.claimPaymentTo(id, other);
        assertEq(IUsdc(USDC).balanceOf(other), 500e6);
        assertEq(IUsdc(USDC).balanceOf(address(jobs)), 0);
    }

    function test_bothDeniedNoLongerLocksTheStake() public {
        uint256 id = _approvedJob();
        vm.startPrank(BLACKLISTER);
        IUsdc(USDC).blacklist(provider);
        IUsdc(USDC).blacklist(client);
        vm.stopPrank();
        vm.warp(block.timestamp + 2 days);

        ev.finalize(id);
        assertEq(ev.lockedOf(validator), 0);
        vm.prank(validator);
        ev.unstake(1_000 ether);
        assertEq(IERC20(ARL).balanceOf(validator), 1_000 ether);
    }

    function test_controlProviderPaid() public {
        uint256 id = _approvedJob();
        vm.warp(block.timestamp + 2 days);
        ev.finalize(id);
        assertEq(IUsdc(USDC).balanceOf(provider), 500e6);
        assertEq(jobs.unpaidOf(id), 0);
    }
}
