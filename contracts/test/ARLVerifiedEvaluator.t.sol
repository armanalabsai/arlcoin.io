// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.36;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";

import {ARLJobs} from "../src/ARLJobs.sol";
import {
    ARLVerifiedEvaluator,
    IERC8004Identity,
    IERC8004Reputation
} from "../src/ARLVerifiedEvaluator.sol";
import {ARLTestBase} from "./ARLTestBase.sol";

/// @dev Stand-in for the ERC-8004 IdentityRegistry: settable owners, or a registry that reverts or
/// returns malformed data.
/// A six-decimal dollar token standing in for USDC.
contract MockUsd is ERC20 {
    constructor() ERC20("USD Coin", "USDC") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }
}

/// A dollar token with a deny list, like USDC: transfers to a denied address revert, with a
/// reason (`loud`) or without one.
contract MockDenyUsd is ERC20 {
    mapping(address => bool) public denied;
    bool public loud = true;

    constructor() ERC20("Deny USD", "DUSD") {}

    function decimals() public pure override returns (uint8) {
        return 6;
    }

    function mint(address to, uint256 amount) external {
        _mint(to, amount);
    }

    function deny(address account, bool on) external {
        denied[account] = on;
    }

    function setLoud(bool on) external {
        loud = on;
    }

    function _update(address from, address to, uint256 value) internal override {
        if (denied[to]) {
            if (loud) revert("Blacklistable: account is blacklisted");
            revert();
        }
        super._update(from, to, value);
    }
}

contract MockIdentity is IERC8004Identity {
    mapping(uint256 => address) public owners;
    uint8 public mode; // 0: normal, 1: revert, 2: short return data

    function setOwner(uint256 id, address owner) external {
        owners[id] = owner;
    }

    function setMode(uint8 m) external {
        mode = m;
    }

    function ownerOf(uint256 id) external view returns (address) {
        if (mode == 1) revert("no agent");
        if (mode == 2) {
            assembly {
                mstore(0, 1)
                return(0, 1)
            }
        }
        return owners[id];
    }

    mapping(uint256 => address) public approved;
    mapping(address => mapping(address => bool)) public operators;

    function approve(address to, uint256 id) external {
        approved[id] = to;
    }

    function setApprovalForAll(address owner, address operator, bool on) external {
        operators[owner][operator] = on;
    }

    function getApproved(uint256 id) external view returns (address) {
        return approved[id];
    }

    function isApprovedForAll(address owner, address operator) external view returns (bool) {
        return operators[owner][operator];
    }
}

/// @dev Stand-in for the ERC-8004 ReputationRegistry: records the last feedback, or reverts, or
/// burns all its gas. `giveFeedback` is decoded by hand from the fallback: its eight parameters
/// are too many for the unoptimized build that `forge coverage` uses.
contract MockReputation {
    uint8 public mode; // 0: record, 1: revert, 2: burn gas
    uint256 public count;
    uint256 public lastAgent;
    int128 public lastValue;
    string public lastTag1;
    string public lastTag2;
    bytes32 public lastHash;
    address public lastSender;

    function setMode(uint8 m) external {
        mode = m;
    }

    fallback() external {
        require(msg.sig == IERC8004Reputation.giveFeedback.selector, "unknown");
        if (mode == 1) revert("refused");
        if (mode == 2) {
            while (true) {}
        }
        (lastAgent, lastValue,, lastTag1, lastTag2) =
            abi.decode(msg.data[4:], (uint256, int128, uint8, string, string));
        lastHash = bytes32(msg.data[4 + 7 * 32:4 + 8 * 32]);
        lastSender = msg.sender;
        ++count;
    }
}

