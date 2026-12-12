import { access, mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PEL_FRANCHISES, type PelFranchiseConfig } from "./pel-franchises.js";

async function fileExists(filePath: string): Promise<boolean> {
  try {
    await access(filePath);
    return true;
  } catch {
    return false;
  }
}

function escapeXml(input: string): string {
  return input
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function getFontSizeForCode(code: string): number {
  if (code.length <= 2) {
    return 24;
  }
  if (code.length === 3) {
    return 19;
  }
  if (code.length === 4) {
    return 15;
  }
  return 11.5;
}

/**
 * Builds a clean, crisp 45-degree chamfered arena vector crest SVG for a PEL franchise.
 * Uses only solid brand color + ink-black structural bevel (zero neon glow).
 */
export function buildTeamLogoSvg(franchise: PelFranchiseConfig): string {
  const code = escapeXml(franchise.canonicalCode);
  const title = escapeXml(`${franchise.canonicalNameZh} (${franchise.canonicalNameEn})`);
  const fontSize = getFontSizeForCode(franchise.canonicalCode);

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64" width="64" height="64" role="img" aria-label="${title}">`,
    `  <title>${title}</title>`,
    `  <polygon points="12,3 52,3 61,12 61,52 52,61 12,61 3,52 3,12" fill="#0F172A"/>`,
    `  <polygon points="13.5,6 50.5,6 58,13.5 58,50.5 50.5,58 13.5,58 6,50.5 6,13.5" fill="${franchise.brandColor}"/>`,
    `  <polygon points="13.5,6 50.5,6 58,13.5 58,24 6,42 6,13.5" fill="#FFFFFF" fill-opacity="0.12"/>`,
    `  <polygon points="14.5,9 49.5,9 55,14.5 55,49.5 49.5,55 14.5,55 9,49.5 9,14.5" fill="none" stroke="#FFFFFF" stroke-opacity="0.28" stroke-width="1.2"/>`,
    `  <text x="32" y="33.5" text-anchor="middle" dominant-baseline="central" fill="#FFFFFF" font-family="ui-sans-serif, system-ui, -apple-system, 'Segoe UI', sans-serif" font-weight="800" font-size="${fontSize}" letter-spacing="-0.4">${code}</text>`,
    "</svg>",
    "",
  ].join("\n");
}

export async function generateAllTeamLogos(repoRoot: string): Promise<string[]> {
  const outputDir = path.join(repoRoot, "apps", "web", "public", "logos", "teams");
  await mkdir(outputDir, { recursive: true });

  const writtenFiles: string[] = [];
  for (const franchise of PEL_FRANCHISES) {
    const filePath = path.join(outputDir, `${franchise.id}.svg`);
    if (!(await fileExists(filePath))) {
      const svg = buildTeamLogoSvg(franchise);
      await writeFile(filePath, svg, "utf-8");
    }
    writtenFiles.push(filePath);
  }

  return writtenFiles;
}

const isMain =
  process.argv[1] !== undefined &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMain) {
  const __dirname = path.dirname(fileURLToPath(import.meta.url));
  const repoRoot = path.resolve(__dirname, "../..");
  generateAllTeamLogos(repoRoot)
    .then((files) => {
      console.log(`[generate-team-logos] Generated ${files.length} SVG crests.`);
    })
    .catch((err: unknown) => {
      console.error("[generate-team-logos] Failed:", err);
      process.exitCode = 1;
    });
}
