# Assignment 2.6 — Anchor a file

**ITLBT801 | Thierry Ngoga | BTI-20260389**

Continuation of the Assignment 2.5 Pharmacy Batch Registry. Uses fictional
pharmacy quality documents; no personal or actual medical data.

## Run the demonstration
Use Node.js 22 LTS (measured run used Node.js 24.24.0), npm, and a terminal:

```sh
npm ci --ignore-scripts
npx hardhat compile
npx hardhat test
npx hardhat run scripts/demo.cjs
```

The demonstration uses an actual js-IPFS 0.18.1 local repository, with network
startup and external preloading explicitly disabled, plus a local Hardhat EVM
(chain ID 31337). No MetaMask, public gateway, pinning account, or test ETH is
required. js-IPFS is deprecated; for a new production project prefer a maintained
IPFS implementation. This is a local educational example. Node/npm may print
dependency deprecation warnings. The initial setup requires npm network access.

The demo creates two records in the modified 2.5 registry. It adds the same
sample document as plain bytes and as AES-256-GCM ciphertext, pins both CIDs,
restarts the local IPFS repo, anchors the CID and SHA-256 digest in an actual
local transaction, reads both values back and verifies the bytes downloaded
by CID. Tampered bytes fail verification. The encrypted file decrypts to the
original bytes with its correct key; wrong key and altered ciphertext fail.

## Files
- contracts/PharmacyBatchRegistry.sol: adapted registry with CID stored in each
  record and getAnchor(id); original issue, revoke, issuer and verify functionality.
- scripts/demo.cjs: end-to-end demonstration.
- scripts/verify.mjs: download by on-chain CID, compute SHA-256, compare digest
  and call registry.verify(id, digest).
- scripts/crypto.mjs: AES-256-GCM encryption/decryption.
- fixtures/pharmacy-batch-certificate.txt: fictional source document.
- test/PharmacyBatchRegistry.test.js: 32 actual passing tests.
- evidence/results.json and demo-output.txt: actual run results.
- evidence/test-output.txt: actual contract test output.
- evidence/encrypted-demo.ab26 and retrieved-* files: actual sample ciphertext
  and retrieved bytes. No secret key is included.

## Encryption and reproducibility

A fresh 32-byte random key and 12-byte random nonce are used in every demo.
The binary format is 4-byte magic (AB26), nonce (12 bytes), authentication
tag (16 bytes), and ciphertext. The on-chain hash covers the entire encrypted
envelope, not the plaintext; anyone can verify encrypted-byte integrity without
a key but only authorized key holders can decrypt. The key stays in memory
during the demonstration and is discarded when the run finishes. The included
historical ciphertext can be re-added and rehashed but cannot be decrypted
without that run's key, which was intentionally not retained. A rerun
generates a fresh ciphertext, CID, and hash and proves decryption again.

For raw CIDv1 single-block files used in this demo, the CID contains the same
SHA-256 multihash as the raw document digest; in general IPFS DAG encoding
can make a CID hash different from the hash of whole file bytes.

## Limitations
The CID is pinned in an isolated local repository only. Public gateway access
and public persistence are not claimed; a local pin requires keeping the
repository. The Hardhat network is ephemeral, so observed transaction hashes
are local, not Sepolia/Etherscan links. Re-run the demo to create new local
transactions. On-chain code checks a nonempty CID, not CID syntax or availability;
the verifier fetches actual content and checks the digest. The issue transaction
gas includes the full record, long CID string storage, and execution overhead.
This is not a production pharmacy or privacy compliance system.
