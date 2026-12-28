import * as XLSX from 'xlsx';
import {
  STOCK_DATABASE_FOLDER_ID,
  STOCK_SPREADSHEET_ID,
  createSeedDatabase,
} from '../data/seedDatabase.ts';
import type {
  ActiveStatus,
  AuditLogEntry,
  BackupRecord,
  CategoryMaster,
  DatabaseInstructionRow,
  DocumentRecord,
  DocumentType,
  EmployeeMaster,
  InterProjectTransferEntry,
  InwardPostingStatus,
  InwardStockEntry,
  ItemMaster,
  LocationMaster,
  OpeningStockEntry,
  OutwardStockEntry,
  ProjectMaster,
  StockDatabase,
  UnitMaster,
  UserAccount,
  UserRole,
  VariantMaster,
  VariantTrackingFlag,
} from '../types/inventory';
import { buildStockSummaryRows } from './stockEngine';
import { deriveLocationsFromDatabase, generateLocationCode } from './locationHelpers';
import {
  normalizeOutwardApprovalStatus,
  normalizeOutwardDispatchStatus,
} from './outwardSheetSync';
import { getSafeDocumentHref, normalizeTransferStatus } from './interProjectTransfer';

export const STOCK_REGISTER_15_SHEETS = [
  'Instructions',
  'User Access',
  'Audit Trail',
  'Backup Log',
  'System Settings',
  'Category Master',
  'Item Master',
  'Opening Stock',
  'Inwards Stock',
  'Outwards Stock',
  'Project Master',
  'Unit Master',
  'Employee Master',
  'Stock Summary',
  'Document Register',
] as const;

export const STOCK_REGISTER_16_SHEETS = [
  ...STOCK_REGISTER_15_SHEETS,
  'Variant Master',
] as const;

export const STOCK_REGISTER_17_SHEETS = [
  ...STOCK_REGISTER_16_SHEETS,
  'Inter-Project Transfers',
] as const;

export const STOCK_REGISTER_18_SHEETS = [
  ...STOCK_REGISTER_17_SHEETS,
  'Location Master',
] as const;

function normHeader(val: unknown): string {
  return String(val || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function asStr(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  return String(val).trim();
}

function asTimestampStr(val: unknown): string {
  if (val === null || val === undefined) return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString();
  }
  return String(val).trim();
}

function asDateStr(val: unknown): string {
  if (val === null || val === undefined || val === '') return '';
  if (val instanceof Date && !Number.isNaN(val.getTime())) {
    return val.toISOString().slice(0, 10);
  }
  if (typeof val === 'number' && val > 25000 && val < 90000) {
    const parsed = XLSX.SSF.parse_date_code(val);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      return `${parsed.y}-${String(parsed.m).padStart(2, '0')}-${String(parsed.d).padStart(2, '0')}`;
    }
  }
  const s = String(val).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const d = new Date(s);
  if (!Number.isNaN(d.getTime())) return d.toISOString().slice(0, 10);
  return s.slice(0, 10);
}

function asNum(val: unknown, fallback = 0): number {
  if (val === null || val === undefined || val === '') return fallback;
  const cleaned = typeof val === 'string' ? val.replace(/,/g, '').trim() : val;
  const n = Number(cleaned);
  return Number.isFinite(n) ? n : fallback;
}

function asActiveStatus(val: unknown): ActiveStatus {
  return asStr(val).toLowerCase() === 'inactive' ? 'Inactive' : 'Active';
}

function readSheetRecords(wb: XLSX.WorkBook, candidateNames: string[]): Array<Record<string, unknown>> {
  const sheetName = wb.SheetNames.find((name) =>
    candidateNames.some((c) => normHeader(name) === normHeader(c)),
  );
  if (!sheetName) return [];
  const ws = wb.Sheets[sheetName];
  if (!ws) return [];
  const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
  return rows.map((row) => {
    const normalized: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(row)) {
      normalized[normHeader(k)] = v;
    }
    return normalized;
  });
}

function pick(row: Record<string, unknown>, keys: string[]): unknown {
  for (const key of keys) {
    const k = normHeader(key);
    if (k in row && row[k] !== undefined && row[k] !== '') {
      return row[k];
    }
  }
  return '';
}

export interface StockSyncCounts {
  items: number;
  variants: number;
  projects: number;
  categories: number;
  units: number;
  employees: number;
  locations?: number;
  openingStock: number;
  inwardsStock: number;
  outwardsStock: number;
  interProjectTransfers?: number;
  stockSummary: number;
  documents: number;
  users: number;
}

