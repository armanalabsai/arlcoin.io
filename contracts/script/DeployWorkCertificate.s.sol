// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.36;

import {Script} from "forge-std/Script.sol";

import {ARLJobs} from "../src/ARLJobs.sol";
import {ARLVerifiedEvaluator} from "../src/ARLVerifiedEvaluator.sol";
import {ARLWorkCertificate} from "../src/ARLWorkCertificate.sol";

/// @title Base Mainnet work certificate
/// @notice Base Mainnet (8453) and the local chain (31337) only. Deploys `ARLWorkCertificate`,
/// the soulbound certificate of jobs that ARL's verified evaluator approved, in one transaction
/// from the sender. It has no owner and no admin: the deployer keeps no role. On Base Mainnet it
/// accepts the two live escrows of `contracts/deploy/base-mainnet-jobs.json`, each bound to its
/// verified evaluator: index 0 the escrow paid in ARL, index 1 the escrow paid in USDC. Before
/// deploying, every escrow must have code and every evaluator must point at its escrow; after
/// deploying, the certificate must list exactly those pairs.
///
/// Inputs (environment, local chain only): `ARL_JOBS`, `ARL_EVALUATOR`.
///   forge script script/DeployWorkCertificate.s.sol:DeployWorkCertificate \
///     --rpc-url https://mainnet.base.org --sender <deployer>
/// (a dry run; the owner signs the run file on the app's Deploy screen).
contract DeployWorkCertificate is Script {
    uint256 internal constant BASE_MAINNET = 8453;
    uint256 internal constant LOCAL = 31_337;

    /// @notice The escrow paid in ARL and its verified evaluator (base-mainnet-jobs.json `arl`).
    address public constant ARL_JOBS = 0xa45f9eCC89444CbDdF84A17c0ff520C56Bea735f;
    address public constant ARL_EVALUATOR = 0x752B276908cBAd2646144d5363Af89690682Fc29;
    /// @notice The escrow paid in USDC and its verified evaluator (base-mainnet-jobs.json `usdc`).
    address public constant USDC_JOBS = 0xcF00D2Df276D179234A75582eCaa9185342A61B8;
    address public constant USDC_EVALUATOR = 0x5341Eb853d864B4E9968C855CCcB778a7B1EB0B3;

    error ChainNotAllowed(uint256 chainId);
    error NoCode(address account);
    error EvaluatorNotForEscrow(address evaluator, address escrow);
    error DeploymentCheckFailed();

    function run() external returns (ARLWorkCertificate cert) {
        ARLJobs[] memory escrows;
        address[] memory evaluators;
        if (block.chainid == BASE_MAINNET) {
            escrows = new ARLJobs[](2);
            evaluators = new address[](2);
            (escrows[0], evaluators[0]) = (ARLJobs(ARL_JOBS), ARL_EVALUATOR);
            (escrows[1], evaluators[1]) = (ARLJobs(USDC_JOBS), USDC_EVALUATOR);
        } else {
            escrows = new ARLJobs[](1);
            evaluators = new address[](1);
            escrows[0] = ARLJobs(vm.envAddress("ARL_JOBS"));
            evaluators[0] = vm.envAddress("ARL_EVALUATOR");
        }
        return deploy(escrows, evaluators);
    }

    /// @notice The deployment itself, with every input explicit (`run` reads the local inputs
    /// from the environment).
    function deploy(ARLJobs[] memory escrows, address[] memory evaluators)
        public
        returns (ARLWorkCertificate cert)
    {
        if (block.chainid != BASE_MAINNET && block.chainid != LOCAL) {
            revert ChainNotAllowed(block.chainid);
        }
        for (uint256 i = 0; i < escrows.length; i++) {
            if (address(escrows[i]).code.length == 0) revert NoCode(address(escrows[i]));
            if (evaluators[i].code.length == 0) revert NoCode(evaluators[i]);
            // slither-disable-next-line calls-loop
            if (address(ARLVerifiedEvaluator(evaluators[i]).jobs()) != address(escrows[i])) {
                revert EvaluatorNotForEscrow(evaluators[i], address(escrows[i]));
            }
        }

        vm.startBroadcast();
        cert = new ARLWorkCertificate(escrows, evaluators);
        vm.stopBroadcast();

        if (cert.escrowCount() != escrows.length) revert DeploymentCheckFailed();
        for (uint256 i = 0; i < escrows.length; i++) {
            // slither-disable-next-line calls-loop
            (ARLJobs jobs, address evaluator) = cert.escrowAt(i);
            if (address(jobs) != address(escrows[i]) || evaluator != evaluators[i]) {
                revert DeploymentCheckFailed();
            }
        }
    }
}
