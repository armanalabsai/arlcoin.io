// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.36;

import {Test} from "forge-std/Test.sol";

import {ARLJobs} from "../src/ARLJobs.sol";
import {ARLWorkCertificate} from "../src/ARLWorkCertificate.sol";

/// @title ARLWorkCertificate against the deployed Base Mainnet escrows, on a fork
/// @notice The ARL and USDC escrows and their verified evaluators are the live ones; the
/// certificate contract is created on the fork. Nothing is broadcast.
///
/// Run: `FOUNDRY_PROFILE=fork ARL_BASE_RPC=https://mainnet.base.org forge test
/// --match-path test-fork/WorkCertificateFork.t.sol`
contract WorkCertificateForkTest is Test {
    ARLJobs internal constant ARL_JOBS = ARLJobs(0xa45f9eCC89444CbDdF84A17c0ff520C56Bea735f);
    address internal constant ARL_EVALUATOR = 0x752B276908cBAd2646144d5363Af89690682Fc29;
    ARLJobs internal constant USDC_JOBS = ARLJobs(0xcF00D2Df276D179234A75582eCaa9185342A61B8);
    address internal constant USDC_EVALUATOR = 0x5341Eb853d864B4E9968C855CCcB778a7B1EB0B3;

    ARLWorkCertificate internal cert;

    function setUp() public {
        vm.createSelectFork(vm.envString("ARL_BASE_RPC"));
        ARLJobs[] memory escrows = new ARLJobs[](2);
        escrows[0] = ARL_JOBS;
        escrows[1] = USDC_JOBS;
        address[] memory evaluators = new address[](2);
        evaluators[0] = ARL_EVALUATOR;
        evaluators[1] = USDC_EVALUATOR;
        cert = new ARLWorkCertificate(escrows, evaluators);
    }

    /// Every completed, verified job on the ARL escrow gets its provider's certificate; every
    /// other job is refused.
    function test_certifiesTheLiveArlJobs() public {
        uint256 count = ARL_JOBS.jobCounter();
        uint256 certified;
        for (uint256 id = 1; id <= count; id++) {
            ARLJobs.Job memory job = ARL_JOBS.getJob(id);
            bool verified =
                job.status == ARLJobs.JobStatus.Completed && job.evaluator == ARL_EVALUATOR;
            if (verified) {
                uint256 tokenId = cert.mint(0, id);
                assertEq(cert.ownerOf(tokenId), job.provider);
                assertTrue(cert.locked(tokenId));
                certified++;
            } else {
                vm.expectRevert(ARLWorkCertificate.NotVerifiedCompletion.selector);
                cert.mint(0, id);
            }
        }
        assertGt(certified, 0);
        emit log_named_uint("ARL escrow jobs", count);
        emit log_named_uint("certified", certified);
        emit log_named_string("tokenURI of the first", cert.tokenURI(cert.tokenIdOf(0, 1)));
    }
}
