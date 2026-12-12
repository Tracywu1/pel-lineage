/**
 * PEL Lineage V2 Design Tokens (Single Source of Truth for Tailwind CSS v4 & Canvas2D)
 * Visual Style: Light Cool-Gray PEN Chamfer Arena + Full-Color Crest Noise Control
 */
export const PEL_TOKENS = {
  color: {
    /** Canvas & Surface hierarchy (Light Cool-Gray Arena) */
    canvasBg: "#EEF1F5",
    canvasGrid: "#DCE3EC",
    canvasGridStrong: "#C8D2DF",
    surface: "#F8FAFC",
    surfaceElevated: "#FFFFFF",
    surfaceMuted: "#E5EAF1",

    /** Ink & Typography hierarchy */
    inkPrimary: "#0F172A",
    inkSecondary: "#334155",
    inkMuted: "#64748B",
    inkSubtle: "#94A3B8",

    /** Structural & Chamfer borders */
    borderSubtle: "#D5DCE6",
    borderDefault: "#B8C4D4",
    borderStrong: "#0F172A",

    /** Restrained semantic transfer / arena accents (NO neon glow) */
    accentPrimary: "#1D4ED8",
    accentMarquee: "#C2410C",
    accentLoan: "#0F766E",
    accentAcademy: "#15803D",
    accentFreeAgent: "#475569",
    accentDanger: "#DC2626",

    /** Canvas curve defaults */
    edgeDefault: "#94A3B8",
    edgeMuted: "#CBD5E1",
    edgeActive: "#0F172A",
  },
  geometry: {
    /** 45-degree chamfer bevel lengths (strictly limited to 3 UI surfaces) */
    chamferSm: 6,
    chamferMd: 12,
    chamferBorderWidth: 1,

    /** Team lane & crest dimensions (Canvas2D + DOM alignment) */
    crestSize: 20,
    laneHeight: 48,
    laneGap: 8,
    laneHeaderWidth: 184,
    rulerHeight: 40,

    /** Canvas2D graph primitive metrics */
    nodeRadius: 5,
    nodeRadiusActive: 7,
    edgeWidthDefault: 1.5,
    edgeWidthActive: 2.75,
  },
  focus: {
    /** Related club/path focus state: 100% full-color + ink-black strong border */
    relatedOpacity: 1,
    relatedGrayscale: 0,
    relatedBorderColor: "#0F172A",

    /** Unrelated lane dimming state: opacity 0.32 + grayscale(75%) */
    dimmedOpacity: 0.32,
    dimmedGrayscale: 0.75,
    transitionMs: 180,
  },
} as const;

export type PelTokens = typeof PEL_TOKENS;
