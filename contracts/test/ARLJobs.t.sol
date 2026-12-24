// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.36;

import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ARLJobs} from "../src/ARLJobs.sol";
import {ARLTestBase} from "./ARLTestBase.sol";

/// Takes 1% of every transfer, like a fee-on-transfer token.
contract JobsFeeToken is ERC20 {
    constructor() ERC20("Fee", "FEE") {
        _mint(msg.sender, 1_000_000 ether);
    }

    function _update(address from, address to, uint256 value) internal override {
        if (from == address(0) || to == address(0)) return super._update(from, to, value);
        uint256 fee = value / 100;
        super._update(from, address(0xdead), fee);
        super._update(from, to, value - fee);
    }
}

/// Refuses transfers to denied addresses, like USDC's deny list.
contract DenyListToken is ERC20 {
    mapping(address => bool) public denied;

    constructor() ERC20("Deny", "DNY") {
        _mint(msg.sender, 1_000_000 ether);
    }

    function deny(address account) external {
        denied[account] = true;
    }

    function _update(address from, address to, uint256 value) internal override {
        require(!denied[to], "denied");
        super._update(from, to, value);
    }
}

/// A hostile evaluator: it names an ordinary wallet as its identity registry and hides the
/// rest. The escrow must not take the system addresses from it.
contract MockEvaluator {
    address public identity;
    address public reputation;
    address public stakeToken;

    constructor(address identity_, address reputation_, address stakeToken_) {
        identity = identity_;
        reputation = reputation_;
        stakeToken = stakeToken_;
    }
}

