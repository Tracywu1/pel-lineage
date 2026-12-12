import Image from "next/image";

interface TeamCrestProps {
  src: string;
  alt: string;
  size?: number;
  className?: string;
}

/**
 * Transparent square wrapper + object-contain rendering so wide, shield, and circular
 * official club PNG/WEBP/SVG crests display with zero distortion and zero clipping.
 */
export function TeamCrest({ src, alt, size = 20, className }: TeamCrestProps) {
  return (
    <span
      className={
        className
          ? `inline-flex shrink-0 items-center justify-center bg-transparent ${className}`
          : "inline-flex shrink-0 items-center justify-center bg-transparent"
      }
      style={{ width: size, height: size }}
    >
      <Image
        src={src}
        alt={alt}
        width={size}
        height={size}
        unoptimized
        className="h-full w-full bg-transparent object-contain"
      />
    </span>
  );
}
