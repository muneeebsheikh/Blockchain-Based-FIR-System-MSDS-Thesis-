// SPDX-License-Identifier: MIT
pragma solidity ^0.8.24;

/// @notice Stores integrity anchors for off-chain FIR payloads (content hash and Merkle batch roots).
/// Only authorised anchorers (police signer accounts) may write; the owner manages that list.
contract FIRAnchor {
    event FIRAnchored(
        bytes32 indexed contentHash,
        address indexed submitter,
        uint256 timestamp,
        string externalId
    );

    event FIRBatchAnchored(
        bytes32 indexed merkleRoot,
        address indexed submitter,
        uint256 timestamp,
        string batchId
    );

    event AnchorerAdded(address indexed account);
    event AnchorerRemoved(address indexed account);
    event OwnershipTransferred(address indexed previousOwner, address indexed newOwner);

    address public owner;
    mapping(address => bool) private anchorers;

    mapping(bytes32 => bool) private anchored;
    mapping(bytes32 => bool) private batchAnchored;

    error AlreadyAnchored(bytes32 contentHash);
    error AlreadyBatchAnchored(bytes32 merkleRoot);
    error NotOwner(address caller);
    error NotAnchorer(address caller);
    error ZeroAddress();

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner(msg.sender);
        _;
    }

    modifier onlyAnchorer() {
        if (!anchorers[msg.sender]) revert NotAnchorer(msg.sender);
        _;
    }

    constructor() {
        owner = msg.sender;
        emit OwnershipTransferred(address(0), msg.sender);
        anchorers[msg.sender] = true;
        emit AnchorerAdded(msg.sender);
    }

    function addAnchorer(address account) external onlyOwner {
        if (account == address(0)) revert ZeroAddress();
        if (!anchorers[account]) {
            anchorers[account] = true;
            emit AnchorerAdded(account);
        }
    }

    function removeAnchorer(address account) external onlyOwner {
        if (anchorers[account]) {
            anchorers[account] = false;
            emit AnchorerRemoved(account);
        }
    }

    function isAnchorer(address account) external view returns (bool) {
        return anchorers[account];
    }

    function transferOwnership(address newOwner) external onlyOwner {
        if (newOwner == address(0)) revert ZeroAddress();
        emit OwnershipTransferred(owner, newOwner);
        owner = newOwner;
    }

    function anchor(bytes32 contentHash, string calldata externalId) external onlyAnchorer {
        if (anchored[contentHash]) revert AlreadyAnchored(contentHash);
        anchored[contentHash] = true;
        emit FIRAnchored(contentHash, msg.sender, block.timestamp, externalId);
    }

    function isAnchored(bytes32 contentHash) external view returns (bool) {
        return anchored[contentHash];
    }

    /// @notice Commit a Merkle root that covers many FIR content hashes off-chain.
    function anchorBatch(bytes32 merkleRoot, string calldata batchId) external onlyAnchorer {
        if (batchAnchored[merkleRoot]) revert AlreadyBatchAnchored(merkleRoot);
        batchAnchored[merkleRoot] = true;
        emit FIRBatchAnchored(merkleRoot, msg.sender, block.timestamp, batchId);
    }

    function isBatchAnchored(bytes32 merkleRoot) external view returns (bool) {
        return batchAnchored[merkleRoot];
    }
}
