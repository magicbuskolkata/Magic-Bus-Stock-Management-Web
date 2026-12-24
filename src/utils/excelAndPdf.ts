import * as XLSX from 'xlsx';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ProjectMaster } from '../types/inventory';

const INVALID_SHEET_NAME_CHARS = /[:\\/?*[\]]/g;

export function sanitizeExcelSheetName(raw: string, fallback = 'Report'): string {
  const cleaned = String(raw || '')
    .replace(INVALID_SHEET_NAME_CHARS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/^'+|'+$/g, '')
    .slice(0, 31)
    .trim();
  return cleaned || fallback;
}

export function sanitizeExcelCell(cell: string | number | null | undefined): string | number {
  if (typeof cell === 'number') {
    return Number.isFinite(cell) ? cell : 0;
  }
  const str = String(cell ?? '');
  if (!str || str === '-' || str === '—') return str;
  if (/^[=+\-@\t\r]/.test(str)) {
    return `'${str}`;
  }
  return str;
}

export interface TableExportOptions {
  totalsRow?: Array<string | number> | null;
  numericColIndices?: number[];
  title?: string;
  subtitle?: string;
  rowMeta?: Array<'data' | 'group' | 'subtotal' | 'grand-total'>;
}

export function exportTableToExcel(
  filename: string,
  sheetName: string,
  columns: string[],
  rows: Array<Array<string | number>>,
  options: TableExportOptions = {},
): void {
  const safeHead = columns.map((c) => sanitizeExcelCell(c));
  const safeRows = rows.map((r) => r.map((cell) => sanitizeExcelCell(cell)));
  const sheetData: Array<Array<string | number>> = [];
  if (options.title || options.subtitle) {
    if (options.title) sheetData.push([sanitizeExcelCell(options.title)]);
    if (options.subtitle) sheetData.push([sanitizeExcelCell(options.subtitle)]);
    sheetData.push([]);
  }
  sheetData.push(safeHead, ...safeRows);
  if (options.totalsRow && options.totalsRow.length === columns.length) {
    sheetData.push(options.totalsRow.map((cell) => sanitizeExcelCell(cell)));
  }
  const worksheet = XLSX.utils.aoa_to_sheet(sheetData);
  if (options.rowMeta && options.rowMeta.length > 0) {
    worksheet['!cols'] = columns.map((col, cIdx) => {
      let maxLen = String(col || '').length;
      for (let rIdx = 0; rIdx < rows.length; rIdx += 1) {
        if (options.rowMeta?.[rIdx] === 'group') continue;
        const cellLen = String(rows[rIdx][cIdx] ?? '').length;
        if (cellLen > maxLen) maxLen = cellLen;
      }
      if (options.totalsRow && cIdx < options.totalsRow.length) {
        const totLen = String(options.totalsRow[cIdx] ?? '').length;
        if (totLen > maxLen) maxLen = totLen;
      }
      return { wch: Math.min(Math.max(maxLen + 3, 10), 46) };
    });
  }
  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, sanitizeExcelSheetName(sheetName));
  XLSX.writeFile(workbook, filename.endsWith('.xlsx') ? filename : `${filename}.xlsx`);
}

export function exportTableToPdf(
  filename: string,
  title: string,
  subtitle: string,
  columns: string[],
  rows: Array<Array<string | number>>,
  options: TableExportOptions = {},
): void {
  const colCount = columns.length;
  const orientation = colCount > 7 ? 'landscape' : 'portrait';
  const format = colCount > 14 ? 'a3' : 'a4';
  const doc = new jsPDF({ orientation, format });
  doc.setFontSize(13);
  doc.setTextColor(11, 35, 69);
  doc.text('Magic Bus India Foundation — Stock Register', 10, 13);
  doc.setFontSize(10.5);
  doc.text(title, 10, 19.5);
  doc.setFontSize(8.5);
  doc.setTextColor(100);
  doc.text(subtitle, 10, 25);

  const numericSet = new Set<number>(options.numericColIndices || []);
  if (numericSet.size === 0 && rows.length > 0) {
    const sampleRow =
      rows.find((_, idx) => !options.rowMeta || options.rowMeta[idx] === 'data') || rows[0];
    for (let c = 0; c < colCount; c += 1) {
      if (typeof sampleRow[c] === 'number') numericSet.add(c);
    }
  }
  const columnStyles: Record<number, { halign?: 'left' | 'right' | 'center' }> = {};
  for (const idx of numericSet) {
    columnStyles[idx] = { halign: 'right' };
  }

  const fontSize = colCount > 20 ? 5.5 : colCount > 16 ? 6 : colCount > 12 ? 6.5 : colCount > 9 ? 7.2 : 8;
  const cellPadding = colCount > 18 ? 1.1 : colCount > 13 ? 1.5 : 2.2;

  const formatPdfCell = (cell: string | number | null | undefined): string => {
    if (typeof cell === 'number') {
      return Number.isFinite(cell) ? cell.toLocaleString('en-IN') : '0';
    }
    return String(cell ?? '');
  };

  const rowMeta = options.rowMeta;
  const bodyRows = rows.map((r, rIdx) => {
    if (rowMeta && rowMeta[rIdx] === 'group') {
      return [
        {
          content: String(r[0] ?? ''),
          colSpan: colCount,
          styles: {
            fillColor: [232, 241, 244] as [number, number, number],
            textColor: [15, 76, 92] as [number, number, number],
            fontStyle: 'bold' as const,
            halign: 'left' as const,
          },
        },
      ];
    }
    return r.map(formatPdfCell);
  });

  autoTable(doc, {
    startY: 29,
    margin: { left: 10, right: 10, bottom: 12 },
    head: [columns],
    body: bodyRows,
    foot:
      options.totalsRow && options.totalsRow.length === colCount
        ? [options.totalsRow.map(formatPdfCell)]
        : undefined,
    styles: {
      fontSize,
      cellPadding,
      overflow: 'linebreak',
      valign: 'top',
      lineColor: [223, 230, 239],
      lineWidth: 0.1,
    },
    headStyles: { fillColor: [11, 35, 69], textColor: [255, 255, 255], fontStyle: 'bold' },
    footStyles: rowMeta
      ? { fillColor: [226, 232, 240], textColor: [8, 43, 80], fontStyle: 'bold' }
      : { fillColor: [244, 247, 251], textColor: [11, 35, 69], fontStyle: 'bold' },
    columnStyles,
    didParseCell: rowMeta
      ? (data) => {
          if (data.section === 'body') {
            const kind = rowMeta[data.row.index];
            if (kind === 'subtotal') {
              data.cell.styles.fillColor = [241, 245, 249];
              data.cell.styles.textColor = [15, 76, 92];
              data.cell.styles.fontStyle = 'bold';
            }
          }
        }
      : undefined,
  });

  doc.save(filename.endsWith('.pdf') ? filename : `${filename}.pdf`);
}

