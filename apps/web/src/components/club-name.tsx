import { splitClubDisplayParts } from "@pel/shared";

interface ClubNameProps {
  nameZh: string;
  code: string;
  className?: string;
}

/**
 * Renders a PEL club name with a space between region and code (e.g. `苏州 Tianba`, `福州 NV`, `DKG`).
 * Scales and lifts the CJK regional prefix (`0.86em`, `bottom: 0.11em`) so its visual cap and baseline
 * align tightly with the Latin club code without the CJK glyphs dipping below the baseline.
 * Includes right padding (`pr-1`) so italic trailing glyphs are never clipped by `overflow: hidden` / `truncate`.
 */
export function ClubName({
  nameZh,
  code,
  className = "truncate pr-1 font-extrabold italic text-ink",
}: ClubNameProps) {
  const parts = splitClubDisplayParts(nameZh, code);
  return (
    <span className={`inline-block max-w-full ${className}`}>
      {parts.region ? (
        <>
          <span className="relative bottom-[0.11em] text-[0.86em]">{parts.region}</span>{" "}
          <span>{parts.code}</span>
        </>
      ) : (
        parts.code
      )}
    </span>
  );
}
