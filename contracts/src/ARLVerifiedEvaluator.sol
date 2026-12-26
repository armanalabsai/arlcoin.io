// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.36;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

import {ARLJobs} from "./ARLJobs.sol";

/// @title ERC-8004 identity registry (subset)
/// @author Alazdg
/// @notice The subset of the ERC-8004 IdentityRegistry used here (an ERC-721).
/// @dev Only `ownerOf` is called, to find the address that owns a validator's agent id.
interface IERC8004Identity {
    /// @notice Owner of an agent id.
    /// @param agentId The ERC-8004 agent id.
    /// @return The address that owns the agent id.
    function ownerOf(uint256 agentId) external view returns (address);

    /// @notice Address approved for one agent id (ERC-721).
    function getApproved(uint256 agentId) external view returns (address);

    /// @notice Whether `operator` may manage every agent of `owner` (ERC-721).
    function isApprovedForAll(address owner, address operator) external view returns (bool);
}

/// @title ERC-8004 reputation registry (subset)
/// @author Alazdg
/// @notice The subset of the ERC-8004 ReputationRegistry used here.
/// @dev Only `giveFeedback` is called, to record a job's outcome for its provider.
interface IERC8004Reputation {
    /// @notice Records feedback for an agent.
    /// @param agentId The ERC-8004 agent id that receives the feedback.
    /// @param value The feedback value, scaled by `valueDecimals`.
    /// @param valueDecimals Decimals of `value`.
    /// @param tag1 First tag.
    /// @param tag2 Second tag.
    /// @param endpoint Endpoint the feedback refers to.
    /// @param feedbackURI URI of the feedback details.
    /// @param feedbackHash Hash of the feedback details.
    function giveFeedback(
        uint256 agentId,
        int128 value,
        uint8 valueDecimals,
        string calldata tag1,
        string calldata tag2,
        string calldata endpoint,
        string calldata feedbackURI,
        bytes32 feedbackHash
    ) external;
}

