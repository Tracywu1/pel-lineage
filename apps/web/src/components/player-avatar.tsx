"use client";

import { derivePlayerMonogram } from "@pel/graph-engine";
import { PEL_TOKENS } from "@pel/shared";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";

interface PlayerAvatarProps {
  src: string | null | undefined;
  handle: string;
  ringColor?: string;
  size?: number;
  className?: string;
}

/**
 * Unified V2 circular player avatar component.
 * Displays localized real portrait (auto-detecting tall half-body cutouts vs 1:1 official headshots)
 * when available, or falls back cleanly to a pure-white disc + club brandColor ring + crisp 1–2 char monogram.
 */
export function PlayerAvatar({
  src,
  handle,
  ringColor = PEL_TOKENS.color.inkSecondary,
  size = 32,
  className = "",
}: PlayerAvatarProps) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [tallSrc, setTallSrc] = useState<string | null>(null);
  const showPhoto = Boolean(src && src.length > 0 && failedSrc !== src);
  const isTallPortrait = Boolean(src && tallSrc === src);
  const monogram = derivePlayerMonogram(handle);

  // Handle images that already finished loading or failed (e.g. 404) before React hydrated
  useEffect(() => {
    const img = imgRef.current;
    if (!src || !img?.complete) return;
    if (img.naturalWidth === 0) {
      setFailedSrc(src);
    } else if (img.naturalHeight / img.naturalWidth > 1.25) {
      setTallSrc(src);
    }
  }, [src]);

  const ringWidth = size >= 44 ? 2.5 : size >= 28 ? 2 : 1.5;
  const fontSize =
    monogram.length === 1
      ? Math.max(9, Math.round(size * 0.44))
      : Math.max(8, Math.round(size * 0.36));

  return (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-elevated select-none ${className}`}
      style={{
        width: size,
        height: size,
        boxShadow: `inset 0 0 0 ${ringWidth}px ${ringColor}`,
      }}
      title={handle}
    >
      {showPhoto && src ? (
        <span
          className="block h-full w-full overflow-hidden rounded-full bg-surface-muted"
          style={{ padding: ringWidth }}
        >
          <Image
            ref={imgRef}
            src={src}
            alt={handle}
            width={size}
            height={size}
            unoptimized
            onLoad={(e) => {
              const img = e.currentTarget;
              if (img.naturalWidth > 0 && img.naturalHeight / img.naturalWidth > 1.25) {
                setTallSrc(src);
              } else if (tallSrc === src) {
                setTallSrc(null);
              }
            }}
            onError={() => setFailedSrc(src)}
            className={
              isTallPortrait
                ? "h-full w-full origin-[50%_14%] scale-[1.36] rounded-full object-cover object-[50%_10%]"
                : "h-full w-full rounded-full object-cover object-center"
            }
          />
        </span>
      ) : (
        <span
          className="font-sans leading-none font-extrabold tracking-tight text-ink"
          style={{ fontSize }}
          aria-hidden="true"
        >
          {monogram}
        </span>
      )}
    </span>
  );
}