export function summarizeDatabaseCounts(db: StockDatabase): StockSyncCounts {
  const summaryCount = db.stockSummary?.length ?? buildStockSummaryRows(db).length;
  return {
    items: db.items.length,
    variants: (db.variants || []).length,
    projects: db.projects.length,
    categories: db.categories.length,
    units: db.units.length,
    employees: db.employees.length,
    locations: (db.locations || []).length,
    openingStock: db.openingStock.length,
    inwardsStock: db.inwardsStock.length,
    outwardsStock: db.outwardsStock.length,
    interProjectTransfers: (db.interProjectTransfers || []).length,
    stockSummary: summaryCount,
    documents: db.documents.length,
    users: db.users.length,
  };
}

function parseSheetTitleFromRange(range: string): string {
  const bangIdx = range.indexOf('!');
  const raw = bangIdx >= 0 ? range.slice(0, bangIdx) : range;
  const trimmed = raw.trim();
  if (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2) {
    return trimmed.slice(1, -1).replace(/''/g, "'");
  }
  return trimmed || 'Sheet1';
}

export function buildWorkbookBytesFromSheetsValueRanges(
  valueRanges: Array<{ range: string; values?: unknown[][] }>,
): Uint8Array {
  const wb = XLSX.utils.book_new();
  for (const vr of valueRanges) {
    const title = parseSheetTitleFromRange(vr.range || 'Sheet1').slice(0, 31);
    const rows = Array.isArray(vr.values) ? vr.values : [];
    const ws = XLSX.utils.aoa_to_sheet(rows);
    XLSX.utils.book_append_sheet(wb, ws, title);
  }
  return XLSX.write(wb, { type: 'array', bookType: 'xlsx' }) as Uint8Array;
}

