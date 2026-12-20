// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.36;

import {IERC20} from "@openzeppelin/contracts/token/ERC20/IERC20.sol";

import {ARLJobs} from "../src/ARLJobs.sol";
import {ARLWorkCertificate} from "../src/ARLWorkCertificate.sol";
import {ARLTestBase} from "./ARLTestBase.sol";

contract ARLWorkCertificateTest is ARLTestBase {
    ARLJobs internal jobs;
    ARLWorkCertificate internal cert;

    address internal client = makeAddr("client");
    address internal provider = makeAddr("provider");
    address internal evaluator = makeAddr("evaluator");
    address internal stranger = makeAddr("stranger");

    uint256 internal constant BUDGET = 137 ether;

    event Locked(uint256 tokenId);

    function setUp() public override {
        super.setUp();
        jobs = new ARLJobs(IERC20(address(token)), address(0), address(0), address(0));
        vm.prank(launchSafe);
        token.transfer(client, 10_000 ether);
        vm.prank(client);
        token.approve(address(jobs), type(uint256).max);

        ARLJobs[] memory escrows = new ARLJobs[](1);
        escrows[0] = jobs;
        address[] memory evaluators = new address[](1);
        evaluators[0] = evaluator;
        cert = new ARLWorkCertificate(escrows, evaluators);
    }

    function _job(address judge) internal returns (uint256 id) {
        vm.prank(client);
        id = jobs.createJob(provider, judge, block.timestamp + 1 days, "Run the tests", address(0));
        vm.prank(provider);
        jobs.setBudget(id, BUDGET, "");
        vm.prank(client);
        jobs.fund(id, BUDGET, "");
        vm.prank(provider);
        jobs.submit(id, keccak256("work"), "");
    }

    function _completed() internal returns (uint256 id) {
        id = _job(evaluator);
        vm.prank(evaluator);
        jobs.complete(id, keccak256("ok"), "");
    }

    function test_mintsToProviderAndLocks() public {
        uint256 id = _completed();
        uint256 tokenId = cert.tokenIdOf(0, id);
        vm.expectEmit(address(cert));
        emit Locked(tokenId);
        vm.prank(stranger); // anyone may mint
        assertEq(cert.mint(0, id), tokenId);
        assertEq(cert.ownerOf(tokenId), provider);
        assertTrue(cert.locked(tokenId));
        ARLWorkCertificate.Certificate memory c = cert.certificate(tokenId);
        assertEq(c.jobId, id);
        assertEq(c.client, client);
        assertEq(c.budget, BUDGET);
    }

    function test_onePerJob() public {
        uint256 id = _completed();
        cert.mint(0, id);
        vm.expectRevert(ARLWorkCertificate.AlreadyCertified.selector);
        cert.mint(0, id);
    }

    function test_refusesUnfinishedJob() public {
        uint256 id = _job(evaluator);
        vm.expectRevert(ARLWorkCertificate.NotVerifiedCompletion.selector);
        cert.mint(0, id);
    }

    function test_refusesRejectedJob() public {
        uint256 id = _job(evaluator);
        vm.prank(evaluator);
        jobs.reject(id, keccak256("bad"), "");
        vm.expectRevert(ARLWorkCertificate.NotVerifiedCompletion.selector);
        cert.mint(0, id);
    }

    function test_refusesSelfJudgedJob() public {
        // A completed job whose evaluator is not the verified evaluator earns nothing.
        uint256 id = _job(client);
        vm.prank(client);
        jobs.complete(id, keccak256("ok"), "");
        vm.expectRevert(ARLWorkCertificate.NotVerifiedCompletion.selector);
        cert.mint(0, id);
    }

    function test_refusesUnknownEscrow() public {
        vm.expectRevert(ARLWorkCertificate.UnknownEscrow.selector);
        cert.mint(1, 1);
    }

    function test_cannotTransferOrApprove() public {
        uint256 tokenId = cert.mint(0, _completed());
        vm.startPrank(provider);
        vm.expectRevert(ARLWorkCertificate.Soulbound.selector);
        cert.transferFrom(provider, stranger, tokenId);
        vm.expectRevert(ARLWorkCertificate.Soulbound.selector);
        cert.safeTransferFrom(provider, stranger, tokenId);
        vm.expectRevert(ARLWorkCertificate.Soulbound.selector);
        cert.approve(stranger, tokenId);
        vm.expectRevert(ARLWorkCertificate.Soulbound.selector);
        cert.setApprovalForAll(stranger, true);
        vm.stopPrank();
        assertEq(cert.ownerOf(tokenId), provider);
    }

    function test_interfaces() public view {
        assertTrue(cert.supportsInterface(0xb45a3c0e)); // ERC-5192
        assertTrue(cert.supportsInterface(0x80ac58cd)); // ERC-721
        assertTrue(cert.supportsInterface(0x5b5e139f)); // ERC-721 metadata
    }

    function test_tokenURI() public {
        uint256 tokenId = cert.mint(0, _completed());
        string memory uri = cert.tokenURI(tokenId);
        assertEq(_prefix(uri, 29), "data:application/json;base64,");
        assertGt(bytes(uri).length, 400);
    }

    function test_constructorChecks() public {
        ARLJobs[] memory escrows = new ARLJobs[](1);
        address[] memory evaluators = new address[](0);
        vm.expectRevert(ARLWorkCertificate.LengthMismatch.selector);
        new ARLWorkCertificate(escrows, evaluators);
        vm.expectRevert(ARLWorkCertificate.LengthMismatch.selector);
        new ARLWorkCertificate(new ARLJobs[](0), evaluators);
    }

    function test_escrowList() public {
        assertEq(cert.escrowCount(), 1);
        (ARLJobs escrow, address judge) = cert.escrowAt(0);
        assertEq(address(escrow), address(jobs));
        assertEq(judge, evaluator);
        vm.expectRevert(ARLWorkCertificate.UnknownEscrow.selector);
        cert.escrowAt(1);
    }

    function test_unknownTokenReverts() public {
        uint256 tokenId = cert.tokenIdOf(0, 99);
        vm.expectRevert();
        cert.certificate(tokenId);
        vm.expectRevert();
        cert.locked(tokenId);
        vm.expectRevert();
        cert.tokenURI(tokenId);
    }

    function _prefix(string memory s, uint256 n) internal pure returns (string memory) {
        bytes memory out = new bytes(n);
        for (uint256 i = 0; i < n; i++) {
            out[i] = bytes(s)[i];
        }
        return string(out);
    }
}
