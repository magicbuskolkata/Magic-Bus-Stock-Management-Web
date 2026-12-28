import fs from 'node:fs';
import path from 'node:path';
import { createSeedDatabase } from '../src/data/seedDatabase.ts';
import {
  DEFAULT_STOCK_GAS_URL,
  STOCK_DATABASE_FOLDER_ID,
  STOCK_SPREADSHEET_ID,
} from './stockDefaults';
import type { AuditLogEntry, BackupRecord, StockDatabase } from '../src/types/inventory';
import { deriveLocationsFromDatabase } from '../src/utils/locationHelpers';
import { generateMasterCode } from '../src/utils/numberGenerator';

const DATA_DIR = path.resolve(process.cwd(), 'data');
const DB_FILE = path.join(DATA_DIR, 'stock-register.json');
const DOCS_DIR = path.join(DATA_DIR, 'documents');
const BACKUPS_DIR = path.join(DATA_DIR, 'backups');

const FOLDER_TREE = [
  'Stock Management/Database',
  'Stock Management/Documents/Purchase Orders',
  'Stock Management/Documents/GRN',
  'Stock Management/Documents/Requisitions',
  'Stock Management/Documents/Materials Dispatch',
  'Stock Management/Documents/Inter-Project Transfers',
  'Stock Management/Reports/Daily Reports',
  'Stock Management/Reports/Monthly Reports',
  'Stock Management/Reports/Annual Reports',
  'Stock Management/Backup/Daily Backup',
];

let writeQueue: Promise<void> = Promise.resolve();

export function ensureStorageDirectories(): void {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  fs.mkdirSync(DOCS_DIR, { recursive: true });
  fs.mkdirSync(BACKUPS_DIR, { recursive: true });
  for (const sub of FOLDER_TREE) {
    fs.mkdirSync(path.join(DOCS_DIR, sub), { recursive: true });
  }
}

export function loadDatabase(): StockDatabase {
  ensureStorageDirectories();
  if (!fs.existsSync(DB_FILE)) {
    const seed = createSeedDatabase();
    fs.writeFileSync(DB_FILE, JSON.stringify(seed, null, 2), 'utf8');
    return seed;
  }
  const raw = fs.readFileSync(DB_FILE, 'utf8');
  const parsed = JSON.parse(raw) as StockDatabase;
  parsed.variants = Array.isArray(parsed.variants) ? parsed.variants : [];
  parsed.interProjectTransfers = Array.isArray(parsed.interProjectTransfers)
    ? parsed.interProjectTransfers
    : [];
  parsed.locations = Array.isArray(parsed.locations)
    ? parsed.locations
    : deriveLocationsFromDatabase(parsed);
  parsed.items = (parsed.items || []).map((it) => ({
    ...it,
    variantTracking: it.variantTracking === 'Yes' ? 'Yes' : 'No',
  }));
  parsed.settings = {
    ...createSeedDatabase().settings,
    ...(parsed.settings || {}),
    databaseFolderId: parsed.settings?.databaseFolderId || STOCK_DATABASE_FOLDER_ID,
    spreadsheetId: parsed.settings?.spreadsheetId || STOCK_SPREADSHEET_ID,
    appsScriptWebAppUrl: String(parsed.settings?.appsScriptWebAppUrl || DEFAULT_STOCK_GAS_URL).trim(),
    useAppsScriptBackend: Boolean(parsed.settings?.useAppsScriptBackend && parsed.settings?.appsScriptWebAppUrl),
  };
  return parsed;
}

export function saveDatabaseSync(db: StockDatabase): void {
  ensureStorageDirectories();
  const tmpFile = `${DB_FILE}.tmp`;
  fs.writeFileSync(tmpFile, JSON.stringify(db, null, 2), 'utf8');
  fs.renameSync(tmpFile, DB_FILE);
}

/**
 * Serialized mutex transaction wrapper preventing race conditions on GRN/Issue sequence numbers.
 */
export function runWithDbLock<T>(mutator: (db: StockDatabase) => T | Promise<T>): Promise<T> {
  const next = writeQueue.then(async () => {
    const db = loadDatabase();
    const result = await mutator(db);
    saveDatabaseSync(db);
    return result;
  });
  writeQueue = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}

