import type {
  EmployeeMaster,
  ItemMaster,
  OutwardStockEntry,
  ProjectMaster,
  VariantMaster,
} from '../types/inventory';
import { LEGACY_UNSPECIFIED_VARIANT_ID } from './stockEngine';

export interface RequisitionFormLine {
  itemName: string;
  variantAttributes?: string;
  variantDetails?: string;
  particulars: string;
  requiredQty: number | string | null;
  issuedQty: number | string | null;
  unit?: string;
  requiredQtyDisplay: string;
  issuedQtyDisplay: string;
}

export interface RequisitionFormData {
  requisitionNo: string;
  requisitionDate: string;
  employeeName: string;
  employeeId: string;
  employeeDesignation?: string;
  projectId: string;
  projectName: string;
  recipientTitle: string;
  recipientLocation: string;
  remarks?: string;
  approvedBy?: string;
  dispatchDate?: string;
  receivedDate?: string;
  isDispatched?: boolean;
  lines: RequisitionFormLine[];
  minRows?: number;
}

export interface PaddedRequisitionRow extends RequisitionFormLine {
  serialNo: number;
  isBlank: boolean;
}

export interface RequisitionTotalsSummary {
  itemCount: number;
  variantLineCount: number;
  totalRequiredDisplay: string;
  totalIssuedDisplay: string;
}

export const DEFAULT_REQUISITION_MIN_ROWS = 15;
export const DEFAULT_RECIPIENT_TITLE = 'The District Program Manager';
export const DEFAULT_RECIPIENT_LOCATION = 'Kolkata';
export const MAGIC_BUS_LOGO_SRC = './assets/aistudio/MBIF_LOGO_2cd8502c.jpg';

const SHORT_MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
] as const;

export function formatRequisitionDate(rawDate?: string | null): string {
  const value = String(rawDate || '').trim();
  if (!value) return '';

  const isoMatch = value.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) {
    const year = isoMatch[1];
    const monthIndex = Number(isoMatch[2]) - 1;
    const day = isoMatch[3];
    if (monthIndex >= 0 && monthIndex < 12) {
      return `${day}-${SHORT_MONTHS[monthIndex]}-${year}`;
    }
  }

  return value;
}

/**
 * Formats structured variant details for the Requisition Form's dedicated
 * Variant Details column (without raw Variant SKU clutter).
 */
export function formatVariantDetails(variant?: Partial<VariantMaster> | null): string {
  if (!variant) return '';
  if (variant.variantId === LEGACY_UNSPECIFIED_VARIANT_ID) {
    return 'Historical / Unspecified';
  }

  const parts: string[] = [];
  const brand = String(variant.brand || '').trim();
  const size = String(variant.size || '').trim();
  const color = String(variant.color || '').trim();
  const sleeveType = String(variant.sleeveType || '').trim();
  const modelSpec = String(variant.modelSpec || '').trim();

  if (brand) parts.push(`Brand: ${brand}`);
  if (size) parts.push(`Size: ${size}`);
  if (color) parts.push(`Color: ${color}`);
  if (sleeveType) parts.push(sleeveType);
  if (modelSpec) parts.push(`Spec: ${modelSpec}`);

  return parts.join(' · ');
}

export function formatParticularsLabel(
  itemName: string,
  variantAttributes?: string | null,
): string {
  const cleanItem = String(itemName || '').trim();
  const cleanVariant = String(variantAttributes || '').trim();
  if (!cleanItem) return cleanVariant;
  if (!cleanVariant || cleanVariant === 'N/A' || cleanVariant === '—' || cleanVariant === '-') {
    return cleanItem;
  }
  return `${cleanItem} (${cleanVariant})`;
}

export function formatUnitSuffix(unit?: string | null): string {
  const clean = String(unit || '').trim();
  if (!clean) return '';
  if (/^(pc|pcs|no|nos)$/i.test(clean)) {
    return `${clean}.`;
  }
  return clean;
}

