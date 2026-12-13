import { splitClubDisplayParts } from "@pel/shared";

interface ClubNameProps {
  nameZh: string;
  code: string;
  className?: string;
}

/**
 * Renders a PEL club name as a single unified typographic span (e.g. `苏州Tianba`, `福州NV`, `DKG`).
 * Includes right padding (`pr-1`) so italic trailing glyphs are never clipped by `overflow: hidden` / `truncate`.
 */
export function ClubName({
  nameZh,
  code,
  className = "truncate pr-1 font-extrabold italic text-ink",
}: ClubNameProps) {
  const parts = splitClubDisplayParts(nameZh, code);
  const label = parts.region ? `${parts.region}${parts.code}` : parts.code;
  return <span className={`inline-block max-w-full ${className}`}>{label}</span>;
}
