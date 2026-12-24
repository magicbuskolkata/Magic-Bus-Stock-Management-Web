/**
 * Financial Year & Sequential Transaction Number Generator
 * Indian Financial Year runs April 1 to March 31 (e.g. 2026-27).
 */

export function getIndianFinancialYear(dateInput: string | Date): string {
  const date = typeof dateInput === 'string' ? new Date(dateInput) : dateInput;
  const safeDate = Number.isNaN(date.getTime()) ? new Date() : date;
  const month = safeDate.getUTCMonth(); // 0 = Jan, 3 = Apr
  const year = safeDate.getUTCFullYear();
  const startYear = month >= 3 ? year : year - 1;
  const endYearShort = String((startYear + 1) % 100).padStart(2, '0');
  return `${startYear}-${endYearShort}`;
}

export function formatSequentialNumber(
  prefix: 'GRN' | 'ISS' | 'TRF',
  financialYear: string,
  sequence: number,
): string {
  const padded = String(Math.max(1, sequence)).padStart(4, '0');
  return `${prefix}/${financialYear}/${padded}`;
}

export function generateNextSequence(
  prefix: 'GRN' | 'ISS' | 'TRF',
  existingNumbers: string[],
  dateInput: string | Date,
): string {
  const fy = getIndianFinancialYear(dateInput);
  const pattern = new RegExp(`^${prefix}/${fy}/(\\d+)$`);
  let maxSeq = 0;

  for (const num of existingNumbers) {
    const match = num.trim().match(pattern);
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxSeq) {
        maxSeq = parsed;
      }
    }
  }

  return formatSequentialNumber(prefix, fy, maxSeq + 1);
}

export function generateMasterCode(
  prefix: string,
  existingIds: string[],
  padLength = 4,
): string {
  const escaped = prefix.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const pattern = new RegExp(`^${escaped}-(\\d+)$`);
  let maxNum = 0;

  for (const id of existingIds) {
    const match = id.trim().match(pattern);
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }

  return `${prefix}-${String(maxNum + 1).padStart(padLength, '0')}`;
}

export function generateNextRequisitionNo(
  existingRequisitionNos: Array<string | null | undefined>,
  padLength = 4,
): string {
  const pattern = /^REQ-(\d+)$/i;
  let maxNum = 0;

  for (const raw of existingRequisitionNos) {
    const match = String(raw ?? '').trim().match(pattern);
    if (match) {
      const parsed = Number.parseInt(match[1], 10);
      if (Number.isFinite(parsed) && parsed > maxNum) {
        maxNum = parsed;
      }
    }
  }

  return `REQ-${String(maxNum + 1).padStart(padLength, '0')}`;
}

export function formatDocumentFileName(
  docNumber: string,
  projectName: string,
  dateStr: string,
): string {
  const sanitize = (val: string) =>
    val
      .trim()
      .replace(/[/\\:*?"<>|]/g, '-')
      .replace(/\s+/g, '_')
      .slice(0, 48);

  const safeDoc = sanitize(docNumber || 'DOC');
  const safeProj = sanitize(projectName || 'General');
  const safeDate = sanitize(dateStr || new Date().toISOString().slice(0, 10));
  return `${safeDoc}_${safeProj}_${safeDate}.pdf`;
}
