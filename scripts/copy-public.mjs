// Part of `npm run build`: the site's static files go to dist/public, which the release
// archive carries with dist/ (scripts/package-release.mjs copies dist as a whole).
import { copyFileSync, mkdirSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const target = fileURLToPath(new URL("dist/public/", root));
mkdirSync(target, { recursive: true });
for (const name of [
  "site.css",
  "favicon.svg",
  "favicon-32.png",
  "apple-touch-icon.png",
  "ai-manual.png",
  "ai-assisted.png",
  "ai-ai-edited.png",
  "ai-generated.png",
  "ai-unknown.png",
])
  copyFileSync(fileURLToPath(new URL(`public/${name}`, root)), target + name);
