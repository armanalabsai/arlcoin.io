/**
 * Creation code of the build that executed on Base Mainnet at nonces 61 (USDC escrow v4) and 63 and
 * 64 (evaluator v8), before the 2026-11-27 fixes: configure after funding, and the escrow refused
 * as refund or payment recipient. The -v8 plans and the USDC escrow v4 plan in public/plans were
 * built from it, so the tests read them against this set. The deploy screen itself accepts only
 * the current build (lib/deployArtifacts.ts). Copied verbatim from main's lib/deployArtifacts.ts
 * at 012889a.
 */
export const EVALUATOR_V8_ARTIFACTS = {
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
    creationHash: "0xd047879470f5fd26c6314d74a40cf579833756f66ef7711137e3931755476a65",
    creationSize: 6774,
    constructorInputs: [
      {
        name: "paymentToken_",
        type: "address",
        internalType: "contract IERC20",
      },
    ],
  },
  ARLVerifiedEvaluator: {
    creationHash: "0x9f5d2098fb43f822ced3e3f3258377498d74f72503a8f8edb0f4db33111e661e",
    creationSize: 18659,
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
} as const;

/**
 * The zero-knowledge verifier and its two libraries (contracts/zk). `blankedCreationHash` is the
 * hash of the verifier's creation code with the 20 bytes at each link set to zero.
 */
export const ZK_DEPLOY_ARTIFACTS = {
  libraries: {
    RelationsLib: {
      creationHash: "0x28e4e6a7af9188a823311ae4beed63ce00ed61f9af37d8664d798112eb524bf8",
      creationSize: 7971,
    },
    ZKTranscriptLib: {
      creationHash: "0x18b45449679d6926644217496d3bbdd3cf9f018c5dffab74ce194cd3f1dc713c",
      creationSize: 6150,
    },
  },
  HonkVerifier: {
    blankedCreationHash: "0x1547bc6e238957ad9f5aa73a28be694786d9ed890d9698f1edeff80c57f9f970",
    creationSize: 18389,
    links: [
      {
        library: "ZKTranscriptLib",
        start: 669,
      },
      {
        library: "RelationsLib",
        start: 3375,
      },
    ],
  },
} as const;