contract ARLJobsTest is ARLTestBase {
    ARLJobs internal jobs;

    address internal client = makeAddr("client");
    address internal provider = makeAddr("provider");
    address internal evaluator = makeAddr("evaluator");
    address internal stranger = makeAddr("stranger");

    uint256 internal constant BUDGET = 250 ether;
    bytes32 internal constant WORK = keccak256("result");
    bytes32 internal constant REASON = keccak256("checked");

    function setUp() public override {
        super.setUp();
        jobs = new ARLJobs(IERC20(address(token)), address(0), address(0), address(0));
        vm.prank(launchSafe);
        token.transfer(client, 10_000 ether);
        vm.prank(client);
        token.approve(address(jobs), type(uint256).max);
    }

    // ---------------------------------------------------------------- helpers

    function _create(address p) internal returns (uint256 id) {
        vm.prank(client);
        id = jobs.createJob(
            p, evaluator, block.timestamp + 1 days, "Summarise 10 documents", address(0)
        );
    }

    function _funded() internal returns (uint256 id) {
        id = _create(provider);
        vm.prank(provider);
        jobs.setBudget(id, BUDGET, "");
        vm.prank(client);
        jobs.fund(id, BUDGET, "");
    }

    function _submitted() internal returns (uint256 id) {
        id = _funded();
        vm.prank(provider);
        jobs.submit(id, WORK, "");
    }

    function _status(uint256 id) internal view returns (ARLJobs.JobStatus) {
        return jobs.getJob(id).status;
    }

    // ---------------------------------------------------------------- creation

    function test_constructorRejectsZeroToken() public {
        vm.expectRevert(ARLJobs.ZeroAddress.selector);
        new ARLJobs(IERC20(address(0)), address(0), address(0), address(0));
    }

    function test_createJob() public {
        vm.expectEmit(address(jobs));
        emit ARLJobs.JobCreated(
            1, client, provider, evaluator, block.timestamp + 1 days, address(0)
        );
        uint256 id = _create(provider);
        assertEq(id, 1);
        ARLJobs.Job memory job = jobs.getJob(id);
        assertEq(job.id, 1);
        assertEq(job.client, client);
        assertEq(job.provider, provider);
        assertEq(job.evaluator, evaluator);
        assertEq(job.description, "Summarise 10 documents");
        assertEq(job.budget, 0);
        assertEq(uint256(job.status), uint256(ARLJobs.JobStatus.Open));
        assertEq(job.hook, address(0));
        assertEq(jobs.jobCounter(), 1);
    }

    function test_createJobChecks() public {
        vm.startPrank(client);
        vm.expectRevert(ARLJobs.ZeroAddress.selector);
        jobs.createJob(provider, address(0), block.timestamp + 1 days, "", address(0));
        vm.expectRevert(ARLJobs.ExpiryTooShort.selector);
        jobs.createJob(provider, evaluator, block.timestamp + 5 minutes - 1, "", address(0));
        // Audit F-3: a far-future deadline would put the permissionless refund out of reach.
        vm.expectRevert(ARLJobs.ExpiryTooLong.selector);
        jobs.createJob(provider, evaluator, block.timestamp + 365 days + 1, "", address(0));
        vm.expectRevert(ARLJobs.ExpiryTooLong.selector);
        jobs.createJob(provider, evaluator, type(uint256).max, "", address(0));
        vm.expectRevert(ARLJobs.HooksUnsupported.selector);
        jobs.createJob(provider, evaluator, block.timestamp + 1 days, "", address(1));
        vm.expectRevert(ARLJobs.DescriptionTooLong.selector);
        jobs.createJob(
            provider, evaluator, block.timestamp + 1 days, string(new bytes(1025)), address(0)
        );
        // The limits themselves are accepted.
        jobs.createJob(
            provider, evaluator, block.timestamp + 5 minutes, string(new bytes(1024)), address(0)
        );
        jobs.createJob(provider, evaluator, block.timestamp + 365 days, "", address(0));
        vm.stopPrank();
    }

    function test_unknownJob() public {
        vm.expectRevert(ARLJobs.InvalidJob.selector);
        jobs.submit(7, WORK, "");
        vm.expectRevert(ARLJobs.InvalidJob.selector);
        jobs.claimRefund(0);
    }

    // ---------------------------------------------------------------- provider and budget

    function test_setProviderLater() public {
        uint256 id = _create(address(0));
        vm.prank(stranger);
        vm.expectRevert(ARLJobs.Unauthorized.selector);
        jobs.setProvider(id, provider, "");
        vm.prank(client);
        vm.expectRevert(ARLJobs.ZeroAddress.selector);
        jobs.setProvider(id, address(0), "");

        vm.prank(client);
        vm.expectEmit(address(jobs));
        emit ARLJobs.ProviderSet(id, provider);
        jobs.setProvider(id, provider, "");
        assertEq(jobs.getJob(id).provider, provider);

        vm.prank(client);
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.setProvider(id, stranger, "");
    }

    function test_fundNeedsProvider() public {
        uint256 id = _create(address(0));
        vm.startPrank(client);
        jobs.setBudget(id, BUDGET, "");
        vm.expectRevert(ARLJobs.ProviderNotSet.selector);
        jobs.fund(id, BUDGET, "");
        vm.stopPrank();
    }

    function test_setBudgetByClientOrProviderOnly() public {
        uint256 id = _create(provider);
        vm.prank(client);
        jobs.setBudget(id, 1 ether, "");
        vm.prank(provider);
        jobs.setBudget(id, 2 ether, "");
        assertEq(jobs.getJob(id).budget, 2 ether);
        vm.prank(evaluator);
        vm.expectRevert(ARLJobs.Unauthorized.selector);
        jobs.setBudget(id, 3 ether, "");
    }

    // ---------------------------------------------------------------- funding

    function test_fund() public {
        uint256 id = _create(provider);
        vm.prank(provider);
        jobs.setBudget(id, BUDGET, "");
        uint256 before = token.balanceOf(client);
        vm.prank(client);
        vm.expectEmit(address(jobs));
        emit ARLJobs.JobFunded(id, client, BUDGET);
        jobs.fund(id, BUDGET, "");
        assertEq(token.balanceOf(client), before - BUDGET);
        assertEq(token.balanceOf(address(jobs)), BUDGET);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Funded));
        // Nothing about the price can change once funded.
        vm.prank(provider);
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.setBudget(id, 1, "");
    }

    function test_fundChecks() public {
        uint256 id = _create(provider);
        vm.prank(client);
        vm.expectRevert(ARLJobs.ZeroBudget.selector);
        jobs.fund(id, 0, "");

        vm.prank(provider);
        jobs.setBudget(id, BUDGET, "");
        vm.prank(provider);
        vm.expectRevert(ARLJobs.Unauthorized.selector);
        jobs.fund(id, BUDGET, "");

        vm.warp(block.timestamp + 1 days);
        vm.prank(client);
        vm.expectRevert(ARLJobs.JobExpiredAlready.selector);
        jobs.fund(id, BUDGET, "");
    }

    /// The provider raises the price after the client has decided to fund: the client's
    /// transaction fails instead of paying the new price.
    function test_fundRefusesAChangedBudget() public {
        uint256 id = _create(provider);
        vm.prank(provider);
        jobs.setBudget(id, BUDGET, "");
        vm.prank(provider);
        jobs.setBudget(id, BUDGET * 10, "");
        vm.prank(client);
        vm.expectRevert(ARLJobs.BudgetMismatch.selector);
        jobs.fund(id, BUDGET, "");
    }

    // ---------------------------------------------------------------- submit, complete

    function test_submitAndComplete() public {
        uint256 id = _funded();
        vm.prank(provider);
        vm.expectEmit(address(jobs));
        emit ARLJobs.JobSubmitted(id, provider, WORK);
        jobs.submit(id, WORK, "");
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Submitted));

        vm.prank(evaluator);
        vm.expectEmit(address(jobs));
        emit ARLJobs.JobCompleted(id, evaluator, REASON);
        vm.expectEmit(address(jobs));
        emit ARLJobs.PaymentReleased(id, provider, BUDGET);
        jobs.complete(id, REASON, "");
        assertEq(token.balanceOf(provider), BUDGET);
        assertEq(token.balanceOf(address(jobs)), 0);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Completed));
    }

    function test_submitChecks() public {
        uint256 open = _create(provider);
        vm.prank(provider);
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.submit(open, WORK, "");

        uint256 id = _funded();
        vm.prank(client);
        vm.expectRevert(ARLJobs.Unauthorized.selector);
        jobs.submit(id, WORK, "");

        vm.warp(block.timestamp + 1 days);
        vm.prank(provider);
        vm.expectRevert(ARLJobs.JobExpiredAlready.selector);
        jobs.submit(id, WORK, "");
    }

    function test_onlyTheEvaluatorCompletes() public {
        uint256 id = _submitted();
        address[3] memory others = [client, provider, stranger];
        for (uint256 i; i < others.length; ++i) {
            vm.prank(others[i]);
            vm.expectRevert(ARLJobs.Unauthorized.selector);
            jobs.complete(id, REASON, "");
        }
        uint256 funded = _funded();
        vm.prank(evaluator);
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.complete(funded, REASON, "");
    }

    function test_evaluatorCanBeTheClient() public {
        vm.prank(client);
        uint256 id = jobs.createJob(provider, client, block.timestamp + 1 days, "", address(0));
        vm.prank(provider);
        jobs.setBudget(id, BUDGET, "");
        vm.prank(client);
        jobs.fund(id, BUDGET, "");
        vm.prank(provider);
        jobs.submit(id, WORK, "");
        vm.prank(client);
        jobs.complete(id, bytes32(0), "");
        assertEq(token.balanceOf(provider), BUDGET);
    }

    /// Audit F-3: with the longest deadline allowed, a funded job whose evaluator never acts is
    /// still refundable by anyone, at most a year after creation.
    function test_longestJobIsStillRefundable() public {
        uint256 expiredAt = block.timestamp + jobs.MAX_DURATION();
        vm.prank(client);
        uint256 id = jobs.createJob(provider, evaluator, expiredAt, "", address(0));
        vm.prank(provider);
        jobs.setBudget(id, BUDGET, "");
        vm.prank(client);
        jobs.fund(id, BUDGET, "");
        uint256 before = token.balanceOf(client);

        vm.warp(block.timestamp + 365 days);
        vm.prank(stranger);
        jobs.claimRefund(id);
        assertEq(token.balanceOf(client), before + BUDGET);
        assertEq(token.balanceOf(address(jobs)), 0);
    }

    function testFuzz_expiryWithinBounds(uint256 expiredAt) public {
        uint256 lo = block.timestamp + jobs.MIN_DURATION();
        uint256 hi = block.timestamp + jobs.MAX_DURATION();
        vm.prank(client);
        if (expiredAt < lo) {
            vm.expectRevert(ARLJobs.ExpiryTooShort.selector);
        } else if (expiredAt > hi) {
            vm.expectRevert(ARLJobs.ExpiryTooLong.selector);
        }
        jobs.createJob(provider, evaluator, expiredAt, "", address(0));
    }

    // ---------------------------------------------------------------- settlement at the deadline (F-2)

    /// Audit F-2: from expiredAt, complete() and claimRefund() were both valid on a Submitted job,
    /// so a stranger could refund delivered work first. Now only claimRefund settles it.
    function test_completeRevertsAtExpiry() public {
        uint256 id = _submitted();
        vm.warp(jobs.getJob(id).expiredAt);
        vm.prank(evaluator);
        vm.expectRevert(ARLJobs.JobExpiredAlready.selector);
        jobs.complete(id, REASON, "");

        vm.prank(stranger);
        jobs.claimRefund(id);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Expired));
        assertEq(token.balanceOf(provider), 0);
        assertEq(token.balanceOf(address(jobs)), 0);
    }

    function test_completeOneSecondBeforeExpiryWinsAndBlocksRefund() public {
        uint256 id = _submitted();
        vm.warp(jobs.getJob(id).expiredAt - 1);
        vm.prank(stranger);
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.claimRefund(id);

        vm.prank(evaluator);
        jobs.complete(id, REASON, "");
        assertEq(token.balanceOf(provider), BUDGET);

        vm.warp(block.timestamp + 1);
        vm.prank(stranger);
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.claimRefund(id);
        assertEq(token.balanceOf(provider), BUDGET);
    }

    /// At any instant, exactly one of complete() and claimRefund() can settle a Submitted job.
    function testFuzz_onlyOneSettlementIsValidAtAnyTime(uint32 offset) public {
        uint256 id = _submitted();
        uint256 deadline = jobs.getJob(id).expiredAt;
        vm.warp(bound(uint256(offset), block.timestamp, deadline + 365 days));

        uint256 snap = vm.snapshotState();
        vm.prank(evaluator);
        (bool completed,) =
            address(jobs).call(abi.encodeCall(ARLJobs.complete, (id, REASON, bytes(""))));
        vm.revertToState(snap);
        vm.prank(stranger);
        (bool refunded,) = address(jobs).call(abi.encodeCall(ARLJobs.claimRefund, (id)));

        assertTrue(completed != refunded);
        assertEq(completed, block.timestamp < deadline);
    }

    // ---------------------------------------------------------------- reject

    function test_clientRejectsWhileOpen() public {
        uint256 id = _create(provider);
        vm.prank(evaluator);
        vm.expectRevert(ARLJobs.Unauthorized.selector);
        jobs.reject(id, REASON, "");
        vm.prank(client);
        vm.expectEmit(address(jobs));
        emit ARLJobs.JobRejected(id, client, REASON);
        jobs.reject(id, REASON, "");
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Rejected));
    }

    function test_evaluatorRejectsFundedOrSubmitted() public {
        uint256 before = token.balanceOf(client);
        uint256 funded = _funded();
        uint256 submitted = _submitted();
        assertEq(token.balanceOf(client), before - 2 * BUDGET);

        // Once funded, the client cannot take the money back alone.
        vm.prank(client);
        vm.expectRevert(ARLJobs.Unauthorized.selector);
        jobs.reject(funded, REASON, "");

        vm.prank(evaluator);
        vm.expectEmit(address(jobs));
        emit ARLJobs.Refunded(funded, client, BUDGET);
        jobs.reject(funded, REASON, "");
        vm.prank(evaluator);
        jobs.reject(submitted, REASON, "");
        assertEq(token.balanceOf(client), before);
        assertEq(token.balanceOf(address(jobs)), 0);
    }

    function test_terminalStatesAreFinal() public {
        uint256 id = _submitted();
        vm.prank(evaluator);
        jobs.complete(id, REASON, "");
        vm.prank(evaluator);
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.reject(id, REASON, "");
        vm.prank(evaluator);
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.complete(id, REASON, "");
        vm.warp(block.timestamp + 2 days);
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.claimRefund(id);
    }

    // ---------------------------------------------------------------- expiry

    function test_claimRefundAfterExpiry() public {
        uint256 funded = _funded();
        uint256 submitted = _submitted();
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.claimRefund(funded);

        vm.warp(block.timestamp + 1 days);
        uint256 before = token.balanceOf(client);
        vm.prank(stranger);
        vm.expectEmit(address(jobs));
        emit ARLJobs.JobExpired(funded);
        jobs.claimRefund(funded);
        vm.prank(stranger);
        jobs.claimRefund(submitted);
        assertEq(token.balanceOf(client), before + 2 * BUDGET);
        assertEq(uint256(_status(submitted)), uint256(ARLJobs.JobStatus.Expired));
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.claimRefund(funded);
    }

    /// The deadline closes a funded job for the evaluator too: from `expiredAt` on, neither
    /// `complete` nor `reject` works, so after the deadline the escrow can only go back to the
    /// client and no transaction ordering can change that.
    function test_RevertWhen_EvaluatorActsAtOrAfterExpiry() public {
        uint256 funded = _funded();
        uint256 submitted = _submitted();
        uint256 expiredAt = jobs.getJob(submitted).expiredAt;

        for (uint256 t = expiredAt; t <= expiredAt + 1; ++t) {
            vm.warp(t);
            vm.startPrank(evaluator);
            vm.expectRevert(ARLJobs.JobExpiredAlready.selector);
            jobs.complete(submitted, bytes32("late"), "");
            vm.expectRevert(ARLJobs.JobExpiredAlready.selector);
            jobs.reject(submitted, bytes32("late"), "");
            vm.expectRevert(ARLJobs.JobExpiredAlready.selector);
            jobs.reject(funded, bytes32("late"), "");
            vm.stopPrank();
        }

        uint256 providerBefore = token.balanceOf(provider);
        uint256 clientBefore = token.balanceOf(client);
        vm.prank(stranger);
        jobs.claimRefund(submitted);
        vm.prank(stranger);
        jobs.claimRefund(funded);
        assertEq(token.balanceOf(client), clientBefore + 2 * BUDGET);
        assertEq(token.balanceOf(provider), providerBefore);
        assertEq(uint256(_status(submitted)), uint256(ARLJobs.JobStatus.Expired));

        // a refunded job stays refunded
        vm.prank(evaluator);
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.complete(submitted, bytes32("late"), "");
    }

    /// One second before the deadline the evaluator still decides.
    function test_evaluatorActsUntilTheSecondBeforeExpiry() public {
        uint256 approved = _submitted();
        uint256 rejected = _submitted();
        vm.warp(jobs.getJob(approved).expiredAt - 1);
        vm.startPrank(evaluator);
        jobs.complete(approved, bytes32("ok"), "");
        jobs.reject(rejected, bytes32("no"), "");
        vm.stopPrank();
        assertEq(token.balanceOf(provider), BUDGET);
        assertEq(uint256(_status(approved)), uint256(ARLJobs.JobStatus.Completed));
        assertEq(uint256(_status(rejected)), uint256(ARLJobs.JobStatus.Rejected));
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.claimRefund(approved);
    }

    /// The client can still cancel an Open job after its deadline: nothing is escrowed yet.
    function test_clientRejectsOpenJobAfterExpiry() public {
        uint256 id = _create(provider);
        vm.warp(block.timestamp + 2 days);
        vm.prank(client);
        jobs.reject(id, bytes32(0), "");
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Rejected));
    }

    function test_openJobCannotBeRefunded() public {
        uint256 id = _create(provider);
        vm.warp(block.timestamp + 2 days);
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.claimRefund(id);
    }

    // ---------------------------------------------------------------- fuzz

    function testFuzz_escrowGoesToExactlyOneSide(uint96 budget, uint8 outcome) public {
        budget = uint96(bound(budget, 1, 10_000 ether));
        uint256 id = _create(provider);
        vm.prank(provider);
        jobs.setBudget(id, budget, "");
        vm.prank(client);
        jobs.fund(id, budget, "");
        uint256 clientBefore = token.balanceOf(client);

        outcome %= 3;
        if (outcome == 0) {
            vm.prank(provider);
            jobs.submit(id, WORK, "");
            vm.prank(evaluator);
            jobs.complete(id, REASON, "");
            assertEq(token.balanceOf(provider), budget);
            assertEq(token.balanceOf(client), clientBefore);
        } else if (outcome == 1) {
            vm.prank(evaluator);
            jobs.reject(id, REASON, "");
            assertEq(token.balanceOf(provider), 0);
            assertEq(token.balanceOf(client), clientBefore + budget);
        } else {
            vm.warp(block.timestamp + 1 days);
            jobs.claimRefund(id);
            assertEq(token.balanceOf(provider), 0);
            assertEq(token.balanceOf(client), clientBefore + budget);
        }
        assertEq(token.balanceOf(address(jobs)), 0);
    }

    // ---------------------------------------------------------------- v3: received amount, refund to

    function test_fundRefusesAFeeOnTransferToken() public {
        JobsFeeToken fee = new JobsFeeToken();
        ARLJobs feeJobs = new ARLJobs(IERC20(address(fee)), address(0), address(0), address(0));
        fee.approve(address(feeJobs), type(uint256).max);
        uint256 id =
            feeJobs.createJob(provider, evaluator, block.timestamp + 1 days, "job", address(0));
        feeJobs.setBudget(id, BUDGET, "");
        vm.expectRevert(ARLJobs.AmountReceivedMismatch.selector);
        feeJobs.fund(id, BUDGET, "");
    }

    function test_deniedClientTakesTheRefundToAnotherAddress() public {
        DenyListToken deny = new DenyListToken();
        ARLJobs denyJobs = new ARLJobs(IERC20(address(deny)), address(0), address(0), address(0));
        deny.transfer(client, BUDGET);
        vm.startPrank(client);
        deny.approve(address(denyJobs), BUDGET);
        uint256 id =
            denyJobs.createJob(provider, evaluator, block.timestamp + 1 days, "job", address(0));
        denyJobs.setBudget(id, BUDGET, "");
        denyJobs.fund(id, BUDGET, "");
        vm.stopPrank();
        deny.deny(client);

        // Nobody can refund to the client after the deadline, but the client takes the escrow to
        // another address.
        vm.warp(block.timestamp + 1 days);

        address fresh = makeAddr("fresh");
        vm.expectEmit(address(denyJobs));
        emit ARLJobs.Refunded(id, fresh, BUDGET);
        vm.prank(client);
        denyJobs.claimRefundTo(id, fresh);
        assertEq(deny.balanceOf(fresh), BUDGET);
        assertEq(deny.balanceOf(address(denyJobs)), 0);
        assertEq(uint256(denyJobs.getJob(id).status), uint256(ARLJobs.JobStatus.Expired));
    }

    /// Review of 2026-12-13: claimRefund for a refused client expires the job and leaves the
    /// refund owed, so a keeper's or the evaluator's call never reverts.
    function test_claimRefundForADeniedClientDefersTheRefund() public {
        DenyListToken deny = new DenyListToken();
        ARLJobs denyJobs = new ARLJobs(IERC20(address(deny)), address(0), address(0), address(0));
        deny.transfer(client, BUDGET);
        vm.startPrank(client);
        deny.approve(address(denyJobs), BUDGET);
        uint256 id =
            denyJobs.createJob(provider, evaluator, block.timestamp + 1 days, "job", address(0));
        denyJobs.setBudget(id, BUDGET, "");
        denyJobs.fund(id, BUDGET, "");
        vm.stopPrank();
        deny.deny(client);
        vm.warp(block.timestamp + 1 days);

        vm.expectEmit(address(denyJobs));
        emit ARLJobs.RefundDeferred(id, client, BUDGET);
        vm.prank(makeAddr("keeper"));
        denyJobs.claimRefund(id);
        assertEq(uint256(denyJobs.getJob(id).status), uint256(ARLJobs.JobStatus.Expired));
        assertEq(denyJobs.refundOwedOf(id), BUDGET);

        // Only the client takes it, once, to another address.
        address fresh = makeAddr("fresh");
        vm.prank(provider);
        vm.expectRevert(ARLJobs.Unauthorized.selector);
        denyJobs.claimRefundTo(id, fresh);
        vm.prank(client);
        denyJobs.claimRefundTo(id, fresh);
        assertEq(deny.balanceOf(fresh), BUDGET);
        assertEq(denyJobs.refundOwedOf(id), 0);
        vm.prank(client);
        vm.expectRevert(ARLJobs.NothingToClaim.selector);
        denyJobs.claimRefundTo(id, fresh);
    }

    /// Security report 2026-12-18: the evaluator's reject for a refused client used to revert,
    /// so the job could not be rejected before its deadline. It is rejected now and the refund
    /// waits for the client's claimRefundTo.
    function test_rejectForADeniedClientDefersTheRefund() public {
        DenyListToken deny = new DenyListToken();
        ARLJobs denyJobs = new ARLJobs(IERC20(address(deny)), address(0), address(0), address(0));
        deny.transfer(client, BUDGET);
        vm.startPrank(client);
        deny.approve(address(denyJobs), BUDGET);
        uint256 id =
            denyJobs.createJob(provider, evaluator, block.timestamp + 1 days, "job", address(0));
        denyJobs.setBudget(id, BUDGET, "");
        denyJobs.fund(id, BUDGET, "");
        vm.stopPrank();
        deny.deny(client);

        vm.expectEmit(address(denyJobs));
        emit ARLJobs.RefundDeferred(id, client, BUDGET);
        vm.prank(evaluator);
        denyJobs.reject(id, bytes32(0), "");
        assertEq(uint256(denyJobs.getJob(id).status), uint256(ARLJobs.JobStatus.Rejected));
        assertEq(denyJobs.refundOwedOf(id), BUDGET);

        address fresh = makeAddr("fresh");
        vm.prank(client);
        denyJobs.claimRefundTo(id, fresh);
        assertEq(deny.balanceOf(fresh), BUDGET);
        assertEq(deny.balanceOf(address(denyJobs)), 0);
        vm.prank(client);
        vm.expectRevert(ARLJobs.NothingToClaim.selector);
        denyJobs.claimRefundTo(id, fresh);
    }

    function test_deniedProviderTakesThePaymentToAnotherAddress() public {
        DenyListToken deny = new DenyListToken();
        ARLJobs denyJobs = new ARLJobs(IERC20(address(deny)), address(0), address(0), address(0));
        deny.transfer(client, BUDGET);
        vm.startPrank(client);
        deny.approve(address(denyJobs), BUDGET);
        uint256 id =
            denyJobs.createJob(provider, evaluator, block.timestamp + 1 days, "job", address(0));
        denyJobs.setBudget(id, BUDGET, "");
        denyJobs.fund(id, BUDGET, "");
        vm.stopPrank();
        vm.prank(provider);
        denyJobs.submit(id, WORK, "");
        deny.deny(provider);

        // The evaluator completes anyway; the payment waits in the escrow.
        vm.expectEmit(address(denyJobs));
        emit ARLJobs.PaymentDeferred(id, provider, BUDGET);
        vm.prank(evaluator);
        denyJobs.complete(id, REASON, "");
        assertEq(uint256(denyJobs.getJob(id).status), uint256(ARLJobs.JobStatus.Completed));
        assertEq(denyJobs.unpaidOf(id), BUDGET);

        address fresh = makeAddr("fresh");
        vm.prank(stranger);
        vm.expectRevert(ARLJobs.Unauthorized.selector);
        denyJobs.claimPaymentTo(id, fresh);
        vm.prank(provider);
        vm.expectRevert(ARLJobs.ZeroAddress.selector);
        denyJobs.claimPaymentTo(id, address(0));
        vm.prank(provider);
        vm.expectRevert(ARLJobs.ZeroAddress.selector);
        denyJobs.claimPaymentTo(id, address(denyJobs)); // would strand it in the escrow
        vm.prank(provider);
        vm.expectRevert("denied");
        denyJobs.claimPaymentTo(id, provider);

        vm.expectEmit(address(denyJobs));
        emit ARLJobs.PaymentReleased(id, fresh, BUDGET);
        vm.prank(provider);
        denyJobs.claimPaymentTo(id, fresh);
        assertEq(deny.balanceOf(fresh), BUDGET);
        assertEq(deny.balanceOf(address(denyJobs)), 0);
        vm.prank(provider);
        vm.expectRevert(ARLJobs.NothingToClaim.selector);
        denyJobs.claimPaymentTo(id, fresh); // once only
    }

    function test_RevertWhen_ClaimPaymentWithNothingUnpaid() public {
        uint256 id = _submitted();
        vm.prank(evaluator);
        jobs.complete(id, REASON, "");
        assertEq(token.balanceOf(provider), BUDGET);
        vm.prank(provider);
        vm.expectRevert(ARLJobs.NothingToClaim.selector);
        jobs.claimPaymentTo(id, provider);
    }

    function test_claimRefundToRules() public {
        uint256 id = _submitted();
        address fresh = makeAddr("fresh");
        vm.prank(client);
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.claimRefundTo(id, fresh); // before expiry
        vm.warp(block.timestamp + 1 days);
        vm.prank(stranger);
        vm.expectRevert(ARLJobs.Unauthorized.selector);
        jobs.claimRefundTo(id, fresh);
        vm.prank(client);
        vm.expectRevert(ARLJobs.ZeroAddress.selector);
        jobs.claimRefundTo(id, address(0));
        vm.prank(client);
        vm.expectRevert(ARLJobs.ZeroAddress.selector);
        jobs.claimRefundTo(id, address(jobs)); // would strand it in the escrow
        vm.prank(client);
        jobs.claimRefundTo(id, fresh);
        assertEq(token.balanceOf(fresh), BUDGET);
        vm.prank(client);
        vm.expectRevert(ARLJobs.NothingToClaim.selector);
        jobs.claimRefundTo(id, fresh); // once only
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.claimRefund(id);
    }

    // ---------------------------------------------------------------- v11 sweep (2026-12-19)

    /// Security report 2026-12-18: the escrow or its token as evaluator or provider could never
    /// act, and a payment to either would be stranded.
    function test_RevertWhen_PartyIsTheEscrowOrItsToken() public {
        address[2] memory bad = [address(jobs), address(token)];
        for (uint256 i; i < bad.length; ++i) {
            vm.startPrank(client);
            vm.expectRevert(ARLJobs.ZeroAddress.selector);
            jobs.createJob(provider, bad[i], block.timestamp + 1 days, "job", address(0));
            vm.expectRevert(ARLJobs.ZeroAddress.selector);
            jobs.createJob(bad[i], evaluator, block.timestamp + 1 days, "job", address(0));
            uint256 id =
                jobs.createJob(address(0), evaluator, block.timestamp + 1 days, "job", address(0));
            vm.expectRevert(ARLJobs.ZeroAddress.selector);
            jobs.setProvider(id, bad[i], "");
            vm.stopPrank();
        }
    }

    /// Security reports 2026-11-27, 2026-11-30 and 2026-12-18: a claim never goes to the escrow,
    /// the job's evaluator or the payment token.
    function test_RevertWhen_ClaimRecipientWouldStrandTheAmount() public {
        uint256 id = _funded();
        vm.warp(block.timestamp + 1 days);
        address[4] memory bad = [address(0), address(jobs), evaluator, address(token)];
        for (uint256 i; i < bad.length; ++i) {
            vm.prank(client);
            vm.expectRevert(ARLJobs.ZeroAddress.selector);
            jobs.claimRefundTo(id, bad[i]);
            vm.prank(provider);
            vm.expectRevert(ARLJobs.ZeroAddress.selector);
            jobs.claimPaymentTo(id, bad[i]);
        }
        vm.prank(client);
        jobs.claimRefundTo(id, stranger);
        assertEq(token.balanceOf(stranger), BUDGET);
    }

    /// A claim never goes to an address of the system where the amount would be stranded: the
    /// escrow, the evaluator, the payment token, the slash sink, the canonical registries, or
    /// the identity registry, reputation registry and stake token fixed in the constructor.
    /// The job's evaluator names a normal wallet instead and hides the rest; that changes
    /// nothing, and the normal wallet still receives both claims.
    function test_RevertWhen_ClaimRecipientIsASystemAddress() public {
        address identity = makeAddr("identity");
        address reputation = makeAddr("reputation");
        address stakeToken = makeAddr("stakeToken");
        address fresh = makeAddr("fresh");
        jobs = new ARLJobs(IERC20(address(token)), identity, reputation, stakeToken);
        vm.prank(client);
        token.approve(address(jobs), type(uint256).max);
        MockEvaluator mock = new MockEvaluator(fresh, address(0), address(0));
        address sink = 0x000000000000000000000000000000000000dEaD;

        // Refund path: a funded job past its deadline, evaluated by the mock.
        vm.startPrank(client);
        uint256 refundId =
            jobs.createJob(provider, address(mock), block.timestamp + 1 days, "job", address(0));
        vm.stopPrank();
        vm.prank(provider);
        jobs.setBudget(refundId, BUDGET, "");
        vm.prank(client);
        jobs.fund(refundId, BUDGET, "");
        vm.warp(block.timestamp + 1 days);

        // Payment path: the token refuses the provider, so the payment waits in the escrow.
        DenyListToken deny = new DenyListToken();
        ARLJobs denyJobs = new ARLJobs(IERC20(address(deny)), identity, reputation, stakeToken);
        deny.transfer(client, BUDGET);
        vm.startPrank(client);
        deny.approve(address(denyJobs), BUDGET);
        uint256 paymentId = denyJobs.createJob(
            provider, address(mock), block.timestamp + 1 days, "job", address(0)
        );
        denyJobs.setBudget(paymentId, BUDGET, "");
        denyJobs.fund(paymentId, BUDGET, "");
        vm.stopPrank();
        vm.prank(provider);
        denyJobs.submit(paymentId, WORK, "");
        deny.deny(provider);
        vm.prank(address(mock));
        denyJobs.complete(paymentId, REASON, "");
        assertEq(denyJobs.unpaidOf(paymentId), BUDGET);

        address[10] memory bad = [
            address(0),
            address(jobs),
            address(mock),
            address(token),
            sink,
            0x8004A169FB4a3325136EB29fA0ceB6D2e539a432,
            0x8004BAa17C55a88189AE136b182e5fdA19dE9b63,
            identity,
            reputation,
            stakeToken
        ];
        for (uint256 i; i < bad.length; ++i) {
            vm.prank(client);
            vm.expectRevert(ARLJobs.ZeroAddress.selector);
            jobs.claimRefundTo(refundId, bad[i]);
            // The payment escrow is `denyJobs` and its token is `deny`; the rest of the set is
            // the same, so swap those two entries for this path.
            address recipient = bad[i];
            if (recipient == address(jobs)) recipient = address(denyJobs);
            if (recipient == address(token)) recipient = address(deny);
            vm.prank(provider);
            vm.expectRevert(ARLJobs.ZeroAddress.selector);
            denyJobs.claimPaymentTo(paymentId, recipient);
        }

        // Control: a normal wallet receives both claims, even though the evaluator named it.
        vm.prank(client);
        jobs.claimRefundTo(refundId, fresh);
        assertEq(token.balanceOf(fresh), BUDGET);
        vm.prank(provider);
        denyJobs.claimPaymentTo(paymentId, fresh);
        assertEq(deny.balanceOf(fresh), BUDGET);
    }

    /// Whichever system address is picked, neither claim path accepts it.
    function testFuzz_claimRecipientIsNeverASystemAddress(uint256 pick) public {
        address identity = makeAddr("identity");
        address reputation = makeAddr("reputation");
        address stakeToken = makeAddr("stakeToken");
        jobs = new ARLJobs(IERC20(address(token)), identity, reputation, stakeToken);
        vm.prank(client);
        token.approve(address(jobs), type(uint256).max);
        MockEvaluator mock = new MockEvaluator(address(0), address(0), address(0));
        vm.startPrank(client);
        uint256 id =
            jobs.createJob(provider, address(mock), block.timestamp + 1 days, "job", address(0));
        vm.stopPrank();
        vm.prank(provider);
        jobs.setBudget(id, BUDGET, "");
        vm.prank(client);
        jobs.fund(id, BUDGET, "");
        vm.warp(block.timestamp + 1 days);

        address[10] memory bad = [
            address(0),
            address(jobs),
            address(mock),
            address(token),
            0x000000000000000000000000000000000000dEaD,
            0x8004A169FB4a3325136EB29fA0ceB6D2e539a432,
            0x8004BAa17C55a88189AE136b182e5fdA19dE9b63,
            identity,
            reputation,
            stakeToken
        ];
        address recipient = bad[pick % bad.length];
        vm.prank(client);
        vm.expectRevert(ARLJobs.ZeroAddress.selector);
        jobs.claimRefundTo(id, recipient);
        vm.prank(provider);
        vm.expectRevert(ARLJobs.ZeroAddress.selector);
        jobs.claimPaymentTo(id, recipient);
    }

    /// The system addresses are fixed in the constructor, for good: there is no call that
    /// changes them afterwards. A zero stake token means the payment token, as in the
    /// evaluator.
    function test_constructorFixesTheSystemAddresses() public {
        ARLJobs fixed_ = new ARLJobs(
            IERC20(address(token)), makeAddr("identity"), makeAddr("reputation"), address(0)
        );
        assertEq(address(fixed_.paymentToken()), address(token));
        assertEq(fixed_.identityRegistry(), makeAddr("identity"));
        assertEq(fixed_.reputationRegistry(), makeAddr("reputation"));
        assertEq(fixed_.stakeToken(), address(token));
    }

    /// The pair as it is deployed on Base: an escrow paid in ARL with bonds in ARL, and one
    /// paid in a USDC-like token with bonds in ARL, both writing to the canonical registries.
    /// A claim to a normal wallet goes through on both; a claim to the stake token or a
    /// registry does not.
    function test_pairedEscrowsClaimToANormalWallet() public {
        address identity = 0x8004A169FB4a3325136EB29fA0ceB6D2e539a432;
        address reputation = 0x8004BAa17C55a88189AE136b182e5fdA19dE9b63;
        address fresh = makeAddr("fresh");

        ARLJobs arlJobs = new ARLJobs(IERC20(address(token)), identity, reputation, address(0));
        DenyListToken usd = new DenyListToken();
        ARLJobs usdJobs = new ARLJobs(IERC20(address(usd)), identity, reputation, address(token));
        assertEq(arlJobs.stakeToken(), address(token));
        assertEq(usdJobs.stakeToken(), address(token));

        usd.transfer(client, BUDGET);
        vm.startPrank(client);
        token.approve(address(arlJobs), BUDGET);
        uint256 arlId =
            arlJobs.createJob(provider, evaluator, block.timestamp + 1 days, "job", address(0));
        arlJobs.setBudget(arlId, BUDGET, "");
        arlJobs.fund(arlId, BUDGET, "");
        usd.approve(address(usdJobs), BUDGET);
        uint256 usdId =
            usdJobs.createJob(provider, evaluator, block.timestamp + 1 days, "job", address(0));
        usdJobs.setBudget(usdId, BUDGET, "");
        usdJobs.fund(usdId, BUDGET, "");
        vm.stopPrank();
        vm.warp(block.timestamp + 1 days);

        address[3] memory bad = [address(token), identity, reputation];
        for (uint256 i; i < bad.length; ++i) {
            vm.prank(client);
            vm.expectRevert(ARLJobs.ZeroAddress.selector);
            usdJobs.claimRefundTo(usdId, bad[i]);
        }
        vm.prank(client);
        arlJobs.claimRefundTo(arlId, fresh);
        assertEq(token.balanceOf(fresh), BUDGET);
        vm.prank(client);
        usdJobs.claimRefundTo(usdId, fresh);
        assertEq(usd.balanceOf(fresh), BUDGET);
    }

    /// The submitted deliverable is kept, so an evaluator can hold every approval to it.
    function test_submitKeepsTheDeliverable() public {
        uint256 id = _funded();
        assertEq(jobs.deliverableOf(id), bytes32(0));
        vm.prank(provider);
        jobs.submit(id, WORK, "");
        assertEq(jobs.deliverableOf(id), WORK);
    }

    /// Task 3: the provider cannot be the evaluator, at creation, when set later, or at funding.
    function test_RevertWhen_ProviderIsEvaluator() public {
        vm.prank(client);
        vm.expectRevert(ARLJobs.ProviderIsEvaluator.selector);
        jobs.createJob(evaluator, evaluator, block.timestamp + 1 days, "job", address(0));

        uint256 id = _create(address(0));
        vm.prank(client);
        vm.expectRevert(ARLJobs.ProviderIsEvaluator.selector);
        jobs.setProvider(id, evaluator, "");
        assertEq(jobs.getJob(id).provider, address(0));
    }

    function testFuzz_providerIsEvaluatorAlwaysRefused(address who) public {
        vm.assume(who != address(0) && who != address(jobs) && who != address(token));
        vm.prank(client);
        vm.expectRevert(ARLJobs.ProviderIsEvaluator.selector);
        jobs.createJob(who, who, block.timestamp + 1 days, "job", address(0));
    }

    /// Task 3: an empty deliverable is not a submission.
    function test_RevertWhen_SubmitZeroDeliverable() public {
        uint256 id = _funded();
        vm.prank(provider);
        vm.expectRevert(ARLJobs.ZeroDeliverable.selector);
        jobs.submit(id, bytes32(0), "");
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Funded));
        vm.prank(provider);
        jobs.submit(id, WORK, "");
        assertEq(jobs.deliverableOf(id), WORK);
    }
}