/// @title ARL verified evaluator: a staked validator committee as the ERC-8183 evaluator
/// @author Alazdg
/// @notice An `ARLJobs` client names this contract as the job's evaluator and, while the job is
/// Open, proposes a committee of staked validators, a threshold, a bond floor and the job's vote
/// and challenge windows. The provider approves the committee, so neither side picks it alone.
/// Once the job is funded, each member accepts, locking a bond in the stake token. When the stake
/// token is the job's payment token the bond is the larger of the floor and a tenth of the budget;
/// when it is another token (for example an escrow paid in USDC with bonds in ARL) the budget
/// cannot be compared with the bond, and the bond is the job's floor. After the provider submits, members check the
/// work (re-execute it, or check a TEE or proof attestation, as the job's spec says) and vote
/// within the vote window. Once the threshold approves, or approval can no longer be reached, the
/// decision waits out the challenge window; without a dispute anyone finalizes it: the escrow goes
/// to the provider (approved) or back to the client (rejected), and the outcome is written to the
/// provider's ERC-8004 reputation. With a dispute, the arbiter rules; the bonds of the validators
/// who voted for the overturned decision, or the challenger's bond if the decision stands, are
/// burned. If the vote window ends undecided, the bonds of members who accepted but did not vote
/// are burned and the client is refunded.
///
/// Trust bounds:
/// - no owner and no upgrade; every parameter is fixed at deployment or per job within bounds;
/// - the arbiter only rules on disputed jobs, can only pay the escrow to the client or the
///   provider, and never receives slashed bonds (they are burned), so it cannot profit from a
///   ruling;
/// - the whole evaluation fits before the job's deadline: voting can only start, and members can
///   only accept before it starts, while the vote window and two challenge windows still end
///   before it; once it has started, members can still accept until the vote window ends, so
///   starting the vote never shuts out a member who has not accepted yet. A decision
///   therefore ends its challenge window at least one challenge window before the deadline, and
///   anyone can finalize it in that time;
/// - at the deadline `ARLJobs` closes the job: the escrow of a job that was not settled goes back
///   to the client through `claimRefund`, and `release` unlocks every bond here: no state can lock
///   funds, and the outcome never depends on which transaction lands first.
/// @dev Every parameter that bounds a job is immutable; every function that moves tokens is
/// `nonReentrant`.
contract ARLVerifiedEvaluator is ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    /// @notice Fallback: one validator (low value or low volume). Checked: a re-execution or an
    /// attestation (TEE quote, proof) checked by a majority committee of at least two.
    enum Tier {
        Fallback,
        Reexecution,
        Attested
    }

    enum Phase {
        None,
        Configured,
        Approved,
        Rejected,
        Disputed,
        Finalized,
        Released,
        Failed
    }

    struct Config {
        Tier tier;
        uint8 threshold;
        uint64 voteWindow;
        uint64 challengeWindow;
        uint96 bond;
        uint256 providerAgentId;
        bytes32 specHash;
        address[] committee;
    }

    struct Verdict {
        Phase phase;
        bool providerApproved;
        uint8 approvals;
        uint8 rejections;
        uint8 topApprovals;
        uint64 voteEnds;
        uint64 challengeEnds;
        address challenger;
        uint256 bond;
        bytes32 deliverable;
        bytes32 voteHash;
    }

    /// @notice Largest committee a job can name.
    uint256 public constant MAX_COMMITTEE = 7;
    /// @notice The bond is at least this share of the job's budget, in basis points (10%).
    uint256 public constant BOND_BPS = 1_000;
    /// @notice Bounds of the per-job vote window.
    uint64 public constant MIN_VOTE_WINDOW = 10 minutes;
    uint64 public constant MAX_VOTE_WINDOW = 7 days;
    /// @notice Upper bound of the per-job challenge window.
    uint64 public constant MAX_CHALLENGE_WINDOW = 30 days;
    /// @notice Where slashed bonds go: an address nobody controls.
    address public constant SLASH_SINK = 0x000000000000000000000000000000000000dEaD;
    /// @notice ERC-8004 feedback tag written for every finalized job.
    string public constant FEEDBACK_TAG = "arl-verified";
    /// @notice Gas forwarded to each ERC-8004 registry call.
    uint256 public constant REGISTRY_GAS = 300_000;
    /// @notice Gas each registry call needs left before it starts: the EVM forwards at most 63/64
    /// of what remains, so with less a caller could choose a gas limit that settles the job but
    /// starves the capped call, and the outcome would never reach the provider's reputation.
    uint256 public constant REGISTRY_GAS_RESERVE = REGISTRY_GAS + REGISTRY_GAS / 63 + 10_000;

    /// Committee member states in `_votes`.
    uint8 private constant MEMBER = 1;
    uint8 private constant ACCEPTED = 2;
    uint8 private constant APPROVED = 3;
    uint8 private constant REJECTED = 4;
    uint8 private constant ABSENT = 5;

    ARLJobs public immutable jobs;
    /// @notice Token of validator stakes and bonds: the escrow's payment token unless the
    /// deployment names another one.
    IERC20 public immutable stakeToken;
    /// @notice True when stakes are in the escrow's payment token, so a bond can follow the budget.
    bool public immutable bondFollowsBudget;
    address public immutable arbiter;
    /// @notice Shortest challenge window a job may set (for example 1 hour on Base Sepolia,
    /// 24 hours on Base Mainnet).
    uint64 public immutable minChallengeWindow;
    /// @notice Smallest bond floor a job may set. A technical gate against zero-cost votes; the
    /// economic bond is the larger of the floor and a tenth of the budget when `bondFollowsBudget`,
    /// else the job's floor.
    uint96 public immutable minBond;
    IERC8004Identity public immutable identity;
    IERC8004Reputation public immutable reputation;
    /// @notice Escrow of the sibling pair, or zero when there is no second pair. The sibling
    /// addresses are fixed at deployment: the two pairs are deployed together, each evaluator
    /// naming the other pair, and neither can be changed afterwards.
    address public immutable otherEscrow;
    /// @notice Evaluator of the sibling pair, or zero when there is no second pair.
    address public immutable otherEvaluator;
    /// @notice Payment token of the sibling escrow, read from it in the constructor, or zero
    /// when there is no second pair.
    address public immutable otherPaymentToken;

    mapping(address validator => uint256) public stakeOf;
    mapping(address validator => uint256) public lockedOf;

    mapping(uint256 jobId => Config) private _configs;
    mapping(uint256 jobId => Verdict) private _verdicts;
    /// Whether the job's agent was the provider's when the provider approved the committee: only
    /// then is the outcome recorded, and later transfers of the agent cannot change that.
    mapping(uint256 jobId => bool) private _agentBound;

    /// Outcomes recorded for an ERC-8004 agent by this evaluator, kept here as well so that a
    /// registry refusing the write cannot erase them.
    struct Outcomes {
        uint64 approved;
        uint64 rejected;
    }

    /// @notice Verified outcomes per agent id, independent of the reputation registry.
    mapping(uint256 agentId => Outcomes) public outcomesOf;
    /// @notice Outcomes counted in `outcomesOf` that the reputation registry refused to record,
    /// per agent (security report 2026-12-19: an owner that approves this contract makes the
    /// registry refuse every write). A refusal stays visible here until `retryFeedback` records it.
    mapping(uint256 agentId => uint64) public unrecordedOf;
    /// @notice Feedback of a job that the registry refused: 0 none, 1 approved, 2 rejected.
    mapping(uint256 jobId => uint8) public feedbackPending;
    mapping(uint256 jobId => mapping(address validator => uint8)) private _votes;
    /// When a member accepted, so release can tell whether a vote it could have started
    /// would still have fitted after its acceptance (Task 3 item 2b).
    mapping(uint256 jobId => mapping(address validator => uint64)) private _acceptedAt;
    /// Approvals per deliverable hash: a decision needs `threshold` approvals of the same hash.
    mapping(uint256 jobId => mapping(bytes32 deliverable => uint8)) private _approvalsFor;

    event Staked(address indexed validator, uint256 amount);
    event Unstaked(address indexed validator, uint256 amount);
    /// @notice A challenger's returned bond could not be sent (for example a token blacklist) and
    /// was added to the challenger's stake instead, to be withdrawn with `unstakeTo`.
    event BondCredited(uint256 indexed jobId, address indexed challenger, uint256 amount);
    event Configured(
        uint256 indexed jobId,
        Tier tier,
        uint8 threshold,
        uint64 voteWindow,
        uint64 challengeWindow,
        uint96 bond,
        uint256 providerAgentId,
        bytes32 specHash,
        address[] committee
    );
    event CommitteeApproved(uint256 indexed jobId, address indexed provider);
    event Accepted(uint256 indexed jobId, address indexed validator, uint256 bond);
    event VotingStarted(uint256 indexed jobId, uint64 voteEnds);
    event Voted(
        uint256 indexed jobId,
        address indexed validator,
        bool approve,
        bytes32 deliverable,
        bytes32 evidence
    );
    event Decided(uint256 indexed jobId, bool approved, uint64 challengeEnds);
    event Disputed(uint256 indexed jobId, address indexed challenger, bytes32 evidence);
    event Resolved(uint256 indexed jobId, bool approved, bool overturned, bytes32 reason);
    event Slashed(uint256 indexed jobId, address indexed account, uint256 amount);
    event Failed(uint256 indexed jobId);
    event Finalized(uint256 indexed jobId, bool approved, bytes32 voteHash);
    event Released(uint256 indexed jobId);
    event FeedbackFailed(uint256 indexed jobId, uint256 agentId);
    /// A refused feedback was written with `retryFeedback`.
    event FeedbackRetried(uint256 indexed jobId, uint256 agentId);
    /// The arbiter did not rule in time (`expireDispute`); the decision stood.
    event DisputeExpired(uint256 indexed jobId);

    error ZeroAddress();
    error Unauthorized();
    error WrongPhase();
    error WrongJobStatus();
    error BadCommittee();
    error BadThreshold();
    error BadWindow();
    error BondTooLow();
    error ExpiryTooSoon();
    error InsufficientStake();
    error DeliverableMismatch();
    error ConflictOfInterest();
    error NotApprovedByProvider();
    error VoteWindowOpen();
    error VoteWindowClosed();
    error ChallengeWindowOpen();
    error ChallengeWindowClosed();
    error ZeroAmount();
    error ArbiterWindowOpen();
    error ArbiterWindowClosed();
    error InsufficientGas();
    error FeedbackRefused();
    error BadSiblingPair();

    constructor(
        ARLJobs jobs_,
        address arbiter_,
        uint64 minChallengeWindow_,
        uint96 minBond_,
        IERC8004Identity identity_,
        IERC8004Reputation reputation_,
        IERC20 stakeToken_,
        address otherEscrow_,
        address otherEvaluator_
    ) {
        if (address(jobs_) == address(0) || arbiter_ == address(0)) {
            revert ZeroAddress();
        }
        if (minChallengeWindow_ == 0 || minChallengeWindow_ > MAX_CHALLENGE_WINDOW) {
            revert BadWindow();
        }
        if (minBond_ == 0) revert BondTooLow();
        jobs = jobs_;
        IERC20 payment = jobs_.paymentToken();
        stakeToken = address(stakeToken_) == address(0) ? payment : stakeToken_;
        bondFollowsBudget = stakeToken == payment;
        arbiter = arbiter_;
        minChallengeWindow = minChallengeWindow_;
        minBond = minBond_;
        identity = identity_;
        reputation = reputation_;
        // The sibling pair is all-or-nothing: both addresses zero means no second pair, and
        // exactly one of them set is a deployment mistake. A sibling equal to this pair would
        // only restate this pair's own addresses, so it is refused too. The sibling payment
        // token is read from the sibling escrow here, as this pair's is from `jobs_`, so a
        // codeless sibling escrow fails the deployment. The sibling evaluator may have no
        // code yet: the two pairs are deployed together and the first evaluator is given the
        // second evaluator's address before it exists.
        if ((otherEscrow_ == address(0)) != (otherEvaluator_ == address(0))) {
            revert BadSiblingPair();
        }
        if (otherEscrow_ == address(jobs_) || otherEvaluator_ == address(this)) {
            revert BadSiblingPair();
        }
        otherEscrow = otherEscrow_;
        otherEvaluator = otherEvaluator_;
        otherPaymentToken =
            otherEscrow_ == address(0) ? address(0) : address(ARLJobs(otherEscrow_).paymentToken());
    }

    /// True for an address of the system that can never sit on a committee or receive unstaked
    /// funds: this contract, the escrow, the slash sink, the stake and payment tokens, the two
    /// registries, and the sibling pair's escrow, evaluator and payment token.
    function _isSystemAddress(address account, address payment) private view returns (bool) {
        return account == address(this) || account == address(jobs) || account == SLASH_SINK
            || account == address(stakeToken) || account == payment || account == address(identity)
            || account == address(reputation) || account == otherEscrow || account == otherEvaluator
            || account == otherPaymentToken;
    }

    // ---------------------------------------------------------------- validator stake

    /// @notice Adds stake. Any account can be a validator; the client proposes and the provider
    /// approves who checks a job.
    function stake(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        stakeOf[msg.sender] += amount;
        emit Staked(msg.sender, amount);
        stakeToken.safeTransferFrom(msg.sender, address(this), amount);
    }

    /// @notice Withdraws stake that no accepted job has locked.
    function unstake(uint256 amount) external nonReentrant {
        if (amount == 0) revert ZeroAmount();
        if (amount > stakeOf[msg.sender] - lockedOf[msg.sender]) revert InsufficientStake();
        stakeOf[msg.sender] -= amount;
        emit Unstaked(msg.sender, amount);
        stakeToken.safeTransfer(msg.sender, amount);
    }

    /// @notice Like `unstake`, but sends the stake to `to`, for a validator or challenger whose own
    /// address can no longer receive the stake token (security report 2026-12-14, M-03). Never
    /// to an address of the system where the stake would be stranded, this pair's or the
    /// sibling pair's (`_isSystemAddress`).
    function unstakeTo(address to, uint256 amount) external nonReentrant {
        if (to == address(0) || _isSystemAddress(to, address(jobs.paymentToken()))) {
            revert ZeroAddress();
        }
        if (amount == 0) revert ZeroAmount();
        if (amount > stakeOf[msg.sender] - lockedOf[msg.sender]) revert InsufficientStake();
        stakeOf[msg.sender] -= amount;
        emit Unstaked(msg.sender, amount);
        stakeToken.safeTransfer(to, amount);
    }

    // ---------------------------------------------------------------- job lifecycle

    /// @notice Job client only, while the job is Open, Funded or Submitted and names this contract
    /// as evaluator. A job funded before it was configured can still be configured (security
    /// report 2026-11-27), and so can one the provider submitted before that (security report
    /// 2026-12-15): otherwise an early submission would lock the escrow until the deadline. The
    /// provider approves the committee before any vote.
    /// Fallback takes exactly one validator; Reexecution and Attested take a strict majority
    /// threshold of at least two. The windows must be within bounds and the job's deadline must
    /// leave room for the vote window and two challenge windows (the challenge, then a ruling).
    function configure(uint256 jobId, Config calldata cfg) external {
        ARLJobs.Job memory job = jobs.getJob(jobId);
        if (msg.sender != job.client) revert Unauthorized();
        if (
            (job.status != ARLJobs.JobStatus.Open
                    && job.status != ARLJobs.JobStatus.Funded
                    && job.status != ARLJobs.JobStatus.Submitted) || job.evaluator != address(this)
        ) {
            revert WrongJobStatus();
        }
        if (_verdicts[jobId].phase != Phase.None) revert WrongPhase();
        // The provider is named first: the checks below compare the committee and the arbiter with
        // it, and a provider set afterwards (ARLJobs.setProvider) would pass none of them.
        if (job.provider == address(0)) revert WrongJobStatus();
        // The arbiter rules on disputes, so it can neither be paid by the job nor pay it.
        if (job.provider == arbiter || job.client == arbiter) revert ConflictOfInterest();
        _checkWindows(cfg.voteWindow, cfg.challengeWindow, job.expiredAt);
        if (cfg.bond < minBond) revert BondTooLow();
        _checkThreshold(cfg.tier, cfg.threshold, cfg.committee.length);
        address payment = address(jobs.paymentToken());
        for (uint256 i; i < cfg.committee.length; ++i) {
            address v = cfg.committee[i];
            // Neither party nor the arbiter can sit on the committee; a provider named here could
            // never approve it (approveCommittee), which would leave the job unevaluable. Nor can
            // a contract of the system that can never accept (security report 2026-12-18), nor a
            // registry this contract calls, so no call out can come back as a member's accept or
            // vote.
            if (
                v == address(0) || v == job.client || v == job.provider || v == arbiter
                    || _isSystemAddress(v, payment) || _votes[jobId][v] != 0
            ) revert BadCommittee();
            _votes[jobId][v] = MEMBER;
        }
        // Security report 2026-11-19: approveCommittee refuses a provider that does not own the
        // agent named here, so the same check runs now, while the client can still correct the
        // id, instead of leaving a funded job unevaluable. It fails open, as approveCommittee does,
        // when the registry does not answer.
        if (
            cfg.providerAgentId != 0 && address(reputation) != address(0)
                && address(identity) != address(0)
        ) {
            if (gasleft() < REGISTRY_GAS_RESERVE) revert InsufficientGas();
            (bool ok, bool owned) = _ownedBy(cfg.providerAgentId, job.provider);
            if (ok && !owned) revert Unauthorized();
        }

        _configs[jobId] = cfg;
        _verdicts[jobId].phase = Phase.Configured;
        emit Configured(
            jobId,
            cfg.tier,
            cfg.threshold,
            cfg.voteWindow,
            cfg.challengeWindow,
            cfg.bond,
            cfg.providerAgentId,
            cfg.specHash,
            cfg.committee
        );
    }

    /// @notice Job provider only, while configured: approves the committee and the terms. No
    /// member can accept before this, so the client cannot fill the committee alone. A provider
    /// cannot sit on the committee of its own job, and the arbiter cannot be the provider.
    function approveCommittee(uint256 jobId) external {
        Verdict storage v = _verdicts[jobId];
        if (v.phase != Phase.Configured || v.providerApproved) revert WrongPhase();
        if (msg.sender != jobs.getJob(jobId).provider) revert Unauthorized();
        // configure names the provider first, so this cannot happen; kept as a second check.
        if (_votes[jobId][msg.sender] != 0 || msg.sender == arbiter) revert ConflictOfInterest();
        v.providerApproved = true;
        emit CommitteeApproved(jobId, msg.sender);
        // Security report 2026-11-15: the agent is bound here, once, so a provider cannot move its
        // agent away at settlement to keep a rejection off its record.
        uint256 agentId = _configs[jobId].providerAgentId;
        if (agentId != 0 && address(reputation) != address(0) && address(identity) != address(0)) {
            if (gasleft() < REGISTRY_GAS_RESERVE) revert InsufficientGas();
            (bool ok, bool owned) = _ownedBy(agentId, msg.sender);
            // A provider that does not own the agent the client named cannot approve: otherwise it
            // could hand the agent away before approving and keep every outcome off its record.
            if (ok && !owned) revert Unauthorized();
            // Security report 2026-12-14: the reputation registry refuses feedback from anyone
            // approved for the agent, so a provider that approved this contract would keep every
            // rejection off its ERC-8004 record. `outcomesOf` counts outcomes either way.
            if (owned && _evaluatorApproved(agentId, msg.sender)) revert ConflictOfInterest();
            if (!ok) emit FeedbackFailed(jobId, agentId);
            _agentBound[jobId] = owned;
        }
    }

    /// @notice Committee member only, once the committee is approved and the job is funded, until
    /// the vote window ends and before a decision: commits to vote and locks the job's bond from
    /// the caller's stake. Starting the vote (which anyone can do) does not close acceptance, so
    /// it cannot leave the committee short of the threshold.
    /// The bond is fixed by the first acceptance (the budget cannot change once funded). With
    /// stakes in another token than the escrow's, the bond is the job's floor.
    function accept(uint256 jobId) external {
        Verdict storage v = _verdicts[jobId];
        if (v.phase != Phase.Configured) revert WrongPhase();
        if (!v.providerApproved) revert NotApprovedByProvider();
        if (_votes[jobId][msg.sender] != MEMBER) revert Unauthorized();
        ARLJobs.Job memory job = jobs.getJob(jobId);
        if (job.status != ARLJobs.JobStatus.Funded && job.status != ARLJobs.JobStatus.Submitted) {
            revert WrongJobStatus();
        }
        if (v.voteEnds == 0) {
            _checkFits(jobId, job.expiredAt);
            // slither-disable-next-line timestamp
        } else if (block.timestamp >= v.voteEnds) {
            // The vote started within the deadline's bounds; it is open until it ends.
            revert VoteWindowClosed();
        }
        uint256 bond = v.bond;
        if (bond == 0) {
            bond = bondFollowsBudget ? job.budget * BOND_BPS / 10_000 : 0;
            uint256 floor = _configs[jobId].bond;
            if (bond < floor) bond = floor;
            v.bond = bond;
        }
        if (stakeOf[msg.sender] - lockedOf[msg.sender] < bond) revert InsufficientStake();
        lockedOf[msg.sender] += bond;
        _votes[jobId][msg.sender] = ACCEPTED;
        // slither-disable-next-line timestamp
        _acceptedAt[jobId][msg.sender] = uint64(block.timestamp);
        emit Accepted(jobId, msg.sender, bond);
    }

    /// @notice Anyone, once the job is Submitted and the provider has approved the committee:
    /// starts the vote window (the first vote also starts it). Members that have not accepted yet
    /// can still accept until the window ends. Before the provider approves, nobody can accept, so
    /// a vote started then could only run its window down.
    function startVoting(uint256 jobId) external {
        Verdict storage v = _verdicts[jobId];
        if (v.phase != Phase.Configured || v.voteEnds != 0) revert WrongPhase();
        ARLJobs.Job memory job = jobs.getJob(jobId);
        if (job.status != ARLJobs.JobStatus.Submitted) revert WrongJobStatus();
        _startVoting(jobId, v, job.expiredAt);
    }

    /// @notice Member that accepted only, once the job is Submitted, within the vote window and
    /// before a decision. An approval names the deliverable the voter checked (the hash the
    /// provider submitted); the job is approved once `threshold` approvals name the same hash, so a
    /// member approving a different hash cannot block the others.
    function vote(uint256 jobId, bool approve, bytes32 deliverable, bytes32 evidence)
        external
        nonReentrant
    {
        Verdict storage v = _verdicts[jobId];
        if (v.phase != Phase.Configured) revert WrongPhase();
        if (_votes[jobId][msg.sender] != ACCEPTED) revert Unauthorized();
        ARLJobs.Job memory job = jobs.getJob(jobId);
        if (job.status != ARLJobs.JobStatus.Submitted) revert WrongJobStatus();
        if (v.voteEnds == 0) {
            _startVoting(jobId, v, job.expiredAt);
            // slither-disable-next-line timestamp
        } else if (block.timestamp >= v.voteEnds) {
            revert VoteWindowClosed();
        }

        if (approve) {
            // An approval names the deliverable the provider submitted (security reports
            // 2026-11-16 and 2026-12-01), so no approval can stand for work that was not handed in.
            if (deliverable == bytes32(0) || deliverable != jobs.deliverableOf(jobId)) {
                revert DeliverableMismatch();
            }
            uint8 count = ++_approvalsFor[jobId][deliverable];
            if (count > v.topApprovals) {
                v.topApprovals = count;
                v.deliverable = deliverable;
            }
            ++v.approvals;
            _votes[jobId][msg.sender] = APPROVED;
        } else {
            ++v.rejections;
            _votes[jobId][msg.sender] = REJECTED;
        }
        v.voteHash = keccak256(abi.encode(v.voteHash, msg.sender, approve, deliverable, evidence));
        emit Voted(jobId, msg.sender, approve, deliverable, evidence);

        Config storage cfg = _configs[jobId];
        uint256 threshold = cfg.threshold;
        uint256 open = cfg.committee.length - v.approvals - v.rejections;
        if (v.topApprovals == threshold) {
            _decide(jobId, v, Phase.Approved, cfg.challengeWindow);
        } else if (v.topApprovals + open < threshold) {
            // No deliverable can reach the threshold any more.
            _decide(jobId, v, Phase.Rejected, cfg.challengeWindow);
        }
    }

    /// @notice Anyone, once the vote window has ended without a decision: burns the bonds of the
    /// members who accepted but did not vote. If nobody voted, or the job's deadline has passed,
    /// the members who voted are unlocked and the client is refunded. If votes were cast and the
    /// job can still settle (security report 2026-12-05), the vote closes as a rejection with a
    /// challenge window instead: the seats that never accepted can no longer vote, so one member
    /// voting against the others cannot end the job without a decision anyone can dispute. The
    /// challenge window runs from the later of the vote window's end and this call, capped at
    /// the job's deadline (Task 3): closing late cannot erase the right to dispute, and the
    /// window never ends after the deadline.
    function closeUndecided(uint256 jobId) external nonReentrant {
        Verdict storage v = _verdicts[jobId];
        if (v.phase != Phase.Configured || v.voteEnds == 0) revert WrongPhase();
        // slither-disable-next-line timestamp
        if (block.timestamp < v.voteEnds) revert VoteWindowOpen();
        if (v.approvals + v.rejections != 0) {
            ARLJobs.Job memory open = jobs.getJob(jobId);
            // slither-disable-next-line timestamp
            if (open.status == ARLJobs.JobStatus.Submitted && block.timestamp < open.expiredAt) {
                v.phase = Phase.Rejected;
                uint256 ends = uint256(v.voteEnds) + _configs[jobId].challengeWindow;
                // slither-disable-next-line timestamp
                uint256 fromNow = block.timestamp + _configs[jobId].challengeWindow;
                if (fromNow > ends) ends = fromNow;
                if (ends > open.expiredAt) ends = open.expiredAt;
                v.challengeEnds = uint64(ends);
                emit Decided(jobId, false, uint64(ends));
                uint256 absent = _slashAbsent(jobId);
                if (absent != 0) stakeToken.safeTransfer(SLASH_SINK, absent);
                return;
            }
        }
        v.phase = Phase.Failed;
        emit Failed(jobId);
        uint256 burned = _unlock(jobId, ABSENT, true);
        // The client is refunded either way: by rejecting before the deadline, through
        // `claimRefund` after it (unless someone already called it). Absent members are slashed
        // in every case.
        ARLJobs.Job memory job = jobs.getJob(jobId);
        if (job.status == ARLJobs.JobStatus.Submitted) {
            // slither-disable-next-line timestamp
            _refund(jobId, v.voteHash, block.timestamp < job.expiredAt);
        }
        if (burned != 0) stakeToken.safeTransfer(SLASH_SINK, burned);
    }

    /// @notice Anyone, within the challenge window: disputes the decision, escrowing a bond equal
    /// to the job's validator bond. The arbiter then rules.
    function dispute(uint256 jobId, bytes32 evidence) external nonReentrant {
        Verdict storage v = _verdicts[jobId];
        if (v.phase != Phase.Approved && v.phase != Phase.Rejected) revert WrongPhase();
        // slither-disable-next-line timestamp
        if (block.timestamp >= v.challengeEnds) revert ChallengeWindowClosed();
        // The arbiter rules on disputes, so it cannot open one and then rule on its own challenge.
        if (msg.sender == arbiter) revert ConflictOfInterest();
        v.challenger = msg.sender;
        // The phase before the dispute stays readable from `approvals` versus the threshold.
        v.phase = Phase.Disputed;
        emit Disputed(jobId, msg.sender, evidence);
        stakeToken.safeTransferFrom(msg.sender, address(this), v.bond);
    }

    /// @notice Anyone, once the challenge window has passed without a dispute: pays the escrow to
    /// the provider (approved) or back to the client (rejected) and unlocks every bond.
    function finalize(uint256 jobId) external nonReentrant {
        Verdict storage v = _verdicts[jobId];
        Phase phase = v.phase;
        if (phase != Phase.Approved && phase != Phase.Rejected) revert WrongPhase();
        // slither-disable-next-line timestamp
        if (block.timestamp < v.challengeEnds) revert ChallengeWindowOpen();
        _unlock(jobId, 0, false);
        ARLJobs.Job memory job = jobs.getJob(jobId);
        // slither-disable-next-line timestamp
        if (job.status == ARLJobs.JobStatus.Submitted && block.timestamp < job.expiredAt) {
            _settle(jobId, v, phase == Phase.Approved);
        } else {
            // Finalized late (security report 2026-11-15): after the deadline the escrow can
            // only go back to the client, as in `resolve` and `expireDispute`.
            v.phase = Phase.Finalized;
            emit Finalized(jobId, false, v.voteHash);
            if (job.status == ARLJobs.JobStatus.Submitted) _refund(jobId, v.voteHash, false);
            // A rejection settled late is still a rejection on the provider's record.
            if (phase == Phase.Rejected) _feedback(jobId, false);
        }
    }

    /// @notice Arbiter only, on a disputed job. If the ruling overturns the decision, the bonds of
    /// the validators who voted for it are burned and the challenger gets its bond back; if it
    /// stands, the challenger's bond is burned.
    /// When the ruling approves a decision that was rejected, the members who rejected lose their
    /// bonds and the verdict names the submitted deliverable. Every approval names that
    /// deliverable, so approvals can no longer be split across hashes. When members approved,
    /// `reason` must be the hash they approved (security report 2026-11-20).
    /// The ruling closes at `arbiterDeadline`, the moment `expireDispute` opens, so the two can
    /// never race for the same dispute (security reports 2026-11-16 to 2026-12-20).
    function resolve(uint256 jobId, bool approve, bytes32 reason) external nonReentrant {
        if (msg.sender != arbiter) revert Unauthorized();
        Verdict storage v = _verdicts[jobId];
        if (v.phase != Phase.Disputed) revert WrongPhase();
        // slither-disable-next-line timestamp
        if (block.timestamp >= arbiterDeadline(jobId)) revert ArbiterWindowClosed();

        bool decidedApproved = v.topApprovals == _configs[jobId].threshold;
        bool overturned = approve != decidedApproved;
        if (overturned && approve && v.approvals != 0 && _approvalsFor[jobId][reason] == 0) {
            revert DeliverableMismatch();
        }
        emit Resolved(jobId, approve, overturned, reason);

        uint256 bond = v.bond;
        address challenger = v.challenger;
        uint256 burned = _unlock(jobId, decidedApproved ? APPROVED : REJECTED, overturned);
        // Security report 2026-12-14 (L-02): the verdict names the deliverable the arbiter upheld,
        // which can only be the one the provider submitted (every approval names it).
        if (overturned && approve) v.deliverable = jobs.deliverableOf(jobId);
        if (!overturned) {
            emit Slashed(jobId, challenger, bond);
            burned += bond;
        }
        // The ruling closes at `arbiterDeadline`, which `_checkFits` keeps before the job's
        // deadline, so the job is still open here and the escrow settles by the ruling.
        _settle(jobId, v, approve);
        if (burned != 0) stakeToken.safeTransfer(SLASH_SINK, burned);
        if (overturned) _returnBond(jobId, challenger, bond);
    }

    /// @notice Anyone, once the arbiter has let half a challenge window pass after the challenge
    /// window without ruling: closes the dispute as if the decision stood, without slashing anyone
    /// (the challenger did not lose the dispute, the arbiter did not rule), returns the
    /// challenger's bond and settles the escrow like `resolve` would. The job's deadline leaves at
    /// least two challenge windows after the vote (`_checkFits`), so this is always possible before
    /// the deadline: a dispute can neither lock the bonds for good nor run the job past its
    /// deadline into a refund that would take the payment from a provider whose work was approved.
    function expireDispute(uint256 jobId) external nonReentrant {
        Verdict storage v = _verdicts[jobId];
        if (v.phase != Phase.Disputed) revert WrongPhase();
        // slither-disable-next-line timestamp
        if (block.timestamp < arbiterDeadline(jobId)) {
            revert ArbiterWindowOpen();
        }

        bool decidedApproved = v.topApprovals == _configs[jobId].threshold;
        emit DisputeExpired(jobId);
        uint256 bond = v.bond;
        address challenger = v.challenger;
        _unlock(jobId, 0, false);
        ARLJobs.Job memory job = jobs.getJob(jobId);
        // slither-disable-next-line timestamp
        if (job.status == ARLJobs.JobStatus.Submitted && block.timestamp < job.expiredAt) {
            _settle(jobId, v, decidedApproved);
        } else {
            v.phase = Phase.Finalized;
            emit Finalized(jobId, false, v.voteHash);
            if (job.status == ARLJobs.JobStatus.Submitted) _refund(jobId, v.voteHash, false);
            if (!decidedApproved) _feedback(jobId, false);
        }
        _returnBond(jobId, challenger, bond);
    }

    /// @dev Returns a challenger's bond. If the token refuses the transfer (security report
    /// 2026-12-14, M-03: a USDC blacklist on the challenger), the bond is added to the
    /// challenger's free stake instead, so the ruling, the settlement and every other bond still
    /// go through; the challenger withdraws it later with `unstakeTo`.
    function _returnBond(uint256 jobId, address challenger, uint256 bond) private {
        if (!stakeToken.trySafeTransfer(challenger, bond)) {
            stakeOf[challenger] += bond;
            emit BondCredited(jobId, challenger, bond);
        }
    }

    /// @notice Anyone, once the job has left `ARLJobs` without this contract settling it (expired
    /// and refunded, or rejected by its client while Open): unlocks every bond. If a vote had
    /// started and ended undecided, the members who accepted and did not vote are slashed, as in
    /// `closeUndecided`. A disputed job is not released: the arbiter rules on it (also after the
    /// deadline), so a pending dispute cannot be erased by the refund.
    /// Also, before the deadline, once a vote that has not started can no longer fit before it
    /// (security report 2026-11-19, a late submission): nobody can vote any more, so the bonds
    /// come free at once instead of at the deadline, and the escrow returns to the client through
    /// `claimRefund` at the deadline. Nobody is slashed when the work came too late for a vote;
    /// when it came in time and no member voted, the members who accepted are slashed as absent
    /// (security report 2026-12-14, M-02).
    function release(uint256 jobId) external nonReentrant {
        Verdict storage v = _verdicts[jobId];
        Phase phase = v.phase;
        if (
            phase == Phase.None || phase == Phase.Finalized || phase == Phase.Released
                || phase == Phase.Failed || phase == Phase.Disputed
        ) revert WrongPhase();
        ARLJobs.Job memory job = jobs.getJob(jobId);
        ARLJobs.JobStatus status = job.status;
        // `_fits` reads the time; a deadline check, as in `accept` and `_startVoting`.
        // slither-disable-next-line timestamp
        bool closedEarly = phase == Phase.Configured && v.voteEnds == 0
            && (status == ARLJobs.JobStatus.Funded || status == ARLJobs.JobStatus.Submitted)
            && !_fits(jobId, job.expiredAt);
        // slither-disable-next-line timestamp
        if (
            !closedEarly && status != ARLJobs.JobStatus.Expired
                && status != ARLJobs.JobStatus.Rejected
        ) {
            revert WrongJobStatus();
        }
        // An open vote ends before the deadline, so a started, undecided vote is over here. A vote
        // that nobody started although the work was handed in while it still fitted is just as
        // undecided (security report 2026-12-14, M-02): every member that accepted could have
        // voted, which starts the window, so those that did not are slashed as absent.
        uint256 submitted = jobs.submittedAt(jobId);
        // Absent marking only when voting could have run (Task 3, draft PR 616; security
        // reports 2026-12-19 and 2026-12-25): the committee was approved and, after the work
        // was handed in, a vote could still be started for a whole vote window. Work handed in
        // later than that leaves members seconds to react, so nobody is slashed; the same
        // holds for a started window that is still open.
        // slither-disable-next-line timestamp
        bool missed = phase == Phase.Configured && v.voteEnds == 0 && v.providerApproved
            && submitted != 0
            && submitted + _span(jobId) + _configs[jobId].voteWindow <= job.expiredAt;
        // slither-disable-next-line timestamp
        bool voteElapsed =
            phase == Phase.Configured && v.voteEnds != 0 && block.timestamp >= v.voteEnds;
        bool undecided = voteElapsed || missed;
        v.phase = undecided ? Phase.Failed : Phase.Released;
        if (undecided) emit Failed(jobId);
        else emit Released(jobId);
        uint256 burned = _unlock(jobId, ABSENT, undecided);
        if (burned != 0) stakeToken.safeTransfer(SLASH_SINK, burned);
        // A decided rejection that was refunded without `finalize` still reaches the provider's
        // record, as on the late paths of `finalize`, `resolve` and `expireDispute`.
        if (phase == Phase.Rejected) _feedback(jobId, false);
    }

    // ---------------------------------------------------------------- views

    /// @notice Anyone: writes a job's outcome that the reputation registry refused at settlement,
    /// once the registry accepts it (for example after the agent's owner withdrew its approval of
    /// this contract). Reverts while the registry still refuses.
    function retryFeedback(uint256 jobId) external nonReentrant {
        uint8 pending = feedbackPending[jobId];
        if (pending == 0) revert WrongPhase();
        uint256 agentId = _configs[jobId].providerAgentId;
        if (!_writeFeedback(jobId, agentId, pending == 1)) revert FeedbackRefused();
        feedbackPending[jobId] = 0;
        --unrecordedOf[agentId];
        emit FeedbackRetried(jobId, agentId);
    }

    /// @notice When the arbiter's time to rule on a disputed job ends: half a challenge window after
    /// the challenge window. From then `expireDispute` is open.
    function arbiterDeadline(uint256 jobId) public view returns (uint256) {
        return uint256(_verdicts[jobId].challengeEnds) + _configs[jobId].challengeWindow / 2;
    }

    function getConfig(uint256 jobId) external view returns (Config memory) {
        return _configs[jobId];
    }

    function getVerdict(uint256 jobId) external view returns (Verdict memory) {
        return _verdicts[jobId];
    }

    /// @notice 0: not on the committee, 1: not accepted, 2: accepted, 3: approved, 4: rejected,
    /// 5: accepted but did not vote (bond burned).
    function voteOf(uint256 jobId, address validator) external view returns (uint8) {
        return _votes[jobId][validator];
    }

    // ---------------------------------------------------------------- internal

    function _checkWindows(uint64 voteWindow, uint64 challengeWindow, uint256 expiredAt)
        private
        view
    {
        if (voteWindow < MIN_VOTE_WINDOW || voteWindow > MAX_VOTE_WINDOW) {
            revert BadWindow();
        }
        if (challengeWindow < minChallengeWindow || challengeWindow > MAX_CHALLENGE_WINDOW) {
            revert BadWindow();
        }
        // slither-disable-next-line timestamp
        if (expiredAt < block.timestamp + voteWindow + 2 * uint256(challengeWindow)) {
            revert ExpiryTooSoon();
        }
    }

    /// Fallback: one validator, threshold one. Reexecution and Attested: a strict majority of at
    /// least two, at most the committee.
    function _checkThreshold(Tier tier, uint8 threshold, uint256 n) private pure {
        if (n == 0 || n > MAX_COMMITTEE) revert BadCommittee();
        if (tier == Tier.Fallback) {
            if (n != 1 || threshold != 1) revert BadThreshold();
        } else if (threshold < 2 || threshold > n || 2 * uint256(threshold) <= n) {
            revert BadThreshold();
        }
    }

    /// The vote window and both challenge windows must end before the job's deadline, so a
    /// decision can always be settled (or disputed and ruled on) while the escrow is still here.
    /// `configure` checks this against the time of configuration; the client may fund and the
    /// provider submit later, so it is checked again when members accept and when voting starts.
    function _checkFits(uint256 jobId, uint256 expiredAt) private view {
        if (!_fits(jobId, expiredAt)) revert ExpiryTooSoon();
    }

    /// True while a vote started now, and two challenge windows after it, end before `expiredAt`.
    function _fits(uint256 jobId, uint256 expiredAt) private view returns (bool) {
        // slither-disable-next-line timestamp
        return expiredAt >= block.timestamp + _span(jobId);
    }

    /// The vote window and two challenge windows of a job.
    function _span(uint256 jobId) private view returns (uint256) {
        Config storage cfg = _configs[jobId];
        return cfg.voteWindow + 2 * uint256(cfg.challengeWindow);
    }

    function _startVoting(uint256 jobId, Verdict storage v, uint256 expiredAt) private {
        if (!v.providerApproved) revert NotApprovedByProvider();
        _checkFits(jobId, expiredAt);
        // slither-disable-next-line timestamp
        uint64 ends = uint64(block.timestamp) + _configs[jobId].voteWindow;
        v.voteEnds = ends;
        emit VotingStarted(jobId, ends);
    }

    function _decide(uint256 jobId, Verdict storage v, Phase phase, uint64 window) private {
        v.phase = phase;
        // slither-disable-next-line timestamp
        uint64 ends = uint64(block.timestamp) + window;
        v.challengeEnds = ends;
        emit Decided(jobId, phase == Phase.Approved, ends);
    }

    /// Unlocks the bond of every member that accepted. With `slash`, the bonds of members whose
    /// state is `slashState` are also taken from their stake (an ABSENT slash applies to members
    /// that accepted and did not vote); the caller burns the returned total.
    function _unlock(uint256 jobId, uint8 slashState, bool slash) private returns (uint256 burned) {
        Config storage cfg = _configs[jobId];
        uint256 bond = _verdicts[jobId].bond;
        uint256 n = cfg.committee.length;
        // An accepted member that did not vote is slashed as absent only when it could have
        // voted (Task 3 item 2): a started vote window has wholly elapsed, or no vote started
        // although one could have been started for a whole vote window after both the
        // submission and the member's own acceptance. Both cases reduce to the member's
        // acceptance time falling before `absentBefore`. The escrow reads happen once, before
        // the loop, not per member.
        uint256 absentBefore = 0;
        if (slash && slashState == ABSENT) {
            Verdict storage v = _verdicts[jobId];
            if (v.voteEnds != 0) {
                // slither-disable-next-line timestamp
                if (block.timestamp >= v.voteEnds) absentBefore = type(uint256).max;
            } else if (v.providerApproved) {
                uint256 submitted = jobs.submittedAt(jobId);
                if (submitted != 0) {
                    // The last moment a vote can start, less one vote window.
                    uint256 span = _span(jobId) + cfg.voteWindow;
                    uint256 expiredAt = jobs.getJob(jobId).expiredAt;
                    // slither-disable-next-line timestamp
                    if (submitted + span <= expiredAt) absentBefore = expiredAt - span + 1;
                }
            }
        }
        for (uint256 i; i < n; ++i) {
            address member = cfg.committee[i];
            uint8 state = _votes[jobId][member];
            if (state < ACCEPTED || state == ABSENT) continue;
            lockedOf[member] -= bond;
            bool absent = state == ACCEPTED && _acceptedAt[jobId][member] < absentBefore;
            if (slash && (state == slashState || absent)) {
                stakeOf[member] -= bond;
                burned += bond;
                if (absent) _votes[jobId][member] = ABSENT;
                emit Slashed(jobId, member, bond);
            }
        }
    }

    /// Burns and unlocks the bonds of the members that accepted and did not vote, and marks them
    /// ABSENT so that the later `_unlock` skips them. The members who voted stay locked.
    function _slashAbsent(uint256 jobId) private returns (uint256 burned) {
        Config storage cfg = _configs[jobId];
        uint256 bond = _verdicts[jobId].bond;
        uint256 n = cfg.committee.length;
        for (uint256 i; i < n; ++i) {
            address member = cfg.committee[i];
            if (_votes[jobId][member] != ACCEPTED) continue;
            lockedOf[member] -= bond;
            stakeOf[member] -= bond;
            burned += bond;
            _votes[jobId][member] = ABSENT;
            emit Slashed(jobId, member, bond);
        }
    }

    function _settle(uint256 jobId, Verdict storage v, bool approved) private {
        v.phase = Phase.Finalized;
        bytes32 voteHash = v.voteHash;
        emit Finalized(jobId, approved, voteHash);
        if (approved) jobs.complete(jobId, voteHash, "");
        else _refund(jobId, voteHash, true);
        _feedback(jobId, approved);
    }

    /// Refunds the client: `reject` before the job's deadline, `claimRefund` after it. When the
    /// token refuses the client (a USDC deny list), the escrow settles the job anyway and keeps
    /// the refund owed for `ARLJobs.claimRefundTo` (security report 2026-12-18), so the bond
    /// settlement around this call never depends on the client. Any other error reverts.
    function _refund(uint256 jobId, bytes32 voteHash, bool beforeDeadline) private {
        if (beforeDeadline) jobs.reject(jobId, voteHash, "");
        else jobs.claimRefund(jobId);
    }

    /// Writes the outcome to the provider's ERC-8004 reputation: 100 for an approved job, 0 for a
    /// rejected one; the feedback hash is the job's vote hash (also in `Finalized`), and counts it
    /// in `outcomesOf`. Skipped without a registry, without an agent id, or when the agent was not
    /// the provider's when it approved the committee. A failing registry never blocks settlement.
    function _feedback(uint256 jobId, bool approved) private {
        if (!_agentBound[jobId]) return;
        uint256 agentId = _configs[jobId].providerAgentId;
        if (approved) ++outcomesOf[agentId].approved;
        else ++outcomesOf[agentId].rejected;
        if (!_writeFeedback(jobId, agentId, approved)) {
            feedbackPending[jobId] = approved ? 1 : 2;
            ++unrecordedOf[agentId];
            emit FeedbackFailed(jobId, agentId);
        }
    }

    /// One write to the reputation registry; false when the registry refuses or fails.
    function _writeFeedback(uint256 jobId, uint256 agentId, bool approved) private returns (bool) {
        // A registry may fail on its own; it may not be made to fail by the caller's gas limit.
        if (gasleft() < REGISTRY_GAS_RESERVE) revert InsufficientGas();
        try reputation.giveFeedback{gas: REGISTRY_GAS}(
            agentId,
            approved ? int128(100) : int128(0),
            0,
            FEEDBACK_TAG,
            _tierName(_configs[jobId].tier),
            "",
            "",
            _verdicts[jobId].voteHash
        ) {
            return true;
        } catch {
            return false;
        }
    }

    /// `identity.ownerOf(agentId) == account`, with a gas cap and at most one word of return data
    /// copied, so that a broken registry cannot block settlement. `ok` is false when the call
    /// reverts or returns less than a word.
    function _ownedBy(uint256 agentId, address account) private view returns (bool ok, bool owned) {
        address registry = address(identity);
        bytes4 selector = IERC8004Identity.ownerOf.selector;
        uint256 size;
        uint256 word;
        // slither-disable-next-line assembly
        assembly ("memory-safe") {
            mstore(0x00, selector)
            mstore(0x04, agentId)
            ok := staticcall(REGISTRY_GAS, registry, 0x00, 0x24, 0x00, 0x20)
            size := returndatasize()
            word := mload(0x00)
        }
        ok = ok && size >= 32;
        owned = ok && word == uint256(uint160(account));
    }

    /// Whether this contract is approved for `agentId`, alone or as an operator of `owner`. Calls
    /// that revert or return less than a word count as not approved, with the same gas cap as
    /// `_ownedBy`.
    function _evaluatorApproved(uint256 agentId, address owner) private view returns (bool) {
        address registry = address(identity);
        bytes4 one = IERC8004Identity.getApproved.selector;
        bytes4 all = IERC8004Identity.isApprovedForAll.selector;
        bool ok;
        uint256 size;
        uint256 word;
        // Each read gets its full cap, so the caller's gas limit cannot make one fail and pass.
        if (gasleft() < REGISTRY_GAS_RESERVE) revert InsufficientGas();
        // slither-disable-next-line assembly
        assembly ("memory-safe") {
            let m := mload(0x40)
            mstore(m, one)
            mstore(add(m, 0x04), agentId)
            ok := staticcall(REGISTRY_GAS, registry, m, 0x24, m, 0x20)
            size := returndatasize()
            word := mload(m)
        }
        if (ok && size >= 32 && word == uint256(uint160(address(this)))) return true;
        if (gasleft() < REGISTRY_GAS_RESERVE) revert InsufficientGas();
        // slither-disable-next-line assembly
        assembly ("memory-safe") {
            let m := mload(0x40)
            mstore(m, all)
            mstore(add(m, 0x04), owner)
            mstore(add(m, 0x24), address())
            ok := staticcall(REGISTRY_GAS, registry, m, 0x44, m, 0x20)
            size := returndatasize()
            word := mload(m)
        }
        return ok && size >= 32 && word != 0;
    }

    function _tierName(Tier tier) private pure returns (string memory) {
        if (tier == Tier.Fallback) return "fallback";
        if (tier == Tier.Reexecution) return "reexecution";
        return "attested";
    }
}
