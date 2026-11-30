import { createHash } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";

const ASSETS = [
  ["data/turkey_grid.json", "a3486a6e7cf290bcbf203fc0b9efc69849d1a91400e008ae9d33f24a1fe3f33a"],
  ["data/timestral_5m_q8.bin", "892a9b6996e1ea7d3b343cacd1c30231163f738280ed6ddb5a2ff1b9d7c89535"],
  ["data/timestral_5m_meta.json", "a48f050d8218dbdd1bd4dfe123bddfb5950dc16da0d10fda36a51761341562ff"],
  ["data/ml_models.json", "6dd23fa8bce2e4da64a82008c1b83843473ea5d02f10b2d7876441e5127ceb9e"],
  ["data/provinces.json", "7d71055c1baff5a9ddb1c226c12da7621e14aed166c19aa36266115cf3f3baf6"],
  ["data/turkey_outline.json", "24546ab6f850de48b9e383f822c2cf9f4f30f478278fbb9a34456f7c0009ad2c"],
  ["img/og-preview.png", "e040484d9e0298b131ea5f8ef940996a7df01b0103416dddb3702894641b95c8"],
  ["img/logo-mark.svg", "4313a74a0041fb4d50d21c9c17905286ee09f09f27decc959fdbf00139baedaf"],
  ["img/logo-horizontal.svg", "abf5a33862d81ea587557cc2e5f12028898efbdd90befbe13e37d170cd694212"],
  ["favicon.svg", "4313a74a0041fb4d50d21c9c17905286ee09f09f27decc959fdbf00139baedaf"],
  ["favicon-32.png", "874ac3a555a57794ef003a5e9bd493751975c748994dd73ca42fd5b62c9179ad"],
  ["apple-touch-icon.png", "8e5257b9be8d4696718f869a0e57059d32dc049ff0724d992866d07b95b5423d"],
];

const MIRROR_BASE = "https://turkiye-3d-iklim-ai.netlify.app";
const PUBLIC_DIR = path.resolve("public");

function sha256Hex(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

async function ensureAsset([relPath, expectedHash]) {
  const dest = path.join(PUBLIC_DIR, relPath);
  try {
    const existing = await fs.readFile(dest);
    if (sha256Hex(existing) === expectedHash) {
      return;
    }
  } catch {
    // Missing in build workspace — fetch and verify below
  }

  const url = `${MIRROR_BASE}/${relPath}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
  }
  const buf = Buffer.from(await res.arrayBuffer());
  const actualHash = sha256Hex(buf);
  if (actualHash !== expectedHash) {
    throw new Error(`SHA-256 mismatch for ${relPath}: expected ${expectedHash}, got ${actualHash}`);
  }
  await fs.mkdir(path.dirname(dest), { recursive: true });
  await fs.writeFile(dest, buf);
  console.log(`[prepare] Hydrated & verified ${relPath} (${buf.length} bytes)`);
}

await Promise.all(ASSETS.map(ensureAsset));
console.log("[prepare] All static data and image assets verified in public/.");
