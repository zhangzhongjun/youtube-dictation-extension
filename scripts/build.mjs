import { copyFile, mkdir } from "node:fs/promises";
import { build } from "esbuild";

await mkdir("dist", { recursive: true });
await build({
  entryPoints: [
    "src/page.ts",
    "src/content.ts",
    "src/background.ts",
    "src/popup.ts",
  ],
  bundle: true,
  format: "iife",
  target: "chrome120",
  loader: { ".css": "text" },
  outdir: "dist",
  legalComments: "none",
});
await Promise.all([
  copyFile("LICENSE", "dist/LICENSE"),
  copyFile("data/ECDICT-LICENSE.txt", "dist/ECDICT-LICENSE.txt"),
  copyFile("data/ecdict.json.gz", "dist/ecdict.json.gz"),
  copyFile("manifest.json", "dist/manifest.json"),
  copyFile("src/youtube/native.css", "dist/youtube.css"),
  copyFile("src/popup.html", "dist/popup.html"),
  copyFile("src/popup.css", "dist/popup.css"),
]);
