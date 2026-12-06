import { expect } from "chai";
import { ethers } from "hardhat";

async function deploy() {
  const [owner, police, outsider] = await ethers.getSigners();
  const C = await ethers.getContractFactory("FIRAnchor");
  const c = await C.deploy();
  return { c, owner, police, outsider };
}

describe("FIRAnchor", () => {
  it("anchors a hash once", async () => {
    const { c } = await deploy();
    const h = ethers.keccak256(ethers.toUtf8Bytes("demo-fir-payload"));
    await expect(c.anchor(h, "ext-1")).to.emit(c, "FIRAnchored");
    expect(await c.isAnchored(h)).to.equal(true);
    await expect(c.anchor(h, "ext-2")).to.be.revertedWithCustomError(c, "AlreadyAnchored");
  });

  it("anchors a Merkle batch root once", async () => {
    const { c } = await deploy();
    const root = ethers.keccak256(ethers.toUtf8Bytes("batch-root-demo"));
    await expect(c.anchorBatch(root, "batch-1")).to.emit(c, "FIRBatchAnchored");
    expect(await c.isBatchAnchored(root)).to.equal(true);
    await expect(c.anchorBatch(root, "batch-2")).to.be.revertedWithCustomError(
      c,
      "AlreadyBatchAnchored",
    );
  });

  describe("access control", () => {
    it("makes the deployer the owner and first anchorer", async () => {
      const { c, owner } = await deploy();
      expect(await c.owner()).to.equal(owner.address);
      expect(await c.isAnchorer(owner.address)).to.equal(true);
    });

    it("rejects anchors from unauthorised accounts", async () => {
      const { c, outsider } = await deploy();
      const h = ethers.keccak256(ethers.toUtf8Bytes("forged"));
      await expect(c.connect(outsider).anchor(h, "x"))
        .to.be.revertedWithCustomError(c, "NotAnchorer")
        .withArgs(outsider.address);
      await expect(c.connect(outsider).anchorBatch(h, "x"))
        .to.be.revertedWithCustomError(c, "NotAnchorer")
        .withArgs(outsider.address);
      expect(await c.isAnchored(h)).to.equal(false);
      expect(await c.isBatchAnchored(h)).to.equal(false);
    });

    it("lets the owner add and remove anchorers", async () => {
      const { c, police } = await deploy();
      const h1 = ethers.keccak256(ethers.toUtf8Bytes("police-fir-1"));
      const h2 = ethers.keccak256(ethers.toUtf8Bytes("police-fir-2"));

      await expect(c.addAnchorer(police.address)).to.emit(c, "AnchorerAdded").withArgs(police.address);
      await expect(c.connect(police).anchor(h1, "p-1")).to.emit(c, "FIRAnchored");

      await expect(c.removeAnchorer(police.address))
        .to.emit(c, "AnchorerRemoved")
        .withArgs(police.address);
      await expect(c.connect(police).anchor(h2, "p-2")).to.be.revertedWithCustomError(c, "NotAnchorer");
    });

    it("only the owner can manage anchorers or transfer ownership", async () => {
      const { c, police, outsider } = await deploy();
      await expect(c.connect(outsider).addAnchorer(outsider.address))
        .to.be.revertedWithCustomError(c, "NotOwner")
        .withArgs(outsider.address);
      await expect(c.connect(outsider).removeAnchorer(police.address)).to.be.revertedWithCustomError(
        c,
        "NotOwner",
      );
      await expect(c.connect(outsider).transferOwnership(outsider.address)).to.be.revertedWithCustomError(
        c,
        "NotOwner",
      );
      await expect(c.addAnchorer(ethers.ZeroAddress)).to.be.revertedWithCustomError(c, "ZeroAddress");
    });

    it("transfers ownership to a new admin", async () => {
      const { c, owner, police } = await deploy();
      await expect(c.transferOwnership(police.address))
        .to.emit(c, "OwnershipTransferred")
        .withArgs(owner.address, police.address);
      expect(await c.owner()).to.equal(police.address);
      await expect(c.addAnchorer(police.address)).to.be.revertedWithCustomError(c, "NotOwner");
      await expect(c.connect(police).addAnchorer(police.address)).to.emit(c, "AnchorerAdded");
    });
  });
});
