/**
 * Creation code of the build that executed on Base Mainnet at nonces 76 to 79 (ARL escrow v5 and
 * USDC escrow v6, each with its evaluator v10, deployed 2026-12-18), before the next revision's
 * fixes (deliverable bound to the submission, retryable feedback, deferred refund on reject).
 * The v10 plans in public/plans were built from it, so the tests read them against this set. The
 * deploy screen itself accepts only the current build (lib/deployArtifacts.ts). Copied verbatim
 * from main's lib/deployArtifacts.ts at 908f00ac.
 */
export const EVALUATOR_V10_ARTIFACTS = {
  ARLVestingWallet: {
    creationHash: "0x678b32ffc3f99c7a999cbe36f522af209c64a66423edce5f0882db06b66c45fa",
    creationSize: 2925,
    constructorInputs: [
      {
        name: "beneficiary",
        type: "address",
        internalType: "address",
      },
      {
        name: "cliffStart_",
        type: "uint64",
        internalType: "uint64",
      },
      {
        name: "cliffEnd_",
        type: "uint64",
        internalType: "uint64",
      },
      {
        name: "vestingEnd_",
        type: "uint64",
        internalType: "uint64",
      },
    ],
  },
  ARLTimelock: {
    creationHash: "0x7ebd1071cb25c96daf20bbcf5c524c0946d38d49511ff775081d86f5e0f81356",
    creationSize: 7938,
    constructorInputs: [
      {
        name: "minDelay",
        type: "uint256",
        internalType: "uint256",
      },
      {
        name: "proposers",
        type: "address[]",
        internalType: "address[]",
      },
      {
        name: "executors",
        type: "address[]",
        internalType: "address[]",
      },
      {
        name: "guardian",
        type: "address",
        internalType: "address",
      },
    ],
  },
  ARLToken: {
    creationHash: "0xe45878e1c9fca3c5b5450898e5ebf53ee2574d19c80c0011ac8acbabd6fcb0b1",
    creationSize: 5911,
    constructorInputs: [
      {
        name: "r",
        type: "tuple",
        internalType: "struct ARLToken.Recipients",
        components: [
          {
            name: "publicLaunch",
            type: "address",
            internalType: "address",
          },
          {
            name: "communityStaking",
            type: "address",
            internalType: "address",
          },
          {
            name: "ecosystemGrowth",
            type: "address",
            internalType: "address",
          },
          {
            name: "strategicPartnerships",
            type: "address",
            internalType: "address",
          },
          {
            name: "liquidity",
            type: "address",
            internalType: "address",
          },
          {
            name: "founder",
            type: "address",
            internalType: "address",
          },
          {
            name: "investors",
            type: "address",
            internalType: "address",
          },
          {
            name: "treasury",
            type: "address",
            internalType: "address",
          },
          {
            name: "team",
            type: "address",
            internalType: "address",
          },
          {
            name: "earlyUsers",
            type: "address",
            internalType: "address",
          },
          {
            name: "grantsBugBounty",
            type: "address",
            internalType: "address",
          },
        ],
      },
    ],
  },
  ARLJobs: {
    creationHash: "0xb2b5c96ea7dc3cc08404f23bafdeed9d7057f5552cee03dace00cc0ed079911c",
    creationSize: 7128,
    constructorInputs: [
      {
        name: "paymentToken_",
        type: "address",
        internalType: "contract IERC20",
      },
    ],
  },
  ARLVerifiedEvaluator: {
    creationHash: "0x954fbcea5e7bb6f0429a74fe54d903694fbf01b3a3597797c996eb0199434591",
    creationSize: 20500,
    constructorInputs: [
      {
        name: "jobs_",
        type: "address",
        internalType: "contract ARLJobs",
      },
      {
        name: "arbiter_",
        type: "address",
        internalType: "address",
      },
      {
        name: "minChallengeWindow_",
        type: "uint64",
        internalType: "uint64",
      },
      {
        name: "minBond_",
        type: "uint96",
        internalType: "uint96",
      },
      {
        name: "identity_",
        type: "address",
        internalType: "contract IERC8004Identity",
      },
      {
        name: "reputation_",
        type: "address",
        internalType: "contract IERC8004Reputation",
      },
      {
        name: "stakeToken_",
        type: "address",
        internalType: "contract IERC20",
      },
    ],
  },
  ComputePayment: {
    creationHash: "0xe8592167ebc78efa94507d6a3a6348f6dda75d027edba3e416737d3b89402461",
    creationSize: 4332,
    constructorInputs: [
      {
        name: "paymentToken_",
        type: "address",
        internalType: "contract IERC20",
      },
    ],
  },
  ARLStakingRewards: {
    creationHash: "0x4c7fa234f56364b020d229bd03afe237129092fed553793663b917b34ea60478",
    creationSize: 4819,
    constructorInputs: [
      {
        name: "stakingToken_",
        type: "address",
        internalType: "contract IERC20",
      },
      {
        name: "rewardsToken_",
        type: "address",
        internalType: "contract IERC20",
      },
      {
        name: "rewardsDistribution_",
        type: "address",
        internalType: "address",
      },
      {
        name: "rewardsDuration_",
        type: "uint256",
        internalType: "uint256",
      },
    ],
  },
  ARLAnonymousSignal: {
    creationHash: "0x552beb4b43eefeef76858f5c85386259b315464529daf3d0575363387adb2aca",
    creationSize: 3496,
    constructorInputs: [
      {
        name: "verifier_",
        type: "address",
        internalType: "contract IARLSignalVerifier",
      },
    ],
  },
  ARLWorkCertificate: {
    creationHash: "0x517dfdbf7c616abd3231222b7a7c15d5ed27bb80c4dee4fc263f356481602687",
    creationSize: 9118,
    constructorInputs: [
      {
        name: "escrows",
        type: "address[]",
        internalType: "contract ARLJobs[]",
      },
      {
        name: "evaluators",
        type: "address[]",
        internalType: "address[]",
      },
    ],
  },
} as const;

/**
 * The zero-knowledge verifier and its two libraries (contracts/zk). `blankedCreationHash` is the
 * hash of the verifier's creation code with the 20 bytes at each link set to zero.
 */
