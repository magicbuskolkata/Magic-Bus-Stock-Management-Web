import type { OpeningStockEntry } from '../types/inventory';
import {
  buildLocationIndex,
  dateToFinancialYear,
  getFinancialYearDateRange,
  matchesLocationFilter,
  type LocationIndex,
} from './locationHelpers';
import { formatRequisitionDate } from './requisitionForm';

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function normalizeIsoDate(value?: string | null): string | undefined {
  const clean = String(value || '').trim().slice(0, 10);
  return ISO_DATE_RE.test(clean) ? clean : undefined;
}

export interface StockSummaryPeriodInput {
  financialYear?: string;
  dateFrom?: string;
  dateTo?: string;
  openingStockDate?: string;
  todayDate: string;
}

export interface StockSummaryPeriodResult {
  financialYearLabel: string;
  startDate?: string;
  endDate: string;
  dateRangeLabel: string;
  combinedLabel: string;
}

export function findEarliestOpeningStockDate(
  openingStock: OpeningStockEntry[],
  options?: {
    projectId?: string;
    locationId?: string;
    locations?: Parameters<typeof buildLocationIndex>[0];
  },
): string | undefined {
  const pickMin = (entries: OpeningStockEntry[]): string | undefined => {
    let min: string | undefined;
    for (const entry of entries) {
      const d = normalizeIsoDate(entry.openingDate);
      if (!d) continue;
      if (!min || d < min) min = d;
    }
    return min;
  };

  const projectId = String(options?.projectId || '').trim();
  const locationId = String(options?.locationId || '').trim();
  if (!projectId && !locationId) {
    return pickMin(openingStock);
  }

  const locIndex: LocationIndex | undefined = locationId
    ? buildLocationIndex(options?.locations)
    : undefined;
  const scoped = openingStock.filter((entry) => {
    if (projectId && entry.projectId !== projectId) return false;
    if (locationId && !matchesLocationFilter(entry, locationId, locIndex)) return false;
    return true;
  });
  return pickMin(scoped) || pickMin(openingStock);
}

/**
 * Formats the Report Period string for the Stock Summary print view:
 * always includes the applicable Indian Financial Year (FY) and the date span
 * from Opening Stock date (or selected Date From) to selected Date To (or Today).
 */
export function formatStockSummaryReportPeriod(
  input: StockSummaryPeriodInput,
): StockSummaryPeriodResult {
  const rawFy = String(input.financialYear || '').trim();
  const cleanFy = rawFy.replace(/^FY\s*/i, '');
  const fyRange = getFinancialYearDateRange(rawFy);

  const cleanFrom = normalizeIsoDate(input.dateFrom);
  const cleanTo = normalizeIsoDate(input.dateTo);
  const cleanOpening = normalizeIsoDate(input.openingStockDate);
  const cleanToday =
    normalizeIsoDate(input.todayDate) || new Date().toISOString().slice(0, 10);

  let startDate: string | undefined;
  if (cleanFrom) {
    startDate = fyRange
      ? cleanFrom > fyRange.dateFrom
        ? cleanFrom
        : fyRange.dateFrom
      : cleanFrom;
  } else if (fyRange) {
    startDate =
      cleanOpening &&
      cleanOpening >= fyRange.dateFrom &&
      cleanOpening <= fyRange.dateTo
        ? cleanOpening
        : fyRange.dateFrom;
  } else {
    startDate = cleanOpening;
  }

  let endDate: string;
  if (cleanTo) {
    endDate = fyRange
      ? cleanTo < fyRange.dateTo
        ? cleanTo
        : fyRange.dateTo
      : cleanTo;
  } else if (fyRange) {
    if (cleanToday >= fyRange.dateFrom && cleanToday <= fyRange.dateTo) {
      endDate = cleanToday;
    } else {
      endDate = fyRange.dateTo;
    }
  } else {
    endDate = cleanToday;
  }

  let financialYearLabel = '';
  if (cleanFy && fyRange) {
    financialYearLabel = `FY ${cleanFy}`;
  } else {
    const startFy = dateToFinancialYear(startDate);
    const endFy = dateToFinancialYear(endDate);
    if (startFy && endFy && startFy !== endFy) {
      financialYearLabel = `FY ${startFy} – ${endFy}`;
    } else if (endFy || startFy) {
      financialYearLabel = `FY ${endFy || startFy}`;
    }
  }

  const fmtStart = startDate ? formatRequisitionDate(startDate) : '';
  const fmtEnd = formatRequisitionDate(endDate);
  const dateRangeLabel = fmtStart ? `${fmtStart} to ${fmtEnd}` : `Up to ${fmtEnd}`;
  const combinedLabel = [financialYearLabel, dateRangeLabel]
    .filter(Boolean)
    .join(' · ');

  return {
    financialYearLabel,
    startDate,
    endDate,
    dateRangeLabel,
    combinedLabel,
  };
}
