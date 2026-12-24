import type {
  InterProjectTransferEntry,
  InwardStockEntry,
  LocationMaster,
  OpeningStockEntry,
  OutwardStockEntry,
  ProjectMaster,
  VariantMaster,
} from '../types/inventory';
import {
  buildLocationIndex,
  calculateProjectLocationItemStock,
  type LocationIndex,
} from './locationStock';
import { calculateProjectItemStock } from './stockEngine';

const QTY_EPSILON = 1e-6;

function roundQty(value: number): number {
  return Math.round((Number(value) || 0) * 10000) / 10000;
}

/**
 * Resolves the effective transaction date ("on that day") for checking available
 * variant stock during Issue Material. Prefers dispatchDate, falls back to requisitionDate.
 */
export function getEffectiveIssueDate(
  dispatchDate?: string | null,
  requisitionDate?: string | null,
): string | undefined {
  const d = String(dispatchDate || '').trim();
  if (d) return d;
  const r = String(requisitionDate || '').trim();
  if (r) return r;
  return undefined;
}

export interface OtherProjectVariantStock {
  projectId: string;
  projectName: string;
  closingStock: number;
}

export interface VariantProjectAvailability {
  variant: VariantMaster;
  variantId: string;
  variantSku: string;
  attributesLabel: string;
  projectClosingStock: number;
  locationClosingStock: number | null;
  otherProjectsTotalStock: number;
  otherProjectStocks: OtherProjectVariantStock[];
}

export interface IssueVariantAvailabilityResult {
  asOfDate?: string;
  totalActiveVariants: number;
  hasAnyActiveVariants: boolean;
  /** Variants of the selected item with closingStock > 0 against the selected project on that day. */
  currentProjectAvailable: VariantProjectAvailability[];
  /** Variants of the selected item with closingStock > 0 against at least one OTHER project on that day. */
  otherProjectsAvailable: VariantProjectAvailability[];
  /** Count of variants available in other projects that are NOT available in the current project. */
  otherProjectsOnlyCount: number;
}

export function formatVariantAttributes(variant: VariantMaster): string {
  return [
    variant.brand,
    variant.size,
    variant.color,
    variant.sleeveType,
    variant.modelSpec,
  ]
    .map((part) => String(part || '').trim())
    .filter(Boolean)
    .join(' · ');
}

export function formatOtherProjectsSummary(
  otherProjectStocks: OtherProjectVariantStock[],
  maxProjects = 2,
): string {
  if (!otherProjectStocks.length) return '';
  const shown = otherProjectStocks
    .slice(0, maxProjects)
    .map((p) => `${p.projectId}: ${p.closingStock}`);
  const remaining = otherProjectStocks.length - maxProjects;
  if (remaining > 0) {
    shown.push(`+${remaining} more`);
  }
  return shown.join(', ');
}

/**
 * Computes date-accurate ("on that day") variant availability for an item during Issue Material:
 * - Default list: only variants with stock > 0 against the selected project on that day.
 * - Fallback list ("all available variant show"): only variants with stock > 0 against other
 *   projects (projectId !== selectedProjectId) on that day. Zero-stock variants are excluded.
 */
