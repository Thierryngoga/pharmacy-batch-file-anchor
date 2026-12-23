// SPDX-License-Identifier: MIT
pragma solidity ^0.8.20;

/// @notice Teaching registry for pharmacy batch-document authenticity.
/// @dev Store hashes, never patient information or full documents.
contract PharmacyBatchRegistry {
    struct Record {
        bytes32 docHash;
        address issuer;
        uint64 issuedAt;
        bool revoked;
        uint64 expiryDate; // Unix timestamp; domain-specific field
        bytes32 batchCode; // Hashed manufacturer's batch label
        string cid; // IPFS content identifier
    }

    address public immutable owner;
    mapping(address => bool) public issuers;
    mapping(bytes32 => Record) public records;

    error NotOwner();
    error NotIssuer();
    error InvalidIssuer();
    error IssuerAlreadyAdded();
    error IssuerNotFound();
    error InvalidRecord();
    error InvalidExpiry();
    error EmptyCID();
    error AlreadyExists();
    error RecordNotFound();
    error AlreadyRevoked();
    error NotAuthorizedToRevoke();

    event IssuerAdded(address indexed issuer);
    event IssuerRemoved(address indexed issuer);
    event RecordIssued(bytes32 indexed id, address indexed issuer, bytes32 docHash, bytes32 batchCode, uint64 expiryDate, string cid);
    event RecordRevoked(bytes32 indexed id, address indexed revokedBy);

    constructor() {
        owner = msg.sender;
    }

    modifier onlyOwner() {
        if (msg.sender != owner) revert NotOwner();
        _;
    }

    modifier onlyIssuer() {
        if (!issuers[msg.sender]) revert NotIssuer();
        _;
    }

    function addIssuer(address issuer) external onlyOwner {
        if (issuer == address(0)) revert InvalidIssuer();
        if (issuers[issuer]) revert IssuerAlreadyAdded();
        issuers[issuer] = true;
        emit IssuerAdded(issuer);
    }

    function removeIssuer(address issuer) external onlyOwner {
        if (!issuers[issuer]) revert IssuerNotFound();
        issuers[issuer] = false;
        emit IssuerRemoved(issuer);
    }

    function issue(bytes32 id, bytes32 docHash, bytes32 batchCode, uint64 expiryDate, string calldata cid) external onlyIssuer {
        if (id == bytes32(0) || docHash == bytes32(0) || batchCode == bytes32(0)) revert InvalidRecord();
        if (records[id].issuedAt != 0) revert AlreadyExists();
        if (expiryDate <= block.timestamp) revert InvalidExpiry();
        if (bytes(cid).length == 0) revert EmptyCID();
        records[id] = Record(docHash, msg.sender, uint64(block.timestamp), false, expiryDate, batchCode, cid);
        emit RecordIssued(id, msg.sender, docHash, batchCode, expiryDate, cid);
    }

    /// @notice Owner or the original, currently authorized issuer may revoke a record.
    function revoke(bytes32 id) external {
        Record storage r = records[id];
        if (r.issuedAt == 0) revert RecordNotFound();
        if (msg.sender != owner && (msg.sender != r.issuer || !issuers[msg.sender])) revert NotAuthorizedToRevoke();
        if (r.revoked) revert AlreadyRevoked();
        r.revoked = true;
        emit RecordRevoked(id, msg.sender);
    }

    /// @notice Returns the exact IPFS pointer and SHA-256 digest recorded at issuance.
    function getAnchor(bytes32 id) external view returns (string memory cid, bytes32 docHash) {
        if (records[id].issuedAt == 0) revert RecordNotFound();
        Record storage r = records[id];
        return (r.cid, r.docHash);
    }

    /// @notice Read-only verification; expired and revoked batches are invalid.
    function verify(bytes32 id, bytes32 docHash) external view returns (bool) {
        Record storage r = records[id];
        return r.issuedAt != 0 && !r.revoked && r.docHash == docHash && block.timestamp < r.expiryDate;
    }
}