export function decodeBase64ToUint8Array(base64Input: string): Uint8Array {
  const cleanB64 = base64Input.includes(',') ? base64Input.split(',')[1] : base64Input;
  const trimmed = cleanB64.trim();
  if (typeof atob === 'function') {
    const binStr = atob(trimmed);
    const bytes = new Uint8Array(binStr.length);
    for (let i = 0; i < binStr.length; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    return bytes;
  }
  return new Uint8Array(Buffer.from(trimmed, 'base64'));
}

export function parseStockWorkbookToDatabase(
  data: Uint8Array | ArrayBuffer,
  existingDb?: StockDatabase,
  overrides?: { databaseFolderId?: string; spreadsheetId?: string },
): StockDatabase {
  const bytes = data instanceof ArrayBuffer ? new Uint8Array(data) : data;
  const wb = XLSX.read(bytes, { type: 'array', cellDates: true });
  const seed = createSeedDatabase();
  const base = existingDb || seed;

  // 1. Instructions (read-only guidance tab; NEVER parsed into transactions)
  const instructionRows = readSheetRecords(wb, ['Instructions']);
  const instructions: DatabaseInstructionRow[] = instructionRows
    .map((r) => ({
      purpose: asStr(pick(r, ['Purpose'])),
      stockFormula: asStr(pick(r, ['Stock formula', 'Stock Formula'])),
      projectMatching: asStr(pick(r, ['Project matching', 'Project Matching'])),
      itemMatching: asStr(pick(r, ['Item matching', 'Item Matching'])),
      inwardControl: asStr(pick(r, ['Inward control', 'Inward Control'])),
      outwardControl: asStr(pick(r, ['Outward control', 'Outward Control'])),
    }))
    .filter((ins) => ins.purpose || ins.stockFormula || ins.projectMatching || ins.itemMatching);

  const unitsRows = readSheetRecords(wb, ['Unit Master', 'Units Master', 'Units']);
  const units: UnitMaster[] = unitsRows.length
    ? unitsRows
        .map((r) => ({
          unitCode: asStr(pick(r, ['Unit Code', 'Code'])),
          unitName: asStr(pick(r, ['Unit Name', 'Name'])),
          description: asStr(pick(r, ['Description'])),
          activeStatus: asActiveStatus(pick(r, ['Active Status', 'Status'])),
        }))
        .filter((u) => u.unitCode)
    : base.units;

  const catRows = readSheetRecords(wb, ['Category Master', 'Categories']);
  const categories: CategoryMaster[] = catRows
    .map((r, idx) => ({
      categoryId: asStr(pick(r, ['Category ID', 'ID'])) || `CAT-${String(idx + 1).padStart(4, '0')}`,
      categoryName: asStr(pick(r, ['Category Name', 'Name'])),
      description: asStr(pick(r, ['Description'])),
      activeStatus: asActiveStatus(pick(r, ['Active Status', 'Status'])),
    }))
    .filter((c) => c.categoryName);

  const projRows = readSheetRecords(wb, ['Project Master', 'Project List', 'Projects']);
  const projects: ProjectMaster[] = projRows
    .map((r) => ({
      projectId: asStr(pick(r, ['Project ID', 'ID'])),
      projectName: asStr(pick(r, ['Project Name', 'Name'])),
      funderCode: asStr(pick(r, ['Funder Code'])),
      funderName: asStr(pick(r, ['Funder Name', 'Funder'])),
      sof: asStr(pick(r, ['SOF', 'Source of Funds'])),
      location: asStr(pick(r, ['Location'])),
      projectedStartDate: asDateStr(pick(r, ['Projected Start Date', 'Start Date'])),
      projectedEndDate: asDateStr(pick(r, ['Projected End Date', 'End Date'])),
      department: asStr(pick(r, ['Department'])),
      center: asStr(pick(r, ['Center', 'Centre'])),
      outreachTarget: asNum(pick(r, ['Outreach / Target', 'Outreach Target', 'Outreach'])),
      totalApprovedBudget: asNum(pick(r, ['Total Approved Budget', 'Approved Budget', 'Budget'])),
      currency: asStr(pick(r, ['Currency'])) || 'INR',
      activeStatus: asActiveStatus(pick(r, ['Active Status', 'Status'])),
      remarks: asStr(pick(r, ['Remarks'])),
    }))
    .filter((p) => p.projectId && p.projectName);

  const projectNameById = new Map(projects.map((p) => [p.projectId, p.projectName]));

  const itemRows = readSheetRecords(wb, ['Item Master', 'Items']);
  const items: ItemMaster[] = itemRows
    .map((r, idx) => {
      const vtRaw = asStr(pick(r, ['Variant Tracking (Yes/No)', 'Variant Tracking', 'Has Variants'])).toLowerCase();
      const variantTracking: VariantTrackingFlag = vtRaw === 'yes' || vtRaw === 'true' ? 'Yes' : 'No';
      return {
        itemId: asStr(pick(r, ['Item ID', 'ID'])) || `ITM-${String(idx + 1).padStart(4, '0')}`,
        itemCode: asStr(pick(r, ['Item Code', 'Code'])),
        itemName: asStr(pick(r, ['Item Name', 'Name'])),
        categoryId: asStr(pick(r, ['Category ID'])),
        categoryName: asStr(pick(r, ['Category Name', 'Category'])),
        unit: asStr(pick(r, ['Unit'])) || 'Nos',
        minStockLevel: asNum(pick(r, ['Minimum Stock Level', 'Min Stock Level'])),
        reorderLevel: asNum(pick(r, ['Reorder Level'])),
        defaultRate: asNum(pick(r, ['Default Rate (INR)', 'Default Rate', 'Rate'])),
        activeStatus: asActiveStatus(pick(r, ['Active Status', 'Active/Inactive', 'Status'])),
        remarks: asStr(pick(r, ['Remarks'])),
        variantTracking,
      };
    })
    .filter((i) => i.itemCode || i.itemName);

  const variantRows = readSheetRecords(wb, ['Variant Master', 'Variants', 'Product Variants']);
  const variants: VariantMaster[] = variantRows
    .map((r, idx) => ({
      variantId: asStr(pick(r, ['Variant ID', 'ID'])) || `VAR-${String(idx + 1).padStart(4, '0')}`,
      itemId: asStr(pick(r, ['Item ID'])),
      itemCode: asStr(pick(r, ['Item Code'])),
      itemName: asStr(pick(r, ['Item Name'])),
      variantSku: asStr(pick(r, ['Variant SKU', 'SKU'])),
      brand: asStr(pick(r, ['Brand'])),
      size: asStr(pick(r, ['Size'])),
      color: asStr(pick(r, ['Color', 'Colour'])),
      sleeveType: asStr(pick(r, ['Sleeve Type', 'Sleeve'])),
      modelSpec: asStr(pick(r, ['Model / Specification', 'Model / Spec', 'Model', 'Specification'])),
      activeStatus: asActiveStatus(pick(r, ['Active Status', 'Status'])),
      remarks: asStr(pick(r, ['Remarks'])),
      createdBy: asStr(pick(r, ['Created By'])) || 'Google Sheet Sync',
      createdDate: asDateStr(pick(r, ['Created Date'])) || new Date().toISOString().slice(0, 10),
    }))
    .filter((v) => v.variantId || v.variantSku || v.itemId);

  const empRows = readSheetRecords(wb, ['Employee Master', 'Employees']);
  const employees: EmployeeMaster[] = empRows
    .map((r, idx) => ({
      employeeId: asStr(pick(r, ['Employee ID', 'ID'])) || `EMP-${String(idx + 1).padStart(4, '0')}`,
      employeeName: asStr(pick(r, ['Employee Name', 'Name'])),
      designation: asStr(pick(r, ['Designation'])),
      department: asStr(pick(r, ['Department'])),
      location: asStr(pick(r, ['Location'])),
      contact: asStr(pick(r, ['Mobile / Email', 'Contact', 'Email'])),
      activeStatus: asActiveStatus(pick(r, ['Active Status', 'Status'])),
      remarks: asStr(pick(r, ['Remarks'])),
    }))
    .filter((e) => e.employeeName);

  const locationRows = readSheetRecords(wb, ['Location Master', 'Locations Master', 'Locations']);
  const usedLocCodes = new Set<string>();
  const parsedLocations: LocationMaster[] = locationRows
    .map((r, idx) => {
      const locationName = asStr(pick(r, ['Location Name', 'Location', 'Name']));
      const rawId = asStr(pick(r, ['Location ID', 'ID']));
      const rawCode = asStr(pick(r, ['Location Code', 'Code']));
      const locationCode = rawCode || (locationName ? generateLocationCode(locationName, usedLocCodes) : rawId);
      if (locationCode) usedLocCodes.add(locationCode.toUpperCase());
      return {
        locationId: rawId || `LOC-${String(idx + 1).padStart(4, '0')}`,
        locationCode,
        locationName,
        locationType: asStr(pick(r, ['Location Type', 'Type'])) || 'Other',
        address: asStr(pick(r, ['Address'])),
        city: asStr(pick(r, ['City'])),
        state: asStr(pick(r, ['State'])),
        activeStatus: asActiveStatus(pick(r, ['Active Status', 'Status'])),
        remarks: asStr(pick(r, ['Remarks'])),
        createdBy: asStr(pick(r, ['Created By'])) || undefined,
        createdAt: asTimestampStr(pick(r, ['Created Timestamp', 'Created At'])) || undefined,
        modifiedBy: asStr(pick(r, ['Modified By'])) || undefined,
        modificationTime: asTimestampStr(pick(r, ['Modification Time'])) || undefined,
      };
    })
    .filter((l) => l.locationName);

  const openingRows = readSheetRecords(wb, ['Opening Stock']);
  const openingStock: OpeningStockEntry[] = openingRows
    .map((r, idx) => {
      const projectId = asStr(pick(r, ['Project ID']));
      const variantId = asStr(pick(r, ['Variant ID']));
      const variantSku = asStr(pick(r, ['Variant SKU', 'SKU']));
      const locationId = asStr(pick(r, ['Location ID']));
      const locationName = asStr(pick(r, ['Location', 'Location Name', 'Receiving Location']));
      return {
        openingEntryId:
          asStr(pick(r, ['Opening Entry ID', 'Entry ID'])) || `OPN-${String(idx + 1).padStart(4, '0')}`,
        openingDate: asDateStr(pick(r, ['Opening Date', 'Date'])),
        projectId,
        projectName: projectNameById.get(projectId) || asStr(pick(r, ['Project Name'])),
        itemId: asStr(pick(r, ['Item ID'])),
        itemCode: asStr(pick(r, ['Item Code'])),
        itemName: asStr(pick(r, ['Item Name'])),
        categoryName: asStr(pick(r, ['Category Name', 'Category'])),
        itemQuantity: asNum(pick(r, ['Item Quantity', 'Quantity', 'Qty'])),
        unit: asStr(pick(r, ['Unit'])) || 'Nos',
        remarks: asStr(pick(r, ['Remarks'])),
        enteredBy: asStr(pick(r, ['Entered By'])) || 'Google Sheet Sync',
        entryTimestamp: asTimestampStr(pick(r, ['Entry Timestamp'])) || new Date().toISOString(),
        modifiedBy: asStr(pick(r, ['Modified By'])) || undefined,
        modificationTime: asStr(pick(r, ['Modification Time'])) || undefined,
        variantId: variantId || undefined,
        variantSku: variantSku || undefined,
        locationId: locationId || undefined,
        locationName: locationName || undefined,
      };
    })
    .filter((o) => o.projectId || o.itemId || o.itemName);

  const inwardRows = readSheetRecords(wb, ['Inwards Stock', 'Inward Stock']);
  const inwardsStock: InwardStockEntry[] = inwardRows
    .map((r, idx) => {
      const receivedQuantity = asNum(pick(r, ['Received Quantity', 'Quantity']));
      const rawAccepted = pick(r, ['Accepted Quantity', 'Accepted Qty']);
      const rawRejected = pick(r, ['Rejected Quantity', 'Rejected Qty']);
      const acceptedQuantity = rawAccepted !== '' ? asNum(rawAccepted) : undefined;
      const rejectedQuantity = rawRejected !== '' ? asNum(rawRejected) : undefined;
      const unitRate = asNum(pick(r, ['Unit Rate (INR)', 'Unit Rate', 'Rate']));
      const gstRate = asNum(pick(r, ['GST Rate (%)', 'GST Rate']));
      const rawGst = pick(r, ['GST Amount (INR)', 'GST Amount']);
      const rawLine = pick(r, ['Line Amount (INR)', 'Line Amount', 'Amount']);
      const baseAmt = receivedQuantity * unitRate;
      const gstAmount =
        rawGst !== '' ? asNum(rawGst) : Number(((baseAmt * gstRate) / 100).toFixed(2));
      const lineAmount =
        rawLine !== '' ? asNum(rawLine) : Number((baseAmt + gstAmount).toFixed(2));

      const projectId = asStr(pick(r, ['Project ID']));
      const variantId = asStr(pick(r, ['Variant ID']));
      const variantSku = asStr(pick(r, ['Variant SKU', 'SKU']));
      return {
        inwardEntryId:
          asStr(pick(r, ['Inward Entry ID', 'Entry ID'])) || `INW-${String(idx + 1).padStart(4, '0')}`,
        grnDate: asDateStr(pick(r, ['GRN Date', 'Date'])),
        grnNo: asStr(pick(r, ['GRN No', 'GRN Number'])),
        poNo: asStr(pick(r, ['PO No', 'PO Number'])),
        poDate: asDateStr(pick(r, ['PO Date'])),
        projectId,
        projectName: projectNameById.get(projectId) || asStr(pick(r, ['Project Name'])),
        vendorName: asStr(pick(r, ['Vendor Name', 'Vendor'])),
        vendorInvoiceNo: asStr(pick(r, ['Vendor Invoice No', 'Invoice No'])),
        itemId: asStr(pick(r, ['Item ID'])),
        itemCode: asStr(pick(r, ['Item Code'])),
        itemName: asStr(pick(r, ['Item Name'])),
        categoryName: asStr(pick(r, ['Category Name', 'Category'])),
        orderedQuantity:
          pick(r, ['Ordered Quantity']) === '' ? undefined : asNum(pick(r, ['Ordered Quantity'])),
        receivedQuantity,
        acceptedQuantity,
        rejectedQuantity,
        unit: asStr(pick(r, ['Unit'])) || 'Nos',
        unitRate,
        gstRate,
        gstAmount,
        lineAmount,
        receivingLocation: asStr(pick(r, ['Receiving Location', 'Location', 'Location Name'])),
        locationId: asStr(pick(r, ['Location ID'])) || undefined,
        documentLink: asStr(pick(r, ['Document Link'])),
        postingStatus: (asStr(pick(r, ['Posting Status', 'Status'])) ||
          'Confirmed') as InwardPostingStatus,
        enteredBy: asStr(pick(r, ['Entered By'])) || 'Google Sheet Sync',
        entryTimestamp: asTimestampStr(pick(r, ['Entry Timestamp'])) || new Date().toISOString(),
        modifiedBy: asStr(pick(r, ['Modified By'])) || undefined,
        modificationTime: asStr(pick(r, ['Modification Time'])) || undefined,
        remarks: asStr(pick(r, ['Remarks'])),
        variantId: variantId || undefined,
        variantSku: variantSku || undefined,
      };
    })
    .filter((w) => w.grnNo || w.itemName || w.projectId);

  const outwardRows = readSheetRecords(wb, ['Outwards Stock', 'Outward Stock']);
  const syncStamp = new Date().toISOString();
  const outwardsStock: OutwardStockEntry[] = outwardRows
    .map<OutwardStockEntry | null>((r, idx) => {
      const rawIssueNumber = asStr(pick(r, ['Issue Number', 'Issue No']));
      const requisitionNo = asStr(pick(r, ['Requisition No', 'Requisition Number']));
      const projectId = asStr(pick(r, ['Project ID']));
      const itemId = asStr(pick(r, ['Item ID']));
      const itemName = asStr(pick(r, ['Item Name']));
      const hasIdentity = Boolean(rawIssueNumber || requisitionNo || projectId || itemId || itemName);
      if (!hasIdentity) return null;
      const variantId = asStr(pick(r, ['Variant ID']));
      const variantSku = asStr(pick(r, ['Variant SKU', 'SKU']));
      const rawModTime = pick(r, ['Modification Time']);
      return {
        issueNumber: rawIssueNumber || `ISS-${String(idx + 1).padStart(4, '0')}`,
        requisitionNo,
        requisitionDate: asDateStr(pick(r, ['Requisition Date'])),
        projectId,
        projectName: projectNameById.get(projectId) || asStr(pick(r, ['Project Name'])),
        employeeName: asStr(pick(r, ['Issues To / Employee Name', 'Employee Name'])),
        employeeId: asStr(pick(r, ['Employee ID'])),
        itemId,
        itemCode: asStr(pick(r, ['Item Code'])),
        itemName,
        categoryName: asStr(pick(r, ['Category Name', 'Category'])),
        requiredQuantity: asNum(pick(r, ['Required Quantity', 'Req Qty'])),
        issuedQuantity: asNum(pick(r, ['Issued Quantity', 'Issue Qty'])),
        unit: asStr(pick(r, ['Unit'])) || 'Nos',
        dispatchDate: asDateStr(pick(r, ['Issue Date / Dispatch Date', 'Dispatch Date'])),
        approvedBy: asStr(pick(r, ['Approved By'])),
        approvalStatus: normalizeOutwardApprovalStatus(pick(r, ['Approval Status'])),
        dispatchStatus: normalizeOutwardDispatchStatus(pick(r, ['Dispatch Status'])),
        receivedDate: asDateStr(pick(r, ['Received Date'])),
        documentLink: asStr(pick(r, ['Document Link'])),
        enteredBy: asStr(pick(r, ['Entered By'])) || 'Google Sheet Sync',
        entryTimestamp: asTimestampStr(pick(r, ['Entry Timestamp'])) || syncStamp,
        modifiedBy: asStr(pick(r, ['Modified By'])) || undefined,
        modificationTime: rawModTime ? asTimestampStr(rawModTime) || asStr(rawModTime) : undefined,
        remarks: asStr(pick(r, ['Remarks'])),
        variantId: variantId || undefined,
        variantSku: variantSku || undefined,
        locationId: asStr(pick(r, ['Location ID'])) || undefined,
        locationName: asStr(pick(r, ['Location', 'Receiving Location', 'Location Name'])) || undefined,
        sheetSyncStatus: 'synced' as const,
        lastSyncedAt: syncStamp,
      };
    })
    .filter((o): o is OutwardStockEntry => o !== null);

  const transferRows = readSheetRecords(wb, ['Inter-Project Transfers', 'Project Stock Transfers', 'Inter Project Transfers']);
  const interProjectTransfers: InterProjectTransferEntry[] = transferRows
    .map<InterProjectTransferEntry | null>((r, idx) => {
      const rawTransferNo = asStr(pick(r, ['Transfer Number', 'Transfer No']));
      const sourceProjectId = asStr(pick(r, ['Source Project ID', 'From Project ID']));
      const destinationProjectId = asStr(pick(r, ['Destination Project ID', 'To Project ID']));
      const itemId = asStr(pick(r, ['Item ID']));
      const itemName = asStr(pick(r, ['Item Name']));
      if (!rawTransferNo && !sourceProjectId && !destinationProjectId && !itemId && !itemName) {
        return null;
      }
      const status = normalizeTransferStatus(pick(r, ['Status']));
      const reason = asStr(pick(r, ['Status Reason', 'Rejection Reason', 'Cancellation Reason']));
      const rawModTime = pick(r, ['Modification Time']);
      return {
        transferNumber: rawTransferNo || `TRF-${String(idx + 1).padStart(4, '0')}`,
        transferDate: asDateStr(pick(r, ['Transfer Date', 'Date'])),
        sourceProjectId,
        sourceProjectName:
          projectNameById.get(sourceProjectId) || asStr(pick(r, ['Source Project Name', 'Source Project'])),
        destinationProjectId,
        destinationProjectName:
          projectNameById.get(destinationProjectId) ||
          asStr(pick(r, ['Destination Project Name', 'Destination Project'])),
        itemId,
        itemCode: asStr(pick(r, ['Item Code'])),
        itemName,
        categoryName: asStr(pick(r, ['Category Name', 'Category'])),
        variantId: asStr(pick(r, ['Variant ID'])) || undefined,
        variantSku: asStr(pick(r, ['Variant SKU', 'SKU'])) || undefined,
        sourceAvailableQty: asNum(pick(r, ['Source Available Qty', 'Source Available Quantity'])),
        transferQuantity: asNum(pick(r, ['Transfer Quantity', 'Quantity', 'Qty'])),
        unit: asStr(pick(r, ['Unit'])) || 'Nos',
        status,
        dispatchedBy: asStr(pick(r, ['Dispatched By'])),
        dispatchDate: asDateStr(pick(r, ['Dispatch Date'])),
        receivedBy: asStr(pick(r, ['Received By'])),
        receivedDate: asDateStr(pick(r, ['Received Date'])),
        approvedBy: asStr(pick(r, ['Approved By'])),
        approvalDate: asDateStr(pick(r, ['Approval Date'])),
        statusReason: reason || undefined,
        rejectionReason: status === 'Rejected' ? reason || undefined : undefined,
        cancellationReason: status === 'Cancelled' ? reason || undefined : undefined,
        documentLink: getSafeDocumentHref(pick(r, ['Document Link'])) || '',
        remarks: asStr(pick(r, ['Remarks'])),
        createdBy: asStr(pick(r, ['Created By', 'Entered By'])) || 'Google Sheet Sync',
        createdAt: asTimestampStr(pick(r, ['Created Timestamp', 'Entry Timestamp'])) || syncStamp,
        modifiedBy: asStr(pick(r, ['Modified By'])) || undefined,
        modificationTime: rawModTime ? asTimestampStr(rawModTime) || asStr(rawModTime) : undefined,
        relatedIssueNumber:
          asStr(pick(r, ['Related Issue Number', 'Related Outward Issue Number', 'Issue Number'])) ||
          undefined,
        sourceLocationId: asStr(pick(r, ['Source Location ID', 'From Location ID'])) || undefined,
        sourceLocationName: asStr(pick(r, ['Source Location', 'From Location', 'Source Location Name'])) || undefined,
        destinationLocationId: asStr(pick(r, ['Destination Location ID', 'To Location ID'])) || undefined,
        destinationLocationName:
          asStr(pick(r, ['Destination Location', 'To Location', 'Destination Location Name'])) ||
          undefined,
        sheetSyncStatus: 'synced' as const,
        lastSyncedAt: syncStamp,
      };
    })
    .filter((t): t is InterProjectTransferEntry => t !== null);

  const docRows = readSheetRecords(wb, ['Document Register', 'Documents']);
  const documents: DocumentRecord[] = docRows
    .map((r, idx) => {
      const projectId = asStr(pick(r, ['Project ID']));
      return {
        documentId: asStr(pick(r, ['Document ID'])) || `DOC-${String(idx + 1).padStart(4, '0')}`,
        documentType: (asStr(pick(r, ['Document Type'])) || 'Purchase Order') as DocumentType,
        documentNumber: asStr(pick(r, ['Document Number'])),
        documentDate: asDateStr(pick(r, ['Document Date'])),
        projectId,
        projectName: projectNameById.get(projectId) || asStr(pick(r, ['Project Name'])),
        relatedTransactionId: asStr(pick(r, ['Related Transaction ID'])),
        originalFileName: asStr(pick(r, ['Original File Name', 'File Name'])),
        driveFileId: asStr(pick(r, ['Google Drive File ID', 'Drive File ID'])),
        driveUrl: asStr(pick(r, ['Google Drive URL', 'Drive URL'])),
        driveFolderPath: asStr(pick(r, ['Drive Folder Path'])),
        uploadDate: asTimestampStr(pick(r, ['Upload Date & Time', 'Upload Date'])),
        uploadedBy: asStr(pick(r, ['Uploaded By'])),
        extractionStatus: (asStr(pick(r, ['Extraction Status'])) || 'Manual') as DocumentRecord['extractionStatus'],
        reviewStatus: (asStr(pick(r, ['Review Status'])) || 'Pending Review') as DocumentRecord['reviewStatus'],
        remarks: asStr(pick(r, ['Remarks'])),
      };
    })
    .filter((d) => d.documentNumber || d.originalFileName);

  const userRows = readSheetRecords(wb, ['User Access', 'Users']);
  const users: UserAccount[] = userRows.length
    ? userRows
        .map((r, idx) => ({
          userId: asStr(pick(r, ['User ID'])) || `USR-${String(idx + 1).padStart(3, '0')}`,
          userName: asStr(pick(r, ['User Name', 'Name'])) || 'Magic Bus User',
          email: asStr(pick(r, ['Email'])),
          role: (asStr(pick(r, ['Role'])) || 'Viewer') as UserRole,
          department: asStr(pick(r, ['Department'])),
          activeStatus: asActiveStatus(pick(r, ['Active Status', 'Status'])),
          lastLoginTime: asTimestampStr(pick(r, ['Last Login Time'])),
        }))
        .filter((u) => u.email || u.userName)
    : base.users;

  const auditRows = readSheetRecords(wb, ['Audit Trail', 'Audit Log']);
  const auditLogs: AuditLogEntry[] = auditRows
    .map((r, idx) => ({
      logId: asStr(pick(r, ['Log ID'])) || `AUD-${String(idx + 1).padStart(4, '0')}`,
      timestamp: asTimestampStr(pick(r, ['Timestamp'])) || new Date().toISOString(),
      userId: asStr(pick(r, ['User ID'])),
      userName: asStr(pick(r, ['User Name'])),
      action: asStr(pick(r, ['Action'])),
      entityType: asStr(pick(r, ['Entity Type'])),
      entityId: asStr(pick(r, ['Entity ID'])),
      details: asStr(pick(r, ['Details'])),
    }))
    .filter((a) => a.action || a.details);

  const backupRows = readSheetRecords(wb, ['Backup Log', 'Backups']);
  const backups: BackupRecord[] = backupRows
    .map((r, idx) => ({
      backupId: asStr(pick(r, ['Backup ID'])) || `BKP-${String(idx + 1).padStart(4, '0')}`,
      filename: asStr(pick(r, ['Filename', 'File Name'])),
      createdAt: asTimestampStr(pick(r, ['Created At'])),
      createdBy: asStr(pick(r, ['Created By'])),
      status: (asStr(pick(r, ['Status'])) === 'Failed' ? 'Failed' : 'Success') as 'Success' | 'Failed',
      totalRecords: asNum(pick(r, ['Total Records'])),
      notes: asStr(pick(r, ['Notes'])),
      driveFileId: asStr(pick(r, ['Drive File ID'])) || undefined,
      driveUrl: asStr(pick(r, ['Drive URL'])) || undefined,
    }))
    .filter((b) => b.filename);

  const settingRows = readSheetRecords(wb, ['System Settings', 'Settings']);
  const settingMap: Record<string, string> = {};
  for (const row of settingRows) {
    const key = asStr(pick(row, ['Key']));
    const val = asStr(pick(row, ['Value']));
    if (key) settingMap[key] = val;
  }

  const locations: LocationMaster[] = parsedLocations.length
    ? parsedLocations
    : Array.isArray(base.locations) && base.locations.length
      ? base.locations
      : deriveLocationsFromDatabase({
          openingStock,
          inwardsStock,
          outwardsStock,
          interProjectTransfers,
        });

  // Note: Stock Summary tab in Excel is strictly derived output — never import it as a transaction source.
  const stockSummary = buildStockSummaryRows({
    items,
    variants,
    projects,
    locations,
    openingStock,
    inwardsStock,
    outwardsStock,
    interProjectTransfers,
  });

  return {
    instructions: instructions.length ? instructions : base.instructions,
    units,
    categories,
    projects,
    items,
    variants,
    employees,
    locations,
    openingStock,
    inwardsStock,
    outwardsStock,
    interProjectTransfers,
    stockSummary,
    documents,
    users,
    auditLogs: auditLogs.length ? auditLogs : base.auditLogs,
    backups: backups.length ? backups : base.backups,
    settings: {
      organizationName: settingMap.organizationName || base.settings.organizationName,
      driveRootFolder: settingMap.driveRootFolder || base.settings.driveRootFolder,
      databaseFolderId:
        overrides?.databaseFolderId ||
        settingMap.databaseFolderId ||
        base.settings.databaseFolderId ||
        STOCK_DATABASE_FOLDER_ID,
      spreadsheetId:
        overrides?.spreadsheetId ||
        settingMap.spreadsheetId ||
        base.settings.spreadsheetId ||
        STOCK_SPREADSHEET_ID,
      appsScriptWebAppUrl: settingMap.appsScriptWebAppUrl || base.settings.appsScriptWebAppUrl || '',
      autoBackupEnabled:
        settingMap.autoBackupEnabled !== undefined
          ? settingMap.autoBackupEnabled !== 'false'
          : base.settings.autoBackupEnabled,
      allowAdminNegativeOverride:
        settingMap.allowAdminNegativeOverride !== undefined
          ? settingMap.allowAdminNegativeOverride === 'true'
          : base.settings.allowAdminNegativeOverride,
      lastBackupAt: settingMap.lastBackupAt || base.settings.lastBackupAt,
    },
  };
}