export function computeIssueVariantAvailability(params: {
  projectId: string;
  locationId?: string;
  itemId: string;
  asOfDate?: string;
  variants: VariantMaster[];
  projects: ProjectMaster[];
  locations?: LocationMaster[];
  locationIndex?: LocationIndex;
  openingStock: OpeningStockEntry[];
  inwardsStock: InwardStockEntry[];
  outwardsStock: OutwardStockEntry[];
  interProjectTransfers?: InterProjectTransferEntry[];
}): IssueVariantAvailabilityResult {
  const projectId = String(params.projectId || '').trim();
  const locationId = String(params.locationId || '').trim();
  const itemId = String(params.itemId || '').trim();
  const asOfDate = String(params.asOfDate || '').trim() || undefined;
  const transfers = params.interProjectTransfers || [];

  const activeVariants = itemId
    ? (params.variants || []).filter(
        (v) => v.itemId === itemId && v.activeStatus === 'Active',
      )
    : [];

  if (!itemId || activeVariants.length === 0) {
    return {
      asOfDate,
      totalActiveVariants: 0,
      hasAnyActiveVariants: false,
      currentProjectAvailable: [],
      otherProjectsAvailable: [],
      otherProjectsOnlyCount: 0,
    };
  }

  const projectById = new Map((params.projects || []).map((p) => [p.projectId, p]));
  const locIndex = locationId
    ? params.locationIndex || buildLocationIndex(params.locations || [])
    : undefined;

  // Collect all project IDs that have any activity for this item (faster than scanning every project)
  const itemProjectIds = new Set<string>();
  const itemOpening: OpeningStockEntry[] = [];
  const itemInwards: InwardStockEntry[] = [];
  const itemOutwards: OutwardStockEntry[] = [];
  const itemTransfers: InterProjectTransferEntry[] = [];

  for (const op of params.openingStock || []) {
    if (op.itemId !== itemId) continue;
    itemOpening.push(op);
    if (op.projectId) itemProjectIds.add(op.projectId);
  }
  for (const inw of params.inwardsStock || []) {
    if (inw.itemId !== itemId) continue;
    itemInwards.push(inw);
    if (inw.projectId) itemProjectIds.add(inw.projectId);
  }
  for (const out of params.outwardsStock || []) {
    if (out.itemId !== itemId) continue;
    itemOutwards.push(out);
    if (out.projectId) itemProjectIds.add(out.projectId);
  }
  for (const tr of transfers) {
    if (tr.itemId !== itemId) continue;
    itemTransfers.push(tr);
    if (tr.sourceProjectId) itemProjectIds.add(tr.sourceProjectId);
    if (tr.destinationProjectId) itemProjectIds.add(tr.destinationProjectId);
  }

  const otherCandidateIds = Array.from(itemProjectIds).filter(
    (pid) => pid && pid !== projectId,
  );

  const currentProjectAvailable: VariantProjectAvailability[] = [];
  const otherProjectsAvailable: VariantProjectAvailability[] = [];
  const currentIds = new Set<string>();

  for (const variant of activeVariants) {
    const vid = variant.variantId;
    const projectClosingStock = projectId
      ? roundQty(
          calculateProjectItemStock(
            projectId,
            itemId,
            itemOpening,
            itemInwards,
            itemOutwards,
            undefined,
            asOfDate,
            vid,
            itemTransfers,
          ).closingStock,
        )
      : 0;

    const locationClosingStock =
      projectId && locationId && locIndex
        ? roundQty(
            calculateProjectLocationItemStock({
              projectId,
              locationIdOrName: locationId,
              itemId,
              variantId: vid,
              openingStock: itemOpening,
              inwardsStock: itemInwards,
              outwardsStock: itemOutwards,
              interProjectTransfers: itemTransfers,
              locationIndex: locIndex,
              dateTo: asOfDate,
            }).closingStock,
          )
        : null;

    const otherProjectStocks: OtherProjectVariantStock[] = [];
    let otherTotal = 0;

    for (const otherPid of otherCandidateIds) {
      const otherBal = roundQty(
        calculateProjectItemStock(
          otherPid,
          itemId,
          itemOpening,
          itemInwards,
          itemOutwards,
          undefined,
          asOfDate,
          vid,
          itemTransfers,
        ).closingStock,
      );
      if (otherBal > QTY_EPSILON) {
        otherTotal = roundQty(otherTotal + otherBal);
        otherProjectStocks.push({
          projectId: otherPid,
          projectName: projectById.get(otherPid)?.projectName || otherPid,
          closingStock: otherBal,
        });
      }
    }

    otherProjectStocks.sort(
      (a, b) => b.closingStock - a.closingStock || a.projectId.localeCompare(b.projectId),
    );

    const row: VariantProjectAvailability = {
      variant,
      variantId: vid,
      variantSku: variant.variantSku,
      attributesLabel: formatVariantAttributes(variant),
      projectClosingStock,
      locationClosingStock,
      otherProjectsTotalStock: otherTotal,
      otherProjectStocks,
    };

    if (projectId && projectClosingStock > QTY_EPSILON) {
      currentProjectAvailable.push(row);
      currentIds.add(vid);
    }
    if (otherTotal > QTY_EPSILON) {
      otherProjectsAvailable.push(row);
    }
  }

  currentProjectAvailable.sort(
    (a, b) =>
      b.projectClosingStock - a.projectClosingStock ||
      a.variantSku.localeCompare(b.variantSku),
  );
  otherProjectsAvailable.sort(
    (a, b) =>
      b.otherProjectsTotalStock - a.otherProjectsTotalStock ||
      a.variantSku.localeCompare(b.variantSku),
  );

  const otherProjectsOnlyCount = otherProjectsAvailable.filter(
    (row) => !currentIds.has(row.variantId),
  ).length;

  return {
    asOfDate,
    totalActiveVariants: activeVariants.length,
    hasAnyActiveVariants: true,
    currentProjectAvailable,
    otherProjectsAvailable,
    otherProjectsOnlyCount,
  };
}
