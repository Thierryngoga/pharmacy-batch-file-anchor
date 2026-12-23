import { createHash } from 'node:crypto';

export function sha256(bytes) {
  return '0x' + createHash('sha256').update(bytes).digest('hex');
}

// The CID and expected digest come directly from the deployed registry,
// rather than from the original local file or a hardcoded digest.
export async function downloadAndVerify(ipfs, registry, id, destination) {
  const [cid, expected] = await registry.getAnchor(id);
  const chunks = [];
  for await (const chunk of ipfs.cat(cid, { preload: false })) chunks.push(Buffer.from(chunk));
  const bytes = Buffer.concat(chunks);
  const actual = sha256(bytes);
  const hashMatches = actual === expected;
  const registryValid = await registry.verify(id, actual);
  if (destination) {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(destination, bytes);
  }
  return { cid, expected, actual, hashMatches, registryValid,
    verified: hashMatches && registryValid, size: bytes.length, bytes };
}