export function appendAuditLog(
  db: StockDatabase,
  entry: Omit<AuditLogEntry, 'logId' | 'timestamp'>,
): void {
  const logId = generateMasterCode(
    'AUD',
    db.auditLogs.map((l) => l.logId),
    4,
  );
  db.auditLogs.unshift({
    logId,
    timestamp: new Date().toISOString(),
    ...entry,
  });
  if (db.auditLogs.length > 5000) {
    db.auditLogs = db.auditLogs.slice(0, 5000);
  }
}

export function saveUploadedDocumentFile(params: {
  folderSubpath: string;
  fileName: string;
  base64Content: string;
}): { fileId: string; relativePath: string; publicUrl: string } {
  ensureStorageDirectories();
  const resolvedBase = path.resolve(DOCS_DIR);
  const safeSubpath = params.folderSubpath.replace(/\.\./g, '').replace(/^[/\\]+/, '');
  const targetDir = path.resolve(resolvedBase, safeSubpath);
  if (targetDir !== resolvedBase && !targetDir.startsWith(resolvedBase + path.sep)) {
    throw new Error('Invalid document target folder.');
  }
  fs.mkdirSync(targetDir, { recursive: true });

  const safeName = path.basename(params.fileName).replace(/[/\\:*?"<>|\0]/g, '_');
  const uniquePrefix = `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`;
  const storedName = `${uniquePrefix}_${safeName}`;
  const fullPath = path.resolve(targetDir, storedName);
  if (!fullPath.startsWith(resolvedBase + path.sep)) {
    throw new Error('Invalid document file path.');
  }

  const cleanBase64 = params.base64Content.includes(',')
    ? params.base64Content.split(',')[1]
    : params.base64Content;
  fs.writeFileSync(fullPath, Buffer.from(cleanBase64, 'base64'));

  const relativePath = path.relative(resolvedBase, fullPath).replace(/\\/g, '/');
  return {
    fileId: `FILE-${uniquePrefix}`,
    relativePath,
    publicUrl: `/api/documents/file/${encodeURIComponent(relativePath)}`,
  };
}

export function resolveStoredDocumentPath(relativePath: string): string | null {
  if (!relativePath || /[\0\r\n]/.test(relativePath)) return null;
  const resolvedBase = path.resolve(DOCS_DIR);
  const clean = relativePath.replace(/\.\./g, '').replace(/^[/\\]+/, '');
  const fullPath = path.resolve(resolvedBase, clean);
  if (!fullPath.startsWith(resolvedBase + path.sep)) return null;
  if (!fs.existsSync(fullPath)) return null;
  return fullPath;
}

export function createBackupSnapshot(
  db: StockDatabase,
  createdBy: string,
  notes = 'Manual / scheduled snapshot',
): BackupRecord {
  ensureStorageDirectories();
  const now = new Date();
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  const filename = `Stock_Register_Backup_${stamp}.json`;
  const targetPath = path.join(BACKUPS_DIR, filename);

  // Never overwrite the live DB during backup; write immutable timestamped copy
  fs.writeFileSync(targetPath, JSON.stringify(db, null, 2), 'utf8');

  const backupId = generateMasterCode(
    'BKP',
    db.backups.map((b) => b.backupId),
    4,
  );
  const totalRecords =
    db.items.length +
    db.projects.length +
    db.openingStock.length +
    db.inwardsStock.length +
    db.outwardsStock.length +
    (db.interProjectTransfers || []).length +
    db.documents.length;

  const record: BackupRecord = {
    backupId,
    filename,
    createdAt: now.toISOString(),
    createdBy,
    status: 'Success',
    totalRecords,
    notes,
  };
  db.backups.unshift(record);
  db.settings.lastBackupAt = record.createdAt;
  return record;
}

export function restoreFromBackupFile(filename: string): StockDatabase | null {
  const safeName = path.basename(filename);
  const targetPath = path.join(BACKUPS_DIR, safeName);
  if (!fs.existsSync(targetPath)) return null;
  const raw = fs.readFileSync(targetPath, 'utf8');
  const parsed = JSON.parse(raw) as StockDatabase;
  saveDatabaseSync(parsed);
  return parsed;
}
