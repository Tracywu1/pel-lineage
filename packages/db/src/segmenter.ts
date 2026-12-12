const zhWordSegmenter = new Intl.Segmenter("zh-CN", { granularity: "word" });

/**
 * Segments Chinese/English/numeric text into space-delimited word tokens
 * using Node.js native Intl.Segmenter for PostgreSQL `to_tsvector('simple', ...)`.
 * Punctuation and pure whitespace segments are filtered out.
 */
export function segmentZhText(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length === 0) {
    return "";
  }

  const tokens: string[] = [];
  for (const part of zhWordSegmenter.segment(trimmed)) {
    if (!part.isWordLike) {
      continue;
    }
    const token = part.segment.trim();
    if (token.length > 0) {
      tokens.push(token);
    }
  }

  return tokens.join(" ");
}
