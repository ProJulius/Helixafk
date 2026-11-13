/*
 * Build audit: catches the things a strict CSP will break later.
 * Fails when the built HTML contains inline scripts, inline event handlers,
 * or third-party assets.
 */
import fs from "node:fs";
import path from "node:path";

const dist = path.join(process.cwd(), "dist");
const pages = [];

function walk(dir) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (entry.name.endsWith(".html")) pages.push(full);
  }
}

if (!fs.existsSync(dist)) {
  console.error("dist/ is missing. Run `pnpm build` first.");
  process.exit(1);
}

walk(dist);

const problems = [];

for (const file of pages) {
  const relative = path.relative(dist, file).replaceAll("\\", "/");
  const html = fs.readFileSync(file, "utf8");

  const scripts = [...html.matchAll(/<script\b[^>]*>/gi)].map((match) => match[0]);
  for (const tag of scripts) {
    if (!/\bsrc=/.test(tag)) problems.push(`${relative}: inline <script> ${tag.slice(0, 80)}`);
  }

  for (const match of html.matchAll(/\son[a-z]+\s*=/gi)) {
    problems.push(`${relative}: inline event handler ${match[0].trim()}`);
  }

  const assetPatterns = [
    /(?:\bsrc|\bposter)="(https?:\/\/[^"]+)"/gi,
    /<link\b[^>]*\brel="(?:stylesheet|preload|modulepreload|icon|apple-touch-icon|manifest)"[^>]*\bhref="(https?:\/\/[^"]+)"/gi,
    /url\((https?:\/\/[^)]+)\)/gi,
  ];

  for (const pattern of assetPatterns) {
    for (const match of html.matchAll(pattern)) {
      problems.push(`${relative}: third-party asset ${match[1]}`);
    }
  }

  const inlineStyles = [...html.matchAll(/ style="/gi)].length;
  if (inlineStyles > 0) {
    console.log(`${relative}: ${inlineStyles} inline style attribute(s) (allowed by style-src)`);
  }
}

console.log(`Audited ${pages.length} page(s).`);

if (problems.length > 0) {
  console.error("\nProblems found:\n" + problems.map((line) => `- ${line}`).join("\n"));
  process.exit(1);
}

console.log("No inline scripts, event handlers or third-party assets.");