export function formatQuantityWithUnit(
  qty?: number | string | null,
  unit?: string | null,
  options?: { allowZero?: boolean },
): string {
  if (qty === null || qty === undefined) return '';
  const raw = String(qty).trim();
  if (!raw) return '';

  const parsed = Number(raw);
  if (!Number.isFinite(parsed) || parsed < 0) return '';
  if (parsed === 0 && !options?.allowZero) return '';

  const formattedNum = parsed.toLocaleString('en-IN', { maximumFractionDigits: 4 });
  const suffix = formatUnitSuffix(unit);
  return suffix ? `${formattedNum} ${suffix}` : formattedNum;
}

export function formatEmployeeNameAndId(employeeName?: string, employeeId?: string): string {
  const name = String(employeeName || '').trim();
  const id = String(employeeId || '').trim();
  if (name && id && !name.toLowerCase().includes(id.toLowerCase())) {
    return `${name} (${id})`;
  }
  return name || id;
}

export function padRequisitionRows(
  lines: RequisitionFormLine[],
  minRows = DEFAULT_REQUISITION_MIN_ROWS,
): PaddedRequisitionRow[] {
  const targetCount = Math.max(minRows, lines.length);
  const rows: PaddedRequisitionRow[] = [];

  for (let i = 0; i < targetCount; i += 1) {
    const line = lines[i];
    if (line) {
      rows.push({
        ...line,
        serialNo: i + 1,
        isBlank: false,
      });
    } else {
      rows.push({
        serialNo: i + 1,
        isBlank: true,
        itemName: '',
        variantDetails: '',
        particulars: '',
        requiredQty: null,
        issuedQty: null,
        requiredQtyDisplay: '',
        issuedQtyDisplay: '',
      });
    }
  }

  return rows;
}

function summarizeNumericQuantities(
  lines: RequisitionFormLine[],
  field: 'requiredQty' | 'issuedQty',
): string {
  let total = 0;
  let hasValue = false;
  const units = new Set<string>();

  for (const line of lines) {
    const raw = line[field];
    if (raw === null || raw === undefined || String(raw).trim() === '') continue;
    const parsed = Number(raw);
    if (!Number.isFinite(parsed) || parsed <= 0) continue;
    hasValue = true;
    total += parsed;
    const unitKey = String(line.unit || '').trim();
    if (unitKey) units.add(unitKey.toLowerCase());
  }

  if (!hasValue) return '';
  const rounded = Number(total.toFixed(4));
  const formattedNum = rounded.toLocaleString('en-IN', { maximumFractionDigits: 4 });

  if (units.size === 1) {
    const firstUnit = lines.find((l) => String(l.unit || '').trim())?.unit || '';
    const suffix = formatUnitSuffix(firstUnit);
    return suffix ? `${formattedNum} ${suffix}` : formattedNum;
  }

  return `${formattedNum} units`;
}

export function computeRequisitionTotals(lines: RequisitionFormLine[]): RequisitionTotalsSummary {
  const variantLineCount = lines.filter((line) => {
    const details = String(line.variantDetails || line.variantAttributes || '').trim();
    return Boolean(details && details !== '—' && details !== '-' && details !== 'N/A');
  }).length;

  return {
    itemCount: lines.length,
    variantLineCount,
    totalRequiredDisplay: summarizeNumericQuantities(lines, 'requiredQty'),
    totalIssuedDisplay: summarizeNumericQuantities(lines, 'issuedQty'),
  };
}

export interface BuildRequisitionFromEntriesContext {
  targetEntry: OutwardStockEntry;
  projectMap?: Map<string, ProjectMaster>;
  employeeMap?: Map<string, EmployeeMaster>;
  itemMap?: Map<string, ItemMaster>;
  variantMap?: Map<string, VariantMaster>;
  defaultRecipientTitle?: string;
  defaultRecipientLocation?: string;
}

