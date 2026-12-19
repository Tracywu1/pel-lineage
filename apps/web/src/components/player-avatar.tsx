"use client";

import { deriveMonogram } from "@pel/graph-engine";
import { PEL_TOKENS } from "@pel/shared";
import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { PEL_MONOGRAM_OVERRIDES } from "@/adapters/pel-graph-adapter";

interface PlayerAvatarProps {
  src: string | null | undefined;
  handle: string;
  subtitle?: string | null;
  ringColor?: string;
  size?: number;
  zoomable?: boolean;
  className?: string;
}

/**
 * Unified V2 circular player avatar component.
 * Displays localized real portrait (auto-detecting tall half-body cutouts vs 1:1 official headshots)
 * when available, or falls back cleanly to a pure-white disc + club brandColor ring + crisp 1–2 char monogram.
 * When `zoomable` is enabled (hero portraits in detail cards & player archive), clicking opens a full-res V2 lightbox.
 */
export function PlayerAvatar({
  src,
  handle,
  subtitle,
  ringColor = PEL_TOKENS.color.inkSecondary,
  size = 32,
  zoomable = false,
  className = "",
}: PlayerAvatarProps) {
  const imgRef = useRef<HTMLImageElement | null>(null);
  const [failedSrc, setFailedSrc] = useState<string | null>(null);
  const [tallSrc, setTallSrc] = useState<string | null>(null);
  const [lightboxOpen, setLightboxOpen] = useState(false);
  const showPhoto = Boolean(src && src.length > 0 && failedSrc !== src);
  const isTallPortrait = Boolean(src && tallSrc === src);
  const monogram = deriveMonogram(handle, PEL_MONOGRAM_OVERRIDES);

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

  // Close lightbox if player photo changes or disappears
  useEffect(() => {
    if (!showPhoto) {
      setLightboxOpen(false);
    }
  }, [showPhoto]);

  // Capture-phase ESC closes only the lightbox without dismissing underlying focus cards
  useEffect(() => {
    if (!lightboxOpen) {
      return;
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopImmediatePropagation();
        event.preventDefault();
        setLightboxOpen(false);
      }
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, [lightboxOpen]);

  const ringWidth = size >= 44 ? 2.5 : size >= 28 ? 2 : 1.5;
  const fontSize =
    monogram.length === 1
      ? Math.max(9, Math.round(size * 0.44))
      : Math.max(8, Math.round(size * 0.36));

  const avatarContent = (
    <span
      className={`relative inline-flex shrink-0 items-center justify-center overflow-hidden rounded-full bg-surface-elevated select-none ${className}`}
      style={{
        width: size,
        height: size,
        boxShadow: `inset 0 0 0 ${ringWidth}px ${ringColor}`,
      }}
      title={zoomable && showPhoto ? `点击放大查看 ${handle} 头像` : handle}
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

  if (!zoomable || !showPhoto || !src) {
    return avatarContent;
  }

  return (
    <>
      <button
        type="button"
        data-no-drag="true"
        onClick={(event) => {
          event.stopPropagation();
          setLightboxOpen(true);
        }}
        aria-label={`放大查看 ${handle} 头像`}
        title={`点击放大查看 ${handle} 头像`}
        className="inline-flex shrink-0 cursor-zoom-in rounded-full transition-transform hover:scale-[1.05] focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
      >
        {avatarContent}
      </button>

      {lightboxOpen &&
        typeof document !== "undefined" &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`${handle} 高清头像预览`}
            className="fixed inset-0 z-50 flex items-center justify-center bg-canvas/80 p-6 backdrop-blur-xs"
          >
            <button
              type="button"
              aria-label="关闭大图预览"
              onClick={() => setLightboxOpen(false)}
              className="fixed inset-0 cursor-zoom-out bg-transparent"
            />
            <div className="relative z-10 flex w-full max-w-[392px] flex-col border border-border-strong bg-surface-elevated shadow-lg">
              <div className="flex items-center justify-between gap-3 border-b border-border-subtle bg-surface px-4 py-2.5">
                <div className="flex min-w-0 items-baseline gap-2">
                  <span className="truncate text-sm font-extrabold tracking-tight text-ink">
                    {handle}
                  </span>
                  {subtitle && <span className="truncate text-xs text-ink-muted">{subtitle}</span>}
                </div>
                <button
                  type="button"
                  onClick={() => setLightboxOpen(false)}
                  aria-label="关闭大图预览"
                  className="shrink-0 cursor-pointer px-1.5 py-0.5 font-mono text-xs text-ink-muted hover:bg-surface-muted hover:text-ink"
                >
                  ESC ×
                </button>
              </div>
              <div className="flex items-center justify-center bg-surface-muted/50 p-4">
                <Image
                  src={src}
                  alt={handle}
                  width={360}
                  height={360}
                  unoptimized
                  className="max-h-[440px] w-full object-contain"
                />
              </div>
            </div>
          </div>,
          document.body,
        )}
    </>
  );
}
