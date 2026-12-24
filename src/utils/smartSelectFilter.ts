export interface SmartSelectOption {
  value: string;
  label: string;
  sublabel?: string;
  group?: string;
  keywords?: string;
  disabled?: boolean;
}

export interface HighlightSegment {
  text: string;
  match: boolean;
}

/**
 * Normalizes text for punctuation-insensitive matching while preserving alphanumeric tokens.
 */
export function normalizeSelectText(input: string): string {
  return String(input || '')
    .toLowerCase()
    .replace(/[–—\-_/.,;:()[\]{}|]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Splits a user query into normalized search tokens (multi-word AND matching).
 */
export function tokenizeSelectQuery(query: string): string[] {
  const norm = normalizeSelectText(query);
  if (!norm) return [];
  return norm.split(' ').filter(Boolean);
}

/**
 * Scores how strongly an option matches a query. Higher = better. Returns -1 when it does not match.
 * Supports multi-token matching in any order across label, value, sublabel, group, and keywords.
 */
export function scoreSelectOption(opt: SmartSelectOption, query: string): number {
  const rawQuery = String(query || '').trim().toLowerCase();
  if (!rawQuery) return 0;

  const tokens = tokenizeSelectQuery(query);
  if (tokens.length === 0) return 0;

  const rawLabel = String(opt.label || '').toLowerCase();
  const rawValue = String(opt.value || '').toLowerCase();
  const normLabel = normalizeSelectText(opt.label);
  const normValue = normalizeSelectText(opt.value);
  const normSub = normalizeSelectText(opt.sublabel || '');
  const normGroup = normalizeSelectText(opt.group || '');
  const normKeywords = normalizeSelectText(opt.keywords || '');
  const combined = `${normLabel} ${normValue} ${normSub} ${normGroup} ${normKeywords}`.trim();
  const compactLabel = normLabel.replace(/\s+/g, '');
  const compactValue = normValue.replace(/\s+/g, '');
  const compactCombined = combined.replace(/\s+/g, '');

  // Every token must match somewhere (allowing separator-free matches like "pr3523" or "itc002")
  for (const tok of tokens) {
    if (!combined.includes(tok) && !compactCombined.includes(tok)) {
      return -1;
    }
  }

  const normQuery = normalizeSelectText(query);
  let score = 10;

  // Strong boosts for exact / prefix matches
  if (rawLabel === rawQuery || rawValue === rawQuery) {
    score += 1000;
  } else if (normLabel === normQuery || normValue === normQuery) {
    score += 900;
  } else if (rawLabel.startsWith(rawQuery) || rawValue.startsWith(rawQuery)) {
    score += 600;
  } else if (
    normLabel.startsWith(normQuery) ||
    normValue.startsWith(normQuery) ||
    compactLabel.startsWith(normQuery.replace(/\s+/g, '')) ||
    compactValue.startsWith(normQuery.replace(/\s+/g, ''))
  ) {
    score += 450;
  }

  const labelWords = normLabel.split(' ').filter(Boolean);
  for (const tok of tokens) {
    if (normLabel.includes(tok)) {
      score += 40;
      if (labelWords.some((w) => w.startsWith(tok))) {
        score += 35;
      }
    } else if (normValue.includes(tok)) {
      score += 30;
    } else if (normSub.includes(tok)) {
      score += 20;
    } else if (normGroup.includes(tok)) {
      score += 15;
    } else if (normKeywords.includes(tok)) {
      score += 10;
    }
  }

  // Slight preference for shorter exact labels when tied
  score += Math.max(0, 20 - Math.min(20, Math.floor(normLabel.length / 8)));
  return score;
}

/**
 * Filters and relevance-ranks options while keeping original order when query is empty or scores tie.
 */
export function filterAndRankSelectOptions<T extends SmartSelectOption>(
  options: T[],
  query: string,
): T[] {
  const tokens = tokenizeSelectQuery(query);
  if (tokens.length === 0) return options;

  const ranked: Array<{ opt: T; score: number; index: number }> = [];
  for (let i = 0; i < options.length; i += 1) {
    const opt = options[i];
    const score = scoreSelectOption(opt, query);
    if (score >= 0) {
      ranked.push({ opt, score, index: i });
    }
  }

  ranked.sort((a, b) => b.score - a.score || a.index - b.index);
  return ranked.map((r) => r.opt);
}

/**
 * Splits display text into matched / unmatched segments for visual highlighting inside dropdown rows.
 */
export function getMatchHighlightParts(text: string, query: string): HighlightSegment[] {
  const source = String(text || '');
  const tokens = Array.from(new Set(tokenizeSelectQuery(query))).sort((a, b) => b.length - a.length);
  if (!source || tokens.length === 0) {
    return [{ text: source, match: false }];
  }

  const lower = source.toLowerCase();
  const matched = new Array<boolean>(source.length).fill(false);

  for (const tok of tokens) {
    if (!tok) continue;
    let start = 0;
    while (start < lower.length) {
      const idx = lower.indexOf(tok, start);
      if (idx === -1) break;
      for (let i = idx; i < idx + tok.length; i += 1) {
        matched[i] = true;
      }
      start = idx + tok.length;
    }
  }

  const segments: HighlightSegment[] = [];
  let i = 0;
  while (i < source.length) {
    const isMatch = matched[i];
    let j = i + 1;
    while (j < source.length && matched[j] === isMatch) j += 1;
    segments.push({ text: source.slice(i, j), match: isMatch });
    i = j;
  }

  return segments;
}
