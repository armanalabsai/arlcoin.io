// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.36;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";
import {SafeERC20} from "@openzeppelin/contracts/token/ERC20/utils/SafeERC20.sol";
import {ReentrancyGuardTransient} from "@openzeppelin/contracts/utils/ReentrancyGuardTransient.sol";

/// @title ARL jobs: escrowed work paid in ARL (ERC-8183 Agentic Commerce)
/// @author Alazdg
/// @notice A client posts a job, agrees a budget with a provider and escrows it here. The provider
/// submits the work (a reference such as a hash), and the job's evaluator, chosen by the client at
/// creation, either completes it (the escrow goes to the provider) or rejects it (the escrow goes
/// back to the client). The deadline closes the job: from `expiredAt` on, the evaluator can no
/// longer complete or reject it, and anyone can return the escrow to the client. So the outcome
/// after the deadline is fixed by the contract, not by which transaction lands first. The
/// evaluator can be the client itself, another account or a contract.
///
/// Implements ERC-8183 (ethereum/ERCs, ERCS/erc-8183.md, Draft, CC0-1.0). The state machine,
/// roles, events and function signatures follow the specification and its reference
/// `AgenticCommerce` contract. ARL choices:
/// - one payment token, fixed at deployment (ARL);
/// - no owner, no upgrade, no fees: the contract has no privileged role at all;
/// - no hooks: `hook` must be address(0) (a non-hooked kernel is compliant); `optParams` are
///   accepted for interface compatibility and ignored;
/// - `fund` takes the expected budget (front-running protection, as the specification requires);
/// - a provider can only submit, and the evaluator only complete or reject a funded job, before
///   the job expires;
/// - `fund` checks that the escrow received exactly the budget, so a token that takes a fee on
///   transfer can never leave the escrow short of what it owes;
/// - after expiry the client can also take the refund to another address (`claimRefundTo`), so a
///   client the token refuses to pay (for example an address on USDC's deny list) is never stuck;
/// - the same holds for the provider: when the token refuses the payment at completion, the job
///   still completes, the payment stays here as `unpaidOf` and the provider takes it later with
///   `claimPaymentTo` (security report 2026-11-26). So a refused provider can never block the
///   evaluator that completes the job;
/// - the refund works the same way: when the token refuses the client at `claimRefund`, the job
///   still expires, the refund stays here as `refundOwedOf` and the client takes it with
///   `claimRefundTo` (review of 2026-12-13). So a refused client never makes `claimRefund` revert
///   for a keeper or the evaluator. The same holds when the evaluator rejects the job
///   (security report 2026-12-18): the job is rejected and the refund waits in `refundOwedOf`.
/// @dev The payment token is immutable; every function that moves tokens is `nonReentrant` and
/// updates state before the transfer.
contract ARLJobs is ReentrancyGuardTransient {
    using SafeERC20 for IERC20;

    enum JobStatus {
        Open,
        Funded,
        Submitted,
        Completed,
        Rejected,
        Expired
    }

    struct Job {
        uint256 id;
        address client;
        address provider;
        address evaluator;
        string description;
        uint256 budget;
        uint256 expiredAt;
        JobStatus status;
        address hook;
    }

    /// @notice A job must stay open to funding and work for at least this long.
    uint256 public constant MIN_DURATION = 5 minutes;
    /// @notice A job expires at most this long after creation, so the permissionless refund
    /// (claimRefund) is always within reach.
    uint256 public constant MAX_DURATION = 365 days;
    /// @notice Upper bound on a job description, in bytes (a brief or a reference to one).
    uint256 public constant MAX_DESCRIPTION = 1024;
    /// Where slashed bonds go in `ARLVerifiedEvaluator`: an address nobody controls.
    address private constant SLASH_SINK = 0x000000000000000000000000000000000000dEaD;
    /// Canonical ERC-8004 registries, at the same addresses on Base and on every chain the
    /// escrow is deployed to. A claim to either would be stranded there, so both are always
    /// refused.
    address private constant IDENTITY_REGISTRY = 0x8004A169FB4a3325136EB29fA0ceB6D2e539a432;
    address private constant REPUTATION_REGISTRY = 0x8004BAa17C55a88189AE136b182e5fdA19dE9b63;

    IERC20 public immutable paymentToken;
    /// Identity registry of this deployment, when it is not the canonical one above.
    address public immutable identityRegistry;
    /// Reputation registry of this deployment, when it is not the canonical one above.
    address public immutable reputationRegistry;
    /// Token of validator stakes and bonds in this deployment's evaluator. A claim sent to
    /// the token contract itself would be stranded there.
    address public immutable stakeToken;

    uint256 public jobCounter;
    mapping(uint256 jobId => Job) private _jobs;
    /// @notice Payment of a completed job that the token refused to deliver to the provider,
    /// claimable by the provider with `claimPaymentTo`.
    mapping(uint256 jobId => uint256) public unpaidOf;
    /// @notice Refund of an expired job that the token refused to deliver to the client,
    /// claimable by the client with `claimRefundTo`.
    mapping(uint256 jobId => uint256) public refundOwedOf;
    /// @notice The deliverable the provider submitted, so an evaluator can hold every approval to
    /// it (security reports 2026-11-16 and 2026-12-01: votes were not tied to the submission).
    mapping(uint256 jobId => bytes32) public deliverableOf;
    /// @notice When the provider submitted, so an evaluator can tell whether its vote could still
    /// have run (security report 2026-12-14, M-02).
    mapping(uint256 jobId => uint256) public submittedAt;

    event JobCreated(
        uint256 indexed jobId,
        address indexed client,
        address indexed provider,
        address evaluator,
        uint256 expiredAt,
        address hook
    );
    event ProviderSet(uint256 indexed jobId, address indexed provider);
    event BudgetSet(uint256 indexed jobId, uint256 amount);
    event JobFunded(uint256 indexed jobId, address indexed client, uint256 amount);
    event JobSubmitted(uint256 indexed jobId, address indexed provider, bytes32 deliverable);
    event JobCompleted(uint256 indexed jobId, address indexed evaluator, bytes32 reason);
    event JobRejected(uint256 indexed jobId, address indexed rejector, bytes32 reason);
    event JobExpired(uint256 indexed jobId);
    event PaymentReleased(uint256 indexed jobId, address indexed provider, uint256 amount);
    event Refunded(uint256 indexed jobId, address indexed client, uint256 amount);
    event PaymentDeferred(uint256 indexed jobId, address indexed provider, uint256 amount);
    event RefundDeferred(uint256 indexed jobId, address indexed client, uint256 amount);

    error InvalidJob();
    error WrongStatus();
    error Unauthorized();
    error ZeroAddress();
    error ExpiryTooShort();
    error ExpiryTooLong();
    error ZeroBudget();
    error ProviderNotSet();
    error BudgetMismatch();
    error JobExpiredAlready();
    error HooksUnsupported();
    error DescriptionTooLong();
    error AmountReceivedMismatch();
    error NothingToClaim();
    error ProviderIsEvaluator();
    error ZeroDeliverable();

    /// @notice Fixes the payment token and the rest of the system a claim must never go to.
    /// The escrow learns them here and not from a job's evaluator, so no evaluator can hide a
    /// system address or name an ordinary wallet to block a claim to it. `identityRegistry_`
    /// and `reputationRegistry_` may be address(0) when this deployment writes to no registry,
    /// or to the canonical ones above; `stakeToken_` may be address(0) when stakes are in the
    /// payment token, as in `ARLVerifiedEvaluator`.
    constructor(
        IERC20 paymentToken_,
        address identityRegistry_,
        address reputationRegistry_,
        address stakeToken_
    ) {
        if (address(paymentToken_) == address(0)) revert ZeroAddress();
        paymentToken = paymentToken_;
        // Zero is valid: this deployment may write to no identity registry.
        // slither-disable-next-line missing-zero-check
        identityRegistry = identityRegistry_;
        // Zero is valid: this deployment may write to no reputation registry.
        // slither-disable-next-line missing-zero-check
        reputationRegistry = reputationRegistry_;
        // Zero is valid: it means stakes are in the payment token.
        // slither-disable-next-line missing-zero-check
        stakeToken = stakeToken_ == address(0) ? address(paymentToken_) : stakeToken_;
    }

    // ---------------------------------------------------------------- lifecycle

    /// @notice Creates an Open job with the caller as client. `provider` may be address(0) and
    /// set later with setProvider.
    function createJob(
        address provider,
        address evaluator,
        uint256 expiredAt,
        string calldata description,
        address hook
    ) external returns (uint256 jobId) {
        if (evaluator == address(0)) revert ZeroAddress();
        // Security report 2026-12-18: the escrow or its token as a party could never act, and a
        // payment to either would be stranded here or in the token.
        _checkParty(evaluator);
        if (provider != address(0)) {
            _checkParty(provider);
            // The provider cannot judge its own work (Task 3).
            if (provider == evaluator) revert ProviderIsEvaluator();
        }
        // slither-disable-next-line timestamp
        if (expiredAt < block.timestamp + MIN_DURATION) revert ExpiryTooShort();
        // slither-disable-next-line timestamp
        if (expiredAt > block.timestamp + MAX_DURATION) revert ExpiryTooLong();
        if (hook != address(0)) revert HooksUnsupported();
        if (bytes(description).length > MAX_DESCRIPTION) revert DescriptionTooLong();

        jobId = ++jobCounter;
        Job storage job = _jobs[jobId];
        job.id = jobId;
        job.client = msg.sender;
        job.provider = provider;
        job.evaluator = evaluator;
        job.description = description;
        job.expiredAt = expiredAt;
        emit JobCreated(jobId, msg.sender, provider, evaluator, expiredAt, address(0));
    }

    /// @notice Client only, while Open, when the job was created without a provider.
    function setProvider(uint256 jobId, address provider, bytes calldata) external {
        Job storage job = _open(jobId);
        if (msg.sender != job.client) revert Unauthorized();
        if (job.provider != address(0)) revert WrongStatus();
        if (provider == address(0)) revert ZeroAddress();
        _checkParty(provider);
        if (provider == job.evaluator) revert ProviderIsEvaluator();
        job.provider = provider;
        emit ProviderSet(jobId, provider);
    }

    /// @notice Client or provider, while Open: proposes the price. The client accepts it by
    /// funding exactly this amount.
    function setBudget(uint256 jobId, uint256 amount, bytes calldata) external {
        Job storage job = _open(jobId);
        if (msg.sender != job.client && msg.sender != job.provider) revert Unauthorized();
        job.budget = amount;
        emit BudgetSet(jobId, amount);
    }

    /// @notice Client only: escrows the budget. Reverts unless it equals `expectedBudget`, so a
    /// budget changed in the meantime is never funded.
    function fund(uint256 jobId, uint256 expectedBudget, bytes calldata) external nonReentrant {
        Job storage job = _open(jobId);
        if (msg.sender != job.client) revert Unauthorized();
        if (job.provider == address(0)) revert ProviderNotSet();
        // Defence in depth: creation and setProvider already refuse this pair.
        if (job.provider == job.evaluator) revert ProviderIsEvaluator();
        uint256 budget = job.budget;
        if (budget == 0) revert ZeroBudget();
        if (budget != expectedBudget) revert BudgetMismatch();
        // slither-disable-next-line timestamp
        if (block.timestamp >= job.expiredAt) revert JobExpiredAlready();

        job.status = JobStatus.Funded;
        emit JobFunded(jobId, msg.sender, budget);
        uint256 before = paymentToken.balanceOf(address(this));
        paymentToken.safeTransferFrom(msg.sender, address(this), budget);
        // A fee-on-transfer token would leave the escrow short: refuse it instead.
        if (paymentToken.balanceOf(address(this)) - before != budget) {
            revert AmountReceivedMismatch();
        }
    }

    /// @notice Provider only, while Funded and before expiry: hands the work in for evaluation.
    /// @param deliverable A reference to the work (for example a hash or a content identifier).
    function submit(uint256 jobId, bytes32 deliverable, bytes calldata) external {
        Job storage job = _job(jobId);
        if (job.status != JobStatus.Funded) revert WrongStatus();
        if (msg.sender != job.provider) revert Unauthorized();
        // An empty reference is not work handed in (Task 3).
        if (deliverable == bytes32(0)) revert ZeroDeliverable();
        // slither-disable-next-line timestamp
        if (block.timestamp >= job.expiredAt) revert JobExpiredAlready();
        job.status = JobStatus.Submitted;
        deliverableOf[jobId] = deliverable;
        submittedAt[jobId] = block.timestamp;
        emit JobSubmitted(jobId, msg.sender, deliverable);
    }

    /// @notice Evaluator only, once Submitted and before expiry: pays the escrow to the provider.
    /// From `expiredAt` only claimRefund can settle the job, so the outcome never depends on
    /// which of two valid transactions lands first. If the token refuses the transfer to the
    /// provider (for example an address on USDC's deny list), the job still completes and the
    /// payment waits in `unpaidOf` for `claimPaymentTo`. Errors of the token without a message
    /// (out of gas) or with a four-byte custom error are not a refusal and revert.
    /// @param reason Optional attestation (for example a hash of the evaluation).
    function complete(uint256 jobId, bytes32 reason, bytes calldata) external nonReentrant {
        Job storage job = _job(jobId);
        if (job.status != JobStatus.Submitted) revert WrongStatus();
        if (msg.sender != job.evaluator) revert Unauthorized();
        // slither-disable-next-line timestamp
        if (block.timestamp >= job.expiredAt) revert JobExpiredAlready();

        job.status = JobStatus.Completed;
        uint256 amount = job.budget;
        address provider = job.provider;
        emit JobCompleted(jobId, msg.sender, reason);
        if (_tryPay(provider, amount)) {
            emit PaymentReleased(jobId, provider, amount);
        } else {
            unpaidOf[jobId] = amount;
            emit PaymentDeferred(jobId, provider, amount);
        }
    }

    /// @notice The provider only: takes the payment of a completed job that the token refused at
    /// completion, to `recipient` (the provider itself once the token accepts it again, or
    /// another address).
    function claimPaymentTo(uint256 jobId, address recipient) external nonReentrant {
        Job storage job = _job(jobId);
        _checkRecipient(job, recipient);
        if (msg.sender != job.provider) revert Unauthorized();
        uint256 amount = unpaidOf[jobId];
        if (amount == 0) revert NothingToClaim();
        unpaidOf[jobId] = 0;
        emit PaymentReleased(jobId, recipient, amount);
        paymentToken.safeTransfer(recipient, amount);
    }

    /// @notice The client while Open; the evaluator while Funded or Submitted and before expiry (the
    /// escrow goes back to the client). After expiry a funded job only leaves through
    /// `claimRefund`.
    function reject(uint256 jobId, bytes32 reason, bytes calldata) external nonReentrant {
        Job storage job = _job(jobId);
        JobStatus status = job.status;
        if (status == JobStatus.Open) {
            if (msg.sender != job.client) revert Unauthorized();
        } else if (status == JobStatus.Funded || status == JobStatus.Submitted) {
            if (msg.sender != job.evaluator) revert Unauthorized();
            // slither-disable-next-line timestamp
            if (block.timestamp >= job.expiredAt) revert JobExpiredAlready();
        } else {
            revert WrongStatus();
        }

        job.status = JobStatus.Rejected;
        emit JobRejected(jobId, msg.sender, reason);
        if (status == JobStatus.Open) return;
        // A client the token refuses cannot block the rejection (security report 2026-12-18).
        address client = job.client;
        uint256 amount = job.budget;
        if (_tryPay(client, amount)) {
            emit Refunded(jobId, client, amount);
        } else {
            refundOwedOf[jobId] = amount;
            emit RefundDeferred(jobId, client, amount);
        }
    }

    /// @notice Anyone, once a Funded or Submitted job has expired: returns the escrow to the
    /// client. If the token refuses the client, the job still expires and the refund waits in
    /// `refundOwedOf` for `claimRefundTo`. As in `complete`, an error of the token without a
    /// message or with a four-byte custom error is not a refusal and reverts.
    function claimRefund(uint256 jobId) external nonReentrant {
        Job storage job = _expire(jobId);
        address client = job.client;
        uint256 amount = job.budget;
        if (_tryPay(client, amount)) {
            emit Refunded(jobId, client, amount);
        } else {
            refundOwedOf[jobId] = amount;
            emit RefundDeferred(jobId, client, amount);
        }
    }

    /// @notice The client only, once a Funded or Submitted job has expired, or once `claimRefund`
    /// or `reject` left the refund owed: returns the escrow to `recipient` instead of the client,
    /// for a client the token refuses to pay.
    function claimRefundTo(uint256 jobId, address recipient) external nonReentrant {
        Job storage job = _job(jobId);
        _checkRecipient(job, recipient);
        if (msg.sender != job.client) revert Unauthorized();
        uint256 amount;
        if (job.status == JobStatus.Expired || job.status == JobStatus.Rejected) {
            // A refund the token refused at `claimRefund` or `reject`.
            amount = refundOwedOf[jobId];
            if (amount == 0) revert NothingToClaim();
            refundOwedOf[jobId] = 0;
        } else {
            amount = _expire(jobId).budget;
        }
        _refund(jobId, recipient, amount);
    }

    // ---------------------------------------------------------------- views

    function getJob(uint256 jobId) external view returns (Job memory) {
        return _jobs[jobId];
    }

    // ---------------------------------------------------------------- internal

    function _job(uint256 jobId) private view returns (Job storage job) {
        job = _jobs[jobId];
        if (job.id == 0) revert InvalidJob();
    }

    function _open(uint256 jobId) private view returns (Job storage job) {
        job = _job(jobId);
        if (job.status != JobStatus.Open) revert WrongStatus();
    }

    /// A job party that is this escrow or its payment token could never act, and a payment to it
    /// would be stranded.
    function _checkParty(address party) private view {
        if (party == address(this) || party == address(paymentToken)) revert ZeroAddress();
    }

    /// Recipients of `claimPaymentTo` and `claimRefundTo`: never this escrow (security report
    /// 2026-11-27), the job's evaluator (2026-11-30) or the payment token (2026-12-18), where the
    /// amount would be stranded. The same holds for the rest of the system: the slash sink,
    /// the identity and reputation registries and the stake token. Those are fixed by this
    /// escrow itself (the canonical registries above, the rest in the constructor), never read
    /// from the job's evaluator: an evaluator is chosen per
    /// job and could otherwise hide a system address, or name an ordinary wallet to block a
    /// claim to it.
    function _checkRecipient(Job storage job, address recipient) private view {
        if (
            recipient == address(0) || recipient == address(this) || recipient == job.evaluator
                || recipient == address(paymentToken) || recipient == SLASH_SINK
                || recipient == IDENTITY_REGISTRY || recipient == REPUTATION_REGISTRY
                || recipient == identityRegistry || recipient == reputationRegistry
                || recipient == stakeToken
        ) revert ZeroAddress();
    }

    /// @dev Marks a Funded or Submitted job that has reached its deadline as Expired.
    function _expire(uint256 jobId) private returns (Job storage job) {
        job = _job(jobId);
        if (job.status != JobStatus.Funded && job.status != JobStatus.Submitted) {
            revert WrongStatus();
        }
        // slither-disable-next-line timestamp
        if (block.timestamp < job.expiredAt) revert WrongStatus();
        job.status = JobStatus.Expired;
        emit JobExpired(jobId);
    }

    /// Transfers `amount` to `to`. Returns false when the token refuses: it reverts with a
    /// message longer than a custom error (for example "Blacklistable: account is blacklisted")
    /// or returns false. An empty revert (out of gas) or a four-byte custom error reverts here, so
    /// a caller cannot turn a payment into a deferral by starving the call of gas.
    function _tryPay(address to, uint256 amount) private returns (bool) {
        // slither-disable-next-line low-level-calls
        (bool ok, bytes memory ret) =
            address(paymentToken).call(abi.encodeCall(IERC20.transfer, (to, amount)));
        if (!ok) {
            if (ret.length <= 4) {
                assembly ("memory-safe") {
                    revert(add(ret, 32), mload(ret))
                }
            }
            return false;
        }
        if (ret.length == 0) return address(paymentToken).code.length != 0;
        return ret.length == 32 && abi.decode(ret, (bool));
    }

    function _refund(uint256 jobId, address to, uint256 amount) private {
        emit Refunded(jobId, to, amount);
        paymentToken.safeTransfer(to, amount);
    }
}
