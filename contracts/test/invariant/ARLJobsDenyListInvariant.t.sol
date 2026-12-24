// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.36;

import {Test} from "forge-std/Test.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

import {ARLJobs} from "../../src/ARLJobs.sol";

/// @dev A payment token with a deny list, like USDC: a transfer to or from a denied account
/// reverts with a message, which the escrow treats as a refusal.
contract DenyListToken is ERC20 {
    mapping(address => bool) public denied;

    constructor() ERC20("Deny List USD", "DUSD") {}

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function setDenied(address account, bool value) external {
        denied[account] = value;
    }

    function _update(address from, address to, uint256 value) internal override {
        require(!denied[from] && !denied[to], "Blacklistable: account is blacklisted");
        super._update(from, to, value);
    }
}

/// @dev Random lifecycles on an escrow paid in a deny-list token, with accounts going on and off
/// the deny list at any time, so payments and refunds are deferred and then claimed elsewhere.
contract ARLJobsDenyListHandler is Test {
    ARLJobs internal immutable jobs;
    DenyListToken internal immutable token;
    address[] internal actors;
    address internal immutable sink;

    uint256 public ghostFunded;
    uint256 public ghostOut;

    constructor(ARLJobs jobs_, DenyListToken token_, address[] memory actors_, address sink_) {
        jobs = jobs_;
        token = token_;
        actors = actors_;
        sink = sink_;
    }

    function _actor(uint256 seed) internal view returns (address) {
        return actors[seed % actors.length];
    }

    function _jobId(uint256 seed) internal view returns (uint256) {
        uint256 n = jobs.jobCounter();
        return n == 0 ? 0 : seed % 2 == 0 ? n : 1 + (seed / 2 % n);
    }

    function create(uint256 c, uint256 p, uint256 e, uint256 duration) external {
        duration = bound(duration, 5 minutes, 30 days);
        address client = _actor(c);
        address provider = _actor(p);
        if (provider == client) provider = actors[(p % actors.length + 1) % actors.length];
        address evaluator = _actor(e);
        if (evaluator == provider) {
            evaluator = actors[(e % actors.length + 1) % actors.length];
        }
        vm.prank(client);
        jobs.createJob(provider, evaluator, block.timestamp + duration, "job", address(0));
    }

    function setBudget(uint256 j, uint256 amount) external {
        uint256 id = _jobId(j);
        if (id == 0) return;
        vm.prank(jobs.getJob(id).client);
        try jobs.setBudget(id, bound(amount, 1, 1_000e6), "") {} catch {}
    }

    function fund(uint256 j) external {
        uint256 id = _jobId(j);
        if (id == 0) return;
        ARLJobs.Job memory job = jobs.getJob(id);
        vm.prank(job.client);
        try jobs.fund(id, job.budget, "") {
            ghostFunded += job.budget;
        } catch {}
    }

    function submit(uint256 j) external {
        uint256 id = _jobId(j);
        if (id == 0) return;
        vm.prank(jobs.getJob(id).provider);
        try jobs.submit(id, bytes32(j), "") {} catch {}
    }

    function complete(uint256 j) external {
        uint256 id = _jobId(j);
        if (id == 0) return;
        uint256 before = token.balanceOf(address(jobs));
        vm.prank(jobs.getJob(id).evaluator);
        try jobs.complete(id, bytes32(0), "") {} catch {}
        _track(before);
    }

    function reject(uint256 j) external {
        uint256 id = _jobId(j);
        if (id == 0) return;
        ARLJobs.Job memory job = jobs.getJob(id);
        uint256 before = token.balanceOf(address(jobs));
        vm.prank(job.status == ARLJobs.JobStatus.Open ? job.client : job.evaluator);
        try jobs.reject(id, bytes32(0), "") {} catch {}
        _track(before);
    }

    function claimRefund(uint256 j, uint256 who) external {
        uint256 id = _jobId(j);
        if (id == 0) return;
        uint256 before = token.balanceOf(address(jobs));
        vm.prank(_actor(who));
        try jobs.claimRefund(id) {} catch {}
        _track(before);
    }

    function claimRefundTo(uint256 j) external {
        uint256 id = _jobId(j);
        if (id == 0) return;
        uint256 before = token.balanceOf(address(jobs));
        vm.prank(jobs.getJob(id).client);
        try jobs.claimRefundTo(id, sink) {} catch {}
        _track(before);
    }

    function claimPaymentTo(uint256 j) external {
        uint256 id = _jobId(j);
        if (id == 0) return;
        uint256 before = token.balanceOf(address(jobs));
        vm.prank(jobs.getJob(id).provider);
        try jobs.claimPaymentTo(id, sink) {} catch {}
        _track(before);
    }

    function deny(uint256 who, bool value) external {
        token.setDenied(_actor(who), value);
    }

    function warp(uint256 by) external {
        vm.warp(block.timestamp + bound(by, 1, 12 hours));
    }

    function _track(uint256 before) internal {
        uint256 afterwards = token.balanceOf(address(jobs));
        if (afterwards < before) ghostOut += before - afterwards;
    }
}

