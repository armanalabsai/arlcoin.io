// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.36;

import {Test} from "forge-std/Test.sol";
import {ERC20} from "@openzeppelin/contracts/token/ERC20/ERC20.sol";
import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ARLJobs} from "../../src/ARLJobs.sol";
import {ARLWorkCertificate} from "../../src/ARLWorkCertificate.sol";
import {DeployWorkCertificate} from "../../script/DeployWorkCertificate.s.sol";

contract CertTestToken is ERC20 {
    constructor() ERC20("Test", "TST") {}
}

/// Stands in for the verified evaluator: the script only reads `jobs()`.
contract FakeEvaluator {
    address public immutable jobs;

    constructor(address escrow) {
        jobs = escrow;
    }
}

contract DeployWorkCertificateTest is Test {
    DeployWorkCertificate internal script;
    ARLJobs internal jobs;
    address internal evaluator;

    function setUp() public {
        vm.chainId(31_337);
        script = new DeployWorkCertificate();
        jobs = new ARLJobs(IERC20(address(new CertTestToken())), address(0), address(0), address(0));
        evaluator = address(new FakeEvaluator(address(jobs)));
    }

    function _one(ARLJobs escrow, address judge)
        internal
        pure
        returns (ARLJobs[] memory escrows, address[] memory evaluators)
    {
        escrows = new ARLJobs[](1);
        evaluators = new address[](1);
        escrows[0] = escrow;
        evaluators[0] = judge;
    }

    function test_localDeployListsThePair() public {
        (ARLJobs[] memory escrows, address[] memory evaluators) = _one(jobs, evaluator);
        ARLWorkCertificate cert = script.deploy(escrows, evaluators);
        assertEq(cert.escrowCount(), 1);
        (ARLJobs e, address judge) = cert.escrowAt(0);
        assertEq(address(e), address(jobs));
        assertEq(judge, evaluator);
    }

    function test_runReadsTheLocalInputs() public {
        vm.setEnv("ARL_JOBS", vm.toString(address(jobs)));
        vm.setEnv("ARL_EVALUATOR", vm.toString(evaluator));
        ARLWorkCertificate cert = script.run();
        assertEq(cert.escrowCount(), 1);
    }

    function test_mainnetUsesTheTwoLiveEscrows() public {
        vm.chainId(8453);
        vm.etch(script.ARL_JOBS(), address(jobs).code);
        vm.etch(script.USDC_JOBS(), address(jobs).code);
        vm.etch(script.ARL_EVALUATOR(), address(new FakeEvaluator(script.ARL_JOBS())).code);
        vm.etch(script.USDC_EVALUATOR(), address(new FakeEvaluator(script.USDC_JOBS())).code);
        vm.etch(script.ARL_JOBS_V10(), address(jobs).code);
        vm.etch(script.USDC_JOBS_V10(), address(jobs).code);
        vm.etch(script.ARL_EVALUATOR_V10(), address(new FakeEvaluator(script.ARL_JOBS_V10())).code);
        vm.etch(
            script.USDC_EVALUATOR_V10(), address(new FakeEvaluator(script.USDC_JOBS_V10())).code
        );
        vm.etch(script.ARL_JOBS_V11(), address(jobs).code);
        vm.etch(script.USDC_JOBS_V11(), address(jobs).code);
        vm.etch(script.ARL_EVALUATOR_V11(), address(new FakeEvaluator(script.ARL_JOBS_V11())).code);
        vm.etch(
            script.USDC_EVALUATOR_V11(), address(new FakeEvaluator(script.USDC_JOBS_V11())).code
        );
        ARLWorkCertificate cert = script.run();
        assertEq(cert.escrowCount(), 6);
        address[6] memory escrows = [
            script.ARL_JOBS(),
            script.USDC_JOBS(),
            script.ARL_JOBS_V10(),
            script.USDC_JOBS_V10(),
            script.ARL_JOBS_V11(),
            script.USDC_JOBS_V11()
        ];
        address[6] memory judges = [
            script.ARL_EVALUATOR(),
            script.USDC_EVALUATOR(),
            script.ARL_EVALUATOR_V10(),
            script.USDC_EVALUATOR_V10(),
            script.ARL_EVALUATOR_V11(),
            script.USDC_EVALUATOR_V11()
        ];
        for (uint256 i; i < 6; ++i) {
            (ARLJobs e, address j) = cert.escrowAt(i);
            assertEq(address(e), escrows[i]);
            assertEq(j, judges[i]);
        }
    }

    function test_refusesOtherChains() public {
        vm.chainId(84_532);
        (ARLJobs[] memory escrows, address[] memory evaluators) = _one(jobs, evaluator);
        vm.expectRevert(
            abi.encodeWithSelector(DeployWorkCertificate.ChainNotAllowed.selector, 84_532)
        );
        script.deploy(escrows, evaluators);
    }

    function test_refusesAnEscrowWithoutCode() public {
        ARLJobs none = ARLJobs(makeAddr("none"));
        (ARLJobs[] memory escrows, address[] memory evaluators) = _one(none, evaluator);
        vm.expectRevert(abi.encodeWithSelector(DeployWorkCertificate.NoCode.selector, none));
        script.deploy(escrows, evaluators);
    }

    function test_refusesAnEvaluatorWithoutCode() public {
        address none = makeAddr("none");
        (ARLJobs[] memory escrows, address[] memory evaluators) = _one(jobs, none);
        vm.expectRevert(abi.encodeWithSelector(DeployWorkCertificate.NoCode.selector, none));
        script.deploy(escrows, evaluators);
    }

    function test_refusesAnEvaluatorOfAnotherEscrow() public {
        address other = address(new FakeEvaluator(makeAddr("other escrow")));
        (ARLJobs[] memory escrows, address[] memory evaluators) = _one(jobs, other);
        vm.expectRevert(
            abi.encodeWithSelector(
                DeployWorkCertificate.EvaluatorNotForEscrow.selector, other, address(jobs)
            )
        );
        script.deploy(escrows, evaluators);
    }
}
