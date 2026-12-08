// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.36;

import {ERC721} from "@openzeppelin/contracts/token/ERC721/ERC721.sol";
import {Base64} from "@openzeppelin/contracts/utils/Base64.sol";
import {Strings} from "@openzeppelin/contracts/utils/Strings.sol";

import {ARLJobs} from "./ARLJobs.sol";

/// @title ARLWorkCertificate
/// @notice A soulbound certificate (ERC-721 with ERC-5192) for a job that ARL's verified
/// evaluator approved: staked validators re-ran the delivered work and the escrow paid the
/// provider. Anyone may mint the certificate of a completed job; it always goes to that job's
/// provider and can never be transferred. One certificate per job.
/// @dev No owner and no admin. The escrows it accepts, each with the verified evaluator bound to
/// it, are fixed at deployment: a job counts only if its evaluator is that escrow's verified
/// evaluator, so a job someone judged themselves earns nothing.
contract ARLWorkCertificate is ERC721 {
    using Strings for uint256;
    using Strings for address;

    /// @notice ERC-5192: emitted when a token is locked (every token, at mint).
    event Locked(uint256 tokenId);

    error UnknownEscrow();
    error NotVerifiedCompletion();
    error Soulbound();
    error LengthMismatch();
    error AlreadyCertified();

    struct Certificate {
        uint8 escrow;
        uint64 jobId;
        address client;
        uint256 budget;
        uint64 mintedAt;
    }

    /// @notice The accepted escrows, by index.
    ARLJobs[] private _escrows;
    /// @notice The verified evaluator of each escrow, by the same index.
    address[] private _evaluators;

    mapping(uint256 tokenId => Certificate) private _certificates;

    constructor(ARLJobs[] memory escrows, address[] memory evaluators)
        ERC721("ARL Verified Work", "ARLWORK")
    {
        if (escrows.length != evaluators.length || escrows.length == 0) revert LengthMismatch();
        for (uint256 i = 0; i < escrows.length; i++) {
            _escrows.push(escrows[i]);
            _evaluators.push(evaluators[i]);
        }
    }

    /// @notice The token id of a job's certificate: the escrow index above the job id.
    function tokenIdOf(uint256 escrow, uint256 jobId) public pure returns (uint256) {
        return (escrow << 128) | uint256(uint128(jobId));
    }

    /// @notice The escrow and verified evaluator at `index`.
    function escrowAt(uint256 index) external view returns (ARLJobs jobs, address evaluator) {
        if (index >= _escrows.length) revert UnknownEscrow();
        return (_escrows[index], _evaluators[index]);
    }

    function escrowCount() external view returns (uint256) {
        return _escrows.length;
    }

    /// @notice Mint the certificate of job `jobId` on escrow `escrow` to its provider.
    function mint(uint256 escrow, uint256 jobId) external returns (uint256 tokenId) {
        if (escrow >= _escrows.length) revert UnknownEscrow();
        ARLJobs.Job memory job = _escrows[escrow].getJob(jobId);
        if (job.status != ARLJobs.JobStatus.Completed || job.evaluator != _evaluators[escrow]) {
            revert NotVerifiedCompletion();
        }
        tokenId = tokenIdOf(escrow, jobId);
        if (_ownerOf(tokenId) != address(0)) revert AlreadyCertified();
        _certificates[tokenId] = Certificate({
            escrow: uint8(escrow),
            jobId: uint64(jobId),
            client: job.client,
            budget: job.budget,
            mintedAt: uint64(block.timestamp)
        });
        // _safeMint would let a provider contract that refuses ERC-721 block its own record.
        _mint(job.provider, tokenId);
        emit Locked(tokenId);
    }

    /// @notice What a certificate records.
    function certificate(uint256 tokenId) external view returns (Certificate memory) {
        _requireOwned(tokenId);
        return _certificates[tokenId];
    }

    /// @notice ERC-5192: every certificate is locked.
    function locked(uint256 tokenId) external view returns (bool) {
        _requireOwned(tokenId);
        return true;
    }

    function supportsInterface(bytes4 interfaceId) public view override returns (bool) {
        return interfaceId == 0xb45a3c0e || super.supportsInterface(interfaceId);
    }

    /// @dev Only mints: no transfer and no burn.
    function _update(address to, uint256 tokenId, address auth)
        internal
        override
        returns (address)
    {
        if (_ownerOf(tokenId) != address(0)) revert Soulbound();
        return super._update(to, tokenId, auth);
    }

    /// @dev Approvals would never be usable.
    function _approve(address, uint256, address, bool) internal pure override {
        revert Soulbound();
    }

    function _setApprovalForAll(address, address, bool) internal pure override {
        revert Soulbound();
    }

    /// @notice On-chain metadata: the job, the escrow and the client, with a plain image.
    function tokenURI(uint256 tokenId) public view override returns (string memory) {
        address provider = _requireOwned(tokenId);
        Certificate memory c = _certificates[tokenId];
        string memory job = uint256(c.jobId).toString();
        string memory json = string.concat(
            '{"name":"ARL Verified Work #',
            job,
            '","description":"Soulbound certificate: staked validators re-ran this job and ARL',
            "'s verified evaluator approved it on Base. https://arlcoin.io",
            '","image":"data:image/svg+xml;base64,',
            Base64.encode(bytes(_image(job))),
            '","attributes":',
            _attributes(c, job, provider),
            "}"
        );
        return string.concat("data:application/json;base64,", Base64.encode(bytes(json)));
    }

    function _image(string memory job) private pure returns (string memory) {
        return string.concat(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 400 400">',
            '<rect width="400" height="400" fill="#0b1220"/>',
            '<text x="200" y="150" fill="#ffffff" font-family="sans-serif" font-size="28" text-anchor="middle">ARL Verified Work</text>',
            '<text x="200" y="210" fill="#7dd3fc" font-family="sans-serif" font-size="22" text-anchor="middle">Job ',
            job,
            "</text>",
            '<text x="200" y="260" fill="#94a3b8" font-family="sans-serif" font-size="13" text-anchor="middle">Re-run and approved by staked validators</text>',
            "</svg>"
        );
    }

    function _attributes(Certificate memory c, string memory job, address provider)
        private
        view
        returns (string memory)
    {
        string memory parties = string.concat(
            '{"trait_type":"Provider","value":"',
            provider.toHexString(),
            '"},{"trait_type":"Client","value":"',
            c.client.toHexString(),
            '"}'
        );
        return string.concat(
            '[{"trait_type":"Job","value":"',
            job,
            '"},{"trait_type":"Escrow","value":"',
            address(_escrows[c.escrow]).toHexString(),
            '"},',
            parties,
            ',{"display_type":"date","trait_type":"Certified","value":',
            uint256(c.mintedAt).toString(),
            "}]"
        );
    }
}
