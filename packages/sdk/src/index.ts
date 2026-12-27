export { computePaymentAbi } from "./abi.ts";
export {
  BASE_MAINNET_CHAIN_ID,
  COMPUTE_PAYMENT,
  MAX_STREAM_DURATION_SECONDS,
  StreamingError,
  planStream,
  stopComputeStream,
  streamComputePayment,
  withdrawComputeStream,
  type ComputeStream,
  type StopComputeStreamParams,
  type StreamComputePaymentParams,
  type StreamSettlement,
  type StreamWithdrawal,
  type WithdrawComputeStreamParams,
  type StreamingClients,
  type StreamingErrorCode,
} from "./streaming.ts";
export {
  STREAM_HEADER,
  STREAM_SCHEME,
  STREAM_SIGNATURE_HEADER,
  buildStreamOffer,
  getComputeStream,
  serveOnStream,
  streamAuthHeaders,
  streamAuthMessage,
  type ComputeStreamState,
  type ServeOnStreamConfig,
  type ServeOnStreamHandler,
} from "./streamProvider.ts";
export {
  BASE_MAINNET_VERIFIED,
  VERDICT_PHASES,
  VerifiedJobError,
  checkEvaluationFits,
  checkOpenParams,
  checkVerifiedChain,
  finalizeJob,
  getOutcomes,
  getVerdict,
  openVerifiedJob,
  defaultWindows,
  verifiedEvaluatorAbi,
  pinnedDeployments,
  verifiedDeployment,
  verifiedJobsAbi,
  walletAccount,
  type AgentOutcomes,
  type CommitteeForJob,
  type OpenVerifiedJobParams,
  type VerifiedClients,
} from "./verified.ts";
export {
  ESCROW_SCHEME,
  JOB_HEADER,
  JOB_SIGNATURE_HEADER,
  fundVerifiedJob,
  parseEscrowOffer,
  payVerified,
  redeemMessage,
  type EscrowOffer,
  type PayVerifiedOptions,
} from "./payVerified.ts";
export {
  ARL_SWAP,
  acquireArl,
  quoteArl,
  type AcquireArlParams,
  type ArlQuoteToken,
} from "./acquireArl.ts";
export {
  acceptedCount,
  approveCommittee,
  buildEscrowOffer,
  checkFundedJob,
  submitDeliverable,
  waitForAcceptance,
  type EscrowOfferInput,
} from "./escrowProvider.ts";
export {
  DELIVERABLE_HEADER,
  expressPayOnProof,
  memoryUsedJobs,
  payOnProof,
  verifyJobClient,
  type PayOnProofConfig,
  type PayOnProofDeps,
  type PayOnProofHandler,
  type PayOnProofResult,
  type UsedJobs,
} from "./payOnProof.ts";
export {
  ArlJobError,
  ESCROWS,
  STATUS as JOB_STATUS,
  createJob,
  fundJob,
  getJob,
  setBudget,
  settleJob,
  submitWork,
  toBytes32,
  type Clients as JobClients,
  type CreateJobInput,
  type Escrow,
  type JobView,
} from "./jobs.ts";
// arl-task/1 and the other protocol documents (packages/protocol), and opening a task on chain.
export * from "../../protocol/src/index.ts";
export { openTask, type OpenTaskOptions, type OpenedTask } from "./openTask.ts";
export {
  REPUTATION_REGISTRY,
  VERIFIED_EVALUATORS,
  getAgentScore,
  getTrustGraph,
  getAgentsByWallet,
  type AgentScore,
  type HistoryOptions,
  type TrustEdge,
  type TrustGraph,
  type WalletAgents,
} from "./agentScore.ts";
export { publicClientOf, type ReadClient } from "./client.ts";
export { getJobAudit, type AuditEntry, type AuditValue, type JobAudit } from "./audit.ts";
export {
  IDENTITY_REGISTRY,
  getAgentPassport,
  readAgentIdentity,
  type AgentIdentity,
  type AgentPassport,
} from "./passport.ts";
export {
  getOnlineValidators,
  getValidators,
  type OnlineValidator,
  type ValidatorRecord,
  type Validators,
} from "./validators.ts";
export {
  EAS,
  EAS_SCHEMA_REGISTRY,
  RECEIPT_SCHEMA,
  encodeReceipt,
  getJobReceipt,
  prepareReceiptAttestation,
  prepareReceiptSchemaRegistration,
  receiptFromAudit,
  receiptSchemaUid,
  type JobReceipt,
  type JobReceiptAnswer,
  type PreparedCall,
} from "./receipt.ts";
export { checkVerdict, type CheckVerdictOptions } from "./verdict.ts";
export {
  CommitteeDrawError,
  SEED_DELAY_BLOCKS,
  checkCommitteeDraw,
  drawVerifiedCommittee,
  type CommitteeDraw,
  type CommitteeDrawOptions,
} from "./committee.ts";

export { FIRST_PARTY_CLIENTS, isFirstParty, markFirstParty } from "./firstParty.ts";