function pickField(row: Record<string, unknown>, candidates: string[]): string {
  const keys = Object.keys(row);
  for (const cand of candidates) {
    const found = keys.find(
      (k) => k.trim().toLowerCase() === cand.toLowerCase(),
    );
    if (found && row[found] !== undefined && row[found] !== null) {
      return String(row[found]).trim();
    }
  }
  for (const cand of candidates) {
    const found = keys.find((k) =>
      k.trim().toLowerCase().includes(cand.toLowerCase()),
    );
    if (found && row[found] !== undefined && row[found] !== null) {
      return String(row[found]).trim();
    }
  }
  return '';
}

export async function parseProjectsFromExcel(file: File): Promise<Partial<ProjectMaster>[]> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const preferredSheet =
    wb.SheetNames.find((n) => n.toLowerCase().includes('project list')) ||
    wb.SheetNames[0];
  const sheet = wb.Sheets[preferredSheet];
  const json = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

  return json
    .map((row) => ({
      projectId: pickField(row, ['Project ID', 'ProjectID', 'ID']),
      projectName: pickField(row, ['Project Name', 'ProjectName', 'Name']),
      funderCode: pickField(row, ['Funder Code', 'FunderCode']),
      funderName: pickField(row, ['Funder Name', 'FunderName', 'Funder']),
      sof: pickField(row, ['SOF', 'Source of Fund']),
      location: pickField(row, ['Location', 'City', 'State']),
      projectedStartDate: pickField(row, ['Projected Start Date', 'Start Date']),
      projectedEndDate: pickField(row, ['Projected End Date', 'End Date']),
      department: pickField(row, ['Department']),
      center: pickField(row, ['Center', 'Centre']),
      outreachTarget: Number(pickField(row, ['Outreach / Target', 'Outreach', 'Target'])) || 0,
      totalApprovedBudget:
        Number(
          pickField(row, ['Total Approved Budget', 'Approved Budget', 'Budget']).replace(
            /[^0-9.-]/g,
            '',
          ),
        ) || 0,
      activeStatus: 'Active' as const,
    }))
    .filter((p) => p.projectId && p.projectName);
}

export interface ParsedOpeningRow {
  projectIdOrName: string;
  locationIdOrName?: string;
  itemCodeOrName: string;
  variantIdOrSku?: string;
  quantity: number;
  openingDate: string;
  remarks: string;
}

export async function parseOpeningStockFromExcel(file: File): Promise<ParsedOpeningRow[]> {
  const buf = await file.arrayBuffer();
  const wb = XLSX.read(buf, { type: 'array' });
  const sheet = wb.Sheets[wb.SheetNames[0]];
  const json = XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet, { defval: '' });

  return json
    .map((row) => ({
      projectIdOrName: pickField(row, ['Project ID', 'Project Name', 'Project']),
      locationIdOrName: pickField(row, ['Location ID', 'Location', 'Receiving Location']) || undefined,
      itemCodeOrName: pickField(row, ['Item Code', 'Item ID', 'Item Name', 'Item']),
      variantIdOrSku: pickField(row, ['Variant ID', 'Variant SKU', 'Variant']) || undefined,
      quantity: Number(pickField(row, ['Item Quantity', 'Quantity', 'Opening Qty', 'Qty'])) || 0,
      openingDate:
        pickField(row, ['Opening Date', 'Date']) || new Date().toISOString().slice(0, 10),
      remarks: pickField(row, ['Remarks', 'Notes']),
    }))
    .filter((r) => r.projectIdOrName && r.itemCodeOrName && r.quantity >= 0);
}
