// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.36;

import {Script} from "forge-std/Script.sol";
import {VmSafe} from "forge-std/Vm.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ARLAllocation} from "../src/ARLAllocation.sol";
import {ARLMerkleDistributor} from "../src/ARLMerkleDistributor.sol";
import {ARLDeployPlan, Plan} from "./ARLDeployPlan.sol";

/// @title Deploy a Public Launch Merkle claim distributor
/// @notice Inputs (environment):
/// - `ARL_PLAN`: the deployment plan (its Public Launch Safe receives the unclaimed remainder).
/// - `ARL_DEPLOYMENT`: the deployed ARL system (its token is distributed).
/// - `ARL_DISTRIBUTION`: the claim list built by `packages/deploy` (`distribution-cli.ts`).
/// - `ARL_CLAIM_END`: end of the claim window, Unix seconds.
///
/// The script writes no deployment record; `packages/deploy/src/record-cli.ts distributor` writes
/// it from Foundry's run file after checking the distributor on chain.
///
/// The distributor is deployed unfunded. The Public Launch Safe funds it with the list total in
/// a separate Safe transaction.
contract DeployDistributor is Script {
    /// @dev The launch parameters are approved (owner decision, 2026-10-05; economic
    /// specification section 7 and `PUBLIC_LAUNCH` in `packages/tokenomics`): 500,000 ARL at TGE,
    /// at most 10,000 ARL per address (the `maxPerAddress` of the real claim list), a 60-day claim
    /// window, remainder to the Public Launch Safe. This opens no network: that is decided by
    /// `ARLDeployPlan.networkGate` (local Anvil and Base Sepolia; Base Mainnet only from the
    /// TGE).
    bool public constant LAUNCH_PARAMETERS_APPROVED = true;

    /// @notice Largest list total: the approved TGE tranche.
    uint256 public constant TGE_TRANCHE = 500_000 * ARLAllocation.UNIT;
    /// @notice Longest claim window from deployment.
    uint256 public constant MAX_CLAIM_WINDOW = 60 days;

    string internal constant DISTRIBUTION_SCHEMA = "arl-distribution/1";

    error DistributorSchemaMismatch(string schema);
    error DistributorWrongAllocation(string allocation);
    error DistributorTotalExceedsAllocation(uint256 total, uint256 allocation);
    error DistributorChainMismatch(uint256 deploymentChainId, uint256 chainId);
    error DistributorTokenHasNoCode(address token);
    error DistributorNotBroadcasting();
    error DistributorTotalExceedsTranche(uint256 total, uint256 tranche);
    error DistributorClaimWindowTooLong(uint64 claimEnd, uint256 latest);
    error DistributorRootMismatch(bytes32 listed, bytes32 recomputed);
    error DistributorListMismatch(string what);
    error DistributorNotARL(address token);

    function run() external returns (ARLMerkleDistributor distributor) {
        networkGate(block.chainid);
        Plan memory plan = ARLDeployPlan.load(vm.readFile(vm.envString("ARL_PLAN")));
        // The plan names the Safe that receives the remainder: it is checked like every plan.
        ARLDeployPlan.validate(plan);
        string memory deployment = vm.readFile(vm.envString("ARL_DEPLOYMENT"));
        string memory list = vm.readFile(vm.envString("ARL_DISTRIBUTION"));
        uint64 claimEnd = uint64(vm.envUint("ARL_CLAIM_END"));

        uint256 deploymentChainId = vm.parseJsonUint(deployment, ".chainId");
        if (deploymentChainId != block.chainid || plan.chainId != block.chainid) {
            revert DistributorChainMismatch(deploymentChainId, block.chainid);
        }
        (bytes32 root, uint256 total) = checkList(list);
        checkLaunchParameters(total, claimEnd, block.timestamp);
        address token = vm.parseJsonAddress(deployment, ".token");
        if (token.code.length == 0) revert DistributorTokenHasNoCode(token);
        // The token must be ARL: its fixed supply, not just any contract at that address.
        if (IERC20(token).totalSupply() != ARLAllocation.MAX_SUPPLY) {
            revert DistributorNotARL(token);
        }

        vm.startBroadcast();
        (VmSafe.CallerMode mode, address deployer, address origin) = vm.readCallers();
        if (mode != VmSafe.CallerMode.RecurrentBroadcast) revert DistributorNotBroadcasting();
        if (origin != deployer) revert DistributorNotBroadcasting();
        distributor =
            new ARLMerkleDistributor(IERC20(token), root, claimEnd, plan.recipients.publicLaunch);
        vm.stopBroadcast();
    }

    /// @notice The shared network gate (`ARLDeployPlan.networkGate`), exposed for tests.
    function networkGate(uint256 chainId) public view {
        ARLDeployPlan.networkGate(chainId);
    }

    /// @notice Checks a claim list's schema, allocation and total, and recomputes its Merkle root
    /// from its own claims (the same tree as `distribution-cli.ts`); returns the root and total.
    /// @notice The approved launch parameters: the list total fits the TGE tranche and the claim
    /// window ends at most 60 days after `nowTs`. (`ARLMerkleDistributor` itself refuses a
    /// claim end in the past.)
    function checkLaunchParameters(uint256 total, uint64 claimEnd, uint256 nowTs) public pure {
        if (total > TGE_TRANCHE) revert DistributorTotalExceedsTranche(total, TGE_TRANCHE);
        // A deployment-time bound on an operator input, not an on-chain time comparison.
        // slither-disable-next-line timestamp
        if (claimEnd > nowTs + MAX_CLAIM_WINDOW) {
            revert DistributorClaimWindowTooLong(claimEnd, nowTs + MAX_CLAIM_WINDOW);
        }
    }

    function checkList(string memory list) public pure returns (bytes32 root, uint256 total) {
        string memory schema = vm.parseJsonString(list, ".schema");
        if (keccak256(bytes(schema)) != keccak256(bytes(DISTRIBUTION_SCHEMA))) {
            revert DistributorSchemaMismatch(schema);
        }
        string memory allocation = vm.parseJsonString(list, ".allocation");
        if (keccak256(bytes(allocation)) != keccak256("publicLaunch")) {
            revert DistributorWrongAllocation(allocation);
        }
        total = vm.parseJsonUint(list, ".total");
        if (total > ARLAllocation.PUBLIC_LAUNCH) {
            revert DistributorTotalExceedsAllocation(total, ARLAllocation.PUBLIC_LAUNCH);
        }
        root = vm.parseJsonBytes32(list, ".merkleRoot");
        (bytes32 recomputed, uint256 sum, uint256 count) = recomputeRoot(list);
        if (recomputed != root) revert DistributorRootMismatch(root, recomputed);
        if (sum != total) revert DistributorListMismatch("total does not match the claims");
        if (count != vm.parseJsonUint(list, ".count")) {
            revert DistributorListMismatch("count does not match the claims");
        }
    }

    /// @notice The Merkle root of a claim list's own claims: leaves
    /// `keccak256(bytes.concat(keccak256(abi.encode(index, account, amount))))`, sorted, in the tree
    /// layout of OpenZeppelin's StandardMerkleTree. Indexes must be exactly 0 to count - 1.
    function recomputeRoot(string memory list)
        public
        pure
        returns (bytes32 root, uint256 total, uint256 count)
    {
        string[] memory accounts = vm.parseJsonKeys(list, ".claims");
        count = accounts.length;
        if (count == 0) revert DistributorListMismatch("no claims");
        bytes32[] memory leaves = new bytes32[](count);
        bool[] memory seen = new bool[](count);
        for (uint256 i; i < count; ++i) {
            string memory key = string.concat(".claims.", accounts[i]);
            // slither-disable-next-line calls-loop
            uint256 index = vm.parseJsonUint(list, string.concat(key, ".index"));
            // slither-disable-next-line calls-loop
            uint256 amount = vm.parseJsonUint(list, string.concat(key, ".amount"));
            if (index >= count || seen[index]) revert DistributorListMismatch("claim indexes");
            seen[index] = true;
            total += amount;
            // slither-disable-next-line calls-loop
            address account = vm.parseAddress(accounts[i]);
            leaves[i] = keccak256(bytes.concat(keccak256(abi.encode(index, account, amount))));
        }
        _sort(leaves);
        uint256 size = 2 * count - 1;
        bytes32[] memory tree = new bytes32[](size);
        for (uint256 i; i < count; ++i) {
            tree[size - 1 - i] = leaves[i];
        }
        for (uint256 i = size - count; i > 0; --i) {
            tree[i - 1] = _hashPair(tree[2 * i - 1], tree[2 * i]);
        }
        root = tree[0];
    }

    function _hashPair(bytes32 a, bytes32 b) private pure returns (bytes32) {
        return a < b ? keccak256(abi.encode(a, b)) : keccak256(abi.encode(b, a));
    }

    /// Ascending, in place (heap sort: no recursion, n log n for long lists).
    function _sort(bytes32[] memory a) private pure {
        uint256 n = a.length;
        for (uint256 i = n / 2; i > 0; --i) {
            _sift(a, i - 1, n);
        }
        for (uint256 end = n; end > 1; --end) {
            (a[0], a[end - 1]) = (a[end - 1], a[0]);
            _sift(a, 0, end - 1);
        }
    }

    function _sift(bytes32[] memory a, uint256 root, uint256 n) private pure {
        while (true) {
            uint256 child = 2 * root + 1;
            if (child >= n) return;
            if (child + 1 < n && a[child + 1] > a[child]) ++child;
            if (a[root] >= a[child]) return;
            (a[root], a[child]) = (a[child], a[root]);
            root = child;
        }
    }
}
