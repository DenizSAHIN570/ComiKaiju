import { copyFile, mkdir } from "node:fs/promises";

const packageDirectory = new URL(".", import.meta.resolve("libarchive.js"));
const outputDirectory = new URL("../static/libarchive/", import.meta.url);
const assets = ["worker-bundle.js", "libarchive.wasm"];

await mkdir(outputDirectory, { recursive: true });
await Promise.all(
  assets.map((asset) =>
    copyFile(new URL(asset, packageDirectory), new URL(asset, outputDirectory)),
  ),
);