export function buildRequisitionFormFromEntries(
  allEntries: OutwardStockEntry[],
  ctx: BuildRequisitionFromEntriesContext,
): RequisitionFormData {
  const {
    targetEntry,
    projectMap,
    employeeMap,
    itemMap,
    variantMap,
    defaultRecipientTitle = DEFAULT_RECIPIENT_TITLE,
    defaultRecipientLocation = DEFAULT_RECIPIENT_LOCATION,
  } = ctx;

  const cleanReqNo = String(targetEntry.requisitionNo || '').trim();
  const groupedEntries = cleanReqNo
    ? allEntries.filter(
        (entry) =>
          String(entry.requisitionNo || '').trim().toLowerCase() === cleanReqNo.toLowerCase(),
      )
    : [targetEntry];

  const entries = groupedEntries.length > 0 ? groupedEntries : [targetEntry];
  const primary = entries[0];

  const project = projectMap?.get(primary.projectId);
  const employee = employeeMap?.get(primary.employeeId);

  const isDispatched = entries.some((entry) => entry.dispatchStatus === 'Dispatched');
  const latestDispatchDate =
    entries
      .filter((entry) => entry.dispatchStatus === 'Dispatched' && entry.dispatchDate)
      .map((entry) => String(entry.dispatchDate))
      .sort()
      .pop() || '';
  const latestReceivedDate =
    entries
      .filter((entry) => Boolean(entry.receivedDate))
      .map((entry) => String(entry.receivedDate))
      .sort()
      .pop() || '';
  const approvedBy =
    entries.find((entry) => String(entry.approvedBy || '').trim())?.approvedBy || '';

  const uniqueRemarks = Array.from(
    new Set(entries.map((entry) => String(entry.remarks || '').trim()).filter(Boolean)),
  );

  const lines: RequisitionFormLine[] = entries.map((entry) => {
    const item = itemMap?.get(entry.itemId);
    const variant = entry.variantId ? variantMap?.get(entry.variantId) : undefined;
    const itemName = item?.itemName || entry.itemName || entry.itemCode || '';
    const unit = item?.unit || entry.unit || '';
    const variantDetails = variant ? formatVariantDetails(variant) : '';

    const showIssued =
      entry.dispatchStatus === 'Dispatched' && Number(entry.issuedQuantity) > 0;

    return {
      itemName,
      variantAttributes: variantDetails,
      variantDetails,
      particulars: itemName,
      requiredQty: entry.requiredQuantity,
      issuedQty: showIssued ? entry.issuedQuantity : null,
      unit,
      requiredQtyDisplay: formatQuantityWithUnit(entry.requiredQuantity, unit),
      issuedQtyDisplay: showIssued ? formatQuantityWithUnit(entry.issuedQuantity, unit) : '',
    };
  });

  const locationLabel = String(primary.locationName || '').trim();

  return {
    requisitionNo: cleanReqNo,
    requisitionDate: formatRequisitionDate(primary.requisitionDate || primary.dispatchDate),
    employeeName: employee?.employeeName || primary.employeeName || '',
    employeeId: employee?.employeeId || primary.employeeId || '',
    employeeDesignation: String(employee?.designation || '').trim() || undefined,
    projectId: project?.projectId || primary.projectId || '',
    projectName: project?.projectName || primary.projectName || '',
    recipientTitle: defaultRecipientTitle,
    recipientLocation: locationLabel || defaultRecipientLocation,
    remarks: uniqueRemarks.join('; ') || undefined,
    approvedBy: String(approvedBy || '').trim() || undefined,
    dispatchDate: latestDispatchDate ? formatRequisitionDate(latestDispatchDate) : undefined,
    receivedDate: latestReceivedDate ? formatRequisitionDate(latestReceivedDate) : undefined,
    isDispatched,
    lines,
    minRows: DEFAULT_REQUISITION_MIN_ROWS,
  };
}
