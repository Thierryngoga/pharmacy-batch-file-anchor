const assert = require("node:assert/strict");
const { ethers, network } = require("hardhat");

describe("PharmacyBatchRegistry", function () {
  let registry, owner, issuer, otherIssuer, publicUser, id, hash, batch, expiry;
  const cid = "bafkreig6n4hk23uuqj5zz2t2i45itx37kq7wkvyyh3q2snze3fy3ormovq";
  async function expectError(action, name) {
    await assert.rejects(action, error => {
      const data = error.data;
      if (typeof data === "string") {
        assert.equal(data.slice(0, 10), registry.interface.getError(name).selector);
      } else {
        assert.match(error.message, new RegExp("\\b" + name + "\\b"));
      }
      return true;
    });
  }
  async function event(tx, name, expected) {
    const receipt = await (await tx).wait();
    assert.equal(receipt.status, 1);
    const parsed = receipt.logs.map(log => registry.interface.parseLog(log)).find(log => log && log.name === name);
    assert.ok(parsed, name + " event missing");
    assert.deepEqual(Array.from(parsed.args), expected);
  }
  async function issue() {
    return registry.connect(issuer).issue(id, hash, batch, expiry, cid);
  }
  beforeEach(async function () {
    [owner, issuer, otherIssuer, publicUser] = await ethers.getSigners();
    registry = await ethers.deployContract("PharmacyBatchRegistry");
    await registry.waitForDeployment();
    id = ethers.id("PHARMACY-BATCH-001");
    hash = ethers.id("Example fictional batch certificate");
    batch = ethers.id("LOT-2026-001");
    expiry = BigInt((await ethers.provider.getBlock("latest")).timestamp + 86400);
  });

  describe("Access control", function () {
    it("initializes owner and no authorized issuers", async function () {
      assert.equal(await registry.owner(), owner.address);
      assert.equal(await registry.issuers(issuer.address), false);
    });
    it("owner adds issuer and emits IssuerAdded", async function () {
      await event(registry.addIssuer(issuer.address), "IssuerAdded", [issuer.address]);
      assert.equal(await registry.issuers(issuer.address), true);
    });
    it("rejects non-owner addIssuer", async function () {
      await expectError(registry.connect(publicUser).addIssuer(issuer.address), "NotOwner");
    });
    it("rejects zero issuer", async function () {
      await expectError(registry.addIssuer(ethers.ZeroAddress), "InvalidIssuer");
    });
    it("rejects duplicate issuer", async function () {
      await registry.addIssuer(issuer.address);
      await expectError(registry.addIssuer(issuer.address), "IssuerAlreadyAdded");
    });
    it("owner removes issuer and emits IssuerRemoved", async function () {
      await registry.addIssuer(issuer.address);
      await event(registry.removeIssuer(issuer.address), "IssuerRemoved", [issuer.address]);
      assert.equal(await registry.issuers(issuer.address), false);
    });
    it("rejects non-owner removeIssuer", async function () {
      await registry.addIssuer(issuer.address);
      await expectError(registry.connect(publicUser).removeIssuer(issuer.address), "NotOwner");
    });
    it("rejects removal of unknown issuer", async function () {
      await expectError(registry.removeIssuer(issuer.address), "IssuerNotFound");
    });
    it("rejects issuance by non-issuer", async function () {
      await expectError(issue(), "NotIssuer");
    });
    it("rejects issuance after removal", async function () {
      await registry.addIssuer(issuer.address);
      await registry.removeIssuer(issuer.address);
      await expectError(issue(), "NotIssuer");
    });
    it("allows owner to reauthorize removed issuer", async function () {
      await registry.addIssuer(issuer.address);
      await registry.removeIssuer(issuer.address);
      await registry.addIssuer(issuer.address);
      await issue();
      assert.equal(await registry.verify(id, hash), true);
    });
  });

  describe("Issuance and verification", function () {
    beforeEach(async function () { await registry.addIssuer(issuer.address); });
    it("issues and stores all fields; emits RecordIssued", async function () {
      await event(issue(), "RecordIssued", [id, issuer.address, hash, batch, expiry, cid]);
      const r = await registry.records(id);
      assert.equal(r.docHash, hash);
      assert.equal(r.issuer, issuer.address);
      assert.ok(r.issuedAt > 0n);
      assert.equal(r.revoked, false);
      assert.equal(r.expiryDate, expiry);
      assert.equal(r.batchCode, batch);
      assert.equal(r.cid, cid);
      assert.deepEqual(Array.from(await registry.getAnchor(id)), [cid, hash]);
    });
    it("rejects an empty CID", async function () {
      await expectError(registry.connect(issuer).issue(id, hash, batch, expiry, ""), "EmptyCID");
    });
    it("rejects reading an unknown anchor", async function () {
      await expectError(registry.getAnchor(id), "RecordNotFound");
    });
    it("rejects zero record id", async function () {
      await expectError(registry.connect(issuer).issue(ethers.ZeroHash, hash, batch, expiry, cid), "InvalidRecord");
    });
    it("rejects zero document hash", async function () {
      await expectError(registry.connect(issuer).issue(id, ethers.ZeroHash, batch, expiry, cid), "InvalidRecord");
    });
    it("rejects zero batch code", async function () {
      await expectError(registry.connect(issuer).issue(id, hash, ethers.ZeroHash, expiry, cid), "InvalidRecord");
    });
    it("rejects expired issuance", async function () {
      await expectError(registry.connect(issuer).issue(id, hash, batch, 1, cid), "InvalidExpiry");
    });
    it("rejects duplicate id without overwriting", async function () {
      await issue();
      await expectError(registry.connect(issuer).issue(id, ethers.id("changed"), batch, expiry, cid), "AlreadyExists");
      assert.equal((await registry.records(id)).docHash, hash);
    });
    it("public verifies correct hash", async function () {
      await issue();
      assert.equal(await registry.connect(publicUser).verify(id, hash), true);
    });
    it("wrong hash returns false", async function () {
      await issue();
      assert.equal(await registry.verify(id, ethers.id("wrong")), false);
    });
    it("unknown id returns false including zero hash", async function () {
      assert.equal(await registry.verify(id, ethers.ZeroHash), false);
    });
    it("expired batch returns false at expiry boundary", async function () {
      await issue();
      await network.provider.send("evm_setNextBlockTimestamp", [Number(expiry)]);
      await network.provider.send("evm_mine");
      assert.equal(await registry.verify(id, hash), false);
    });
    it("previously issued records remain valid after issuer removal until revoked or expired", async function () {
      await issue();
      await registry.removeIssuer(issuer.address);
      assert.equal(await registry.verify(id, hash), true);
    });
  });

  describe("Revocation", function () {
    beforeEach(async function () {
      await registry.addIssuer(issuer.address);
      await registry.addIssuer(otherIssuer.address);
      await issue();
    });
    it("original issuer revokes, emits RecordRevoked, preserves record", async function () {
      await event(registry.connect(issuer).revoke(id), "RecordRevoked", [id, issuer.address]);
      const r = await registry.records(id);
      assert.equal(r.revoked, true);
      assert.equal(r.docHash, hash);
      assert.equal(await registry.verify(id, hash), false);
    });
    it("owner revokes after issuer removal", async function () {
      await registry.removeIssuer(issuer.address);
      await event(registry.revoke(id), "RecordRevoked", [id, owner.address]);
      assert.equal(await registry.verify(id, hash), false);
    });
    it("rejects public revocation", async function () {
      await expectError(registry.connect(publicUser).revoke(id), "NotAuthorizedToRevoke");
    });
    it("rejects unrelated authorized issuer revocation", async function () {
      await expectError(registry.connect(otherIssuer).revoke(id), "NotAuthorizedToRevoke");
    });
    it("rejects removed original issuer revocation", async function () {
      await registry.removeIssuer(issuer.address);
      await expectError(registry.connect(issuer).revoke(id), "NotAuthorizedToRevoke");
    });
    it("rejects unknown record revocation", async function () {
      await expectError(registry.revoke(ethers.id("missing")), "RecordNotFound");
    });
    it("rejects double revocation", async function () {
      await registry.revoke(id);
      await expectError(registry.revoke(id), "AlreadyRevoked");
    });
    it("rejects reissue of revoked record id", async function () {
      await registry.revoke(id);
      await expectError(issue(), "AlreadyExists");
    });
  });
});