/// Escrow accounting when the payment token can refuse an account (USDC's deny list): every
/// token the escrow holds belongs to a live job, to a payment the provider can still claim, or
/// to a refund the client can still claim, and nothing leaves twice.
contract ARLJobsDenyListInvariantTest is Test {
    ARLJobs internal jobs;
    DenyListToken internal token;
    ARLJobsDenyListHandler internal handler;
    address[] internal actors;

    function setUp() public {
        token = new DenyListToken();
        jobs = new ARLJobs(IERC20(address(token)), address(0), address(0), address(0));
        for (uint256 i; i < 4; ++i) {
            address a = makeAddr(string.concat("actor", vm.toString(i)));
            actors.push(a);
            token.mint(a, 1_000_000e6);
            vm.prank(a);
            token.approve(address(jobs), type(uint256).max);
        }
        handler = new ARLJobsDenyListHandler(jobs, token, actors, makeAddr("sink"));
        targetContract(address(handler));
    }

    /// `refundOwedOf` exists from the 2026-12-13 review on; earlier escrows have none.
    function _refundOwed(uint256 id) internal view returns (uint256) {
        (bool ok, bytes memory ret) =
            address(jobs).staticcall(abi.encodeWithSignature("refundOwedOf(uint256)", id));
        return ok && ret.length == 32 ? abi.decode(ret, (uint256)) : 0;
    }

    function invariant_balanceIsLiveEscrowPlusClaims() public view {
        uint256 owed;
        uint256 n = jobs.jobCounter();
        for (uint256 id = 1; id <= n; ++id) {
            ARLJobs.Job memory job = jobs.getJob(id);
            if (job.status == ARLJobs.JobStatus.Funded || job.status == ARLJobs.JobStatus.Submitted)
            {
                owed += job.budget;
            }
            owed += jobs.unpaidOf(id) + _refundOwed(id);
        }
        assertEq(token.balanceOf(address(jobs)), owed);
    }

    function invariant_nothingLeavesTwice() public view {
        assertEq(handler.ghostFunded(), token.balanceOf(address(jobs)) + handler.ghostOut());
    }

    /// A job that ended with nothing owed holds nothing: no settled job keeps a balance. A
    /// rejected job can owe only its refund, to a client the token refused (2026-12-18).
    function invariant_settledJobsHoldNothingButClaims() public view {
        uint256 n = jobs.jobCounter();
        for (uint256 id = 1; id <= n; ++id) {
            ARLJobs.Job memory job = jobs.getJob(id);
            if (job.status == ARLJobs.JobStatus.Rejected || job.status == ARLJobs.JobStatus.Open) {
                assertEq(jobs.unpaidOf(id), 0);
            }
            if (job.status == ARLJobs.JobStatus.Open) assertEq(_refundOwed(id), 0);
            if (job.status == ARLJobs.JobStatus.Rejected) {
                assertLe(_refundOwed(id), job.budget);
            }
        }
    }
}
