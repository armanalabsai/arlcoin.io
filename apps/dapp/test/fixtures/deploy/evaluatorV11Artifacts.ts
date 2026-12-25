/**
 * Creation code of the v11 release (bug bounty sweep of 2026-12-19): the ARL and USDC escrows with
 * their evaluator v11 on Base Mainnet (nonces 81 to 84) and on BNB Chain, Optimism and Polygon
 * (nonces 3 and 4), and the compute payment of the network services plan (nonce 31), before the
 * next revision's fixes (task 3 items 1 to 5). The v11 and services plans in public/plans were
 * built from it, so the tests read them against this set. The deploy screen itself accepts only
 * the current build (lib/deployArtifacts.ts). Copied verbatim from lib/deployArtifacts.ts at
 * 50af6d8.
 */
export const EVALUATOR_V11_ARTIFACTS = {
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
    creationHash: "0x71b47f9d3a8ff8a7ba7983d0531dabed89d98889682cd9b9b4c9dbd72efb23e0",
    creationSize: 7652,
    constructorInputs: [
      {
        name: "paymentToken_",
        type: "address",
        internalType: "contract IERC20",
      },
    ],
  },
  ARLVerifiedEvaluator: {
    creationHash: "0xf5c4c4b20df12cb950012f6b27a8a7b6764107cbd2a2cc6a5681ed6455476a9a",
    creationSize: 21740,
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