contract ARLVerifiedEvaluatorTest is ARLTestBase {
    ARLJobs internal jobs;
    ARLVerifiedEvaluator internal ev;
    MockIdentity internal identity;
    MockReputation internal reputation;
    IERC8004Reputation internal rep;

    address internal client = makeAddr("client");
    address internal provider = makeAddr("provider");
    address internal arbiter = makeAddr("arbiter");
    address internal challenger = makeAddr("challenger");
    address internal stranger = makeAddr("stranger");
    address internal v1 = makeAddr("v1");
    address internal v2 = makeAddr("v2");
    address internal v3 = makeAddr("v3");

    address internal constant SINK = 0x000000000000000000000000000000000000dEaD;
    uint64 internal constant MIN_WINDOW = 1 hours;
    uint64 internal constant WINDOW = 1 days;
    uint64 internal constant VOTE_WINDOW = 6 hours;
    uint96 internal constant MIN_BOND = 10 ether;
    uint96 internal constant BOND = 50 ether;
    uint256 internal constant STAKE = 1_000 ether;
    uint256 internal constant BUDGET = 250 ether;
    uint256 internal constant AGENT = 42;
    bytes32 internal constant WORK = keccak256("result");
    bytes32 internal constant SPEC = keccak256("spec");
    bytes32 internal constant EVIDENCE = keccak256("evidence");

    function setUp() public override {
        super.setUp();
        identity = new MockIdentity();
        reputation = new MockReputation();
        jobs =
            new ARLJobs(IERC20(address(token)), address(identity), address(reputation), address(0));
        rep = IERC8004Reputation(address(reputation));
        ev = new ARLVerifiedEvaluator(
            jobs,
            arbiter,
            MIN_WINDOW,
            MIN_BOND,
            identity,
            rep,
            IERC20(address(0)),
            address(0),
            address(0)
        );
        identity.setOwner(AGENT, provider);

        address[6] memory funded = [client, challenger, provider, v1, v2, v3];
        for (uint256 i; i < funded.length; ++i) {
            vm.prank(launchSafe);
            token.transfer(funded[i], 10_000 ether);
            vm.startPrank(funded[i]);
            token.approve(address(jobs), type(uint256).max);
            token.approve(address(ev), type(uint256).max);
            vm.stopPrank();
        }
        address[3] memory validators = [v1, v2, v3];
        for (uint256 i; i < validators.length; ++i) {
            vm.prank(validators[i]);
            ev.stake(STAKE);
        }
    }

    // ---------------------------------------------------------------- helpers

    function _committee3() internal view returns (address[] memory c) {
        c = new address[](3);
        c[0] = v1;
        c[1] = v2;
        c[2] = v3;
    }

    function _one() internal view returns (address[] memory c) {
        c = new address[](1);
        c[0] = v1;
    }

    function _cfg(ARLVerifiedEvaluator.Tier tier, address[] memory committee, uint8 threshold)
        internal
        pure
        returns (ARLVerifiedEvaluator.Config memory)
    {
        return ARLVerifiedEvaluator.Config({
            tier: tier,
            threshold: threshold,
            voteWindow: VOTE_WINDOW,
            challengeWindow: WINDOW,
            bond: BOND,
            providerAgentId: AGENT,
            specHash: SPEC,
            committee: committee
        });
    }

    function _reexec() internal view returns (ARLVerifiedEvaluator.Config memory) {
        return _cfg(ARLVerifiedEvaluator.Tier.Reexecution, _committee3(), 2);
    }

    function _create(address evaluator, uint256 duration) internal returns (uint256 id) {
        vm.prank(client);
        id = jobs.createJob(provider, evaluator, block.timestamp + duration, "job", address(0));
    }

    function _configured(ARLVerifiedEvaluator.Config memory cfg) internal returns (uint256 id) {
        id = _create(address(ev), 7 days);
        vm.prank(client);
        ev.configure(id, cfg);
    }

    function _fund(uint256 id, uint256 budget) internal {
        vm.prank(provider);
        jobs.setBudget(id, budget, "");
        vm.prank(client);
        jobs.fund(id, budget, "");
    }

    function _approveCommittee(uint256 id) internal {
        vm.prank(provider);
        ev.approveCommittee(id);
    }

    function _acceptAll(uint256 id) internal {
        address[] memory c = ev.getConfig(id).committee;
        for (uint256 i; i < c.length; ++i) {
            vm.prank(c[i]);
            ev.accept(id);
        }
    }

    function _submit(uint256 id) internal {
        vm.prank(provider);
        jobs.submit(id, WORK, "");
    }

    /// Configured, approved, funded, accepted by all, submitted.
    function _ready(ARLVerifiedEvaluator.Config memory cfg) internal returns (uint256 id) {
        id = _configured(cfg);
        _approveCommittee(id);
        _fund(id, BUDGET);
        _acceptAll(id);
        _submit(id);
    }

    function _submitted() internal returns (uint256) {
        return _ready(_reexec());
    }

    function _vote(uint256 id, address v, bool approve) internal {
        vm.prank(v);
        ev.vote(id, approve, WORK, EVIDENCE);
    }

    function _approved() internal returns (uint256 id) {
        id = _submitted();
        _vote(id, v1, true);
        _vote(id, v2, true);
    }

    function _rejected() internal returns (uint256 id) {
        id = _submitted();
        _vote(id, v1, false);
        _vote(id, v2, false);
    }

    function _phase(uint256 id) internal view returns (ARLVerifiedEvaluator.Phase) {
        return ev.getVerdict(id).phase;
    }

    function _status(uint256 id) internal view returns (ARLJobs.JobStatus) {
        return jobs.getJob(id).status;
    }

    function _lockedTotal() internal view returns (uint256) {
        return ev.lockedOf(v1) + ev.lockedOf(v2) + ev.lockedOf(v3);
    }

    // ---------------------------------------------------------------- constructor

    function test_constructor() public view {
        assertEq(address(ev.jobs()), address(jobs));
        assertEq(address(ev.stakeToken()), address(token));
        assertEq(ev.arbiter(), arbiter);
        assertEq(ev.minChallengeWindow(), MIN_WINDOW);
        assertEq(ev.minBond(), MIN_BOND);
        assertEq(address(ev.identity()), address(identity));
        assertEq(address(ev.reputation()), address(reputation));
        assertEq(ev.SLASH_SINK(), SINK);
        assertEq(ev.otherEscrow(), address(0));
        assertEq(ev.otherEvaluator(), address(0));
        assertEq(ev.otherPaymentToken(), address(0));
        assertEq(ev.MAX_COMMITTEE(), 7);
        assertEq(ev.BOND_BPS(), 1_000);
    }

    /// Stakes and bonds are in the escrow's own token, whatever it is.
    function test_stakeTokenIsTheEscrowToken() public {
        ARLJobs other =
            new ARLJobs(IERC20(address(investorsVesting)), address(0), address(0), address(0));
        ARLVerifiedEvaluator e = new ARLVerifiedEvaluator(
            other,
            arbiter,
            MIN_WINDOW,
            MIN_BOND,
            identity,
            rep,
            IERC20(address(0)),
            address(0),
            address(0)
        );
        assertEq(address(e.stakeToken()), address(investorsVesting));
    }

    function test_RevertWhen_ConstructorInvalid() public {
        vm.expectRevert(ARLVerifiedEvaluator.ZeroAddress.selector);
        new ARLVerifiedEvaluator(
            ARLJobs(address(0)),
            arbiter,
            MIN_WINDOW,
            MIN_BOND,
            identity,
            rep,
            IERC20(address(0)),
            address(0),
            address(0)
        );
        vm.expectRevert(ARLVerifiedEvaluator.ZeroAddress.selector);
        new ARLVerifiedEvaluator(
            jobs,
            address(0),
            MIN_WINDOW,
            MIN_BOND,
            identity,
            rep,
            IERC20(address(0)),
            address(0),
            address(0)
        );
        vm.expectRevert(ARLVerifiedEvaluator.BadWindow.selector);
        new ARLVerifiedEvaluator(
            jobs, arbiter, 0, MIN_BOND, identity, rep, IERC20(address(0)), address(0), address(0)
        );
        vm.expectRevert(ARLVerifiedEvaluator.BadWindow.selector);
        new ARLVerifiedEvaluator(
            jobs,
            arbiter,
            30 days + 1,
            MIN_BOND,
            identity,
            rep,
            IERC20(address(0)),
            address(0),
            address(0)
        );
        vm.expectRevert(ARLVerifiedEvaluator.BondTooLow.selector);
        new ARLVerifiedEvaluator(
            jobs, arbiter, MIN_WINDOW, 0, identity, rep, IERC20(address(0)), address(0), address(0)
        );
    }

    /// Task 3 item 5: the sibling pair is all-or-nothing, and a sibling equal to this pair is
    /// refused. A codeless sibling escrow fails the deployment, because its payment token is
    /// read in the constructor.
    function test_RevertWhen_SiblingPairIsPartialOrItself() public {
        ARLJobs otherJobs = new ARLJobs(IERC20(address(token)), address(0), address(0), address(0));
        vm.expectRevert(ARLVerifiedEvaluator.BadSiblingPair.selector);
        new ARLVerifiedEvaluator(
            jobs,
            arbiter,
            MIN_WINDOW,
            MIN_BOND,
            identity,
            rep,
            IERC20(address(0)),
            address(otherJobs),
            address(0)
        );
        vm.expectRevert(ARLVerifiedEvaluator.BadSiblingPair.selector);
        new ARLVerifiedEvaluator(
            jobs,
            arbiter,
            MIN_WINDOW,
            MIN_BOND,
            identity,
            rep,
            IERC20(address(0)),
            address(0),
            stranger
        );
        vm.expectRevert(ARLVerifiedEvaluator.BadSiblingPair.selector);
        new ARLVerifiedEvaluator(
            jobs,
            arbiter,
            MIN_WINDOW,
            MIN_BOND,
            identity,
            rep,
            IERC20(address(0)),
            address(jobs),
            stranger
        );
        address itself = vm.computeCreateAddress(address(this), vm.getNonce(address(this)));
        vm.expectRevert(ARLVerifiedEvaluator.BadSiblingPair.selector);
        new ARLVerifiedEvaluator(
            jobs,
            arbiter,
            MIN_WINDOW,
            MIN_BOND,
            identity,
            rep,
            IERC20(address(0)),
            address(otherJobs),
            itself
        );
        vm.expectRevert();
        new ARLVerifiedEvaluator(
            jobs,
            arbiter,
            MIN_WINDOW,
            MIN_BOND,
            identity,
            rep,
            IERC20(address(0)),
            makeAddr("codelessEscrow"),
            stranger
        );
    }

    /// Task 3 item 5: two full pairs deployed together, each evaluator naming the other pair.
    /// The first evaluator is given the second evaluator's address, computed from the deployer
    /// nonce, before that evaluator exists. Each evaluator then refuses the other pair's
    /// escrow, evaluator and payment token as a committee seat and as an `unstakeTo` target.
    function test_siblingPairsRefuseEachOthersAddresses() public {
        MockUsd usd = new MockUsd();
        ARLJobs jobsB = new ARLJobs(IERC20(address(usd)), address(0), address(0), address(0));
        address predictedB = vm.computeCreateAddress(address(this), vm.getNonce(address(this)) + 1);
        ARLVerifiedEvaluator evA = new ARLVerifiedEvaluator(
            jobs,
            arbiter,
            MIN_WINDOW,
            MIN_BOND,
            identity,
            rep,
            IERC20(address(0)),
            address(jobsB),
            predictedB
        );
        ARLVerifiedEvaluator evB = new ARLVerifiedEvaluator(
            jobsB,
            arbiter,
            MIN_WINDOW,
            MIN_BOND,
            identity,
            rep,
            IERC20(address(0)),
            address(jobs),
            address(evA)
        );
        assertEq(address(evB), predictedB);
        assertEq(evA.otherEscrow(), address(jobsB));
        assertEq(evA.otherEvaluator(), address(evB));
        assertEq(evA.otherPaymentToken(), address(usd));
        assertEq(evB.otherEscrow(), address(jobs));
        assertEq(evB.otherEvaluator(), address(evA));
        assertEq(evB.otherPaymentToken(), address(token));

        vm.startPrank(v1);
        token.approve(address(evA), STAKE);
        evA.stake(STAKE);
        vm.stopPrank();
        usd.mint(v1, STAKE);
        vm.startPrank(v1);
        usd.approve(address(evB), STAKE);
        evB.stake(STAKE);
        vm.stopPrank();

        _siblingRefused(evA, jobs, [address(jobsB), address(evB), address(usd)]);
        _siblingRefused(evB, jobsB, [address(jobs), address(evA), address(token)]);
        assertEq(evA.stakeOf(v1), STAKE);
        assertEq(evB.stakeOf(v1), STAKE);
    }

    function _siblingRefused(ARLVerifiedEvaluator e, ARLJobs escrow, address[3] memory bad)
        internal
    {
        for (uint256 i; i < bad.length; ++i) {
            address[] memory c = _committee3();
            c[2] = bad[i];
            vm.prank(client);
            uint256 id =
                escrow.createJob(provider, address(e), block.timestamp + 7 days, "job", address(0));
            vm.prank(client);
            vm.expectRevert(ARLVerifiedEvaluator.BadCommittee.selector);
            e.configure(id, _cfg(ARLVerifiedEvaluator.Tier.Reexecution, c, 2));
            vm.prank(v1);
            vm.expectRevert(ARLVerifiedEvaluator.ZeroAddress.selector);
            e.unstakeTo(bad[i], 1);
        }
    }

    /// An address on no system list can still sit on a committee.
    function testFuzz_unlistedAddressCanSit(address seat) public {
        vm.assume(
            seat != address(0) && seat != client && seat != provider && seat != arbiter
                && seat != v1 && seat != v2 && seat != address(ev) && seat != address(jobs)
                && seat != SINK && seat != address(token) && seat != address(identity)
                && seat != address(reputation)
        );
        address[] memory c = _committee3();
        c[2] = seat;
        uint256 id = _create(address(ev), 7 days);
        vm.prank(client);
        ev.configure(id, _cfg(ARLVerifiedEvaluator.Tier.Reexecution, c, 2));
        assertEq(ev.voteOf(id, seat), 1);
    }

    // ---------------------------------------------------------------- stake

    function test_stakeAndUnstake() public {
        assertEq(ev.stakeOf(v1), STAKE);
        vm.expectEmit(address(ev));
        emit ARLVerifiedEvaluator.Unstaked(v1, 100 ether);
        vm.prank(v1);
        ev.unstake(100 ether);
        assertEq(ev.stakeOf(v1), STAKE - 100 ether);
        assertEq(token.balanceOf(v1), 10_000 ether - STAKE + 100 ether);
    }

    function test_RevertWhen_StakeZero() public {
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.ZeroAmount.selector);
        ev.stake(0);
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.ZeroAmount.selector);
        ev.unstake(0);
    }

    function test_RevertWhen_UnstakeLocked() public {
        _submitted();
        assertEq(ev.lockedOf(v1), BOND);
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.InsufficientStake.selector);
        ev.unstake(STAKE - BOND + 1);
        vm.prank(v1);
        ev.unstake(STAKE - BOND);
        assertEq(ev.stakeOf(v1), BOND);
    }

    // ---------------------------------------------------------------- configure

    function test_configure() public {
        uint256 id = _create(address(ev), 7 days);
        ARLVerifiedEvaluator.Config memory cfg = _reexec();
        vm.expectEmit(address(ev));
        emit ARLVerifiedEvaluator.Configured(
            id,
            ARLVerifiedEvaluator.Tier.Reexecution,
            2,
            VOTE_WINDOW,
            WINDOW,
            BOND,
            AGENT,
            SPEC,
            _committee3()
        );
        vm.prank(client);
        ev.configure(id, cfg);

        ARLVerifiedEvaluator.Config memory got = ev.getConfig(id);
        assertEq(got.threshold, 2);
        assertEq(got.voteWindow, VOTE_WINDOW);
        assertEq(got.challengeWindow, WINDOW);
        assertEq(got.bond, BOND);
        assertEq(got.specHash, SPEC);
        assertEq(got.committee.length, 3);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Configured));
        assertEq(ev.voteOf(id, v1), 1);
        assertEq(ev.voteOf(id, stranger), 0);
    }

    function test_configureFallback() public {
        uint256 id = _configured(_cfg(ARLVerifiedEvaluator.Tier.Fallback, _one(), 1));
        assertEq(uint256(ev.getConfig(id).tier), uint256(ARLVerifiedEvaluator.Tier.Fallback));
    }

    function test_RevertWhen_ConfigureNotClient() public {
        uint256 id = _create(address(ev), 7 days);
        ARLVerifiedEvaluator.Config memory cfg = _reexec();
        vm.prank(stranger);
        vm.expectRevert(ARLVerifiedEvaluator.Unauthorized.selector);
        ev.configure(id, cfg);
    }

    function test_RevertWhen_ConfigureOtherEvaluatorOrNotOpen() public {
        ARLVerifiedEvaluator.Config memory cfg = _reexec();
        uint256 other = _create(stranger, 7 days);
        vm.prank(client);
        vm.expectRevert(ARLVerifiedEvaluator.WrongJobStatus.selector);
        ev.configure(other, cfg);

        // Once the job is settled it is too late to configure.
        uint256 id = _create(address(ev), 7 days);
        vm.prank(client);
        jobs.reject(id, bytes32(0), "");
        vm.prank(client);
        vm.expectRevert(ARLVerifiedEvaluator.WrongJobStatus.selector);
        ev.configure(id, cfg);
    }

    /// Security report 2026-12-15: a provider that submits before the client configures cannot
    /// lock the escrow until the deadline; the job is still configured and evaluated.
    function test_configureAfterSubmissionStillEvaluates() public {
        uint256 id = _create(address(ev), 7 days);
        _fund(id, BUDGET);
        _submit(id);
        vm.prank(client);
        ev.configure(id, _reexec());
        _approveCommittee(id);
        _acceptAll(id);
        _vote(id, v1, false);
        _vote(id, v2, false);
        vm.warp(block.timestamp + 3 days);
        ev.finalize(id);
        assertEq(uint256(jobs.getJob(id).status), uint256(ARLJobs.JobStatus.Rejected));
    }

    /// Security report 2026-12-14: the reputation registry refuses feedback from an address
    /// approved for the agent, so a provider that approved the evaluator could keep rejections off
    /// its record. Approving the committee is refused while the evaluator holds either approval.
    function test_RevertWhen_ApproveCommitteeWhileEvaluatorApprovedForAgent() public {
        uint256 id = _configured(_reexec());
        identity.approve(address(ev), AGENT);
        vm.prank(provider);
        vm.expectRevert(ARLVerifiedEvaluator.ConflictOfInterest.selector);
        ev.approveCommittee(id);
        identity.approve(address(0), AGENT);
        identity.setApprovalForAll(provider, address(ev), true);
        vm.prank(provider);
        vm.expectRevert(ARLVerifiedEvaluator.ConflictOfInterest.selector);
        ev.approveCommittee(id);
        identity.setApprovalForAll(provider, address(ev), false);
        _approveCommittee(id);
        assertTrue(ev.getVerdict(id).providerApproved);
    }

    /// Security report 2026-11-27: a job funded before it was configured can still be configured
    /// and evaluated, instead of waiting for its deadline.
    function test_configureAfterFundingStillEvaluates() public {
        uint256 id = _create(address(ev), 7 days);
        _fund(id, BUDGET);
        vm.prank(client);
        ev.configure(id, _reexec());
        _approveCommittee(id);
        _acceptAll(id);
        _submit(id);
        _vote(id, v1, true);
        _vote(id, v2, true);
        vm.warp(block.timestamp + 3 days);
        ev.finalize(id);
        assertEq(uint256(jobs.getJob(id).status), uint256(ARLJobs.JobStatus.Completed));
    }

    function test_RevertWhen_ConfigureTwice() public {
        ARLVerifiedEvaluator.Config memory cfg = _reexec();
        uint256 id = _configured(cfg);
        vm.prank(client);
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.configure(id, cfg);
    }

    function test_RevertWhen_ConfigureBadWindows() public {
        uint256 id = _create(address(ev), 7 days);
        ARLVerifiedEvaluator.Config memory cfg = _reexec();
        vm.startPrank(client);
        cfg.voteWindow = 10 minutes - 1;
        vm.expectRevert(ARLVerifiedEvaluator.BadWindow.selector);
        ev.configure(id, cfg);
        cfg.voteWindow = 7 days + 1;
        vm.expectRevert(ARLVerifiedEvaluator.BadWindow.selector);
        ev.configure(id, cfg);
        cfg.voteWindow = VOTE_WINDOW;
        cfg.challengeWindow = MIN_WINDOW - 1;
        vm.expectRevert(ARLVerifiedEvaluator.BadWindow.selector);
        ev.configure(id, cfg);
        cfg.challengeWindow = 30 days + 1;
        vm.expectRevert(ARLVerifiedEvaluator.BadWindow.selector);
        ev.configure(id, cfg);
        vm.stopPrank();
    }

    /// Per-job windows: a high-value job can take a longer challenge window than the minimum.
    function test_configurePerJobWindows() public {
        uint256 id = _create(address(ev), 10 days);
        ARLVerifiedEvaluator.Config memory cfg = _reexec();
        cfg.challengeWindow = 72 hours;
        cfg.voteWindow = 1 days;
        vm.prank(client);
        ev.configure(id, cfg);
        assertEq(ev.getConfig(id).challengeWindow, 72 hours);
    }

    function test_RevertWhen_ConfigureExpiryTooSoon() public {
        uint256 id = _create(address(ev), VOTE_WINDOW + 2 * WINDOW - 1);
        ARLVerifiedEvaluator.Config memory cfg = _reexec();
        vm.prank(client);
        vm.expectRevert(ARLVerifiedEvaluator.ExpiryTooSoon.selector);
        ev.configure(id, cfg);
    }

    function test_RevertWhen_ConfigureBondTooLow() public {
        uint256 id = _create(address(ev), 7 days);
        ARLVerifiedEvaluator.Config memory cfg = _reexec();
        cfg.bond = MIN_BOND - 1;
        vm.prank(client);
        vm.expectRevert(ARLVerifiedEvaluator.BondTooLow.selector);
        ev.configure(id, cfg);
    }

    function test_RevertWhen_ConfigureBadCommittee() public {
        uint256 id = _create(address(ev), 7 days);
        ARLVerifiedEvaluator.Config memory cfg =
            _cfg(ARLVerifiedEvaluator.Tier.Reexecution, new address[](0), 1);
        vm.startPrank(client);
        vm.expectRevert(ARLVerifiedEvaluator.BadCommittee.selector);
        ev.configure(id, cfg);

        cfg.committee = new address[](8);
        vm.expectRevert(ARLVerifiedEvaluator.BadCommittee.selector);
        ev.configure(id, cfg);

        address[] memory c = _committee3();
        c[2] = v1; // duplicate
        cfg.committee = c;
        cfg.threshold = 2;
        vm.expectRevert(ARLVerifiedEvaluator.BadCommittee.selector);
        ev.configure(id, cfg);

        c[2] = address(0);
        vm.expectRevert(ARLVerifiedEvaluator.BadCommittee.selector);
        ev.configure(id, cfg);

        c[2] = client;
        vm.expectRevert(ARLVerifiedEvaluator.BadCommittee.selector);
        ev.configure(id, cfg);
        vm.stopPrank();
    }

    function test_RevertWhen_ConfigureBadThreshold() public {
        uint256 id = _create(address(ev), 7 days);
        vm.startPrank(client);
        // Fallback: exactly one validator, threshold one.
        vm.expectRevert(ARLVerifiedEvaluator.BadThreshold.selector);
        ev.configure(id, _cfg(ARLVerifiedEvaluator.Tier.Fallback, _committee3(), 1));
        vm.expectRevert(ARLVerifiedEvaluator.BadThreshold.selector);
        ev.configure(id, _cfg(ARLVerifiedEvaluator.Tier.Fallback, _one(), 2));
        // Checked tiers: threshold at least two, a strict majority, at most the committee.
        vm.expectRevert(ARLVerifiedEvaluator.BadThreshold.selector);
        ev.configure(id, _cfg(ARLVerifiedEvaluator.Tier.Reexecution, _one(), 1));
        address[] memory four = new address[](4);
        four[0] = v1;
        four[1] = v2;
        four[2] = v3;
        four[3] = stranger;
        vm.expectRevert(ARLVerifiedEvaluator.BadThreshold.selector);
        ev.configure(id, _cfg(ARLVerifiedEvaluator.Tier.Attested, four, 2));
        vm.expectRevert(ARLVerifiedEvaluator.BadThreshold.selector);
        ev.configure(id, _cfg(ARLVerifiedEvaluator.Tier.Attested, _committee3(), 4));
        vm.stopPrank();
    }

    // ---------------------------------------------------------------- committee approval

    function test_approveCommittee() public {
        uint256 id = _configured(_reexec());
        vm.expectEmit(address(ev));
        emit ARLVerifiedEvaluator.CommitteeApproved(id, provider);
        _approveCommittee(id);
        assertTrue(ev.getVerdict(id).providerApproved);
        vm.prank(provider);
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.approveCommittee(id);
    }

    function test_RevertWhen_ApproveCommitteeNotProvider() public {
        uint256 id = _configured(_reexec());
        vm.prank(client);
        vm.expectRevert(ARLVerifiedEvaluator.Unauthorized.selector);
        ev.approveCommittee(id);
        vm.prank(provider);
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.approveCommittee(99);
    }

    function test_RevertWhen_ProviderOnItsOwnCommittee() public {
        // Named at configure: refused there, so the job never becomes unevaluable.
        address[] memory c = _committee3();
        c[2] = provider;
        uint256 id = _create(address(ev), 7 days);
        vm.prank(client);
        vm.expectRevert(ARLVerifiedEvaluator.BadCommittee.selector);
        ev.configure(id, _cfg(ARLVerifiedEvaluator.Tier.Reexecution, c, 2));

        // Security report 2026-11-19: a job with no provider yet cannot be configured, so a member
        // cannot be named provider afterwards and leave the job unevaluable.
        vm.prank(client);
        uint256 open =
            jobs.createJob(address(0), address(ev), block.timestamp + 7 days, "job", address(0));
        vm.prank(client);
        vm.expectRevert(ARLVerifiedEvaluator.WrongJobStatus.selector);
        ev.configure(open, _reexec());
        // Once the provider is named, a committee that includes it is refused as before.
        vm.prank(client);
        jobs.setProvider(open, v3, "");
        vm.prank(client);
        vm.expectRevert(ARLVerifiedEvaluator.BadCommittee.selector);
        ev.configure(open, _reexec());
    }

    function test_RevertWhen_ArbiterIsAPartyOrOnTheCommittee() public {
        // The arbiter as provider could rule a dispute in its own favour.
        vm.prank(client);
        uint256 id =
            jobs.createJob(arbiter, address(ev), block.timestamp + 7 days, "job", address(0));
        vm.prank(client);
        vm.expectRevert(ARLVerifiedEvaluator.ConflictOfInterest.selector);
        ev.configure(id, _reexec());

        // The arbiter as client.
        vm.prank(arbiter);
        uint256 id2 =
            jobs.createJob(provider, address(ev), block.timestamp + 7 days, "job", address(0));
        vm.prank(arbiter);
        vm.expectRevert(ARLVerifiedEvaluator.ConflictOfInterest.selector);
        ev.configure(id2, _reexec());

        // The arbiter on the committee.
        address[] memory c = _committee3();
        c[1] = arbiter;
        uint256 id3 = _create(address(ev), 7 days);
        vm.prank(client);
        vm.expectRevert(ARLVerifiedEvaluator.BadCommittee.selector);
        ev.configure(id3, _cfg(ARLVerifiedEvaluator.Tier.Reexecution, c, 2));

        // The arbiter named provider after the job was created is refused at configure too.
        vm.prank(client);
        uint256 id4 =
            jobs.createJob(address(0), address(ev), block.timestamp + 7 days, "job", address(0));
        vm.prank(client);
        jobs.setProvider(id4, arbiter, "");
        vm.prank(client);
        vm.expectRevert(ARLVerifiedEvaluator.ConflictOfInterest.selector);
        ev.configure(id4, _reexec());
    }

    // ---------------------------------------------------------------- accept

    function test_acceptLocksTheLargerOfFloorAndTenthOfBudget() public {
        // Budget 250: a tenth is 25 < floor 50, so the bond is the floor.
        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        vm.expectEmit(address(ev));
        emit ARLVerifiedEvaluator.Accepted(id, v1, BOND);
        vm.prank(v1);
        ev.accept(id);
        assertEq(ev.getVerdict(id).bond, BOND);
        assertEq(ev.lockedOf(v1), BOND);
        assertEq(ev.voteOf(id, v1), 2);

        // Budget 2,000: a tenth is 200 > floor.
        uint256 big = _configured(_reexec());
        _approveCommittee(big);
        _fund(big, 2_000 ether);
        vm.prank(v2);
        ev.accept(big);
        assertEq(ev.getVerdict(big).bond, 200 ether);
        vm.prank(v3);
        ev.accept(big);
        assertEq(ev.lockedOf(v3), 200 ether);
    }

    function test_acceptAfterSubmission() public {
        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        _submit(id);
        vm.prank(v1);
        ev.accept(id);
        assertEq(ev.voteOf(id, v1), 2);
    }

    function test_RevertWhen_AcceptWithoutApprovalOrFunding() public {
        uint256 id = _configured(_reexec());
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.NotApprovedByProvider.selector);
        ev.accept(id);
        _approveCommittee(id);
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.WrongJobStatus.selector);
        ev.accept(id);
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.accept(99);
    }

    function test_RevertWhen_AcceptByNonMemberOrTwice() public {
        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        vm.prank(stranger);
        vm.expectRevert(ARLVerifiedEvaluator.Unauthorized.selector);
        ev.accept(id);
        vm.prank(v1);
        ev.accept(id);
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.Unauthorized.selector);
        ev.accept(id);
    }

    function test_RevertWhen_AcceptWithoutFreeStake() public {
        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        vm.prank(v1);
        ev.unstake(STAKE - BOND + 1);
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.InsufficientStake.selector);
        ev.accept(id);
    }

    /// Report 2026-10-31 (F-1): starting the vote, by anyone or by a first vote, used to close
    /// acceptance and could leave the committee short of the threshold for good. Members can now
    /// accept until the vote window ends.
    function test_acceptDuringVoteWindowAfterFirstVote() public {
        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        vm.prank(v1);
        ev.accept(id);
        _submit(id);
        _vote(id, v1, true);
        vm.prank(v2);
        ev.accept(id);
        _vote(id, v2, true);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Approved));
    }

    function test_acceptAfterAStrangerStartsVoting() public {
        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        vm.prank(v1);
        ev.accept(id);
        _submit(id);
        vm.prank(stranger);
        ev.startVoting(id);
        vm.warp(block.timestamp + VOTE_WINDOW - 1);
        vm.prank(v2);
        ev.accept(id);
        _vote(id, v1, true);
        _vote(id, v2, true);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Approved));
        uint256 providerBefore = token.balanceOf(provider);
        vm.warp(block.timestamp + WINDOW);
        ev.finalize(id);
        assertEq(token.balanceOf(provider), providerBefore + BUDGET);
    }

    function test_RevertWhen_AcceptAfterVoteWindowOrDecision() public {
        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        vm.prank(v1);
        ev.accept(id);
        _submit(id);
        vm.prank(stranger);
        ev.startVoting(id);
        vm.warp(ev.getVerdict(id).voteEnds);
        vm.prank(v2);
        vm.expectRevert(ARLVerifiedEvaluator.VoteWindowClosed.selector);
        ev.accept(id);

        // After a decision the phase is no longer Configured.
        uint256 decided = _configured(_reexec());
        _approveCommittee(decided);
        _fund(decided, BUDGET);
        vm.prank(v1);
        ev.accept(decided);
        vm.prank(v2);
        ev.accept(decided);
        _submit(decided);
        _vote(decided, v1, true);
        _vote(decided, v2, true);
        vm.prank(v3);
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.accept(decided);
    }

    /// A member that accepts during the vote window and then does not vote is slashed like any
    /// other absent member.
    function test_lateAcceptThenSilentIsSlashed() public {
        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        _submit(id);
        vm.prank(stranger);
        ev.startVoting(id);
        vm.prank(v1);
        ev.accept(id);
        vm.warp(ev.getVerdict(id).voteEnds);
        ev.closeUndecided(id);
        assertEq(ev.stakeOf(v1), STAKE - BOND);
        assertEq(ev.voteOf(id, v1), 5);
    }

    // ---------------------------------------------------------------- voting

    function test_startVoting() public {
        uint256 id = _submitted();
        vm.expectEmit(address(ev));
        emit ARLVerifiedEvaluator.VotingStarted(id, uint64(block.timestamp) + VOTE_WINDOW);
        vm.prank(provider);
        ev.startVoting(id);
        assertEq(ev.getVerdict(id).voteEnds, block.timestamp + VOTE_WINDOW);
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.startVoting(id);
    }

    /// Before the provider approves the committee nobody can accept, so the vote cannot start.
    function test_RevertWhen_StartVotingBeforeProviderApproval() public {
        uint256 id = _configured(_reexec());
        _fund(id, BUDGET);
        _submit(id);
        vm.prank(stranger);
        vm.expectRevert(ARLVerifiedEvaluator.NotApprovedByProvider.selector);
        ev.startVoting(id);
        _approveCommittee(id);
        vm.prank(stranger);
        ev.startVoting(id);
        assertEq(ev.getVerdict(id).voteEnds, block.timestamp + VOTE_WINDOW);
    }

    function test_RevertWhen_StartVotingBeforeSubmission() public {
        uint256 id = _configured(_reexec());
        vm.expectRevert(ARLVerifiedEvaluator.WrongJobStatus.selector);
        ev.startVoting(id);
    }

    function test_voteStartsWindowAndApprovesAtThreshold() public {
        uint256 id = _submitted();
        _vote(id, v1, true);
        assertEq(ev.getVerdict(id).voteEnds, block.timestamp + VOTE_WINDOW);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Configured));
        assertEq(ev.voteOf(id, v1), 3);

        vm.expectEmit(address(ev));
        emit ARLVerifiedEvaluator.Decided(id, true, uint64(block.timestamp) + WINDOW);
        _vote(id, v2, true);

        ARLVerifiedEvaluator.Verdict memory v = ev.getVerdict(id);
        assertEq(uint256(v.phase), uint256(ARLVerifiedEvaluator.Phase.Approved));
        assertEq(v.approvals, 2);
        assertEq(v.deliverable, WORK);
        assertEq(v.challengeEnds, block.timestamp + WINDOW);

        vm.prank(v3);
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.vote(id, false, WORK, EVIDENCE);
    }

    function test_voteRejectsWhenApprovalUnreachable() public {
        uint256 id = _submitted();
        _vote(id, v1, true);
        _vote(id, v2, false);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Configured));
        _vote(id, v3, false);
        ARLVerifiedEvaluator.Verdict memory v = ev.getVerdict(id);
        assertEq(uint256(v.phase), uint256(ARLVerifiedEvaluator.Phase.Rejected));
        assertEq(v.rejections, 2);
        assertEq(ev.voteOf(id, v3), 4);
    }

    function test_RevertWhen_VoteBadCaller() public {
        uint256 id = _submitted();
        vm.prank(stranger);
        vm.expectRevert(ARLVerifiedEvaluator.Unauthorized.selector);
        ev.vote(id, true, WORK, EVIDENCE);
        _vote(id, v1, true);
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.Unauthorized.selector);
        ev.vote(id, true, WORK, EVIDENCE);
    }

    function test_RevertWhen_VoteWithoutAccepting() public {
        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        _submit(id);
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.Unauthorized.selector);
        ev.vote(id, true, WORK, EVIDENCE);
    }

    function test_RevertWhen_VoteUnconfigured() public {
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.vote(99, true, WORK, EVIDENCE);
    }

    function test_RevertWhen_VoteBeforeSubmission() public {
        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        vm.prank(v1);
        ev.accept(id);
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.WrongJobStatus.selector);
        ev.vote(id, true, WORK, EVIDENCE);
    }

    function test_RevertWhen_VoteAfterWindow() public {
        uint256 id = _submitted();
        _vote(id, v1, true);
        vm.warp(block.timestamp + VOTE_WINDOW);
        vm.prank(v2);
        vm.expectRevert(ARLVerifiedEvaluator.VoteWindowClosed.selector);
        ev.vote(id, true, WORK, EVIDENCE);
    }

    function test_RevertWhen_VoteApprovesNoDeliverable() public {
        uint256 id = _submitted();
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.DeliverableMismatch.selector);
        ev.vote(id, true, bytes32(0), EVIDENCE);
    }

    // ---------------------------------------------------------------- non-vote penalty

    function test_closeUndecidedBurnsAbsenteesAndRefunds() public {
        uint256 id = _submitted();
        _vote(id, v1, true); // v2 and v3 accepted but never vote
        vm.expectRevert(ARLVerifiedEvaluator.VoteWindowOpen.selector);
        ev.closeUndecided(id);

        vm.warp(block.timestamp + VOTE_WINDOW);
        uint256 clientBefore = token.balanceOf(client);
        // A vote was cast, so the vote closes as a rejection that can be disputed.
        vm.expectEmit(address(ev));
        emit ARLVerifiedEvaluator.Decided(id, false, uint64(block.timestamp) + WINDOW);
        ev.closeUndecided(id);

        // The absent members are slashed at once; the member that voted stays locked.
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Rejected));
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Submitted));
        assertEq(ev.stakeOf(v2), STAKE - BOND);
        assertEq(ev.stakeOf(v3), STAKE - BOND);
        assertEq(ev.voteOf(id, v2), 5);
        assertEq(_lockedTotal(), BOND);
        assertEq(token.balanceOf(SINK), 2 * uint256(BOND));
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.closeUndecided(id);

        vm.warp(block.timestamp + WINDOW);
        ev.finalize(id);
        assertEq(token.balanceOf(client), clientBefore + BUDGET);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Rejected));
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Finalized));
        assertEq(ev.stakeOf(v1), STAKE);
        assertEq(_lockedTotal(), 0);
        assertEq(token.balanceOf(SINK), 2 * uint256(BOND));
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.release(id);
    }

    /// Two of three members accepted, the third never did. Submitted, not yet voted.
    function _twoAccepted() internal returns (uint256 id) {
        id = _configured(_reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        vm.prank(v1);
        ev.accept(id);
        vm.prank(v2);
        ev.accept(id);
        _submit(id);
    }

    /// Security report 2026-12-05: with one seat never accepted, one member voting against the
    /// other left the vote undecided, and closing it refunded the client with no challenge
    /// window and no risk to the member that rejected. The vote now closes as a rejection that
    /// the provider can dispute; an overturned ruling pays the provider and slashes that member.
    function test_closeUndecidedSplitVoteCanBeDisputed() public {
        uint256 id = _twoAccepted();
        _vote(id, v1, true);
        _vote(id, v2, false);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Configured));
        vm.prank(challenger);
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.dispute(id, EVIDENCE);

        vm.warp(block.timestamp + VOTE_WINDOW);
        uint256 clientBefore = token.balanceOf(client);
        uint256 providerBefore = token.balanceOf(provider);
        ev.closeUndecided(id);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Rejected));
        assertEq(token.balanceOf(client), clientBefore, "no refund before the challenge window");
        assertEq(_lockedTotal(), 2 * uint256(BOND));
        assertEq(token.balanceOf(SINK), 0);

        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);
        uint256 challengerAfterDispute = token.balanceOf(challenger);
        vm.prank(arbiter);
        ev.resolve(id, true, WORK);

        assertEq(token.balanceOf(provider), providerBefore + BUDGET);
        assertEq(token.balanceOf(client), clientBefore);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Completed));
        assertEq(ev.stakeOf(v1), STAKE);
        assertEq(ev.stakeOf(v2), STAKE - BOND, "the member that rejected good work is slashed");
        assertEq(ev.stakeOf(v3), STAKE, "a member that never accepted loses nothing");
        assertEq(token.balanceOf(SINK), BOND);
        assertEq(token.balanceOf(challenger), challengerAfterDispute + BOND);
        assertEq(_lockedTotal(), 0);
    }

    /// The same split vote without a dispute: the rejection stands after the challenge window.
    function test_closeUndecidedSplitVoteFinalizesAsRejected() public {
        uint256 id = _twoAccepted();
        _vote(id, v1, true);
        _vote(id, v2, false);
        vm.warp(block.timestamp + VOTE_WINDOW);
        uint256 clientBefore = token.balanceOf(client);
        ev.closeUndecided(id);
        vm.expectRevert(ARLVerifiedEvaluator.ChallengeWindowOpen.selector);
        ev.finalize(id);

        vm.warp(block.timestamp + WINDOW);
        ev.finalize(id);
        assertEq(token.balanceOf(client), clientBefore + BUDGET);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Rejected));
        assertEq(ev.stakeOf(v1), STAKE);
        assertEq(ev.stakeOf(v2), STAKE);
        assertEq(token.balanceOf(SINK), 0);
        assertEq(_lockedTotal(), 0);
    }

    /// Task 3: closing late still leaves a challenge window. It runs from the close, capped
    /// at the job deadline, so a late close cannot erase the right to dispute.
    function test_closeUndecidedLateRemainsChallengeable() public {
        uint256 id = _twoAccepted();
        _vote(id, v1, true);
        _vote(id, v2, false);
        uint64 voteEnds = ev.getVerdict(id).voteEnds;
        vm.warp(uint256(voteEnds) + WINDOW + 1);
        ev.closeUndecided(id);
        uint256 expected = block.timestamp + WINDOW;
        uint256 deadline = jobs.getJob(id).expiredAt;
        if (expected > deadline) expected = deadline;
        assertEq(ev.getVerdict(id).challengeEnds, expected);
        assertGt(ev.getVerdict(id).challengeEnds, block.timestamp);
        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Disputed));
    }

    /// Boundary: closing one second before the deadline caps the window at the deadline.
    function test_closeUndecidedAtDeadlineMinusOneCapsChallenge() public {
        uint256 id = _twoAccepted();
        _vote(id, v1, true);
        _vote(id, v2, false);
        uint256 deadline = jobs.getJob(id).expiredAt;
        vm.warp(deadline - 1);
        ev.closeUndecided(id);
        assertEq(ev.getVerdict(id).challengeEnds, deadline);
        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);
    }

    /// Security report 2026-12-26: a late close puts the end of the challenge window at the
    /// job's deadline, and the arbiter's time then ran half a challenge window past it. In that
    /// stretch a ruling reverted both ways (the escrow settles nothing after the deadline) while
    /// `expireDispute` stayed closed. The arbiter's time now ends at the deadline at the latest.
    function test_lateCloseArbiterDeadlineStopsAtTheJobDeadline() public {
        uint256 id = _twoAccepted();
        _vote(id, v1, true);
        _vote(id, v2, false);
        uint256 deadline = jobs.getJob(id).expiredAt;
        vm.warp(deadline - WINDOW / 4);
        ev.closeUndecided(id);
        assertEq(ev.getVerdict(id).challengeEnds, deadline);
        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);
        assertEq(ev.arbiterDeadline(id), deadline);
    }

    /// From the deadline on the arbiter is told its time is over, and anyone can close the
    /// dispute at once: the client is refunded, the challenger's bond comes back, nobody is
    /// slashed and no bond stays locked.
    function test_lateCloseDisputeExpiresAtTheJobDeadline() public {
        uint256 id = _twoAccepted();
        _vote(id, v1, true);
        _vote(id, v2, false);
        uint256 deadline = jobs.getJob(id).expiredAt;
        vm.warp(deadline - WINDOW / 4);
        ev.closeUndecided(id);
        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);
        uint256 clientBefore = token.balanceOf(client);
        uint256 challengerBefore = token.balanceOf(challenger);

        vm.warp(deadline);
        vm.prank(arbiter);
        vm.expectRevert(ARLVerifiedEvaluator.ArbiterWindowClosed.selector);
        ev.resolve(id, true, WORK);
        vm.prank(arbiter);
        vm.expectRevert(ARLVerifiedEvaluator.ArbiterWindowClosed.selector);
        ev.resolve(id, false, WORK);

        vm.prank(stranger);
        ev.expireDispute(id);
        assertEq(token.balanceOf(client), clientBefore + BUDGET);
        assertEq(token.balanceOf(challenger), challengerBefore + BOND);
        assertEq(ev.stakeOf(v1), STAKE);
        assertEq(ev.stakeOf(v2), STAKE);
        assertEq(token.balanceOf(SINK), 0);
        assertEq(_lockedTotal(), 0);
    }

    /// Until the deadline the arbiter can still rule after a late close: an overturned
    /// rejection pays the provider and slashes the member that rejected.
    function test_lateCloseArbiterRulesBeforeTheJobDeadline() public {
        uint256 id = _twoAccepted();
        _vote(id, v1, true);
        _vote(id, v2, false);
        uint256 deadline = jobs.getJob(id).expiredAt;
        vm.warp(deadline - WINDOW / 4);
        ev.closeUndecided(id);
        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);
        uint256 providerBefore = token.balanceOf(provider);
        vm.warp(deadline - 1);
        vm.prank(arbiter);
        ev.resolve(id, true, WORK);
        assertEq(token.balanceOf(provider), providerBefore + BUDGET);
        assertEq(ev.stakeOf(v2), STAKE - BOND);
        assertEq(_lockedTotal(), 0);
    }

    /// Wherever a late close lands, the arbiter's time never runs past the job's deadline, and
    /// a dispute on the normal path keeps its half challenge window.
    function testFuzz_arbiterDeadlineNeverPassesTheJobDeadline(uint256 lateBy) public {
        uint256 id = _twoAccepted();
        _vote(id, v1, true);
        _vote(id, v2, false);
        uint64 voteEnds = ev.getVerdict(id).voteEnds;
        uint256 deadline = jobs.getJob(id).expiredAt;
        lateBy = bound(lateBy, 0, deadline - voteEnds - 1);
        vm.warp(uint256(voteEnds) + lateBy);
        ev.closeUndecided(id);
        uint256 ends = ev.getVerdict(id).challengeEnds;
        uint256 full = ends + WINDOW / 2;
        assertEq(ev.arbiterDeadline(id), full < deadline ? full : deadline);
    }

    function testFuzz_closeUndecidedLateChallengeEnds(uint256 lateBy) public {
        uint256 id = _twoAccepted();
        _vote(id, v1, true);
        _vote(id, v2, false);
        uint64 voteEnds = ev.getVerdict(id).voteEnds;
        uint256 deadline = jobs.getJob(id).expiredAt;
        lateBy = bound(lateBy, 0, deadline - voteEnds - 1);
        vm.warp(uint256(voteEnds) + lateBy);
        ev.closeUndecided(id);
        uint256 ends = ev.getVerdict(id).challengeEnds;
        assertGt(ends, block.timestamp);
        assertLe(ends, deadline);
        assertGe(
            ends, uint256(voteEnds) + WINDOW > deadline ? deadline : uint256(voteEnds) + WINDOW
        );
    }

    function test_closeUndecidedWithoutAbsentees() public {
        // Members that never accepted lock nothing and lose nothing.
        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        _submit(id);
        ev.startVoting(id);
        vm.warp(block.timestamp + VOTE_WINDOW);
        ev.closeUndecided(id);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Rejected));
        assertEq(token.balanceOf(SINK), 0);
    }

    function test_RevertWhen_CloseUndecidedBeforeVoting() public {
        uint256 id = _submitted();
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.closeUndecided(id);
    }

    // ---------------------------------------------------------------- paid in USDC, bonded in ARL

    /// An escrow paid in a six-decimal dollar token with validator bonds in ARL: the bond is the
    /// job's floor in ARL, whatever the budget, the provider is paid in dollars and the bonds come
    /// back in ARL.
    function test_paidInUsdBondedInArl() public {
        MockUsd usd = new MockUsd();
        jobs = new ARLJobs(
            IERC20(address(usd)), address(identity), address(reputation), address(token)
        );
        ev = new ARLVerifiedEvaluator(
            jobs,
            arbiter,
            MIN_WINDOW,
            MIN_BOND,
            identity,
            rep,
            IERC20(address(token)),
            address(0),
            address(0)
        );
        assertEq(address(ev.stakeToken()), address(token));
        assertFalse(ev.bondFollowsBudget());
        address[3] memory validators = [v1, v2, v3];
        for (uint256 i; i < validators.length; ++i) {
            vm.startPrank(validators[i]);
            token.approve(address(ev), type(uint256).max);
            ev.stake(STAKE);
            vm.stopPrank();
        }
        uint256 budget = 1_000_000e6;
        usd.mint(client, budget);
        vm.prank(client);
        usd.approve(address(jobs), budget);

        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        _fund(id, budget);
        _acceptAll(id);
        assertEq(ev.getVerdict(id).bond, BOND);
        assertEq(_lockedTotal(), 3 * uint256(BOND));

        _submit(id);
        _vote(id, v1, true);
        _vote(id, v2, true);
        vm.warp(block.timestamp + WINDOW);
        ev.finalize(id);
        assertEq(usd.balanceOf(provider), budget);
        assertEq(_lockedTotal(), 0);
        assertEq(token.balanceOf(address(ev)), 3 * STAKE);
    }

    function test_defaultStakeTokenIsTheEscrowToken() public view {
        assertEq(address(ev.stakeToken()), address(token));
        assertTrue(ev.bondFollowsBudget());
    }

    // ---------------------------------------------------------------- finalize

    function test_finalizeApprovedPaysProviderAndWritesReputation() public {
        uint256 id = _approved();
        vm.expectRevert(ARLVerifiedEvaluator.ChallengeWindowOpen.selector);
        ev.finalize(id);

        vm.warp(block.timestamp + WINDOW);
        bytes32 voteHash = ev.getVerdict(id).voteHash;
        uint256 before = token.balanceOf(provider);
        vm.expectEmit(address(ev));
        emit ARLVerifiedEvaluator.Finalized(id, true, voteHash);
        vm.prank(stranger);
        ev.finalize(id);

        assertEq(token.balanceOf(provider), before + BUDGET);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Completed));
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Finalized));
        // The accepted member that did not vote is unlocked without penalty: it was not needed.
        assertEq(_lockedTotal(), 0);
        assertEq(ev.stakeOf(v3), STAKE);

        assertEq(reputation.count(), 1);
        assertEq(reputation.lastAgent(), AGENT);
        assertEq(reputation.lastValue(), 100);
        assertEq(reputation.lastTag1(), "arl-verified");
        assertEq(reputation.lastTag2(), "reexecution");
        assertEq(reputation.lastHash(), voteHash);
        assertEq(reputation.lastSender(), address(ev));

        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.finalize(id);
    }

    function test_finalizeRejectedRefundsClient() public {
        uint256 id = _rejected();
        vm.warp(block.timestamp + WINDOW);
        uint256 before = token.balanceOf(client);
        ev.finalize(id);
        assertEq(token.balanceOf(client), before + BUDGET);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Rejected));
        assertEq(reputation.lastValue(), 0);
    }

    function test_finalizeFallbackTag() public {
        uint256 id = _ready(_cfg(ARLVerifiedEvaluator.Tier.Fallback, _one(), 1));
        _vote(id, v1, true);
        vm.warp(block.timestamp + WINDOW);
        ev.finalize(id);
        assertEq(reputation.lastTag2(), "fallback");
    }

    function test_finalizeAttestedTag() public {
        uint256 id = _ready(_cfg(ARLVerifiedEvaluator.Tier.Attested, _committee3(), 2));
        _vote(id, v1, true);
        _vote(id, v2, true);
        vm.warp(block.timestamp + WINDOW);
        ev.finalize(id);
        assertEq(reputation.lastTag2(), "attested");
    }

    function test_RevertWhen_FinalizeUndecided() public {
        uint256 id = _submitted();
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.finalize(id);
    }

    // ---------------------------------------------------------------- reputation edge cases

    /// Security report 2026-11-15: the provider moved its agent away before settlement (or made
    /// the registry refuse) to keep a rejection off its record.
    function test_providerCannotDodgeARejection() public {
        uint256 id = _rejected();
        vm.prank(provider);
        identity.setOwner(AGENT, stranger);
        vm.warp(block.timestamp + WINDOW);
        ev.finalize(id);
        assertEq(reputation.count(), 1);
        assertEq(reputation.lastValue(), int128(0));
        (uint64 approvedCount, uint64 rejectedCount) = ev.outcomesOf(AGENT);
        assertEq(approvedCount, 0);
        assertEq(rejectedCount, 1);
    }

    function test_approveCommitteeRevertsWithTooLittleGas() public {
        uint256 id = _configured(_reexec());
        vm.prank(provider);
        vm.expectRevert(ARLVerifiedEvaluator.InsufficientGas.selector);
        ev.approveCommittee{gas: 200_000}(id);
        _approveCommittee(id);
        assertTrue(ev.getVerdict(id).providerApproved);
    }

    /// Security report 2026-11-16: a provider that does not own the named agent cannot approve the
    /// committee, so it cannot hand the agent away first and keep the outcome off its record.
    function test_RevertWhen_ApproveCommitteeWithoutOwningTheAgent() public {
        uint256 id = _configured(_reexec());
        // The agent changes hands after configure, so only approveCommittee can catch it.
        vm.prank(provider);
        identity.setOwner(AGENT, stranger);
        vm.prank(provider);
        vm.expectRevert(ARLVerifiedEvaluator.Unauthorized.selector);
        ev.approveCommittee(id);
    }

    /// Security report 2026-11-19: configure refuses an agent id the provider does not own, while
    /// the client can still correct it, instead of leaving a funded job unevaluable.
    function test_RevertWhen_ConfigureNamesAnAgentTheProviderDoesNotOwn() public {
        identity.setOwner(AGENT, stranger);
        uint256 id = _create(address(ev), 7 days);
        vm.prank(client);
        vm.expectRevert(ARLVerifiedEvaluator.Unauthorized.selector);
        ev.configure(id, _reexec());
        identity.setOwner(AGENT, provider);
        vm.prank(client);
        ev.configure(id, _reexec());
        _approveCommittee(id);
        assertTrue(ev.getVerdict(id).providerApproved);
    }

    /// Security report 2026-11-16 (F02): the arbiter cannot challenge a decision it would rule on.
    function test_RevertWhen_ArbiterDisputes() public {
        uint256 id = _approved();
        vm.prank(launchSafe);
        token.transfer(arbiter, BOND);
        vm.startPrank(arbiter);
        token.approve(address(ev), BOND);
        vm.expectRevert(ARLVerifiedEvaluator.ConflictOfInterest.selector);
        ev.dispute(id, EVIDENCE);
        vm.stopPrank();
    }

    /// Security report 2026-11-16 (F03): a rejection finalized after the deadline still reaches the
    /// provider's reputation.
    function test_lateFinalizeOfRejectionWritesFeedback() public {
        uint256 id = _rejected();
        vm.warp(block.timestamp + 8 days);
        ev.finalize(id);
        assertEq(reputation.count(), 1);
        (, uint64 rejected) = ev.outcomesOf(AGENT);
        assertEq(rejected, 1);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Expired));
    }

    /// Security report 2026-11-19: a rejection that is refunded with `claimRefund` and closed with
    /// `release` instead of `finalize` still reaches the provider's reputation.
    function test_releaseOfRejectionWritesFeedback() public {
        uint256 id = _rejected();
        vm.warp(block.timestamp + 8 days);
        jobs.claimRefund(id);
        ev.release(id);
        assertEq(reputation.count(), 1);
        (uint64 approvedCount, uint64 rejected) = ev.outcomesOf(AGENT);
        assertEq(approvedCount, 0);
        assertEq(rejected, 1);
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.finalize(id);
    }

    /// The approved side stays as designed: a refund without `finalize` pays nobody, so `release`
    /// records no approval.
    function test_releaseOfApprovalWritesNoFeedback() public {
        uint256 id = _approved();
        vm.warp(block.timestamp + 8 days);
        jobs.claimRefund(id);
        ev.release(id);
        assertEq(reputation.count(), 0);
        (uint64 approvedCount, uint64 rejected) = ev.outcomesOf(AGENT);
        assertEq(approvedCount, 0);
        assertEq(rejected, 0);
    }

    /// Security report 2026-11-19: a submission so late that no vote can fit any more used to keep
    /// the accepted bonds locked until the deadline. They now come free at once, nobody slashed.
    function test_releaseFreesBondsOnceNoVoteCanFit() public {
        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        _acceptAll(id);
        ARLVerifiedEvaluator.Config memory cfg = ev.getConfig(id);
        uint256 expiry = jobs.getJob(id).expiredAt;
        vm.warp(expiry - cfg.voteWindow - 2 * uint256(cfg.challengeWindow) + 1);
        _submit(id);
        vm.expectRevert(ARLVerifiedEvaluator.ExpiryTooSoon.selector);
        ev.startVoting(id);
        assertEq(_lockedTotal(), 3 * uint256(BOND));

        ev.release(id);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Released));
        assertEq(_lockedTotal(), 0);
        assertEq(ev.stakeOf(v1) + ev.stakeOf(v2) + ev.stakeOf(v3), 3 * STAKE);
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.vote(id, true, WORK, EVIDENCE);

        // The escrow goes back to the client at the deadline.
        vm.warp(expiry);
        uint256 before = token.balanceOf(client);
        jobs.claimRefund(id);
        assertEq(token.balanceOf(client), before + BUDGET);
    }

    function test_RevertWhen_ReleaseEarlyWhileAVoteStillFits() public {
        uint256 id = _submitted();
        vm.expectRevert(ARLVerifiedEvaluator.WrongJobStatus.selector);
        ev.release(id);
    }

    function test_feedbackSkippedWithoutAgentId() public {
        ARLVerifiedEvaluator.Config memory cfg = _reexec();
        cfg.providerAgentId = 0;
        uint256 id = _ready(cfg);
        _vote(id, v1, true);
        _vote(id, v2, true);
        vm.warp(block.timestamp + WINDOW);
        ev.finalize(id);
        assertEq(reputation.count(), 0);
    }

    function _finalizeOn(ARLVerifiedEvaluator e) internal {
        vm.prank(v1);
        token.approve(address(e), type(uint256).max);
        vm.prank(v1);
        e.stake(BOND);
        uint256 id = _create(address(e), 7 days);
        vm.prank(client);
        e.configure(id, _cfg(ARLVerifiedEvaluator.Tier.Fallback, _one(), 1));
        vm.prank(provider);
        e.approveCommittee(id);
        _fund(id, BUDGET);
        vm.prank(v1);
        e.accept(id);
        _submit(id);
        vm.prank(v1);
        e.vote(id, true, WORK, EVIDENCE);
        vm.warp(block.timestamp + WINDOW);
        e.finalize(id);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Completed));
    }

    function test_feedbackSkippedWithoutRegistries() public {
        _finalizeOn(
            new ARLVerifiedEvaluator(
                jobs,
                arbiter,
                MIN_WINDOW,
                MIN_BOND,
                IERC8004Identity(address(0)),
                IERC8004Reputation(address(0)),
                IERC20(address(0)),
                address(0),
                address(0)
            )
        );
        _finalizeOn(
            new ARLVerifiedEvaluator(
                jobs,
                arbiter,
                MIN_WINDOW,
                MIN_BOND,
                IERC8004Identity(address(0)),
                rep,
                IERC20(address(0)),
                address(0),
                address(0)
            )
        );
        assertEq(reputation.count(), 0);
    }

    function test_feedbackFailureNeverBlocksSettlement() public {
        // A broken identity registry is seen when the provider approves the committee: the agent
        // is not bound, and settlement writes nothing.
        for (uint8 mode = 1; mode <= 2; ++mode) {
            identity.setMode(mode);
            uint256 id = _approved();
            vm.warp(block.timestamp + WINDOW);
            ev.finalize(id);
            assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Completed));
            assertEq(reputation.count(), 0);
        }
        // A refusing reputation registry: settlement goes on, and the outcome stays counted here.
        identity.setMode(0);
        reputation.setMode(1);
        uint256 refused = _approved();
        vm.warp(block.timestamp + WINDOW);
        vm.expectEmit(address(ev));
        emit ARLVerifiedEvaluator.FeedbackFailed(refused, AGENT);
        ev.finalize(refused);
        assertEq(uint256(_status(refused)), uint256(ARLJobs.JobStatus.Completed));
        (uint64 approvedCount,) = ev.outcomesOf(AGENT);
        assertEq(approvedCount, 1);
        // A registry that burns all its gas is cut off at the cap.
        reputation.setMode(2);
        identity.setMode(0);
        uint256 last = _approved();
        vm.warp(block.timestamp + WINDOW);
        ev.finalize{gas: 1_000_000}(last);
        assertEq(uint256(_status(last)), uint256(ARLJobs.JobStatus.Completed));
        assertEq(reputation.count(), 0);
    }

    /// Security report 2026-11-15: a caller could pick a gas limit that settled the job but left
    /// the capped registry call too little gas, so the outcome never reached the reputation.
    function test_callerCannotStarveTheFeedbackCall() public {
        uint256 id = _approved();
        vm.warp(block.timestamp + WINDOW);
        uint256 gasLimit = 200_000;
        for (; gasLimit < 1_500_000; gasLimit += 5_000) {
            try ev.finalize{gas: gasLimit}(id) {
                break;
            } catch {}
        }
        // The first gas limit that settles the job is one that also records the outcome.
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Completed));
        assertEq(reputation.count(), 1);
        assertEq(reputation.lastAgent(), AGENT);
        assertEq(reputation.lastValue(), int128(100));
    }

    /// Security report 2026-11-15: a decided job nobody finalized before its deadline could never
    /// be finalized; now it settles the way the escrow allows, back to the client.
    function test_finalizeAfterTheDeadlineRefunds() public {
        uint256 rejected = _rejected();
        uint256 approved = _approved();
        vm.warp(jobs.getJob(approved).expiredAt);
        for (uint256 i; i < 2; ++i) {
            uint256 id = i == 0 ? rejected : approved;
            vm.expectEmit(address(ev));
            emit ARLVerifiedEvaluator.Finalized(id, false, ev.getVerdict(id).voteHash);
            ev.finalize(id);
            assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Expired));
            assertEq(
                uint256(ev.getVerdict(id).phase), uint256(ARLVerifiedEvaluator.Phase.Finalized)
            );
        }
    }

    function test_finalizeAfterTheClientClaimedTheRefund() public {
        uint256 id = _approved();
        vm.warp(jobs.getJob(id).expiredAt);
        jobs.claimRefund(id);
        ev.finalize(id);
        assertEq(uint256(ev.getVerdict(id).phase), uint256(ARLVerifiedEvaluator.Phase.Finalized));
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Expired));
    }

    function test_feedbackRevertsWithTooLittleGas() public {
        uint256 id = _approved();
        vm.warp(block.timestamp + WINDOW);
        vm.expectRevert(ARLVerifiedEvaluator.InsufficientGas.selector);
        ev.finalize{gas: 350_000}(id);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Submitted));
    }

    // ---------------------------------------------------------------- dispute and resolve

    function test_disputeEscrowsBond() public {
        uint256 id = _approved();
        uint256 before = token.balanceOf(challenger);
        vm.expectEmit(address(ev));
        emit ARLVerifiedEvaluator.Disputed(id, challenger, EVIDENCE);
        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);
        assertEq(token.balanceOf(challenger), before - BOND);
        ARLVerifiedEvaluator.Verdict memory v = ev.getVerdict(id);
        assertEq(uint256(v.phase), uint256(ARLVerifiedEvaluator.Phase.Disputed));
        assertEq(v.challenger, challenger);

        vm.warp(block.timestamp + WINDOW);
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.finalize(id);
        vm.prank(stranger);
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.dispute(id, EVIDENCE);
    }

    function test_RevertWhen_DisputeOutsideWindow() public {
        uint256 id = _submitted();
        vm.prank(challenger);
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.dispute(id, EVIDENCE);
        _vote(id, v1, true);
        _vote(id, v2, true);
        vm.warp(block.timestamp + WINDOW);
        vm.prank(challenger);
        vm.expectRevert(ARLVerifiedEvaluator.ChallengeWindowClosed.selector);
        ev.dispute(id, EVIDENCE);
    }

    function test_resolveOverturnsWrongApproval() public {
        uint256 id = _submitted();
        _vote(id, v3, false);
        _vote(id, v1, true);
        _vote(id, v2, true);
        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);

        uint256 clientBefore = token.balanceOf(client);
        uint256 challengerBefore = token.balanceOf(challenger);
        vm.prank(arbiter);
        ev.resolve(id, false, keccak256("re-ran: output differs"));

        assertEq(token.balanceOf(client), clientBefore + BUDGET);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Rejected));
        assertEq(ev.stakeOf(v1), STAKE - BOND);
        assertEq(ev.stakeOf(v2), STAKE - BOND);
        assertEq(ev.stakeOf(v3), STAKE);
        assertEq(_lockedTotal(), 0);
        assertEq(token.balanceOf(SINK), 2 * uint256(BOND));
        assertEq(token.balanceOf(challenger), challengerBefore + BOND);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Finalized));
        assertEq(reputation.lastValue(), 0);
    }

    function test_resolveOverturnsWrongRejection() public {
        uint256 id = _rejected();
        uint256 before = token.balanceOf(provider);
        vm.prank(provider);
        ev.dispute(id, EVIDENCE);
        vm.prank(arbiter);
        ev.resolve(id, true, bytes32(0));
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Completed));
        assertEq(token.balanceOf(provider), before + BUDGET);
        assertEq(ev.stakeOf(v1), STAKE - BOND);
        assertEq(ev.stakeOf(v2), STAKE - BOND);
        assertEq(ev.stakeOf(v3), STAKE);
        assertEq(token.balanceOf(SINK), 2 * uint256(BOND));
    }

    function test_resolveUpholdsBurnsChallengerBond() public {
        uint256 id = _approved();
        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);
        uint256 providerBefore = token.balanceOf(provider);
        vm.expectEmit(address(ev));
        emit ARLVerifiedEvaluator.Slashed(id, challenger, BOND);
        vm.prank(arbiter);
        ev.resolve(id, true, bytes32(0));
        assertEq(token.balanceOf(provider), providerBefore + BUDGET);
        assertEq(token.balanceOf(SINK), BOND);
        assertEq(ev.stakeOf(v1), STAKE);
        assertEq(_lockedTotal(), 0);
    }

    function test_RevertWhen_ResolveNotArbiterOrNotDisputed() public {
        uint256 id = _approved();
        vm.prank(stranger);
        vm.expectRevert(ARLVerifiedEvaluator.Unauthorized.selector);
        ev.resolve(id, true, bytes32(0));
        vm.prank(arbiter);
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.resolve(id, true, bytes32(0));
    }

    // ---------------------------------------------------------------- deadline

    /// Time the whole evaluation needs before the deadline: the vote window and two challenge
    /// windows.
    function _needed() internal pure returns (uint256) {
        return uint256(VOTE_WINDOW) + 2 * uint256(WINDOW);
    }

    /// Late funding: the client funds when the evaluation no longer fits. Members cannot accept,
    /// so no committee can approve work that the deadline would then refund.
    function test_RevertWhen_AcceptTooLateToEvaluate() public {
        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        uint256 expiredAt = jobs.getJob(id).expiredAt;
        vm.warp(expiredAt - _needed() + 1);
        _fund(id, BUDGET);
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.ExpiryTooSoon.selector);
        ev.accept(id);

        // the escrow goes back to the client at the deadline; nothing was locked
        vm.warp(expiredAt);
        uint256 clientBefore = token.balanceOf(client);
        jobs.claimRefund(id);
        assertEq(token.balanceOf(client), clientBefore + BUDGET);
        ev.release(id);
        assertEq(_lockedTotal(), 0);
    }

    /// Late submission: members accepted in time, but the provider submits when the evaluation no
    /// longer fits. Voting cannot start, so no decision can be overtaken by the deadline.
    function test_RevertWhen_VotingStartsTooLateToEvaluate() public {
        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        _acceptAll(id);
        uint256 expiredAt = jobs.getJob(id).expiredAt;
        vm.warp(expiredAt - _needed() + 1);
        _submit(id);
        vm.expectRevert(ARLVerifiedEvaluator.ExpiryTooSoon.selector);
        ev.startVoting(id);
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.ExpiryTooSoon.selector);
        ev.vote(id, true, WORK, EVIDENCE);

        vm.warp(expiredAt);
        jobs.claimRefund(id);
        ev.release(id);
        assertEq(_lockedTotal(), 0);
        assertEq(ev.stakeOf(v1), STAKE);
    }

    /// Exactly enough time left: voting starts, and an approval is finalized and paid before the
    /// deadline, with at least one challenge window to spare.
    function test_evaluationThatJustFitsPaysTheProvider() public {
        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        uint256 expiredAt = jobs.getJob(id).expiredAt;
        vm.warp(expiredAt - _needed());
        _fund(id, BUDGET);
        _acceptAll(id);
        _submit(id);
        ev.startVoting(id);
        vm.warp(block.timestamp + VOTE_WINDOW - 1);
        _vote(id, v1, true);
        _vote(id, v2, true);
        ARLVerifiedEvaluator.Verdict memory v = ev.getVerdict(id);
        assertEq(uint256(v.phase), uint256(ARLVerifiedEvaluator.Phase.Approved));
        assertLe(uint256(v.challengeEnds) + WINDOW, expiredAt, "a challenge window to settle");

        // the client cannot refund while the decision waits out its challenge window
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.claimRefund(id);

        vm.warp(v.challengeEnds);
        uint256 providerBefore = token.balanceOf(provider);
        ev.finalize(id);
        assertEq(token.balanceOf(provider), providerBefore + BUDGET);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Completed));
        vm.warp(expiredAt);
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.claimRefund(id);
    }

    /// The reported attack (security report 2026-10-25): with the SDK defaults (1 h vote, 1 h
    /// challenge, 24 h deadline) the client funds at hour 23 and the provider submits one second
    /// later. The committee can no longer accept, so there is no approval to overtake.
    function test_lateFundingCannotVoidAnApproval() public {
        ARLVerifiedEvaluator.Config memory cfg = _reexec();
        cfg.voteWindow = 1 hours;
        cfg.challengeWindow = 1 hours;
        uint256 id = _create(address(ev), 24 hours);
        vm.prank(client);
        ev.configure(id, cfg);
        _approveCommittee(id);
        vm.warp(block.timestamp + 23 hours);
        _fund(id, BUDGET);
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.ExpiryTooSoon.selector);
        ev.accept(id);
    }

    /// A deadline that passes before anyone closes an undecided vote: absent members are still
    /// slashed, and closing refunds the client through `claimRefund`.
    function test_closeUndecidedAfterExpiryRefundsAndSlashes() public {
        uint256 id = _submitted();
        ev.startVoting(id);
        _vote(id, v1, true);
        vm.warp(jobs.getJob(id).expiredAt);
        uint256 clientBefore = token.balanceOf(client);
        uint256 sinkBefore = token.balanceOf(SINK);
        ev.closeUndecided(id);
        assertEq(token.balanceOf(client), clientBefore + BUDGET);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Expired));
        assertEq(token.balanceOf(SINK), sinkBefore + 2 * BOND, "v2 and v3 were absent");
        assertEq(ev.stakeOf(v1), STAKE);
        assertEq(_lockedTotal(), 0);
    }

    /// Someone refunds first: closing still slashes the absent members.
    function test_closeUndecidedAfterRefundStillSlashes() public {
        uint256 id = _submitted();
        ev.startVoting(id);
        vm.warp(jobs.getJob(id).expiredAt);
        jobs.claimRefund(id);
        uint256 sinkBefore = token.balanceOf(SINK);
        ev.closeUndecided(id);
        assertEq(token.balanceOf(SINK), sinkBefore + 3 * BOND);
        assertEq(_lockedTotal(), 0);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Failed));
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.release(id);
    }

    /// Security reports 2026-11-16 to 2026-12-20: the arbiter's ruling closes at `arbiterDeadline`,
    /// the moment `expireDispute` opens, so the two can no longer race. After the job's deadline
    /// the dispute closes without slashing and the escrow goes back to the client.
    function test_resolveAfterExpiryRevertsAndExpireDisputeRefunds() public {
        uint256 id = _approved();
        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);
        uint256 challengerAfterDispute = token.balanceOf(challenger);
        uint256 clientBefore = token.balanceOf(client);
        uint256 sinkBefore = token.balanceOf(SINK);
        vm.warp(jobs.getJob(id).expiredAt);

        vm.prank(arbiter);
        vm.expectRevert(ARLVerifiedEvaluator.ArbiterWindowClosed.selector);
        ev.resolve(id, false, bytes32(0));

        ev.expireDispute(id);
        assertEq(token.balanceOf(SINK), sinkBefore);
        assertEq(token.balanceOf(challenger), challengerAfterDispute + BOND);
        assertEq(token.balanceOf(client), clientBefore + BUDGET);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Expired));
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Finalized));
        assertEq(_lockedTotal(), 0);
    }

    /// The arbiter can rule until the second before `arbiterDeadline`, and not at it.
    function test_resolveClosesExactlyAtTheArbiterDeadline() public {
        uint256 id = _approved();
        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);
        uint256 closes = ev.arbiterDeadline(id);

        vm.warp(closes);
        vm.prank(arbiter);
        vm.expectRevert(ARLVerifiedEvaluator.ArbiterWindowClosed.selector);
        ev.resolve(id, true, bytes32(0));

        vm.warp(closes - 1);
        vm.prank(arbiter);
        ev.resolve(id, true, bytes32(0));
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Finalized));
        assertEq(_lockedTotal(), 0);
    }

    /// Someone refunds before the dispute is closed: `expireDispute` still unlocks every bond and
    /// returns the challenger's.
    function test_expireDisputeAfterRefundStillSettlesBonds() public {
        uint256 id = _approved();
        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);
        uint256 challengerAfterDispute = token.balanceOf(challenger);
        vm.warp(jobs.getJob(id).expiredAt);
        jobs.claimRefund(id);
        uint256 sinkBefore = token.balanceOf(SINK);

        vm.prank(arbiter);
        vm.expectRevert(ARLVerifiedEvaluator.ArbiterWindowClosed.selector);
        ev.resolve(id, true, bytes32(0));

        ev.expireDispute(id);
        assertEq(token.balanceOf(SINK), sinkBefore);
        assertEq(token.balanceOf(challenger), challengerAfterDispute + BOND);
        assertEq(ev.stakeOf(v1), STAKE);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Finalized));
        assertEq(_lockedTotal(), 0);
    }

    // ---------------------------------------------------------------- release

    /// Bug bounty 2026-11-03 (DELTA-1): a refund cannot erase a pending dispute.
    function test_RevertWhen_ReleaseDisputedAfterExpiry() public {
        uint256 id = _approved();
        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);
        vm.warp(jobs.getJob(id).expiredAt);
        jobs.claimRefund(id);
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.release(id);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Disputed));
    }

    /// Bug bounty 2026-11-03 (release bypass): after a refund, releasing an undecided vote slashes
    /// the members who accepted and did not vote, as `closeUndecided` does.
    function test_releaseAfterUndecidedVoteSlashesAbsentees() public {
        uint256 id = _submitted();
        _vote(id, v1, true); // v2 and v3 accepted and never vote
        vm.warp(jobs.getJob(id).expiredAt);
        jobs.claimRefund(id);
        uint256 sinkBefore = token.balanceOf(SINK);

        vm.expectEmit(address(ev));
        emit ARLVerifiedEvaluator.Failed(id);
        ev.release(id);

        assertEq(token.balanceOf(SINK), sinkBefore + 2 * BOND);
        assertEq(ev.stakeOf(v1), STAKE);
        assertEq(ev.stakeOf(v2), STAKE - BOND);
        assertEq(ev.stakeOf(v3), STAKE - BOND);
        assertEq(_lockedTotal(), 0);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Failed));
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.closeUndecided(id);
    }

    function test_releaseAfterClientCancelsOpenJob() public {
        uint256 id = _configured(_reexec());
        vm.prank(client);
        jobs.reject(id, bytes32(0), "");
        ev.release(id);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Released));
    }

    function test_releaseAcceptedButNeverSubmitted() public {
        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        _acceptAll(id);
        vm.warp(jobs.getJob(id).expiredAt);
        jobs.claimRefund(id);
        ev.release(id);
        assertEq(_lockedTotal(), 0);
        assertEq(ev.stakeOf(v2), STAKE);
    }

    function test_RevertWhen_ReleaseUnknownOrFinalized() public {
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.release(99);
        uint256 id = _approved();
        vm.warp(block.timestamp + WINDOW);
        ev.finalize(id);
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.release(id);
    }

    // ---------------------------------------------------------------- fuzz

    /// Whatever the votes, absences and ruling, the escrow goes to exactly one side, the
    /// evaluator holds exactly the validators' stake, and nothing stays locked.
    function testFuzz_escrowToExactlyOneSide(uint8 votes, uint8 path, bool ruling) public {
        uint256 id = _submitted();
        address[3] memory vs = [v1, v2, v3];
        for (uint256 i; i < 3 && _phase(id) == ARLVerifiedEvaluator.Phase.Configured; ++i) {
            // Bits 0-2: vote or stay absent; bits 3-5: approve or reject.
            if ((votes >> i) & 1 == 1) _vote(id, vs[i], (votes >> (i + 3)) & 1 == 1);
        }
        uint256 clientBefore = token.balanceOf(client);
        uint256 providerBefore = token.balanceOf(provider);
        if (_phase(id) == ARLVerifiedEvaluator.Phase.Configured) {
            if (ev.getVerdict(id).voteEnds == 0) ev.startVoting(id);
            vm.warp(block.timestamp + VOTE_WINDOW);
            ev.closeUndecided(id);
            // With votes cast, the vote closes as a rejection with its own challenge window.
            if (_phase(id) == ARLVerifiedEvaluator.Phase.Rejected) {
                vm.warp(block.timestamp + WINDOW);
                ev.finalize(id);
            }
        } else if (path % 2 == 0) {
            vm.prank(challenger);
            ev.dispute(id, EVIDENCE);
            vm.prank(arbiter);
            // Every approval in this test names WORK, so WORK is the hash the arbiter upholds.
            ev.resolve(id, ruling, WORK);
        } else {
            vm.warp(block.timestamp + WINDOW);
            ev.finalize(id);
        }
        uint256 paid = token.balanceOf(provider) - providerBefore;
        uint256 refunded = token.balanceOf(client) - clientBefore;
        assertEq(paid + refunded, BUDGET);
        assertTrue(paid == 0 || refunded == 0);
        assertEq(token.balanceOf(address(ev)), ev.stakeOf(v1) + ev.stakeOf(v2) + ev.stakeOf(v3));
        assertEq(_lockedTotal(), 0);
    }

    // ---------------------------------------------------------------- refused refunds, arbiter liveness

    MockDenyUsd internal dusd;
    uint256 internal constant USD_BUDGET = 1_000e6;

    /// A USDC-like escrow with validator bonds in ARL; returns a submitted job of `duration`.
    function _denySetup(uint256 duration) internal returns (uint256 id) {
        dusd = new MockDenyUsd();
        jobs = new ARLJobs(
            IERC20(address(dusd)), address(identity), address(reputation), address(token)
        );
        ev = new ARLVerifiedEvaluator(
            jobs,
            arbiter,
            MIN_WINDOW,
            MIN_BOND,
            identity,
            rep,
            IERC20(address(token)),
            address(0),
            address(0)
        );
        address[3] memory validators = [v1, v2, v3];
        for (uint256 i; i < validators.length; ++i) {
            vm.startPrank(validators[i]);
            token.approve(address(ev), type(uint256).max);
            ev.stake(STAKE);
            vm.stopPrank();
        }
        vm.prank(challenger);
        token.approve(address(ev), type(uint256).max);
        id = _denyJob(duration);
    }

    function _denyJob(uint256 duration) internal returns (uint256 id) {
        dusd.mint(client, USD_BUDGET);
        vm.prank(client);
        dusd.approve(address(jobs), USD_BUDGET);
        id = _create(address(ev), duration);
        vm.prank(client);
        ev.configure(id, _reexec());
        _approveCommittee(id);
        _fund(id, USD_BUDGET);
        _acceptAll(id);
        _submit(id);
    }

    function test_closeUndecidedSettlesBondsWhenTheTokenRefusesTheClient() public {
        uint256 id = _denySetup(7 days);
        ev.startVoting(id);
        vm.warp(block.timestamp + VOTE_WINDOW);
        dusd.deny(client, true);

        // Since the report of 2026-12-18 the escrow rejects the job and keeps the refused refund
        // owed, so the client does not wait for the deadline.
        vm.expectEmit(address(jobs));
        emit ARLJobs.RefundDeferred(id, client, USD_BUDGET);
        ev.closeUndecided(id);
        // Bonds settled: absentees slashed, nothing locked; the escrow owes the budget.
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Failed));
        assertEq(_lockedTotal(), 0);
        assertEq(ev.stakeOf(v2), STAKE - BOND);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Rejected));
        assertEq(jobs.refundOwedOf(id), USD_BUDGET);

        // The client recovers the escrow to another address.
        address other = makeAddr("clientOther");
        vm.prank(client);
        jobs.claimRefundTo(id, other);
        assertEq(dusd.balanceOf(other), USD_BUDGET);
    }

    function test_finalizeRejectedSettlesBondsWhenTheTokenRefuses() public {
        uint256 id = _denySetup(7 days);
        _vote(id, v1, false);
        _vote(id, v2, false);
        dusd.deny(client, true);
        vm.warp(block.timestamp + WINDOW);
        vm.expectEmit(address(jobs));
        emit ARLJobs.RefundDeferred(id, client, USD_BUDGET);
        ev.finalize(id);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Finalized));
        assertEq(_lockedTotal(), 0);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Rejected));
        assertEq(jobs.refundOwedOf(id), USD_BUDGET);
    }

    function test_expireDisputeAfterTheDeadlineSettlesBondsWhenTheTokenRefuses() public {
        uint256 id = _denySetup(7 days);
        _vote(id, v1, true);
        _vote(id, v2, true);
        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);
        dusd.deny(client, true);
        vm.warp(block.timestamp + 7 days);
        // Since the review of 2026-12-13 the escrow itself keeps the refused refund owed, so the
        // evaluator's claimRefund succeeds and the job expires. The arbiter's window is closed by
        // then, so the dispute is closed by `expireDispute`.
        vm.expectEmit(address(jobs));
        emit ARLJobs.RefundDeferred(id, client, USD_BUDGET);
        ev.expireDispute(id);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Finalized));
        assertEq(_lockedTotal(), 0);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Expired));
        assertEq(jobs.refundOwedOf(id), USD_BUDGET);
    }

    function test_expireDisputeAfterTheDeadlineRevertsOnASilentTokenFailure() public {
        // An empty revert (out of gas) is not a refusal: the escrow's claimRefund reverts, and the
        // evaluator passes that on instead of deferring the refund.
        uint256 id = _denySetup(7 days);
        _vote(id, v1, true);
        _vote(id, v2, true);
        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);
        dusd.deny(client, true);
        dusd.setLoud(false);
        vm.warp(block.timestamp + 7 days);
        vm.expectRevert(bytes(""));
        ev.expireDispute(id);
    }

    function test_finalizeApprovedSettlesBondsWhenTheTokenRefusesTheProvider() public {
        // Security report 2026-11-26: a refused provider used to make finalize revert, so the
        // approved job could never be paid and the bonds stayed locked.
        uint256 id = _denySetup(7 days);
        _vote(id, v1, true);
        _vote(id, v2, true);
        dusd.deny(provider, true);
        vm.warp(block.timestamp + WINDOW);
        vm.expectEmit(address(jobs));
        emit ARLJobs.PaymentDeferred(id, provider, USD_BUDGET);
        ev.finalize(id);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Finalized));
        assertEq(_lockedTotal(), 0);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Completed));
        assertEq(jobs.unpaidOf(id), USD_BUDGET);
        assertEq(dusd.balanceOf(address(jobs)), USD_BUDGET);

        // The provider takes the payment to another address; the client gets nothing back.
        address other = makeAddr("providerOther");
        vm.prank(provider);
        jobs.claimPaymentTo(id, other);
        assertEq(dusd.balanceOf(other), USD_BUDGET);
        assertEq(jobs.unpaidOf(id), 0);
        vm.warp(block.timestamp + 7 days);
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.claimRefund(id);
    }

    function test_finalizeApprovedSettlesBondsWhenTheTokenRefusesBothSides() public {
        // The worst shape of the same report: client and provider both refused. The bonds and
        // the stakes behind them must still come free.
        uint256 id = _denySetup(7 days);
        _vote(id, v1, true);
        _vote(id, v2, true);
        dusd.deny(provider, true);
        dusd.deny(client, true);
        vm.warp(block.timestamp + WINDOW);
        ev.finalize(id);
        assertEq(_lockedTotal(), 0);
        assertEq(jobs.unpaidOf(id), USD_BUDGET);
        vm.prank(v1);
        ev.unstake(STAKE);
        assertEq(ev.stakeOf(v1), 0);
    }

    function test_RevertWhen_PaymentFailsWithoutAReason() public {
        // An empty revert at payment is not a refusal (it can be out of gas): finalize reverts
        // and nothing is deferred.
        uint256 id = _denySetup(7 days);
        _vote(id, v1, true);
        _vote(id, v2, true);
        dusd.deny(provider, true);
        dusd.setLoud(false);
        vm.warp(block.timestamp + WINDOW);
        vm.expectRevert(bytes(""));
        ev.finalize(id);
        assertEq(jobs.unpaidOf(id), 0);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Submitted));
    }

    function test_RevertWhen_RefundFailsWithoutAReason() public {
        // An empty revert is not a token refusal (it can be out of gas): the call reverts and
        // nothing is settled.
        uint256 id = _denySetup(7 days);
        ev.startVoting(id);
        vm.warp(block.timestamp + VOTE_WINDOW);
        dusd.deny(client, true);
        dusd.setLoud(false);
        vm.expectRevert(bytes(""));
        ev.closeUndecided(id);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Configured));
        assertEq(_lockedTotal(), 3 * uint256(BOND));
    }

    function test_expireDisputeAfterTheArbiterDeadline() public {
        uint256 id = _approved();
        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);
        uint256 challengerAfterDispute = token.balanceOf(challenger);
        uint256 deadline = ev.arbiterDeadline(id);
        assertEq(deadline, uint256(ev.getVerdict(id).challengeEnds) + WINDOW / 2);
        // The arbiter's deadline always falls before the job's deadline.
        assertLt(deadline, jobs.getJob(id).expiredAt);

        vm.warp(deadline - 1);
        vm.expectRevert(ARLVerifiedEvaluator.ArbiterWindowOpen.selector);
        ev.expireDispute(id);

        vm.warp(deadline);
        uint256 providerBefore = token.balanceOf(provider);
        vm.expectEmit(address(ev));
        emit ARLVerifiedEvaluator.DisputeExpired(id);
        vm.prank(stranger);
        ev.expireDispute(id);

        // The approval stands: the provider is paid, nobody is slashed, the challenger gets its
        // bond back.
        assertEq(token.balanceOf(provider), providerBefore + BUDGET);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Completed));
        assertEq(_lockedTotal(), 0);
        assertEq(ev.stakeOf(v1), STAKE);
        assertEq(ev.stakeOf(v2), STAKE);
        assertEq(token.balanceOf(SINK), 0);
        assertEq(token.balanceOf(challenger), challengerAfterDispute + BOND);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Finalized));
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.expireDispute(id);
        vm.prank(arbiter);
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.resolve(id, true, bytes32(0));
    }

    /// Bug bounty report of 2026-11-14: a client disputes its own approved job at the last moment
    /// of the challenge window to run it past its deadline into a refund. The arbiter's deadline
    /// comes first, so the approval settles and the refund is no longer possible.
    function test_lateSelfDisputeCannotRunTheJobIntoARefund() public {
        // The shortest job the evaluator allows: the deadline leaves exactly the vote window and
        // two challenge windows after the vote starts.
        uint256 id = _create(address(ev), VOTE_WINDOW + 2 * uint256(WINDOW));
        vm.prank(client);
        ev.configure(id, _reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        _acceptAll(id);
        _submit(id);
        // The vote starts now and the decision comes at the last second of the vote window.
        _vote(id, v1, true);
        vm.warp(block.timestamp + VOTE_WINDOW - 1);
        _vote(id, v2, true);
        uint256 challengeEnds = ev.getVerdict(id).challengeEnds;

        vm.prank(client);
        token.approve(address(ev), type(uint256).max);
        vm.warp(challengeEnds - 1);
        vm.prank(client);
        ev.dispute(id, EVIDENCE);

        vm.prank(client);
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.claimRefund(id);

        vm.warp(ev.arbiterDeadline(id));
        uint256 providerBefore = token.balanceOf(provider);
        vm.prank(provider);
        ev.expireDispute(id);
        assertEq(token.balanceOf(provider), providerBefore + BUDGET);

        vm.warp(jobs.getJob(id).expiredAt);
        vm.prank(client);
        vm.expectRevert(ARLJobs.WrongStatus.selector);
        jobs.claimRefund(id);
    }

    function test_expireDisputeAfterTheJobDeadlineRefundsTheClient() public {
        // Nobody closes the dispute in time: past the job's deadline the escrow can only go back
        // to the client, whether expireDispute refunds it or the client already claimed it.
        uint256 a = _approved();
        vm.prank(challenger);
        ev.dispute(a, EVIDENCE);
        uint256 b = _approved();
        vm.prank(challenger);
        ev.dispute(b, EVIDENCE);
        vm.warp(jobs.getJob(a).expiredAt);

        uint256 clientBefore = token.balanceOf(client);
        ev.expireDispute(a);
        assertEq(token.balanceOf(client), clientBefore + BUDGET);
        assertEq(uint256(_status(a)), uint256(ARLJobs.JobStatus.Expired));

        jobs.claimRefund(b);
        ev.expireDispute(b);
        assertEq(token.balanceOf(client), clientBefore + 2 * BUDGET);
        assertEq(uint256(_phase(b)), uint256(ARLVerifiedEvaluator.Phase.Finalized));
        assertEq(_lockedTotal(), 0);
    }

    function test_RevertWhen_ExpireDisputeNotDisputed() public {
        uint256 id = _approved();
        vm.warp(block.timestamp + 60 days);
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.expireDispute(id);
    }

    // ---------------------------------------------------------------- economic attacks

    /// Cartel: a threshold of validators approves work that is wrong. When the job follows the
    /// policy rule `threshold x bond >= budget`, the overturned approval burns at least the
    /// job's budget, the client is refunded and the member outside the cartel loses nothing.
    function test_economic_cartelBurnsAtLeastTheBudget() public {
        ARLVerifiedEvaluator.Config memory cfg = _reexec();
        cfg.bond = uint96(BUDGET / cfg.threshold);
        uint256 id = _ready(cfg);
        uint256 bond = ev.getVerdict(id).bond;
        _vote(id, v1, true);
        _vote(id, v2, true);
        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);

        uint256 clientBefore = token.balanceOf(client);
        uint256 providerBefore = token.balanceOf(provider);
        vm.prank(arbiter);
        ev.resolve(id, false, keccak256("re-ran: output differs"));

        assertGe(token.balanceOf(SINK), BUDGET);
        assertEq(token.balanceOf(SINK), 2 * bond);
        assertEq(ev.stakeOf(v1), STAKE - bond);
        assertEq(ev.stakeOf(v2), STAKE - bond);
        assertEq(ev.stakeOf(v3), STAKE);
        assertEq(token.balanceOf(client), clientBefore + BUDGET);
        assertEq(token.balanceOf(provider), providerBefore);
        assertEq(_lockedTotal(), 0);
    }

    /// Sybil: one operator runs every seat of a committee under different addresses. Each
    /// address locks its own bond, the same stake cannot back a second job at the same time, and
    /// every address that approved the wrong work loses its bond.
    function test_economic_sybilIdentitiesEachLockAndLoseTheirOwnBond() public {
        address[] memory sybils = new address[](3);
        for (uint256 i; i < sybils.length; ++i) {
            sybils[i] = makeAddr(string.concat("sybil", vm.toString(i)));
            vm.prank(launchSafe);
            token.transfer(sybils[i], BOND);
            vm.startPrank(sybils[i]);
            token.approve(address(ev), type(uint256).max);
            ev.stake(BOND);
            vm.stopPrank();
        }
        ARLVerifiedEvaluator.Config memory cfg =
            _cfg(ARLVerifiedEvaluator.Tier.Reexecution, sybils, 2);
        uint256 id = _configured(cfg);
        _approveCommittee(id);
        _fund(id, BUDGET);
        _acceptAll(id);
        for (uint256 i; i < sybils.length; ++i) {
            assertEq(ev.lockedOf(sybils[i]), BOND);
        }

        uint256 other = _configured(cfg);
        _approveCommittee(other);
        _fund(other, BUDGET);
        vm.prank(sybils[0]);
        vm.expectRevert(ARLVerifiedEvaluator.InsufficientStake.selector);
        ev.accept(other);
        vm.prank(sybils[0]);
        vm.expectRevert(ARLVerifiedEvaluator.InsufficientStake.selector);
        ev.unstake(1);

        _submit(id);
        _vote(id, sybils[0], true);
        _vote(id, sybils[1], true);
        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);
        uint256 clientBefore = token.balanceOf(client);
        vm.prank(arbiter);
        ev.resolve(id, false, keccak256("re-ran: output differs"));

        assertEq(ev.stakeOf(sybils[0]), 0);
        assertEq(ev.stakeOf(sybils[1]), 0);
        assertEq(ev.stakeOf(sybils[2]), BOND);
        assertEq(token.balanceOf(SINK), 2 * uint256(BOND));
        assertEq(token.balanceOf(client), clientBefore + BUDGET);
    }

    /// Challenge window: at no moment inside the window can the approval be paid out, and a
    /// challenge is accepted at every such moment.
    function testFuzz_economic_noPayoutInsideTheChallengeWindow(uint64 elapsed) public {
        uint256 id = _approved();
        elapsed = uint64(bound(elapsed, 0, WINDOW - 1));
        vm.warp(block.timestamp + elapsed);

        uint256 providerBefore = token.balanceOf(provider);
        vm.expectRevert(ARLVerifiedEvaluator.ChallengeWindowOpen.selector);
        ev.finalize(id);
        assertEq(token.balanceOf(provider), providerBefore);

        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Disputed));
        vm.warp(block.timestamp + WINDOW);
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.finalize(id);
        assertEq(token.balanceOf(provider), providerBefore);
    }

    // ---------------------------------------------------------------- bonds in a deny-list token (M-03)

    /// Security report 2026-12-14, M-03: on the USDC chains the bonds are USDC. A challenger that
    /// gets blacklisted during its dispute must not freeze the ruling or the other bonds.
    function _usdBondsJob() internal returns (uint256 id) {
        dusd = new MockDenyUsd();
        jobs =
            new ARLJobs(IERC20(address(dusd)), address(identity), address(reputation), address(0));
        ev = new ARLVerifiedEvaluator(
            jobs,
            arbiter,
            MIN_WINDOW,
            MIN_BOND,
            identity,
            rep,
            IERC20(address(dusd)),
            address(0),
            address(0)
        );
        address[3] memory validators = [v1, v2, v3];
        for (uint256 i; i < validators.length; ++i) {
            dusd.mint(validators[i], STAKE);
            vm.startPrank(validators[i]);
            dusd.approve(address(ev), type(uint256).max);
            ev.stake(STAKE);
            vm.stopPrank();
        }
        dusd.mint(challenger, STAKE);
        vm.prank(challenger);
        dusd.approve(address(ev), type(uint256).max);
        id = _denyJob(7 days);
        _vote(id, v1, true);
        _vote(id, v2, true);
        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);
    }

    function test_expireDisputeCreditsTheBondWhenTheTokenRefusesTheChallenger() public {
        uint256 id = _usdBondsJob();
        uint256 bond = ev.getVerdict(id).bond;
        dusd.deny(challenger, true);
        vm.warp(ev.arbiterDeadline(id));

        vm.expectEmit(address(ev));
        emit ARLVerifiedEvaluator.BondCredited(id, challenger, bond);
        vm.prank(stranger);
        ev.expireDispute(id);

        // The approval stands, every bond is free, the challenger's bond waits in its stake.
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Completed));
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Finalized));
        assertEq(_lockedTotal(), 0);
        assertEq(ev.stakeOf(challenger), bond);
        assertEq(ev.lockedOf(challenger), 0);

        // The challenger withdraws it to another address.
        address other = makeAddr("challengerOther");
        vm.prank(challenger);
        ev.unstakeTo(other, bond);
        assertEq(dusd.balanceOf(other), bond);
        assertEq(ev.stakeOf(challenger), 0);
    }

    function test_resolveOverturnCreditsTheBondWhenTheTokenRefusesTheChallenger() public {
        uint256 id = _usdBondsJob();
        uint256 bond = ev.getVerdict(id).bond;
        dusd.deny(challenger, true);
        vm.warp(ev.getVerdict(id).challengeEnds);

        vm.expectEmit(address(ev));
        emit ARLVerifiedEvaluator.BondCredited(id, challenger, bond);
        vm.prank(arbiter);
        ev.resolve(id, false, bytes32(0));

        // The arbiter overturned the approval: the client is refunded, the approvers are slashed,
        // nothing stays locked, and the challenger's bond waits in its stake.
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Rejected));
        assertEq(dusd.balanceOf(client), USD_BUDGET);
        assertEq(_lockedTotal(), 0);
        assertEq(ev.stakeOf(challenger), bond);
    }

    function test_returnedBondIsSentWhenTheTokenAccepts() public {
        uint256 id = _usdBondsJob();
        uint256 bond = ev.getVerdict(id).bond;
        uint256 before = dusd.balanceOf(challenger);
        vm.warp(ev.arbiterDeadline(id));
        ev.expireDispute(id);
        assertEq(dusd.balanceOf(challenger), before + bond);
        assertEq(ev.stakeOf(challenger), 0);
    }

    function test_RevertWhen_UnstakeToZeroAddress() public {
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.ZeroAddress.selector);
        ev.unstakeTo(address(0), 1);
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.ZeroAddress.selector);
        ev.unstakeTo(address(ev), 1);
    }

    function test_unstakeToSendsFreeStake() public {
        address other = makeAddr("v1Other");
        vm.prank(v1);
        ev.unstakeTo(other, STAKE);
        assertEq(token.balanceOf(other), STAKE);
        assertEq(ev.stakeOf(v1), 0);
    }

    /// `unstakeTo` never sends the stake to an address of the system where it would be
    /// stranded. The stake token differs from the payment token here, so both are checked.
    /// A normal wallet still works.
    function test_RevertWhen_UnstakeToASystemAddress() public {
        MockUsd usd = new MockUsd();
        ARLVerifiedEvaluator usdEv = new ARLVerifiedEvaluator(
            jobs,
            arbiter,
            MIN_WINDOW,
            MIN_BOND,
            identity,
            rep,
            IERC20(address(usd)),
            address(0),
            address(0)
        );
        usd.mint(v1, STAKE);
        vm.startPrank(v1);
        usd.approve(address(usdEv), STAKE);
        usdEv.stake(STAKE);
        vm.stopPrank();

        address[8] memory bad = [
            address(0),
            address(usdEv),
            address(jobs),
            address(usd), // stake token
            address(token), // payment token
            address(identity),
            address(reputation),
            SINK
        ];
        for (uint256 i; i < bad.length; ++i) {
            vm.prank(v1);
            vm.expectRevert(ARLVerifiedEvaluator.ZeroAddress.selector);
            usdEv.unstakeTo(bad[i], 1);
        }
        assertEq(usdEv.stakeOf(v1), STAKE);

        address other = makeAddr("v1Other");
        vm.prank(v1);
        usdEv.unstakeTo(other, STAKE);
        assertEq(usd.balanceOf(other), STAKE);
        assertEq(usdEv.stakeOf(v1), 0);
    }

    /// Whichever system address is picked, `unstakeTo` does not accept it.
    function testFuzz_unstakeToIsNeverASystemAddress(uint256 pick) public {
        address[7] memory bad = [
            address(0),
            address(ev),
            address(jobs),
            address(token), // stake and payment token
            address(identity),
            address(reputation),
            SINK
        ];
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.ZeroAddress.selector);
        ev.unstakeTo(bad[pick % bad.length], 1);
        assertEq(ev.stakeOf(v1), STAKE);
    }

    /// The escrow knows the system addresses itself, fixed in its constructor: a claim on a
    /// job evaluated here never goes to the registries, the slash sink or the stake token.
    function test_RevertWhen_ClaimRecipientIsASystemAddressOfTheEvaluator() public {
        vm.prank(client);
        uint256 id =
            jobs.createJob(provider, address(ev), block.timestamp + 1 days, "job", address(0));
        vm.prank(provider);
        jobs.setBudget(id, BUDGET, "");
        vm.prank(client);
        jobs.fund(id, BUDGET, "");
        vm.warp(block.timestamp + 1 days);

        address[7] memory bad = [
            address(0),
            address(jobs),
            address(ev),
            address(token),
            address(identity),
            address(reputation),
            SINK
        ];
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

    // ---------------------------------------------------------------- v11 sweep (2026-12-19)

    /// Security reports 2026-11-16 and 2026-12-01: an approval must name the deliverable the
    /// provider submitted, so no approval can stand for other work and none can split the vote.
    function test_RevertWhen_ApprovalNamesAnotherDeliverable() public {
        uint256 id = _submitted();
        assertEq(jobs.deliverableOf(id), WORK);
        vm.prank(v1);
        vm.expectRevert(ARLVerifiedEvaluator.DeliverableMismatch.selector);
        ev.vote(id, true, keccak256("garbage"), EVIDENCE);
        // The honest approvals still reach the threshold.
        _vote(id, v2, true);
        _vote(id, v3, true);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Approved));
        assertEq(ev.getVerdict(id).deliverable, WORK);
        // A rejection does not name a deliverable and is never refused for it.
        uint256 other = _submitted();
        vm.prank(v1);
        ev.vote(other, false, keccak256("anything"), EVIDENCE);
        assertEq(ev.voteOf(other, v1), 4);
    }

    /// Security report 2026-11-20 still holds: the upheld hash must be one a member approved.
    function test_RevertWhen_ResolveUpholdsAHashNobodyApproved() public {
        uint256 id = _submitted();
        _vote(id, v1, true);
        _vote(id, v2, false);
        _vote(id, v3, false);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Rejected));
        vm.prank(provider);
        ev.dispute(id, EVIDENCE);
        vm.prank(arbiter);
        vm.expectRevert(ARLVerifiedEvaluator.DeliverableMismatch.selector);
        ev.resolve(id, true, keccak256("typo"));
        vm.prank(arbiter);
        ev.resolve(id, true, WORK);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Completed));
        assertEq(ev.stakeOf(v1), STAKE);
        assertEq(ev.stakeOf(v2), STAKE - BOND);
        assertEq(ev.stakeOf(v3), STAKE - BOND);
        assertEq(_lockedTotal(), 0);
    }

    /// Security reports 2026-12-18 and 2026-12-19: a contract of the system can never accept, so
    /// configure refuses it as a committee member.
    function test_RevertWhen_CommitteeNamesASystemContract() public {
        address[6] memory bad = [
            address(ev), address(jobs), SINK, address(token), address(identity), address(reputation)
        ];
        for (uint256 i; i < bad.length; ++i) {
            address[] memory c = _committee3();
            c[2] = bad[i];
            uint256 id = _create(address(ev), 7 days);
            vm.prank(client);
            vm.expectRevert(ARLVerifiedEvaluator.BadCommittee.selector);
            ev.configure(id, _cfg(ARLVerifiedEvaluator.Tier.Reexecution, c, 2));
        }
    }

    /// Security report 2026-12-19: approving the evaluator after the committee was approved made
    /// the registry refuse the rejection. The refusal is counted in `unrecordedOf`, kept pending,
    /// and anyone writes it once the registry accepts.
    function test_refusedFeedbackStaysVisibleAndCanBeRetried() public {
        uint256 id = _submitted();
        reputation.setMode(1); // the provider approved the evaluator: the registry refuses
        _vote(id, v1, false);
        _vote(id, v2, false);
        vm.warp(ev.getVerdict(id).challengeEnds);
        vm.expectEmit(address(ev));
        emit ARLVerifiedEvaluator.FeedbackFailed(id, AGENT);
        ev.finalize(id);
        (, uint64 rejected) = ev.outcomesOf(AGENT);
        assertEq(rejected, 1);
        assertEq(ev.unrecordedOf(AGENT), 1);
        assertEq(ev.feedbackPending(id), 2);
        vm.prank(stranger);
        vm.expectRevert(ARLVerifiedEvaluator.FeedbackRefused.selector);
        ev.retryFeedback(id);
        reputation.setMode(0);
        vm.expectEmit(address(ev));
        emit ARLVerifiedEvaluator.FeedbackRetried(id, AGENT);
        vm.prank(stranger);
        ev.retryFeedback(id);
        assertEq(reputation.count(), 1);
        assertEq(reputation.lastValue(), 0);
        assertEq(ev.unrecordedOf(AGENT), 0);
        assertEq(ev.feedbackPending(id), 0);
        // Once written, it cannot be written again, and the count is unchanged.
        vm.expectRevert(ARLVerifiedEvaluator.WrongPhase.selector);
        ev.retryFeedback(id);
        (, rejected) = ev.outcomesOf(AGENT);
        assertEq(rejected, 1);
    }

    /// Security report 2026-12-14 (M-02): work handed in while a vote still fitted, and no member
    /// started or cast one. Once the vote can no longer fit, the members who accepted are slashed
    /// as absent, before the deadline (release) and after it (release after claimRefund).
    function test_membersWhoLetASubmittedJobLapseAreSlashed() public {
        uint256 id = _submitted();
        ARLVerifiedEvaluator.Config memory cfg = ev.getConfig(id);
        uint256 expiry = jobs.getJob(id).expiredAt;
        assertEq(jobs.submittedAt(id), block.timestamp);
        vm.warp(expiry - cfg.voteWindow - 2 * uint256(cfg.challengeWindow) + 1);
        ev.release(id);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Failed));
        assertEq(_lockedTotal(), 0);
        assertEq(ev.stakeOf(v1) + ev.stakeOf(v2) + ev.stakeOf(v3), 3 * (STAKE - BOND));
        assertEq(token.balanceOf(SINK), 3 * uint256(BOND));
        assertEq(ev.voteOf(id, v1), 5);

        uint256 other = _submitted();
        vm.warp(jobs.getJob(other).expiredAt);
        jobs.claimRefund(other);
        ev.release(other);
        assertEq(uint256(_phase(other)), uint256(ARLVerifiedEvaluator.Phase.Failed));
        assertEq(ev.stakeOf(v1), STAKE - 2 * uint256(BOND));
    }

    // ---------------------------------------------------------------- arbiter deadline

    /// One second past the close the ruling is gone for good, and the same second already
    /// belongs to `expireDispute`: the approval stands and the provider is paid.
    function test_resolveOneSecondAfterTheArbiterDeadlineRevertsAndExpireSettles() public {
        uint256 id = _approved();
        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);
        uint256 challengerAfterDispute = token.balanceOf(challenger);
        uint256 providerBefore = token.balanceOf(provider);

        vm.warp(ev.arbiterDeadline(id) + 1);
        vm.prank(arbiter);
        vm.expectRevert(ARLVerifiedEvaluator.ArbiterWindowClosed.selector);
        ev.resolve(id, false, bytes32(0));
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Disputed));

        ev.expireDispute(id);
        assertEq(token.balanceOf(provider), providerBefore + BUDGET);
        assertEq(token.balanceOf(challenger), challengerAfterDispute + BOND);
        assertEq(token.balanceOf(SINK), 0);
        assertEq(_lockedTotal(), 0);
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Finalized));
    }

    /// A ruling in the last open second still settles by the ruling, not by the deadline:
    /// overturning a rejection pays the provider and burns the rejecters' bonds.
    function test_resolveOverturnInTheLastOpenSecondPaysTheProvider() public {
        uint256 id = _rejected();
        vm.prank(provider);
        ev.dispute(id, EVIDENCE);
        uint256 providerBefore = token.balanceOf(provider);
        uint256 clientBefore = token.balanceOf(client);

        vm.warp(ev.arbiterDeadline(id) - 1);
        vm.prank(arbiter);
        ev.resolve(id, true, WORK);

        // The budget, plus the provider's own dispute bond back.
        assertEq(token.balanceOf(provider), providerBefore + BUDGET + BOND);
        assertEq(token.balanceOf(client), clientBefore);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Completed));
        assertEq(ev.stakeOf(v1), STAKE - BOND);
        assertEq(ev.stakeOf(v2), STAKE - BOND);
        assertEq(ev.stakeOf(v3), STAKE);
        assertEq(token.balanceOf(SINK), 2 * uint256(BOND));
        assertEq(_lockedTotal(), 0);
    }

    /// The same last second, upholding a rejection: the client is refunded and the
    /// challenger's bond is burned, exactly as an early ruling would do.
    function test_resolveUpholdInTheLastOpenSecondRefundsTheClient() public {
        uint256 id = _rejected();
        vm.prank(provider);
        ev.dispute(id, EVIDENCE);
        uint256 clientBefore = token.balanceOf(client);

        vm.warp(ev.arbiterDeadline(id) - 1);
        vm.prank(arbiter);
        ev.resolve(id, false, bytes32(0));

        assertEq(token.balanceOf(client), clientBefore + BUDGET);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Rejected));
        assertEq(token.balanceOf(SINK), BOND);
        assertEq(ev.stakeOf(v1), STAKE);
        assertEq(ev.stakeOf(v2), STAKE);
        assertEq(_lockedTotal(), 0);
    }

    /// Around the close, exactly one of the two paths is open at any second: before it the
    /// arbiter can rule and nobody can expire the dispute, from it on the reverse holds.
    function testFuzz_exactlyOneDisputePathOpenAroundTheDeadline(int256 offset) public {
        offset = bound(offset, -2 days, 2 days);
        uint256 id = _approved();
        vm.prank(challenger);
        ev.dispute(id, EVIDENCE);
        uint256 closes = ev.arbiterDeadline(id);
        vm.warp(uint256(int256(closes) + offset));

        if (offset < 0) {
            vm.expectRevert(ARLVerifiedEvaluator.ArbiterWindowOpen.selector);
            ev.expireDispute(id);
            vm.prank(arbiter);
            ev.resolve(id, true, bytes32(0));
        } else {
            vm.prank(arbiter);
            vm.expectRevert(ARLVerifiedEvaluator.ArbiterWindowClosed.selector);
            ev.resolve(id, true, bytes32(0));
            ev.expireDispute(id);
        }
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Finalized));
        assertEq(_lockedTotal(), 0);
    }

    /// The shortest job the evaluator allows, rejected and disputed in the last second of
    /// the challenge window: the dispute still closes before the job's deadline, the client
    /// is refunded and nobody is slashed for the arbiter's silence.
    function test_lateDisputeOnTheShortestJobRefundsBeforeTheDeadline() public {
        uint256 id = _create(address(ev), VOTE_WINDOW + 2 * uint256(WINDOW));
        vm.prank(client);
        ev.configure(id, _reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        _acceptAll(id);
        _submit(id);
        _vote(id, v1, false);
        vm.warp(block.timestamp + VOTE_WINDOW - 1);
        _vote(id, v2, false);

        vm.warp(ev.getVerdict(id).challengeEnds - 1);
        vm.prank(provider);
        ev.dispute(id, EVIDENCE);
        assertLt(ev.arbiterDeadline(id), jobs.getJob(id).expiredAt);

        vm.warp(ev.arbiterDeadline(id));
        uint256 clientBefore = token.balanceOf(client);
        ev.expireDispute(id);
        assertEq(token.balanceOf(client), clientBefore + BUDGET);
        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Rejected));
        assertEq(token.balanceOf(SINK), 0);
        assertEq(ev.stakeOf(v1), STAKE);
        assertEq(ev.stakeOf(v2), STAKE);
        assertEq(_lockedTotal(), 0);
    }

    /// The token refuses the provider while the arbiter upholds an approval: the ruling
    /// still lands, the payment waits as unpaid and the challenger's bond is burned.
    function test_resolveUpholdDefersPaymentWhenTheTokenRefusesTheProvider() public {
        uint256 id = _usdBondsJob();
        uint256 bond = ev.getVerdict(id).bond;
        dusd.deny(provider, true);
        vm.warp(ev.arbiterDeadline(id) - 1);

        vm.expectEmit(address(jobs));
        emit ARLJobs.PaymentDeferred(id, provider, USD_BUDGET);
        vm.prank(arbiter);
        ev.resolve(id, true, bytes32(0));

        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Completed));
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Finalized));
        assertEq(jobs.unpaidOf(id), USD_BUDGET);
        assertEq(dusd.balanceOf(SINK), bond);
        assertEq(_lockedTotal(), 0);

        address other = makeAddr("providerOther");
        vm.prank(provider);
        jobs.claimPaymentTo(id, other);
        assertEq(dusd.balanceOf(other), USD_BUDGET);
        assertEq(jobs.unpaidOf(id), 0);
    }

    /// The token refuses the client while the arbiter overturns an approval: the refund
    /// waits as owed, the approvers are still slashed and the challenger gets its bond back.
    function test_resolveOverturnDefersRefundWhenTheTokenRefusesTheClient() public {
        uint256 id = _usdBondsJob();
        uint256 bond = ev.getVerdict(id).bond;
        uint256 challengerBefore = dusd.balanceOf(challenger);
        dusd.deny(client, true);
        vm.warp(ev.arbiterDeadline(id) - 1);

        vm.expectEmit(address(jobs));
        emit ARLJobs.RefundDeferred(id, client, USD_BUDGET);
        vm.prank(arbiter);
        ev.resolve(id, false, bytes32(0));

        assertEq(uint256(_status(id)), uint256(ARLJobs.JobStatus.Rejected));
        assertEq(uint256(_phase(id)), uint256(ARLVerifiedEvaluator.Phase.Finalized));
        assertEq(jobs.refundOwedOf(id), USD_BUDGET);
        assertEq(dusd.balanceOf(SINK), 2 * bond);
        assertEq(dusd.balanceOf(challenger), challengerBefore + bond);
        assertEq(_lockedTotal(), 0);

        address other = makeAddr("clientOther");
        vm.prank(client);
        jobs.claimRefundTo(id, other);
        assertEq(dusd.balanceOf(other), USD_BUDGET);
        assertEq(jobs.refundOwedOf(id), 0);
    }

    /// Task 3 / draft PR 616: absent marking in release only when voting could have run.
    /// A submission too late for the vote span leaves accepted members unslashed.
    function test_releaseLateSubmissionDoesNotSlashAbsent() public {
        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        _acceptAll(id);
        // Submit when the vote span no longer fits before the deadline.
        vm.warp(jobs.getJob(id).expiredAt - 1 hours);
        _submit(id);
        ev.release(id);
        assertEq(ev.stakeOf(v1), STAKE);
        assertEq(ev.stakeOf(v2), STAKE);
        assertEq(ev.stakeOf(v3), STAKE);
        assertEq(token.balanceOf(SINK), 0);
        assertEq(_lockedTotal(), 0);
    }

    /// Submitted on time, nobody starts voting, release after the fit closes slashes absentees:
    /// any accepted member could have started the vote by voting.
    function test_releaseMissedVoteSlashesAbsent() public {
        uint256 id = _submitted();
        uint256 span = uint256(VOTE_WINDOW) + 2 * uint256(WINDOW);
        vm.warp(jobs.getJob(id).expiredAt - span + 1);
        ev.release(id);
        assertEq(token.balanceOf(SINK), 3 * BOND);
        assertEq(_lockedTotal(), 0);
    }

    /// Task 3 item 2a/2c: submitted at exactly expiredAt - span. Voting fits only in that
    /// one second, so absent members are not slashed (draft PR 616 boundary).
    function test_releaseExactBoundarySubmissionDoesNotSlashAbsent() public {
        uint256 id = _submitted();
        uint256 span = uint256(VOTE_WINDOW) + 2 * uint256(WINDOW);
        // Rebuild at the boundary: a fresh job submitted exactly at expiredAt - span.
        uint256 id2 = _configured(_reexec());
        _approveCommittee(id2);
        _fund(id2, BUDGET);
        _acceptAll(id2);
        vm.warp(jobs.getJob(id2).expiredAt - span);
        _submit(id2);
        vm.warp(block.timestamp + 1);
        ev.release(id2);
        assertEq(ev.stakeOf(v1), STAKE);
        assertEq(ev.stakeOf(v2), STAKE);
        assertEq(ev.stakeOf(v3), STAKE);
        assertEq(token.balanceOf(SINK), 0);
        assertEq(_lockedTotal(), 3 * BOND, "first job still locked");
        id;
    }

    /// Task 3 item 2b: configure late on a Submitted job, accept at the exact fits boundary.
    function test_releaseLateConfigureExactBoundaryDoesNotSlashAbsent() public {
        uint256 id = _create(address(ev), 7 days);
        _fund(id, BUDGET);
        _submit(id);
        uint256 span = uint256(VOTE_WINDOW) + 2 * uint256(WINDOW);
        vm.warp(jobs.getJob(id).expiredAt - span);
        vm.prank(client);
        ev.configure(id, _reexec());
        _approveCommittee(id);
        _acceptAll(id);
        vm.warp(block.timestamp + 1);
        ev.release(id);
        assertEq(ev.stakeOf(v1), STAKE);
        assertEq(token.balanceOf(SINK), 0);
        assertEq(_lockedTotal(), 0);
    }

    /// Security reports 2026-12-19 and 2026-12-25: work handed in a few seconds before the
    /// vote span stops fitting left members no real time to start a vote. An absent member is
    /// slashed only when a whole vote window was open to it.
    function test_releaseSubmissionSecondsBeforeCutoffDoesNotSlashAbsent() public {
        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        _acceptAll(id);
        uint256 cutoff = jobs.getJob(id).expiredAt - (uint256(VOTE_WINDOW) + 2 * uint256(WINDOW));
        vm.warp(cutoff - 10);
        _submit(id);
        vm.warp(cutoff + 1);
        ev.release(id);
        assertEq(ev.stakeOf(v1), STAKE);
        assertEq(ev.stakeOf(v2), STAKE);
        assertEq(ev.stakeOf(v3), STAKE);
        assertEq(token.balanceOf(SINK), 0);
        assertEq(_lockedTotal(), 0);
    }

    /// One second short of a whole vote window slashes nobody; a whole window does.
    function test_releaseAbsentNeedsWholeVoteWindow() public {
        uint256 span = uint256(VOTE_WINDOW) + 2 * uint256(WINDOW);
        uint256 short = _configured(_reexec());
        _approveCommittee(short);
        _fund(short, BUDGET);
        _acceptAll(short);
        uint256 cutoff = jobs.getJob(short).expiredAt - span;
        vm.warp(cutoff - VOTE_WINDOW + 1);
        _submit(short);
        vm.warp(cutoff + 1);
        ev.release(short);
        assertEq(token.balanceOf(SINK), 0, "one second short: no slash");

        uint256 whole = _configured(_reexec());
        _approveCommittee(whole);
        _fund(whole, BUDGET);
        _acceptAll(whole);
        cutoff = jobs.getJob(whole).expiredAt - span;
        vm.warp(cutoff - VOTE_WINDOW);
        _submit(whole);
        vm.warp(cutoff + 1);
        ev.release(whole);
        assertEq(token.balanceOf(SINK), 3 * BOND, "a whole window: slash");
        assertEq(_lockedTotal(), 0);
    }

    /// A member that accepted with less than a vote window left is not absent, the others are.
    function test_releaseLateAcceptanceIsNotAbsent() public {
        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        vm.prank(v1);
        ev.accept(id);
        vm.prank(v2);
        ev.accept(id);
        _submit(id);
        uint256 cutoff = jobs.getJob(id).expiredAt - (uint256(VOTE_WINDOW) + 2 * uint256(WINDOW));
        vm.warp(cutoff - VOTE_WINDOW + 1);
        vm.prank(v3);
        ev.accept(id);
        vm.warp(cutoff + 1);
        ev.release(id);
        assertEq(ev.stakeOf(v1), STAKE - BOND);
        assertEq(ev.stakeOf(v2), STAKE - BOND);
        assertEq(ev.stakeOf(v3), STAKE, "accepted too late to be absent");
        assertEq(token.balanceOf(SINK), 2 * BOND);
        assertEq(_lockedTotal(), 0);
    }

    function testFuzz_releaseAbsentOnlyWhenVoteFitted(uint256 slack) public {
        slack = bound(slack, 0, 2 days);
        uint256 id = _configured(_reexec());
        _approveCommittee(id);
        _fund(id, BUDGET);
        _acceptAll(id);
        uint256 span = uint256(VOTE_WINDOW) + 2 * uint256(WINDOW);
        vm.warp(jobs.getJob(id).expiredAt - span - slack);
        _submit(id);
        vm.warp(jobs.getJob(id).expiredAt - span + 1);
        ev.release(id);
        if (slack < VOTE_WINDOW) {
            assertEq(token.balanceOf(SINK), 0, "less than a vote window: no slash");
        } else {
            assertEq(token.balanceOf(SINK), 3 * BOND, "a whole vote window: slash");
        }
        assertEq(_lockedTotal(), 0);
    }
}
