const { ethers, network } = require('hardhat');
const fs = require('node:fs/promises');
const path = require('node:path');
const assert = require('node:assert/strict');
const { randomBytes } = require('node:crypto');

async function main() {
  // Restricted sandboxes may deny OS interface enumeration. Since this
  // run is strictly offline, use an empty interface list only in that case.
  const os = require('node:os');
  try { os.networkInterfaces(); } catch (e) {
    if (e.code !== 'ERR_SYSTEM_ERROR') throw e;
    os.networkInterfaces = () => ({});
    require('node:module').syncBuiltinESMExports();
    console.log('Offline sandbox: network interface enumeration unavailable; no network transport used.');
  }
  const { create } = await import('ipfs-core');
  const { sha256, downloadAndVerify } = await import('./verify.mjs');
  const { encrypt, decrypt } = await import('./crypto.mjs');
  const output = path.resolve('evidence');
  await fs.mkdir(output, { recursive: true });
  const repo = path.resolve('.ipfs-local-offline');
  const options = { repo, start: false, preload: { enabled: false, addresses: [] }, config: { Bootstrap: [], Addresses: { Swarm: [] } } };
  let ipfs;
  try {
    const plain = await fs.readFile('fixtures/pharmacy-batch-certificate.txt');
    const { bytes: encrypted, key } = encrypt(plain);
    await fs.writeFile(path.join(output, 'encrypted-demo.ab26'), encrypted);
    ipfs = await create(options);
    const version = await ipfs.version();
    console.log('IPFS local node version:', version.version);
    console.log('IPFS mode: isolated local repository; networking and external preloading disabled');
    const files = [
      { label: 'Plain', name: 'pharmacy-batch-certificate.txt', id: ethers.id('PHARMACY-BATCH-001-PLAIN'), bytes: plain },
      { label: 'Encrypted', name: 'encrypted-demo.ab26', id: ethers.id('PHARMACY-BATCH-001-ENCRYPTED'), bytes: encrypted }
    ];
    for (const f of files) {
      const add = await ipfs.add(f.bytes, { cidVersion: 1, rawLeaves: true, pin: true, preload: false });
      f.cid = add.cid.toString();
      f.hash = sha256(f.bytes);
      f.size = f.bytes.length;
      const pins = [];
      for await (const pin of ipfs.pin.ls({ paths: [add.cid] })) pins.push(pin.cid.toString());
      f.pinned = pins.includes(f.cid);
      assert.ok(f.pinned);
      console.log(f.label + ' ADD CID:', f.cid);
      console.log(f.label + ' SHA-256:', f.hash);
      console.log(f.label + ' bytes:', f.size, 'pinned:', f.pinned);
    }
    // Close and reopen the actual repository before downloading by CID.
    await ipfs.stop();
    ipfs = await create(options);
    console.log('IPFS local repository reopened for retrieval');
    const [owner, issuer, verifier] = await ethers.getSigners();
    const registry = await ethers.deployContract('PharmacyBatchRegistry');
    const deployed = await registry.deploymentTransaction().wait();
    const address = await registry.getAddress();
    const authorization = await (await registry.addIssuer(issuer.address)).wait();
    const chain = await ethers.provider.getNetwork();
    console.log('Network:', network.name, 'chain ID:', chain.chainId.toString());
    console.log('Registry:', address);
    console.log('Deployment tx:', deployed.hash, 'block:', deployed.blockNumber);
    console.log('Issuer authorization tx:', authorization.hash);
    const expiry = BigInt((await ethers.provider.getBlock('latest')).timestamp + 365 * 86400);
    const batch = ethers.id('LOT-2026-001');
    const results = [];
    for (const f of files) {
      const receipt = await (await registry.connect(issuer).issue(f.id, f.hash, batch, expiry, f.cid)).wait();
      assert.equal(receipt.status, 1);
      const [onChainCID, onChainHash] = await registry.getAnchor(f.id);
      assert.equal(onChainCID, f.cid);
      assert.equal(onChainHash, f.hash);
      console.log(f.label + ' ANCHOR TX:', receipt.hash);
      console.log('Record ID:', f.id, 'block:', receipt.blockNumber, 'gas:', receipt.gasUsed.toString());
      console.log('Read-back CID:', onChainCID);
      console.log('Read-back hash:', onChainHash);
      const read = await downloadAndVerify(ipfs, registry.connect(verifier), f.id, path.join(output, 'retrieved-' + f.name));
      assert.ok(read.verified);
      assert.ok(read.bytes.equals(f.bytes));
      const tamper = Buffer.from(read.bytes); tamper[0] ^= 1;
      const tamperHash = sha256(tamper);
      assert.equal(await registry.verify(f.id, tamperHash), false);
      console.log(f.label + ' DOWNLOADED SHA-256:', read.actual, 'verified:', read.verified);
      console.log(f.label + ' tampered hash:', tamperHash, 'verification:', false);
      if (f.label === 'Encrypted') {
        assert.ok(decrypt(read.bytes, key).equals(plain));
        assert.throws(() => decrypt(read.bytes, randomBytes(32)));
        const altered = Buffer.from(read.bytes); altered[altered.length - 1] ^= 1;
        assert.throws(() => decrypt(altered, key));
        console.log('Decryption with correct key: PASS; wrong key: REJECTED; changed ciphertext: REJECTED');
        console.log('Decrypted SHA-256:', sha256(decrypt(read.bytes, key)));
      }
      results.push({ label: f.label, id: f.id, cid: f.cid, hash: f.hash, size: f.size, pinned: f.pinned,
        tx: receipt.hash, block: receipt.blockNumber, gas: receipt.gasUsed.toString(), retrievedHash: read.actual,
        verified: read.verified, tamperedHash: tamperHash, tamperVerified: false, decryption: f.label === 'Encrypted' ? 'PASS' : null });
    }
    assert.notEqual(files[0].cid, files[1].cid);
    await fs.writeFile(path.join(output,'results.json'), JSON.stringify({ ipfsVersion: version.version, network: network.name, chainId: chain.chainId.toString(), registry: address, owner: owner.address, issuer: issuer.address, deployment: deployed.hash, deploymentBlock: deployed.blockNumber, authorization: authorization.hash, results, decryptedHash: sha256(plain), wrongKeyRejected: true, alteredCiphertextRejected: true }, null, 2));
    console.log('ALL CHECKS PASSED. Key was never printed or saved.');
  } finally { if (ipfs) await ipfs.stop(); }
}
main().catch(e => { console.error(e); process.exitCode = 1; });
