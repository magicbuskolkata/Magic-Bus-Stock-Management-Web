/**
 * ============================================================================
 * Magic Bus India Foundation — Standalone Stock Management Apps Script Backend
 * ============================================================================
 * Completely independent backend serving Magic Bus Stock Management System only.
 *
 * Connected Existing Database (NEVER creates duplicate spreadsheets):
 *   - Spreadsheet Name:   Stock Register
 *   - Spreadsheet ID:     16UoxX3x2w8dfgNYvKt5UHyl7U1aT8b6nXtMMQd_o-UA
 *   - Database Folder ID: 1FWGj9sxWXLRKD-5Ywio7Ml3-CjLrwdJA
 *   - Root Folder:        Magic Bus Stock Management System
 *   - Timezone:           Asia/Kolkata
 *
 * Supported Actions:
 *   - GET actions:  health, stockHealth, bootstrap, me, getInstructions,
 *                   getSchema, getVariants, getVariantStock, getLocationStock,
 *                   getInwardsStock, getOutwardsStock, getInterProjectTransfers,
 *                   getStockSummary, getStockLedger, getReports, getDocument,
 *                   getAuditLogs, validateDatabase
 *   - POST actions: health, stockHealth, login, logout, me, bootstrap,
 *                   getInstructions, getSchema, getStockSummary,
 *                   refreshStockSummary, getVariantStock, getLocationStock,
 *                   getAuditLogs, createItem, updateItem, getVariants,
 *                   createVariant, updateVariant, assignHistoricalVariant,
 *                   createProject, updateProject, importProjects,
 *                   createCategory, createUnit, createEmployee, updateEmployee,
 *                   deleteEmployee, getLocations, createLocation, updateLocation,
 *                   addOpeningStock, editOpeningStock, getInwardsStock,
 *                   createInward, updateInwardStatus, getOutwardsStock,
 *                   createOutward, outwardAction, updateOutward, upsertOutwards,
 *                   getInterProjectTransfers, createTransfer, transferAction,
 *                   updateTransfer, upsertTransfers, generateNumber,
 *                   uploadDocument, getDocument, extractPoPdf,
 *                   extractDispatchPdf, getStockLedger, getReports,
 *                   getUsers, createUser, updateUser, deleteUser,
 *                   updateSettings, dailyBackup, restoreBackup,
 *                   validateDatabase, backupAndValidate
 *
 * Security Model:
 *   - Strict official @magicbusindia.org email accounts ONLY (normalized lowercase).
 *   - No verification code (OTP) and no Google ID Token required for sign-in.
 *   - Verifies email availability, Status = Active, Location, Role, and Permission
 *     directly from the "User Permissions" sheet in "Stock Register".
 *   - Never auto-creates Administrator (or any) accounts for unregistered emails.
 *   - Server-side role, permission, module, and mandatory Location checks
 *     enforced directly from "User Permissions" on every read/write action.
 *   - Expiring session tokens stored in CacheService (6-hour TTL) and checked
 *     against live User Permissions status/role/location/revocation timestamp
 *     on every authenticated call.
 *   - Optional Script Properties:
 *       STOCK_GAS_SHARED_SECRET    = "<rnd>" (optional server-to-server Express proxy)
 *       ALLOW_DIRECT_BROWSER_LOGIN = "true"  (allows direct login even if shared secret is set for Express)
 *       GEMINI_API_KEY             = "<key>" (optional PDF extraction via Gemini API)
 *
 * Deployment Settings:
 *   - Execute as: Me (Owner of Stock Register sheet & Drive folders)
 *   - Who has access: Anyone (all endpoints except login/logout require valid auth)
 * ============================================================================
 */

const STOCK_CONFIG = {
  SPREADSHEET_ID: '16UoxX3x2w8dfgNYvKt5UHyl7U1aT8b6nXtMMQd_o-UA', // Existing "Stock Register" Google Sheet ID
  DATABASE_FOLDER_ID: '1FWGj9sxWXLRKD-5Ywio7Ml3-CjLrwdJA', // Existing "Database" subfolder ID (under Stock Management System)
  ROOT_FOLDER_ID: '', // Resolved automatically from Database folder's parent (never equal to DATABASE_FOLDER_ID)
  SPREADSHEET_NAME: 'Stock Register',
  ROOT_FOLDER_NAME: 'Magic Bus Stock Management System',
  TIMEZONE: 'Asia/Kolkata',
  SCRIPT_VERSION: '2.1.0-standalone',
  ALLOWED_EMAIL_DOMAIN: 'magicbusindia.org',
  ALL_LOCATIONS: 'All Locations',
  SESSION_TTL_SECONDS: 21600, // 6 hours (CacheService maximum)
  MAX_DRIVE_TRAVERSAL_DEPTH: 10,
  SHEETS: {
    INSTRUCTIONS: 'Instructions',
    USERS: 'User Access',
    USER_PERMISSIONS: 'User Permissions',
    AUDIT_LOG: 'Audit Trail',
    BACKUPS: 'Backup Log',
    SETTINGS: 'System Settings',
    CATEGORY_MASTER: 'Category Master',
    ITEM_MASTER: 'Item Master',
    VARIANT_MASTER: 'Variant Master',
    OPENING_STOCK: 'Opening Stock',
    INWARDS_STOCK: 'Inwards Stock',
    OUTWARDS_STOCK: 'Outwards Stock',
    INTER_PROJECT_TRANSFERS: 'Inter-Project Transfers',
    PROJECT_MASTER: 'Project Master',
    UNIT_MASTER: 'Unit Master',
    EMPLOYEE_MASTER: 'Employee Master',
    LOCATION_MASTER: 'Location Master',
    STOCK_SUMMARY: 'Stock Summary',
    DOCUMENT_REGISTER: 'Document Register',
  },
};

const SHEET_HEADERS = {
  'Instructions': [
    'Purpose', 'Stock formula', 'Project matching',
    'Item matching', 'Inward control', 'Outward control',
  ],
  'User Access': [
    'User ID', 'User Name', 'Email', 'Role', 'Department',
    'Active Status', 'Last Login Time',
  ],
  'User Permissions': [
    'User ID', 'User Email', 'User Name', 'Role', 'Location ID', 'Location Name',
    'Dashboard View',
    'Item Master View', 'Item Master Add', 'Item Master Edit', 'Item Master Delete',
    'Variant Master View', 'Variant Master Add', 'Variant Master Edit', 'Variant Master Delete',
    'Category Master View', 'Category Master Add', 'Category Master Edit', 'Category Master Delete',
    'Project Master View', 'Project Master Add', 'Project Master Edit', 'Project Master Delete',
    'Location Master View', 'Location Master Add', 'Location Master Edit', 'Location Master Delete',
    'Unit Master View', 'Unit Master Add', 'Unit Master Edit', 'Unit Master Delete',
    'Employee Master View', 'Employee Master Add', 'Employee Master Edit', 'Employee Master Delete',
    'Opening Stock View', 'Opening Stock Add', 'Opening Stock Edit', 'Opening Stock Delete',
    'Inward Stock View', 'Inward Stock Add', 'Inward Stock Edit', 'Inward Stock Delete',
    'Outward Stock View', 'Outward Stock Add', 'Outward Stock Edit', 'Outward Stock Delete',
    'Inter-Project Transfer View', 'Inter-Project Transfer Add', 'Inter-Project Transfer Edit', 'Inter-Project Transfer Delete',
    'Document Register View', 'Document Register Add', 'Document Register Edit', 'Document Register Delete',
    'Stock Summary View', 'Stock Register View', 'Reports View', 'Reports Export',
    'Transaction History View', 'Low Stock Report View', 'Zero Stock Report View',
    'Project-wise Stock Report View', 'Item-wise Stock Report View', 'Location-wise Stock Report View',
    'User Permissions Manage', 'Audit Trail View', 'Settings Manage', 'Backup & Restore',
    'User Status', 'Permission', 'Remarks', 'Created By', 'Created Date', 'Modified By', 'Modified Date',
  ],
  'Audit Trail': [
    'Log ID', 'Timestamp', 'User ID', 'User Name',
    'Action', 'Entity Type', 'Entity ID', 'Details',
  ],
  'Backup Log': [
    'Backup ID', 'Filename', 'Created At', 'Created By',
    'Status', 'Total Records', 'Notes', 'Drive File ID', 'Drive URL',
  ],
  'System Settings': ['Key', 'Value'],
  'Category Master': ['Category ID', 'Category Name', 'Description', 'Active Status'],
  'Item Master': [
    'Item ID', 'Item Code', 'Item Name', 'Category ID', 'Category Name',
    'Unit', 'Minimum Stock Level', 'Reorder Level', 'Default Rate (INR)',
    'Active Status', 'Remarks', 'Variant Tracking (Yes/No)',
  ],
  'Variant Master': [
    'Variant ID', 'Item ID', 'Item Code', 'Item Name', 'Variant SKU',
    'Brand', 'Size', 'Color', 'Sleeve Type', 'Model / Specification',
    'Active Status', 'Remarks', 'Created By', 'Created Date',
  ],
  'Opening Stock': [
    'Opening Entry ID', 'Opening Date', 'Project ID', 'Project Name',
    'Item ID', 'Item Code', 'Item Name', 'Category Name',
    'Item Quantity', 'Unit', 'Remarks', 'Entered By', 'Entry Timestamp',
    'Variant ID', 'Variant SKU', 'Location ID', 'Location Name',
  ],
  'Inwards Stock': [
    'Inward Entry ID', 'GRN Date', 'GRN No', 'PO No', 'PO Date',
    'Project ID', 'Project Name', 'Vendor Name', 'Vendor Invoice No',
    'Item ID', 'Item Code', 'Item Name', 'Category Name',
    'Received Quantity', 'Unit', 'Unit Rate (INR)', 'GST Rate (%)',
    'GST Amount (INR)', 'Line Amount (INR)', 'Receiving Location',
    'Document Link', 'Posting Status', 'Entered By', 'Entry Timestamp', 'Remarks',
    'Variant ID', 'Variant SKU', 'Accepted Quantity', 'Rejected Quantity',
    'Ordered Quantity', 'Modified By', 'Modification Time', 'Location ID',
  ],
  'Outwards Stock': [
    'Issue Number', 'Requisition No', 'Requisition Date', 'Project ID',
    'Project Name', 'Issues To / Employee Name', 'Employee ID', 'Item ID',
    'Item Code', 'Item Name', 'Category Name', 'Variant ID', 'Variant SKU',
    'Required Quantity', 'Issued Quantity', 'Unit', 'Issue Date / Dispatch Date',
    'Approved By', 'Approval Status', 'Dispatch Status', 'Received Date',
    'Document Link', 'Entered By', 'Entry Timestamp', 'Remarks',
    'Modified By', 'Modification Time', 'Location ID', 'Location Name',
  ],
  'Inter-Project Transfers': [
    'Transfer Number', 'Transfer Date', 'Source Project ID', 'Source Project Name',
    'Destination Project ID', 'Destination Project Name', 'Item ID', 'Item Code',
    'Item Name', 'Category Name', 'Variant ID', 'Variant SKU',
    'Source Available Qty', 'Transfer Quantity', 'Unit', 'Status',
    'Dispatched By', 'Dispatch Date', 'Received By', 'Received Date',
    'Approved By', 'Approval Date', 'Document Link', 'Remarks',
    'Status Reason', 'Created By', 'Created Timestamp', 'Modified By',
    'Modification Time', 'Related Issue Number',
    'Source Location ID', 'Source Location Name', 'Destination Location ID', 'Destination Location Name',
  ],
  'Project Master': [
    'Project ID', 'Project Name', 'Funder Code', 'Funder Name', 'SOF',
    'Location', 'Projected Start Date', 'Projected End Date',
    'Department', 'Center', 'Outreach / Target', 'Total Approved Budget',
    'Currency', 'Active Status', 'Remarks',
  ],
  'Unit Master': ['Unit Code', 'Unit Name', 'Description', 'Active Status'],
  'Employee Master': [
    'Employee ID', 'Employee Name', 'Designation', 'Department',
    'Location', 'Mobile / Email', 'Active Status', 'Remarks',
  ],
  'Location Master': [
    'Location ID', 'Location Code', 'Location Name', 'Location Type',
    'Address', 'City', 'State', 'Active Status', 'Remarks',
    'Created By', 'Created Timestamp', 'Modified By', 'Modification Time',
  ],
  'Stock Summary': [
    'Project ID', 'Project Name', 'Item ID', 'Item Code', 'Item Name',
    'Category Name', 'Unit', 'Opening Qty', 'Total Inward Qty',
    'Total Outward Qty', 'Stock in Hand', 'Minimum Stock Level', 'Reorder Alert',
    'Variant ID', 'Variant SKU', 'Brand', 'Size', 'Color', 'Sleeve Type',
  ],
  'Document Register': [
    'Document ID', 'Document Type', 'Document Number', 'Document Date',
    'Project ID', 'Project Name', 'Related Transaction ID', 'Original File Name',
    'Google Drive File ID', 'Google Drive URL', 'Upload Date & Time',
    'Uploaded By', 'Extraction Status', 'Review Status', 'Remarks',
  ],
};

/* ============================================================================
 * 1. INITIALIZATION & ENVIRONMENT SETUP
 * ==========================================================================*/

function getConfiguredSpreadsheetId_() {
  const props = PropertiesService.getScriptProperties();
  return String(
    props.getProperty('SPREADSHEET_ID_OVERRIDE') ||
    STOCK_CONFIG.SPREADSHEET_ID ||
    props.getProperty('SPREADSHEET_ID') ||
    ''
  ).trim();
}

function getConfiguredDatabaseFolderId_() {
  const props = PropertiesService.getScriptProperties();
  return String(
    props.getProperty('DATABASE_FOLDER_ID_OVERRIDE') ||
    STOCK_CONFIG.DATABASE_FOLDER_ID ||
    props.getProperty('DATABASE_FOLDER_ID') ||
    ''
  ).trim();
}

function getConfiguredRootFolderId_(dbFolderId) {
  const props = PropertiesService.getScriptProperties();
  const candidate = String(
    props.getProperty('ROOT_FOLDER_ID_OVERRIDE') ||
    STOCK_CONFIG.ROOT_FOLDER_ID ||
    props.getProperty('ROOT_FOLDER_ID') ||
    ''
  ).trim();
  if (candidate && candidate !== dbFolderId) {
    return candidate;
  }
  return '';
}

function resolveRootFolderFromDbFolder_(dbFolder) {
  const dbFolderId = dbFolder.getId();
  const explicitRootId = getConfiguredRootFolderId_(dbFolderId);
  if (explicitRootId) {
    try {
      return DriveApp.getFolderById(explicitRootId);
    } catch (e) {
      // Fall through to parent inspection
    }
  }
  try {
    const driveRootId = DriveApp.getRootFolder().getId();
    const parents = dbFolder.getParents();
    if (parents.hasNext()) {
      const parent = parents.next();
      if (parent.getId() !== driveRootId && parent.getId() !== dbFolderId) {
        return parent;
      }
    }
  } catch (e) {
    // Shared drives / restricted root fallback handled below
  }
  return getOrCreateFolder_(DriveApp.getRootFolder(), STOCK_CONFIG.ROOT_FOLDER_NAME);
}

function verifyDatabaseBinding_(spreadsheetId, databaseFolderId) {
  if (!databaseFolderId) {
    throw new Error('Stock Management DATABASE_FOLDER_ID is not configured.');
  }
  if (!spreadsheetId) {
    throw new Error('Stock Management SPREADSHEET_ID is not configured.');
  }

  let dbFolder;
  try {
    dbFolder = DriveApp.getFolderById(databaseFolderId);
    dbFolder.getName();
  } catch (err) {
    throw new Error(
      'Unable to access Stock Database folder (' + databaseFolderId + '). Verify the Folder ID and ensure the Apps Script owner has access: ' + err.message
    );
  }

  let ss;
  let ssFile;
  try {
    ss = SpreadsheetApp.openById(spreadsheetId);
    ssFile = DriveApp.getFileById(spreadsheetId);
  } catch (err) {
    throw new Error(
      'Unable to open Stock Register spreadsheet (' + spreadsheetId + '). Verify the Spreadsheet ID and permissions: ' + err.message
    );
  }

  let inDbFolder = false;
  const parentDetails = [];
  const parents = ssFile.getParents();
  while (parents.hasNext()) {
    const p = parents.next();
    parentDetails.push(p.getName() + ' (' + p.getId() + ')');
    if (p.getId() === databaseFolderId) {
      inDbFolder = true;
      break;
    }
  }
  if (!inDbFolder && isDescendantOfFolder_(ssFile, databaseFolderId)) {
    inDbFolder = true;
  }

  if (!inDbFolder) {
    throw new Error(
      'Configuration error: Spreadsheet "' + ss.getName() + '" (' + spreadsheetId + ') is not inside the designated Stock Management Database folder "' + dbFolder.getName() + '" (' + databaseFolderId + '). Current parent(s): ' + (parentDetails.join(', ') || 'None') + '. Duplicate spreadsheet creation is blocked.'
    );
  }

  return {
    ss: ss,
    dbFolder: dbFolder,
    ssFile: ssFile,
    folderVerified: true,
  };
}

function setupEnvironment() {
  const props = PropertiesService.getScriptProperties();
  const configuredDbFolderId = getConfiguredDatabaseFolderId_();
  const configuredSpreadsheetId = getConfiguredSpreadsheetId_();

  let dbFolder;
  let rootFolder;
  let ss;
  let folderVerified = false;

  if (configuredDbFolderId && configuredSpreadsheetId) {
    const binding = verifyDatabaseBinding_(configuredSpreadsheetId, configuredDbFolderId);
    ss = binding.ss;
    dbFolder = binding.dbFolder;
    folderVerified = binding.folderVerified;
    rootFolder = resolveRootFolderFromDbFolder_(dbFolder);
  } else if (configuredDbFolderId) {
    dbFolder = DriveApp.getFolderById(configuredDbFolderId);
    rootFolder = resolveRootFolderFromDbFolder_(dbFolder);
    ss = getOrCreateSpreadsheet_(dbFolder, STOCK_CONFIG.SPREADSHEET_NAME);
    folderVerified = true;
  } else {
    rootFolder = getOrCreateRootFolder_();
    dbFolder = getOrCreateDatabaseFolder_(rootFolder);
    ss = getOrCreateSpreadsheet_(dbFolder, STOCK_CONFIG.SPREADSHEET_NAME);
    folderVerified = true;
  }

  const docsFolder = getOrCreateFolder_(rootFolder, 'Documents');
  getOrCreateFolder_(docsFolder, 'Purchase Orders');
  getOrCreateFolder_(docsFolder, 'GRN');
  getOrCreateFolder_(docsFolder, 'Requisitions');
  getOrCreateFolder_(docsFolder, 'Materials Dispatch');
  getOrCreateFolder_(docsFolder, 'Inter-Project Transfers');

  const reportsFolder = getOrCreateFolder_(rootFolder, 'Reports');
  getOrCreateFolder_(reportsFolder, 'Daily Reports');
  getOrCreateFolder_(reportsFolder, 'Monthly Reports');
  getOrCreateFolder_(reportsFolder, 'Annual Reports');

  const backupFolder = getOrCreateFolder_(rootFolder, 'Backup');
  getOrCreateFolder_(backupFolder, 'Daily Backup');

  initializeSheets_(ss);
  seedDefaultMastersIfEmpty_(ss);

  props.setProperty('SPREADSHEET_ID', ss.getId());
  props.setProperty('DATABASE_FOLDER_ID', dbFolder.getId());
  props.setProperty('ROOT_FOLDER_ID', rootFolder.getId());

  const sheetNames = ss.getSheets().map(function (s) { return s.getName(); });

  return {
    ok: true,
    spreadsheetId: ss.getId(),
    spreadsheetName: ss.getName(),
    spreadsheetUrl: ss.getUrl(),
    databaseFolderId: dbFolder.getId(),
    databaseFolderName: dbFolder.getName(),
    databaseFolderUrl: dbFolder.getUrl(),
    rootFolderId: rootFolder.getId(),
    rootFolderName: rootFolder.getName(),
    rootFolderUrl: rootFolder.getUrl(),
    folderVerified: folderVerified,
    sheetNames: sheetNames,
  };
}

function getOrCreateRootFolder_() {
  const configuredId = getConfiguredRootFolderId_(getConfiguredDatabaseFolderId_());
  if (configuredId) {
    try {
      return DriveApp.getFolderById(configuredId);
    } catch (e) {
      // Fall back to search by name
    }
  }
  return getOrCreateFolder_(DriveApp.getRootFolder(), STOCK_CONFIG.ROOT_FOLDER_NAME);
}

function getOrCreateDatabaseFolder_(rootFolder) {
  const configuredId = getConfiguredDatabaseFolderId_();
  if (configuredId) {
    try {
      return DriveApp.getFolderById(configuredId);
    } catch (e) {
      throw new Error('Unable to access configured Database folder (' + configuredId + '): ' + e.message);
    }
  }
  return getOrCreateFolder_(rootFolder, 'Database');
}

function getOrCreateSpreadsheet_(dbFolder, name) {
  const configuredId = getConfiguredSpreadsheetId_();
  if (configuredId) {
    return verifyDatabaseBinding_(configuredId, dbFolder.getId()).ss;
  }
  const it = dbFolder.getFilesByName(name);
  if (it.hasNext()) {
    return SpreadsheetApp.openById(it.next().getId());
  }
  const ss = SpreadsheetApp.create(name);
  DriveApp.getFileById(ss.getId()).moveTo(dbFolder);
  return ss;
}

function getDbBindingCacheKey_(id, dbFolderId) {
  return 'DB_BINDING_OK_' + String(id || '').trim() + '_' + String(dbFolderId || '').trim();
}

function clearDbBindingCache_(id, dbFolderId) {
  try {
    if (id && dbFolderId) {
      CacheService.getScriptCache().remove(getDbBindingCacheKey_(id, dbFolderId));
    }
  } catch (e) {
    // Ignore cache cleanup errors
  }
}

function getSpreadsheet_() {
  const id = getConfiguredSpreadsheetId_();
  const dbFolderId = getConfiguredDatabaseFolderId_();
  if (id && dbFolderId) {
    const cacheKey = getDbBindingCacheKey_(id, dbFolderId);
    try {
      if (CacheService.getScriptCache().get(cacheKey) === '1') {
        return SpreadsheetApp.openById(id);
      }
    } catch (e) {
      // Fall through to full verification
    }
    const verified = verifyDatabaseBinding_(id, dbFolderId).ss;
    try {
      CacheService.getScriptCache().put(cacheKey, '1', 900); // 15 min
    } catch (e) {
      // Ignore cache write errors
    }
    return verified;
  }
  if (id) {
    try {
      return SpreadsheetApp.openById(id);
    } catch (err) {
      throw new Error('Unable to open Stock Register spreadsheet (' + id + '): ' + err.message);
    }
  }
  const setup = setupEnvironment();
  return SpreadsheetApp.openById(setup.spreadsheetId);
}

function getRootFolder_() {
  const dbFolderId = getConfiguredDatabaseFolderId_();
  const rootId = getConfiguredRootFolderId_(dbFolderId);
  if (rootId) {
    try {
      return DriveApp.getFolderById(rootId);
    } catch (e) {
      // Fall through to DB parent resolution
    }
  }
  if (dbFolderId) {
    const dbFolder = DriveApp.getFolderById(dbFolderId);
    return resolveRootFolderFromDbFolder_(dbFolder);
  }
  const setup = setupEnvironment();
  return DriveApp.getFolderById(setup.rootFolderId);
}

function ensureMissingSheetHeaders_(sh, expectedHeaders) {
  if (!sh || !expectedHeaders || !expectedHeaders.length || sh.getLastRow() === 0) return;
  const actualHeaders = getSheetHeaders_(sh, []);
  const actualNorm = actualHeaders.map(normalizeHeader_);
  const missing = expectedHeaders.filter(function (col) {
    return actualNorm.indexOf(normalizeHeader_(col)) === -1;
  });
  if (missing.length === 0) return;
  const startCol = Math.max(actualHeaders.length, sh.getLastColumn()) + 1;
  sh.getRange(1, startCol, 1, missing.length).setValues([missing]).setFontWeight('bold');
}

function protectUserPermissionsSheet_(ss) {
  try {
    const sh = ss.getSheetByName(STOCK_CONFIG.SHEETS.USER_PERMISSIONS);
    if (!sh || typeof sh.protect !== 'function') return;
    const protections = typeof sh.getProtections === 'function'
      ? sh.getProtections(SpreadsheetApp.ProtectionType.SHEET)
      : [];
    if (protections && protections.length > 0) return;
    const protection = sh.protect().setDescription('Protected User Permissions — Administrators only');
    const me = Session.getEffectiveUser();
    if (me && typeof protection.addEditor === 'function') {
      protection.addEditor(me);
    }
    if (typeof protection.removeEditors === 'function' && typeof protection.getEditors === 'function') {
      const editors = protection.getEditors() || [];
      editors.forEach(function (ed) {
        if (!me || (ed.getEmail && ed.getEmail() !== me.getEmail())) {
          protection.removeEditor(ed);
        }
      });
    }
    if (typeof protection.canDomainEdit === 'function' && protection.canDomainEdit()) {
      protection.setDomainEdit(false);
    }
  } catch (err) {
    // Non-fatal in restricted or mocked environments
  }
}

const GRANULAR_PERMISSION_FIELDS_ = [
  { key: 'dashboard.view', header: 'Dashboard View' },
  { key: 'items.view', header: 'Item Master View' },
  { key: 'items.add', header: 'Item Master Add' },
  { key: 'items.edit', header: 'Item Master Edit' },
  { key: 'items.delete', header: 'Item Master Delete' },
  { key: 'variants.view', header: 'Variant Master View' },
  { key: 'variants.add', header: 'Variant Master Add' },
  { key: 'variants.edit', header: 'Variant Master Edit' },
  { key: 'variants.delete', header: 'Variant Master Delete' },
  { key: 'categories.view', header: 'Category Master View' },
  { key: 'categories.add', header: 'Category Master Add' },
  { key: 'categories.edit', header: 'Category Master Edit' },
  { key: 'categories.delete', header: 'Category Master Delete' },
  { key: 'projects.view', header: 'Project Master View' },
  { key: 'projects.add', header: 'Project Master Add' },
  { key: 'projects.edit', header: 'Project Master Edit' },
  { key: 'projects.delete', header: 'Project Master Delete' },
  { key: 'locations.view', header: 'Location Master View' },
  { key: 'locations.add', header: 'Location Master Add' },
  { key: 'locations.edit', header: 'Location Master Edit' },
  { key: 'locations.delete', header: 'Location Master Delete' },
  { key: 'units.view', header: 'Unit Master View' },
  { key: 'units.add', header: 'Unit Master Add' },
  { key: 'units.edit', header: 'Unit Master Edit' },
  { key: 'units.delete', header: 'Unit Master Delete' },
  { key: 'employees.view', header: 'Employee Master View' },
  { key: 'employees.add', header: 'Employee Master Add' },
  { key: 'employees.edit', header: 'Employee Master Edit' },
  { key: 'employees.delete', header: 'Employee Master Delete' },
  { key: 'opening.view', header: 'Opening Stock View' },
  { key: 'opening.add', header: 'Opening Stock Add' },
  { key: 'opening.edit', header: 'Opening Stock Edit' },
  { key: 'opening.delete', header: 'Opening Stock Delete' },
  { key: 'inwards.view', header: 'Inward Stock View' },
  { key: 'inwards.add', header: 'Inward Stock Add' },
  { key: 'inwards.edit', header: 'Inward Stock Edit' },
  { key: 'inwards.delete', header: 'Inward Stock Delete' },
  { key: 'outwards.view', header: 'Outward Stock View' },
  { key: 'outwards.add', header: 'Outward Stock Add' },
  { key: 'outwards.edit', header: 'Outward Stock Edit' },
  { key: 'outwards.delete', header: 'Outward Stock Delete' },
  { key: 'transfers.view', header: 'Inter-Project Transfer View' },
  { key: 'transfers.add', header: 'Inter-Project Transfer Add' },
  { key: 'transfers.edit', header: 'Inter-Project Transfer Edit' },
  { key: 'transfers.delete', header: 'Inter-Project Transfer Delete' },
  { key: 'documents.view', header: 'Document Register View' },
  { key: 'documents.add', header: 'Document Register Add' },
  { key: 'documents.edit', header: 'Document Register Edit' },
  { key: 'documents.delete', header: 'Document Register Delete' },
  { key: 'stockSummary.view', header: 'Stock Summary View' },
  { key: 'stockRegister.view', header: 'Stock Register View' },
  { key: 'reports.view', header: 'Reports View' },
  { key: 'reports.export', header: 'Reports Export' },
  { key: 'transactionHistory.view', header: 'Transaction History View' },
  { key: 'lowStockReport.view', header: 'Low Stock Report View' },
  { key: 'zeroStockReport.view', header: 'Zero Stock Report View' },
  { key: 'projectWiseReport.view', header: 'Project-wise Stock Report View' },
  { key: 'itemWiseReport.view', header: 'Item-wise Stock Report View' },
  { key: 'locationWiseReport.view', header: 'Location-wise Stock Report View' },
  { key: 'userPermissions.manage', header: 'User Permissions Manage' },
  { key: 'audit.view', header: 'Audit Trail View' },
  { key: 'settings.manage', header: 'Settings Manage' },
  { key: 'backups.manage', header: 'Backup & Restore' },
];

const USER_PERMISSION_HEADER_ALIASES_ = {
  'user email': ['user email', 'email id', 'email'],
  'user name': ['user name', 'employee name'],
  'location id': ['location id', 'location'],
  'user status': ['user status', 'status', 'active status'],
  'created by': ['created by', 'added by'],
  'created date': ['created date', 'added date'],
};

function parseSheetBoolean_(value) {
  if (typeof value === 'boolean') return value;
  const s = String(value === undefined || value === null ? '' : value).trim().toLowerCase();
  return s === 'true' || s === 'yes' || s === '1';
}

function createEmptyModulePermissions_() {
  const out = {};
  GRANULAR_PERMISSION_FIELDS_.forEach(function (f) {
    out[f.key] = false;
  });
  return out;
}

function createFullModulePermissions_() {
  const out = {};
  GRANULAR_PERMISSION_FIELDS_.forEach(function (f) {
    out[f.key] = true;
  });
  return out;
}

function normalizeModulePermissions_(input) {
  const out = createEmptyModulePermissions_();
  if (!input || typeof input !== 'object') return out;
  GRANULAR_PERMISSION_FIELDS_.forEach(function (f) {
    if (Object.prototype.hasOwnProperty.call(input, f.key)) {
      out[f.key] = parseSheetBoolean_(input[f.key]);
    }
  });
  return out;
}

function modulePermissionsToSheetFields_(perms) {
  const norm = normalizeModulePermissions_(perms);
  const out = {};
  GRANULAR_PERMISSION_FIELDS_.forEach(function (f) {
    out[f.header] = norm[f.key] ? 'TRUE' : 'FALSE';
  });
  return out;
}

function resolveLocationNameById_(locationId, locationsDir) {
  const clean = String(locationId || '').trim();
  if (!clean) return '';
  if (isAllLocationsToken_(clean)) return STOCK_CONFIG.ALL_LOCATIONS;
  const dir = Array.isArray(locationsDir) ? locationsDir : [];
  const names = [];
  parseAssignedLocationTokens_(clean).forEach(function (tok) {
    const match = dir.find(function (l) {
      return String(l.locationId || '').trim().toLowerCase() === tok.toLowerCase();
    });
    names.push(match && match.locationName ? match.locationName : tok);
  });
  return names.join(', ');
}

function migrateUserPermissionsSheet_(ss, actor) {
  let permSh = ss.getSheetByName(STOCK_CONFIG.SHEETS.USER_PERMISSIONS);
  const expectedHeaders = SHEET_HEADERS['User Permissions'];
  const now = new Date().toISOString();
  const booleanHeaderSet = {};
  GRANULAR_PERMISSION_FIELDS_.forEach(function (f) {
    booleanHeaderSet[normalizeHeader_(f.header)] = true;
  });

  if (!permSh) {
    permSh = ss.insertSheet(STOCK_CONFIG.SHEETS.USER_PERMISSIONS);
  }
  if (permSh.getLastRow() === 0) {
    permSh.appendRow(expectedHeaders);
    permSh.setFrozenRows(1);
    permSh.getRange(1, 1, 1, expectedHeaders.length).setFontWeight('bold');
    const createdLog = {
      migratedAt: now,
      sheetName: STOCK_CONFIG.SHEETS.USER_PERMISSIONS,
      addedColumns: expectedHeaders.slice(),
      initializedCells: 0,
      existingRowsPreserved: 0,
      idempotentNoOp: false,
    };
    return createdLog;
  }

  const lastCol = Math.max(permSh.getLastColumn(), 1);
  const lastRow = permSh.getLastRow();
  const existingHeadersRaw = permSh.getRange(1, 1, 1, lastCol).getValues()[0];
  const existingNormSet = {};
  existingHeadersRaw.forEach(function (h) {
    const n = normalizeHeader_(h);
    if (n) existingNormSet[n] = true;
  });

  const missingHeaders = expectedHeaders.filter(function (col) {
    const norm = normalizeHeader_(col);
    if (existingNormSet[norm]) return false;
    const aliases = USER_PERMISSION_HEADER_ALIASES_[norm];
    if (aliases && aliases.some(function (a) { return existingNormSet[a]; })) {
      return false;
    }
    return true;
  });

  let initializedCells = 0;
  if (missingHeaders.length > 0) {
    const startCol = lastCol + 1;
    permSh.getRange(1, startCol, 1, missingHeaders.length).setValues([missingHeaders]).setFontWeight('bold');
    if (lastRow > 1) {
      const dataRowCount = lastRow - 1;
      const defaultRow = missingHeaders.map(function (h) {
        return booleanHeaderSet[normalizeHeader_(h)] ? 'FALSE' : '';
      });
      const defaultMatrix = [];
      for (let r = 0; r < dataRowCount; r++) {
        defaultMatrix.push(defaultRow.slice());
      }
      permSh.getRange(2, startCol, dataRowCount, missingHeaders.length).setValues(defaultMatrix);
      initializedCells = dataRowCount * missingHeaders.filter(function (h) {
        return booleanHeaderSet[normalizeHeader_(h)];
      }).length;
    }
    resetRequestSheetCache_();
  }

  // Ensure any blank cells inside existing boolean permission columns default strictly to FALSE
  if (lastRow > 1) {
    const finalColCount = Math.max(permSh.getLastColumn(), 1);
    const finalHeaders = permSh.getRange(1, 1, 1, finalColCount).getValues()[0];
    const dataRange = permSh.getRange(2, 1, lastRow - 1, finalColCount);
    const dataValues = dataRange.getValues();
    let filledExistingBlanks = 0;
    for (let c = 0; c < finalHeaders.length; c++) {
      if (!booleanHeaderSet[normalizeHeader_(finalHeaders[c])]) continue;
      for (let r = 0; r < dataValues.length; r++) {
        if (dataValues[r][c] === '' || dataValues[r][c] === null || dataValues[r][c] === undefined) {
          dataValues[r][c] = 'FALSE';
          filledExistingBlanks++;
        }
      }
    }
    if (filledExistingBlanks > 0) {
      dataRange.setValues(dataValues);
      initializedCells += filledExistingBlanks;
    }
  }

  const log = {
    migratedAt: now,
    sheetName: STOCK_CONFIG.SHEETS.USER_PERMISSIONS,
    addedColumns: missingHeaders,
    initializedCells: initializedCells,
    existingRowsPreserved: Math.max(lastRow - 1, 0),
    idempotentNoOp: missingHeaders.length === 0 && initializedCells === 0,
  };

  if (!log.idempotentNoOp) {
    appendAudit_(
      ss,
      actor || { userId: 'SYSTEM', userName: 'Schema Migration' },
      'USER_PERMISSIONS_MIGRATION',
      'UserPermissions',
      STOCK_CONFIG.SHEETS.USER_PERMISSIONS,
      'Added ' + missingHeaders.length + ' missing column(s) [' + missingHeaders.join(', ') + ']; initialized ' + initializedCells + ' boolean cell(s) to FALSE; preserved ' + log.existingRowsPreserved + ' existing row(s).'
    );
  }
  return log;
}

function ensureUserPermissionsSheet_(ss) {
  let permSh = ss.getSheetByName(STOCK_CONFIG.SHEETS.USER_PERMISSIONS);
  if (!permSh) {
    permSh = ss.insertSheet(STOCK_CONFIG.SHEETS.USER_PERMISSIONS);
  }
  const headers = SHEET_HEADERS['User Permissions'];
  if (permSh.getLastRow() === 0) {
    permSh.appendRow(headers);
    permSh.setFrozenRows(1);
    permSh.getRange(1, 1, 1, headers.length).setFontWeight('bold');
  } else {
    migrateUserPermissionsSheet_(ss);
  }

  // Non-destructively migrate valid @magicbusindia.org rows from legacy User Access if empty
  // SECURITY: Do NOT auto-grant boolean module permissions during migration — all default to FALSE.
  if (permSh.getLastRow() <= 1) {
    const legacySh = ss.getSheetByName(STOCK_CONFIG.SHEETS.USERS);
    if (legacySh && legacySh.getLastRow() > 1) {
      const legacyObjs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.USERS, SHEET_HEADERS['User Access']);
      const now = new Date().toISOString();
      const seenEmails = {};
      legacyObjs.forEach(function (o) {
        const emailLower = String(pickField_(o, ['Email', 'Email ID']) || '').trim().toLowerCase();
        if (!isAllowedStockEmail_(emailLower) || seenEmails[emailLower]) return;
        seenEmails[emailLower] = true;
        const rawRole = String(pickField_(o, ['Role']) || 'Viewer');
        const role = normalizeRole_(rawRole);
        const perm = role === 'Viewer' ? 'Read Only' : 'Full Access';
        const loc = '';
        appendRowByHeaders_(
          permSh,
          headers,
          Object.assign(
            {
              'User ID': String(pickField_(o, ['User ID']) || ''),
              'User Email': emailLower,
              'User Name': String(pickField_(o, ['User Name', 'Employee Name']) || ''),
              'Role': role,
              'Location ID': loc,
              'Location Name': '',
              'User Status': String(pickField_(o, ['Active Status', 'Status']) || 'Active'),
              'Permission': perm,
              'Remarks': String(pickField_(o, ['Department']) || ''),
              'Created By': 'Migration from User Access',
              'Created Date': now,
              'Modified By': 'Migration from User Access',
              'Modified Date': now,
            },
            modulePermissionsToSheetFields_(createEmptyModulePermissions_())
          )
        );
      });
    }
  }
  protectUserPermissionsSheet_(ss);
  return permSh;
}

function initializeSheets_(ss) {
  Object.keys(SHEET_HEADERS).forEach(function (sheetName) {
    let sh = ss.getSheetByName(sheetName);
    if (!sh) {
      sh = ss.insertSheet(sheetName);
    }
    if (sh.getLastRow() === 0) {
      sh.appendRow(SHEET_HEADERS[sheetName]);
      sh.setFrozenRows(1);
      sh.getRange(1, 1, 1, SHEET_HEADERS[sheetName].length).setFontWeight('bold');
    } else {
      ensureMissingSheetHeaders_(sh, SHEET_HEADERS[sheetName]);
    }
  });
  ensureUserPermissionsSheet_(ss);
}

function seedDefaultMastersIfEmpty_(ss) {
  const instrSh = ss.getSheetByName(STOCK_CONFIG.SHEETS.INSTRUCTIONS);
  if (instrSh && instrSh.getLastRow() <= 1) {
    appendRowByHeaders_(instrSh, SHEET_HEADERS['Instructions'], {
      'Purpose': 'Central Stock Register database for Magic Bus Stock Management System (read-only guidance tab).',
      'Stock formula': 'Closing Stock = Opening Qty + Confirmed Inward Qty - Dispatched Outward Qty',
      'Project matching': 'Match strictly by Project ID (Project Master). Never merge stock across projects.',
      'Item matching': 'Match strictly by Item ID / Item Code (Item Master).',
      'Inward control': 'Draft GRN and Purchase Order entries never increase stock; only Posting Status = Confirmed increases stock.',
      'Outward control': 'Pending, Draft, Rejected, and Cancelled outward entries never reduce stock; only Dispatch Status = Dispatched reduces stock.',
    });
  }

  const unitSh = ss.getSheetByName(STOCK_CONFIG.SHEETS.UNIT_MASTER);
  if (unitSh && unitSh.getLastRow() <= 1) {
    const defaultUnits = [
      ['Nos', 'Numbers', 'Individual countable units', 'Active'],
      ['Pcs', 'Pieces', 'Discrete pieces', 'Active'],
      ['Set', 'Set', 'Complete bundled kit or set', 'Active'],
      ['Box', 'Box', 'Boxed cartons or packs', 'Active'],
      ['Pack', 'Pack', 'Sealed multipack', 'Active'],
      ['Kg', 'Kilogram', 'Weight in kilograms', 'Active'],
      ['Litre', 'Litre', 'Liquid volume in litres', 'Active'],
      ['Pair', 'Pair', 'Matched pair (footwear, gloves)', 'Active'],
      ['Metre', 'Metre', 'Length in metres', 'Active'],
    ];
    unitSh.getRange(2, 1, defaultUnits.length, 4).setValues(defaultUnits);
  }

  const userSh = ss.getSheetByName(STOCK_CONFIG.SHEETS.USERS);
  if (userSh && userSh.getLastRow() <= 1) {
    const now = new Date().toISOString();
    const defaultUsers = [
      ['USR-001', 'Magic Bus Admin', 'sanju.kumar@magicbusindia.org', 'Admin', 'Operations & Inventory', 'Active', now],
    ];
    userSh.getRange(2, 1, defaultUsers.length, 7).setValues(defaultUsers);
  }
  const permSh = ensureUserPermissionsSheet_(ss);
  if (permSh && permSh.getLastRow() <= 1) {
    const now = new Date().toISOString();
    appendRowByHeaders_(
      permSh,
      SHEET_HEADERS['User Permissions'],
      Object.assign(
        {
          'User ID': 'USR-001',
          'User Email': 'sanju.kumar@magicbusindia.org',
          'User Name': 'Magic Bus Admin',
          'Role': 'Admin',
          'Location ID': STOCK_CONFIG.ALL_LOCATIONS,
          'Location Name': STOCK_CONFIG.ALL_LOCATIONS,
          'User Status': 'Active',
          'Permission': 'Full Access',
          'Remarks': 'Initial Administrator account',
          'Created By': 'System',
          'Created Date': now,
          'Modified By': 'System',
          'Modified Date': now,
        },
        modulePermissionsToSheetFields_(createFullModulePermissions_())
      )
    );
  }

  const setSh = ss.getSheetByName(STOCK_CONFIG.SHEETS.SETTINGS);
  if (setSh && setSh.getLastRow() <= 1) {
    const defaults = [
      ['organizationName', 'Magic Bus India Foundation'],
      ['driveRootFolder', STOCK_CONFIG.ROOT_FOLDER_NAME],
      ['databaseFolderId', getConfiguredDatabaseFolderId_()],
      ['spreadsheetId', getConfiguredSpreadsheetId_()],
      ['appsScriptWebAppUrl', ''],
      ['useAppsScriptBackend', 'false'],
      ['autoBackupEnabled', 'true'],
      ['allowAdminNegativeOverride', 'false'],
      ['lastBackupAt', ''],
    ];
    setSh.getRange(2, 1, defaults.length, 2).setValues(defaults);
  }
}

/* ============================================================================
 * 2. STANDALONE STOCK WEB APP HTTP DISPATCHERS (ONE doGet & ONE doPost)
 * ==========================================================================*/

function doGet(e) {
  resetRequestSheetCache_();
  try {
    const params = (e && e.parameter) || {};
    const rawAction = String(params.action || '').trim();
    const actionLower = rawAction.toLowerCase();
    const appScope = String(params.app || params.system || '').toLowerCase().trim();

    if (appScope && appScope !== 'stock') {
      return jsonResponse_({
        ok: false,
        app: 'stock',
        error: 'This standalone Apps Script backend serves Magic Bus Stock Management System only.',
      });
    }

    if (!actionLower) {
      return jsonResponse_({
        ok: false,
        app: 'stock',
        version: STOCK_CONFIG.SCRIPT_VERSION,
        error: 'Action parameter is required. Unauthenticated public access is disabled.',
      });
    }

    if (actionLower === 'stockhealth' || actionLower === 'health') {
      const ssHealth = getSpreadsheet_();
      const healthUser = authenticateToken_(ssHealth, params.token, null, params.sharedSecret);
      requireAnyGranularPermission_(healthUser, ['settings.manage', 'audit.view', 'dashboard.view']);
      return jsonResponse_(stockHandleHealthCheck_());
    }

    return jsonResponse_(handleStockGet_(rawAction, params));
  } catch (err) {
    return jsonResponse_({
      ok: false,
      app: 'stock',
      error: err && err.message ? String(err.message) : 'Unexpected Apps Script error.',
    });
  } finally {
    resetRequestSheetCache_();
  }
}

function auditSheetHeaders_(ss) {
  const expectedSheets = Object.keys(SHEET_HEADERS);
  const actualSheets = ss.getSheets().map(function (s) { return s.getName(); });
  const headerAudit = {};
  let matchedSheetCount = 0;

  expectedSheets.forEach(function (name) {
    const sh = ss.getSheetByName(name);
    const expectedCols = SHEET_HEADERS[name];
    if (!sh) {
      headerAudit[name] = {
        exists: false,
        actualHeaders: [],
        missingHeaders: expectedCols.slice(),
      };
      return;
    }
    matchedSheetCount += 1;
    const actualHeaders = getSheetHeaders_(sh, []);
    const actualNorm = actualHeaders.map(normalizeHeader_);
    const missingHeaders = expectedCols.filter(function (col) {
      return actualNorm.indexOf(normalizeHeader_(col)) === -1;
    });
    headerAudit[name] = {
      exists: true,
      actualHeaders: actualHeaders,
      missingHeaders: missingHeaders,
    };
  });

  return {
    expectedSheets: expectedSheets,
    sheetNames: actualSheets,
    missingSheets: expectedSheets.filter(function (name) {
      return actualSheets.indexOf(name) === -1;
    }),
    matchedSheetCount: matchedSheetCount,
    headerAudit: headerAudit,
  };
}

function stockHandleHealthCheck_() {
  const configuredSpreadsheetId = getConfiguredSpreadsheetId_();
  const configuredDbFolderId = getConfiguredDatabaseFolderId_();
  const binding = verifyDatabaseBinding_(configuredSpreadsheetId, configuredDbFolderId);
  const ss = binding.ss;
  const dbFolder = binding.dbFolder;
  const rootFolder = resolveRootFolderFromDbFolder_(dbFolder);
  const audit = auditSheetHeaders_(ss);
  return {
    ok: true,
    app: 'stock',
    version: STOCK_CONFIG.SCRIPT_VERSION,
    timezone: STOCK_CONFIG.TIMEZONE,
    service: 'Magic Bus Stock Management Standalone GAS Backend',
    spreadsheetId: ss.getId(),
    spreadsheetName: ss.getName(),
    spreadsheetUrl: ss.getUrl(),
    databaseFolderId: dbFolder.getId(),
    databaseFolderName: dbFolder.getName(),
    rootFolderId: rootFolder.getId(),
    rootFolderName: rootFolder.getName(),
    folderVerified: binding.folderVerified,
    expectedSheets: audit.expectedSheets,
    sheetNames: audit.sheetNames,
    missingSheets: audit.missingSheets,
    matchedSheetCount: audit.matchedSheetCount,
    headerAudit: audit.headerAudit,
    timestamp: new Date().toISOString(),
  };
}

function handleStockGet_(rawAction, params) {
  const actionLower = String(rawAction || '').toLowerCase().trim();
  const ss = getSpreadsheet_();
  const user = authenticateToken_(ss, params.token, null, params.sharedSecret);

  if (actionLower === 'me') {
    return { ok: true, user: user };
  }
  if (actionLower === 'getusers') {
    requireUserManagementPermission_(user);
    return { ok: true, users: readUsers_(ss) };
  }
  if (actionLower === 'bootstrap') {
    const fullDb = buildFullDatabasePayload_(ss);
    return { ok: true, data: scopeDatabasePayloadForUser_(fullDb, user) };
  }
  if (actionLower === 'getinstructions') {
    return { ok: true, instructions: readInstructions_(ss) };
  }
  if (actionLower === 'getschema') {
    requireAnyGranularPermission_(user, ['settings.manage', 'audit.view']);
    return { ok: true, schema: auditSheetHeaders_(ss), expectedHeaders: SHEET_HEADERS };
  }
  if (actionLower === 'validatedatabase') {
    requireAnyGranularPermission_(user, ['backups.manage', 'settings.manage']);
    return validateStockDatabase();
  }
  if (actionLower === 'getlocationstock') {
    requireAnyGranularPermission_(user, ['locationWiseReport.view', 'stockSummary.view', 'reports.view', 'dashboard.view']);
    assertQueryLocationAllowed_(user, params.locationId || '', ss);
    const dbLoc = scopeDatabasePayloadForUser_(buildFullDatabasePayload_(ss), user);
    return Object.assign({ ok: true }, getLocationStockPayloadGas_(dbLoc, enforceQueryLocation_(user, params || {})));
  }
  if (actionLower === 'getvariants') {
    requireAnyGranularPermission_(user, ['variants.view', 'items.view', 'opening.view', 'opening.add', 'inwards.view', 'inwards.add', 'outwards.view', 'outwards.add', 'transfers.view', 'transfers.add']);
    const itemId = String(params.itemId || '').trim();
    const activeOnly = String(params.activeOnly || '').toLowerCase() === 'true';
    const variants = readVariants_(ss).filter(function (v) {
      if (itemId && v.itemId !== itemId) return false;
      if (activeOnly && v.activeStatus !== 'Active') return false;
      return true;
    });
    return { ok: true, variants: variants };
  }
  if (actionLower === 'getvariantstock') {
    requireAnyGranularPermission_(user, ['stockSummary.view', 'stockRegister.view', 'outwards.view', 'outwards.add', 'transfers.view', 'transfers.add', 'inwards.view', 'inwards.add']);
    const projectId = String(params.projectId || '').trim();
    const itemId = String(params.itemId || '').trim();
    const variantId = String(params.variantId || '').trim();
    if (!projectId || !itemId) {
      return { ok: false, error: 'projectId and itemId are required.' };
    }
    assertQueryLocationAllowed_(user, params.locationId || '', ss);
    const db = scopeDatabasePayloadForUser_(buildFullDatabasePayload_(ss), user);
    const bal = calculateProjectItemBalance_(projectId, itemId, db, variantId);
    return Object.assign({ ok: true, projectId: projectId, itemId: itemId, variantId: variantId }, bal);
  }
  if (actionLower === 'getinwardsstock') {
    requireGranularPermission_(user, 'inwards.view');
    const locations = readLocations_(ss);
    const projMapIn = {};
    readProjects_(ss).forEach(function (p) { projMapIn[p.projectId] = p.projectName; });
    const itemMapIn = {};
    readItems_(ss).forEach(function (it) { itemMapIn[it.itemId] = it; });
    const inwardsRows = readInwardsStock_(ss).filter(function (r) {
      return isRecordVisibleForUserLocation_(user, r.locationId, r.receivingLocation, locations) &&
        hasGranularPermission_(user, 'inwards.view', r.locationId);
    }).map(function (r) {
      const it = itemMapIn[r.itemId];
      return Object.assign({}, r, {
        projectName: projMapIn[r.projectId] || r.projectName,
        itemName: (it && it.itemName) || r.itemName,
        unit: (it && it.unit) || r.unit,
      });
    });
    const pagedIn = paginateRows_(inwardsRows, params);
    return Object.assign(
      { ok: true, sheet: STOCK_CONFIG.SHEETS.INWARDS_STOCK, inwardsStock: pagedIn.rows },
      pagedIn.pagination ? { pagination: pagedIn.pagination } : {}
    );
  }
  if (actionLower === 'getoutwardsstock') {
    requireGranularPermission_(user, 'outwards.view');
    const locations = readLocations_(ss);
    const projMapOut = {};
    readProjects_(ss).forEach(function (p) { projMapOut[p.projectId] = p.projectName; });
    const itemMapOut = {};
    readItems_(ss).forEach(function (it) { itemMapOut[it.itemId] = it; });
    const empMapOut = {};
    readEmployees_(ss).forEach(function (em) { empMapOut[em.employeeId] = em.employeeName; });
    const outwardsRows = readOutwardsStock_(ss).filter(function (r) {
      return isRecordVisibleForUserLocation_(user, r.locationId, r.locationName, locations) &&
        hasGranularPermission_(user, 'outwards.view', r.locationId);
    }).map(function (r) {
      const it = itemMapOut[r.itemId];
      return Object.assign({}, r, {
        projectName: projMapOut[r.projectId] || r.projectName,
        employeeName: empMapOut[r.employeeId] || r.employeeName,
        itemName: (it && it.itemName) || r.itemName,
        unit: (it && it.unit) || r.unit,
      });
    });
    const pagedOut = paginateRows_(outwardsRows, params);
    return Object.assign(
      { ok: true, sheet: STOCK_CONFIG.SHEETS.OUTWARDS_STOCK, outwardsStock: pagedOut.rows },
      pagedOut.pagination ? { pagination: pagedOut.pagination } : {}
    );
  }
  if (actionLower === 'getinterprojecttransfers') {
    requireGranularPermission_(user, 'transfers.view');
    const locations = readLocations_(ss);
    const trfRows = buildEnrichedTransfers_(ss).filter(function (t) {
      const srcOk = isRecordVisibleForUserLocation_(user, t.sourceLocationId, t.sourceLocationName, locations) &&
        hasGranularPermission_(user, 'transfers.view', t.sourceLocationId);
      const dstOk = isRecordVisibleForUserLocation_(user, t.destinationLocationId, t.destinationLocationName, locations) &&
        hasGranularPermission_(user, 'transfers.view', t.destinationLocationId);
      return srcOk || dstOk;
    });
    const pagedTrf = paginateRows_(trfRows, params);
    return Object.assign(
      { ok: true, sheet: STOCK_CONFIG.SHEETS.INTER_PROJECT_TRANSFERS, interProjectTransfers: pagedTrf.rows },
      pagedTrf.pagination ? { pagination: pagedTrf.pagination } : {}
    );
  }
  if (actionLower === 'getstocksummary') {
    requireAnyGranularPermission_(user, ['stockSummary.view', 'stockRegister.view', 'dashboard.view', 'reports.view']);
    assertQueryLocationAllowed_(user, params.locationId || '', ss);
    const db = scopeDatabasePayloadForUser_(buildFullDatabasePayload_(ss), user);
    return {
      ok: true,
      stockSummary: computeStockSummaryRows_(db, {
        projectId: params.projectId || '',
        categoryName: params.categoryName || '',
        itemId: params.itemId || '',
        variantId: params.variantId || '',
      }),
      sheetRows: isGlobalLocationAccess_(user) ? readStockSummary_(ss) : [],
    };
  }
  if (actionLower === 'getstockledger') {
    requireAnyGranularPermission_(user, ['stockRegister.view', 'transactionHistory.view', 'reports.view']);
    assertQueryLocationAllowed_(user, params.locationId || '', ss);
    const db = scopeDatabasePayloadForUser_(buildFullDatabasePayload_(ss), user);
    return {
      ok: true,
      ledger: computeProjectItemLedger_(db, {
        projectId: params.projectId || '',
        categoryName: params.categoryName || '',
        itemId: params.itemId || '',
        variantId: params.variantId || '',
      }),
    };
  }
  if (actionLower === 'getreports') {
    const rType = params.reportType || 'category-stock';
    if (!canUserAccessReportType_(user, rType)) {
      throw new Error(AUTH_MESSAGES_.FORBIDDEN);
    }
    const wantsExport = String(params.export || '').toLowerCase() === '1' ||
      String(params.export || '').toLowerCase() === 'true' ||
      Boolean(params.format);
    if (wantsExport) {
      requireGranularPermission_(user, 'reports.export');
    }
    assertQueryLocationAllowed_(user, params.locationId || '', ss);
    const db = scopeDatabasePayloadForUser_(buildFullDatabasePayload_(ss), user);
    return {
      ok: true,
      report: generateServerReport_(db, rType, enforceQueryLocation_(user, params)),
    };
  }
  if (actionLower === 'getdocument') {
    requireGranularPermission_(user, 'documents.view');
    return { ok: true, document: retrieveDriveDocument_(params.fileId) };
  }
  if (actionLower === 'getauditlogs') {
    requireGranularPermission_(user, 'audit.view');
    const pagedAudit = paginateRows_(readAuditLogs_(ss), params);
    return Object.assign(
      { ok: true, auditLogs: pagedAudit.rows },
      pagedAudit.pagination ? { pagination: pagedAudit.pagination } : {}
    );
  }

  return { ok: false, error: 'Unsupported Stock GET action: ' + rawAction };
}

const READ_ONLY_POST_ACTIONS_ = {
  me: true,
  health: true,
  stockhealth: true,
  bootstrap: true,
  getusers: true,
  getinstructions: true,
  getschema: true,
  validatedatabase: true,
  getstocksummary: true,
  getvariantstock: true,
  getvariants: true,
  getlocations: true,
  getlocationstock: true,
  getinwardsstock: true,
  getoutwardsstock: true,
  getinterprojecttransfers: true,
  getstockledger: true,
  getreports: true,
  getdocument: true,
  getauditlogs: true,
  logout: true,
};

function doPost(e) {
  resetRequestSheetCache_();
  let lock = null;
  let lockAcquired = false;
  try {
    const raw = (e && e.postData && e.postData.contents) || '{}';
    const payload = JSON.parse(raw);
    const action = String(payload.action || '').trim();
    const actionLower = action.toLowerCase();
    const appScope = String(payload.app || payload.system || '').toLowerCase().trim();

    if (appScope && appScope !== 'stock') {
      return jsonResponse_({
        ok: false,
        app: 'stock',
        error: 'This standalone Apps Script backend serves Magic Bus Stock Management System only.',
      });
    }

    // Acquire global script lock ONLY for mutating actions so reads/bootstrap never stall.
    if (!READ_ONLY_POST_ACTIONS_[actionLower]) {
      lock = LockService.getScriptLock();
      lock.waitLock(25000);
      lockAcquired = true;
    }

    const ss = getSpreadsheet_();

    if (actionLower === 'health' || actionLower === 'stockhealth') {
      authenticateToken_(ss, payload.token, payload.operator, payload.sharedSecret);
      return jsonResponse_(stockHandleHealthCheck_());
    }

    // Staff auth (checks official email, Active status, Location, Role & Permission directly from "User Permissions" sheet)
    if (action === 'login') {
      return jsonResponse_(handleLogin_(ss, payload));
    }
    if (action === 'logout') {
      return jsonResponse_(handleLogout_(payload.token));
    }

    // Verified operator context (requires server sharedSecret or valid CacheService session token)
    const user = authenticateToken_(ss, payload.token, payload.operator, payload.sharedSecret);

    switch (action) {
      case 'me':
        return jsonResponse_({ ok: true, user: user });
      case 'getUsers':
        requireUserManagementPermission_(user);
        return jsonResponse_({ ok: true, users: readUsers_(ss) });
      case 'bootstrap':
        return jsonResponse_({ ok: true, data: scopeDatabasePayloadForUser_(buildFullDatabasePayload_(ss), user) });
      case 'getInstructions':
        return jsonResponse_({ ok: true, instructions: readInstructions_(ss) });
      case 'getSchema':
        requireAnyGranularPermission_(user, ['settings.manage', 'audit.view']);
        return jsonResponse_({ ok: true, schema: auditSheetHeaders_(ss), expectedHeaders: SHEET_HEADERS });
      case 'validateDatabase':
        requireAnyGranularPermission_(user, ['backups.manage', 'settings.manage']);
        return jsonResponse_(validateStockDatabase());
      case 'backupAndValidate':
        requireGranularPermission_(user, 'backups.manage');
        return jsonResponse_(backupAndValidateDatabase(user.userName));
      case 'getStockSummary': {
        requireAnyGranularPermission_(user, ['stockSummary.view', 'stockRegister.view', 'dashboard.view', 'reports.view']);
        assertQueryLocationAllowed_(user, (payload.filter && payload.filter.locationId) || payload.locationId || '', ss);
        const dbSummary = scopeDatabasePayloadForUser_(buildFullDatabasePayload_(ss), user);
        return jsonResponse_({
          ok: true,
          stockSummary: computeStockSummaryRows_(dbSummary, enforceQueryLocation_(user, payload.filter || {})),
          sheetRows: isGlobalLocationAccess_(user) ? readStockSummary_(ss) : [],
        });
      }
      case 'getVariantStock': {
        requireAnyGranularPermission_(user, ['stockSummary.view', 'stockRegister.view', 'outwards.view', 'outwards.add', 'transfers.view', 'transfers.add', 'inwards.view', 'inwards.add']);
        const filterObj = payload.filter || payload;
        const pId = String((filterObj && filterObj.projectId) || '').trim();
        const iId = String((filterObj && filterObj.itemId) || '').trim();
        const vId = String((filterObj && filterObj.variantId) || '').trim();
        const lId = String((filterObj && filterObj.locationId) || '').trim();
        if (!pId || !iId) throw new Error('projectId and itemId are required.');
        assertQueryLocationAllowed_(user, lId, ss);
        const dbVar = scopeDatabasePayloadForUser_(buildFullDatabasePayload_(ss), user);
        const projectBal = calculateProjectItemBalance_(pId, iId, dbVar, vId);
        if (lId) {
          const locBal = calculateProjectLocationItemBalanceGas_(pId, lId, iId, dbVar, vId);
          return jsonResponse_(Object.assign(
            {
              ok: true,
              projectId: pId,
              locationId: (locBal.location && locBal.location.locationId) || lId,
              locationName: (locBal.location && locBal.location.locationName) || '',
              itemId: iId,
              variantId: vId,
              overallProjectStock: projectBal.closingStock,
              projectStock: projectBal,
            },
            locBal
          ));
        }
        return jsonResponse_(Object.assign({ ok: true, projectId: pId, itemId: iId, variantId: vId }, projectBal));
      }
      case 'getLocationStock': {
        requireAnyGranularPermission_(user, ['locationWiseReport.view', 'stockSummary.view', 'reports.view', 'dashboard.view']);
        assertQueryLocationAllowed_(user, (payload.filter && payload.filter.locationId) || payload.locationId || '', ss);
        const dbLoc = scopeDatabasePayloadForUser_(buildFullDatabasePayload_(ss), user);
        return jsonResponse_(Object.assign({ ok: true }, getLocationStockPayloadGas_(dbLoc, enforceQueryLocation_(user, payload || {}))));
      }
      case 'refreshStockSummary': {
        requireAnyGranularPermission_(user, ['stockSummary.view', 'reports.view', 'settings.manage']);
        const refreshed = refreshStockSummarySheet_(ss);
        return jsonResponse_({ ok: true, stockSummary: refreshed, count: refreshed.length });
      }
      case 'getAuditLogs': {
        requireGranularPermission_(user, 'audit.view');
        const pagedAuditPost = paginateRows_(readAuditLogs_(ss), payload);
        return jsonResponse_(
          Object.assign(
            { ok: true, auditLogs: pagedAuditPost.rows },
            pagedAuditPost.pagination ? { pagination: pagedAuditPost.pagination } : {}
          )
        );
      }

      // Master Data
      case 'createItem':
        requireGranularPermission_(user, 'items.add');
        return jsonResponse_({ ok: true, data: createItem_(ss, payload.data, user) });
      case 'updateItem':
        requireGranularPermission_(user, 'items.edit');
        return jsonResponse_({ ok: true, data: updateItem_(ss, payload.itemId, payload.data, user) });

      case 'getVariants': {
        requireAnyGranularPermission_(user, ['variants.view', 'items.view', 'opening.view', 'opening.add', 'inwards.view', 'inwards.add', 'outwards.view', 'outwards.add', 'transfers.view', 'transfers.add']);
        const fVar = payload.filter || {};
        const itemIdF = String(fVar.itemId || payload.itemId || '').trim();
        const activeOnlyF = Boolean(fVar.activeOnly || payload.activeOnly);
        const variants = readVariants_(ss).filter(function (v) {
          if (itemIdF && v.itemId !== itemIdF) return false;
          if (activeOnlyF && v.activeStatus !== 'Active') return false;
          return true;
        });
        return jsonResponse_({ ok: true, variants: variants });
      }
      case 'createVariant':
        requireGranularPermission_(user, 'variants.add');
        return jsonResponse_({ ok: true, data: createVariant_(ss, payload.data, user) });
      case 'updateVariant':
        requireGranularPermission_(user, 'variants.edit');
        return jsonResponse_({ ok: true, data: updateVariant_(ss, payload.variantId, payload.data, user) });
      case 'assignHistoricalVariant':
        requireGranularPermission_(user, 'variants.edit');
        return jsonResponse_({ ok: true, data: assignHistoricalVariant_(ss, payload.data || payload, user) });

      case 'createProject':
        requireGranularPermission_(user, 'projects.add');
        return jsonResponse_({ ok: true, data: createProject_(ss, payload.data, user) });
      case 'updateProject':
        requireGranularPermission_(user, 'projects.edit');
        return jsonResponse_({ ok: true, data: updateProject_(ss, payload.projectId, payload.data, user) });
      case 'importProjects':
        requireGranularPermission_(user, 'projects.add');
        return jsonResponse_({ ok: true, data: importProjects_(ss, payload.rows || [], user) });

      case 'createCategory':
        requireGranularPermission_(user, 'categories.add');
        return jsonResponse_({ ok: true, data: createCategory_(ss, payload.data, user) });
      case 'createUnit':
        requireGranularPermission_(user, 'units.add');
        return jsonResponse_({ ok: true, data: createUnit_(ss, payload.data) });
      case 'createEmployee':
        requireGranularPermission_(user, 'employees.add');
        return jsonResponse_({ ok: true, data: createEmployee_(ss, payload.data, user) });
      case 'updateEmployee':
        requireGranularPermission_(user, 'employees.edit');
        return jsonResponse_({ ok: true, data: updateEmployee_(ss, payload.employeeId, payload.data, user) });
      case 'deleteEmployee':
        requireGranularPermission_(user, 'employees.delete');
        return jsonResponse_({ ok: true, data: deleteEmployee_(ss, payload.employeeId, user) });
      case 'getLocations': {
        const activeOnlyLoc = Boolean((payload.filter && payload.filter.activeOnly) || payload.activeOnly);
        let locs = readLocations_(ss);
        if (!locs.length) {
          locs = deriveLocationsFromRecords_(readOpeningStock_(ss), readInwardsStock_(ss), readOutwardsStock_(ss), readInterProjectTransfers_(ss));
        }
        return jsonResponse_({
          ok: true,
          locations: activeOnlyLoc ? locs.filter(function (l) { return l.activeStatus === 'Active'; }) : locs,
        });
      }
      case 'createLocation':
        requireGranularPermission_(user, 'locations.add');
        return jsonResponse_({ ok: true, data: createLocation_(ss, payload.data, user) });
      case 'updateLocation':
        requireGranularPermission_(user, 'locations.edit');
        return jsonResponse_({ ok: true, data: updateLocation_(ss, payload.locationId, payload.data, user) });

      // Opening Stock
      case 'addOpeningStock':
        assertPayloadLocationAllowed_(user, payload.data && payload.data.locationId, payload.data && payload.data.locationName, ss, 'opening.add');
        return jsonResponse_(
          executeIdempotentWrite_('addOpeningStock', user, payload, function () {
            return { ok: true, data: addOpeningStock_(ss, payload.data, user) };
          })
        );
      case 'editOpeningStock': {
        requireGranularPermission_(user, 'opening.edit');
        const existingOp = readOpeningStock_(ss).find(function (o) { return o.openingEntryId === payload.openingEntryId; });
        if (existingOp) assertPayloadLocationAllowed_(user, existingOp.locationId, existingOp.locationName, ss, 'opening.edit');
        if (payload.data && (payload.data.locationId || payload.data.locationName)) {
          assertPayloadLocationAllowed_(user, payload.data.locationId, payload.data.locationName, ss, 'opening.edit');
        }
        return jsonResponse_({
          ok: true,
          data: editOpeningStock_(ss, payload.openingEntryId, payload.data, user),
        });
      }

      // Inward Stock / GRN
      case 'getInwardsStock': {
        requireGranularPermission_(user, 'inwards.view');
        const locsIn = readLocations_(ss);
        const projMapIn = {};
        readProjects_(ss).forEach(function (p) { projMapIn[p.projectId] = p.projectName; });
        const itemMapIn = {};
        readItems_(ss).forEach(function (it) { itemMapIn[it.itemId] = it; });
        const inwardsRows = readInwardsStock_(ss).filter(function (r) {
          return isRecordVisibleForUserLocation_(user, r.locationId, r.receivingLocation, locsIn) &&
            hasGranularPermission_(user, 'inwards.view', r.locationId);
        }).map(function (r) {
          const it = itemMapIn[r.itemId];
          return Object.assign({}, r, {
            projectName: projMapIn[r.projectId] || r.projectName,
            itemName: (it && it.itemName) || r.itemName,
            unit: (it && it.unit) || r.unit,
          });
        });
        const pagedInPost = paginateRows_(inwardsRows, payload);
        return jsonResponse_(
          Object.assign(
            { ok: true, sheet: STOCK_CONFIG.SHEETS.INWARDS_STOCK, inwardsStock: pagedInPost.rows },
            pagedInPost.pagination ? { pagination: pagedInPost.pagination } : {}
          )
        );
      }
      case 'createInward':
        assertPayloadLocationAllowed_(user, payload.data && payload.data.locationId, payload.data && payload.data.receivingLocation, ss, 'inwards.add');
        return jsonResponse_(
          executeIdempotentWrite_('createInward', user, payload, function () {
            return { ok: true, data: createInward_(ss, payload.data, user) };
          })
        );
      case 'updateInwardStatus': {
        requireGranularPermission_(user, 'inwards.edit');
        const existingIn = readInwardsStock_(ss).find(function (r) { return r.inwardEntryId === payload.inwardEntryId; });
        if (existingIn) assertPayloadLocationAllowed_(user, existingIn.locationId, existingIn.receivingLocation, ss, 'inwards.edit');
        return jsonResponse_({
          ok: true,
          data: updateInwardStatus_(ss, payload.inwardEntryId, payload.data, user),
        });
      }

      // Outward Stock / Issue
      case 'getOutwardsStock': {
        requireGranularPermission_(user, 'outwards.view');
        const locsOut = readLocations_(ss);
        const projMapOut = {};
        readProjects_(ss).forEach(function (p) { projMapOut[p.projectId] = p.projectName; });
        const itemMapOut = {};
        readItems_(ss).forEach(function (it) { itemMapOut[it.itemId] = it; });
        const empMapOut = {};
        readEmployees_(ss).forEach(function (em) { empMapOut[em.employeeId] = em.employeeName; });
        const outwardsRows = readOutwardsStock_(ss).filter(function (r) {
          return isRecordVisibleForUserLocation_(user, r.locationId, r.locationName, locsOut) &&
            hasGranularPermission_(user, 'outwards.view', r.locationId);
        }).map(function (r) {
          const it = itemMapOut[r.itemId];
          return Object.assign({}, r, {
            projectName: projMapOut[r.projectId] || r.projectName,
            employeeName: empMapOut[r.employeeId] || r.employeeName,
            itemName: (it && it.itemName) || r.itemName,
            unit: (it && it.unit) || r.unit,
          });
        });
        const pagedOutPost = paginateRows_(outwardsRows, payload);
        return jsonResponse_(
          Object.assign(
            { ok: true, sheet: STOCK_CONFIG.SHEETS.OUTWARDS_STOCK, outwardsStock: pagedOutPost.rows },
            pagedOutPost.pagination ? { pagination: pagedOutPost.pagination } : {}
          )
        );
      }
      case 'createOutward':
        assertPayloadLocationAllowed_(user, payload.data && payload.data.locationId, payload.data && payload.data.locationName, ss, 'outwards.add');
        return jsonResponse_(
          executeIdempotentWrite_('createOutward', user, payload, function () {
            return { ok: true, data: createOutward_(ss, payload.data, user) };
          })
        );
      case 'outwardAction': {
        requireGranularPermission_(user, 'outwards.edit');
        const existingOutAct = readOutwardsStock_(ss).find(function (r) { return r.issueNumber === payload.issueNumber; });
        if (existingOutAct) assertPayloadLocationAllowed_(user, existingOutAct.locationId, existingOutAct.locationName, ss, 'outwards.edit');
        return jsonResponse_(
          executeIdempotentWrite_('outwardAction', user, payload, function () {
            return {
              ok: true,
              data: handleOutwardAction_(ss, payload.issueNumber, payload.data, user),
            };
          })
        );
      }
      case 'updateOutward': {
        requireGranularPermission_(user, 'outwards.edit');
        const existingOutUpd = readOutwardsStock_(ss).find(function (r) { return r.issueNumber === payload.issueNumber; });
        if (existingOutUpd) assertPayloadLocationAllowed_(user, existingOutUpd.locationId, existingOutUpd.locationName, ss, 'outwards.edit');
        if (payload.data && (payload.data.locationId || payload.data.locationName)) {
          assertPayloadLocationAllowed_(user, payload.data.locationId, payload.data.locationName, ss, 'outwards.edit');
        }
        return jsonResponse_({
          ok: true,
          data: updateOutward_(ss, payload.issueNumber, payload.data, user),
        });
      }
      case 'upsertOutwards':
        requireAnyGranularPermission_(user, ['outwards.add', 'outwards.edit']);
        (payload.entries || []).forEach(function (entry) {
          assertPayloadLocationAllowed_(user, entry && entry.locationId, entry && entry.locationName, ss, hasGranularPermission_(user, 'outwards.add', entry && entry.locationId) ? 'outwards.add' : 'outwards.edit');
        });
        return jsonResponse_({
          ok: true,
          data: upsertOutwards_(ss, payload.entries, user),
        });

      // Inter-Project Stock Transfers
      case 'getInterProjectTransfers': {
        requireGranularPermission_(user, 'transfers.view');
        const locsTrf = readLocations_(ss);
        const visibleTrf = buildEnrichedTransfers_(ss).filter(function (t) {
          const srcOk = isRecordVisibleForUserLocation_(user, t.sourceLocationId, t.sourceLocationName, locsTrf) &&
            hasGranularPermission_(user, 'transfers.view', t.sourceLocationId);
          const dstOk = isRecordVisibleForUserLocation_(user, t.destinationLocationId, t.destinationLocationName, locsTrf) &&
            hasGranularPermission_(user, 'transfers.view', t.destinationLocationId);
          return srcOk || dstOk;
        });
        const pagedTrfPost = paginateRows_(visibleTrf, payload);
        return jsonResponse_(
          Object.assign(
            { ok: true, sheet: STOCK_CONFIG.SHEETS.INTER_PROJECT_TRANSFERS, interProjectTransfers: pagedTrfPost.rows },
            pagedTrfPost.pagination ? { pagination: pagedTrfPost.pagination } : {}
          )
        );
      }
      case 'createTransfer':
        assertPayloadLocationAllowed_(user, payload.data && payload.data.sourceLocationId, '', ss, 'transfers.add');
        return jsonResponse_(
          executeIdempotentWrite_('createTransfer', user, payload, function () {
            return { ok: true, data: createTransfer_(ss, payload.data, user) };
          })
        );
      case 'transferAction': {
        requireGranularPermission_(user, 'transfers.edit');
        const existingTrfAct = readInterProjectTransfers_(ss).find(function (t) { return t.transferNumber === payload.transferNumber; });
        if (existingTrfAct && !isGlobalLocationAccess_(user)) {
          const locsTA = readLocations_(ss);
          const actName = String((payload.data && payload.data.action) || '').trim().toLowerCase();
          const srcOk = isRecordVisibleForUserLocation_(user, existingTrfAct.sourceLocationId, '', locsTA) &&
            hasGranularPermission_(user, 'transfers.edit', existingTrfAct.sourceLocationId);
          const dstOk = isRecordVisibleForUserLocation_(user, existingTrfAct.destinationLocationId, '', locsTA) &&
            hasGranularPermission_(user, 'transfers.edit', existingTrfAct.destinationLocationId);
          if (actName === 'receive' ? (!srcOk && !dstOk) : !srcOk) {
            throw new Error(AUTH_MESSAGES_.LOCATION_DENIED);
          }
        }
        return jsonResponse_(
          executeIdempotentWrite_('transferAction', user, payload, function () {
            return {
              ok: true,
              data: handleTransferAction_(ss, payload.transferNumber, payload.data, user),
            };
          })
        );
      }
      case 'updateTransfer': {
        requireGranularPermission_(user, 'transfers.edit');
        const existingTrfUpd = readInterProjectTransfers_(ss).find(function (t) { return t.transferNumber === payload.transferNumber; });
        if (existingTrfUpd && !isGlobalLocationAccess_(user)) {
          const locsTU = readLocations_(ss);
          const srcOk = isRecordVisibleForUserLocation_(user, existingTrfUpd.sourceLocationId, '', locsTU) &&
            hasGranularPermission_(user, 'transfers.edit', existingTrfUpd.sourceLocationId);
          if (!srcOk) {
            throw new Error(AUTH_MESSAGES_.LOCATION_DENIED);
          }
          if (payload.data && payload.data.sourceLocationId) {
            if (!isRecordVisibleForUserLocation_(user, payload.data.sourceLocationId, '', locsTU) ||
              !hasGranularPermission_(user, 'transfers.edit', payload.data.sourceLocationId)) {
              throw new Error(AUTH_MESSAGES_.LOCATION_DENIED);
            }
          }
        }
        return jsonResponse_({
          ok: true,
          data: updateTransfer_(ss, payload.transferNumber, payload.data, user),
        });
      }
      case 'upsertTransfers':
        requireAnyGranularPermission_(user, ['transfers.add', 'transfers.edit']);
        (payload.entries || []).forEach(function (entry) {
          assertPayloadLocationAllowed_(user, entry && entry.sourceLocationId, '', ss, hasGranularPermission_(user, 'transfers.add', entry && entry.sourceLocationId) ? 'transfers.add' : 'transfers.edit');
        });
        return jsonResponse_({
          ok: true,
          data: upsertTransfers_(ss, payload.entries, user),
        });

      // Number Generation
      case 'generateNumber':
        requireAnyGranularPermission_(user, ['inwards.add', 'inwards.edit', 'outwards.add', 'outwards.edit', 'transfers.add', 'transfers.edit']);
        return jsonResponse_({
          ok: true,
          number: generateSequentialNumber_(
            ss,
            payload.prefix === 'ISS' ? 'ISS' : (payload.prefix === 'TRF' ? 'TRF' : 'GRN'),
            payload.date || new Date()
          ),
        });

      // PDF Upload, Retrieval & Extraction
      case 'uploadDocument':
        requireGranularPermission_(user, 'documents.add');
        return jsonResponse_({ ok: true, data: uploadDriveDocument_(ss, payload, user) });
      case 'getDocument':
        requireGranularPermission_(user, 'documents.view');
        return jsonResponse_({ ok: true, data: retrieveDriveDocument_(payload.fileId) });
      case 'extractPoPdf':
        requireAnyGranularPermission_(user, ['inwards.add', 'inwards.edit']);
        return jsonResponse_({ ok: true, documents: processPdfBatch_(ss, payload.files || [], 'PO', user) });
      case 'extractDispatchPdf':
        requireAnyGranularPermission_(user, ['outwards.add', 'outwards.edit']);
        return jsonResponse_({ ok: true, documents: processPdfBatch_(ss, payload.files || [], 'DISPATCH', user) });

      // Reports & Stock Calculations
      case 'getStockLedger':
        requireAnyGranularPermission_(user, ['stockRegister.view', 'transactionHistory.view', 'reports.view']);
        assertQueryLocationAllowed_(user, (payload.filter && payload.filter.locationId) || '', ss);
        return jsonResponse_({
          ok: true,
          ledger: computeProjectItemLedger_(
            scopeDatabasePayloadForUser_(buildFullDatabasePayload_(ss), user),
            enforceQueryLocation_(user, payload.filter || {})
          ),
        });
      case 'getReports': {
        const rTypePost = payload.reportType || 'category-stock';
        if (!canUserAccessReportType_(user, rTypePost)) {
          throw new Error(AUTH_MESSAGES_.FORBIDDEN);
        }
        if (payload.export === true || String(payload.export || '') === '1' || Boolean(payload.format)) {
          requireGranularPermission_(user, 'reports.export');
        }
        assertQueryLocationAllowed_(user, (payload.filter && payload.filter.locationId) || '', ss);
        return jsonResponse_({
          ok: true,
          report: generateServerReport_(
            scopeDatabasePayloadForUser_(buildFullDatabasePayload_(ss), user),
            rTypePost,
            enforceQueryLocation_(user, payload.filter || {})
          ),
        });
      }

      // Users, Settings & Backups
      case 'createUser':
        requireUserManagementPermission_(user);
        return jsonResponse_({ ok: true, data: createUser_(ss, payload.data, user) });
      case 'updateUser':
        requireUserManagementPermission_(user);
        return jsonResponse_({ ok: true, data: updateUser_(ss, payload.userId, payload.data, user) });
      case 'deleteUser':
        requireUserManagementPermission_(user);
        return jsonResponse_({ ok: true, data: deleteUser_(ss, payload.userId, user, payload.hardDelete === true) });
      case 'migrateUserPermissions':
        requireUserManagementPermission_(user);
        return jsonResponse_({ ok: true, migration: migrateUserPermissionsSheet_(ss, user) });
      case 'updateSettings':
        requireGranularPermission_(user, 'settings.manage');
        return jsonResponse_({ ok: true, data: updateSettings_(ss, payload.data, user) });
      case 'dailyBackup':
        requireGranularPermission_(user, 'backups.manage');
        return jsonResponse_({ ok: true, data: runDailyBackup(user.userName) });
      case 'restoreBackup':
        requireGranularPermission_(user, 'backups.manage');
        return jsonResponse_({ ok: true, data: restoreBackupFromDrive_(ss, payload.filename, user) });

      default:
        return jsonResponse_({ ok: false, error: 'Unsupported POST action: ' + action });
    }
  } catch (err) {
    return jsonResponse_({ ok: false, error: err && err.message ? String(err.message) : 'Unexpected POST error.' });
  } finally {
    resetRequestSheetCache_();
    if (lockAcquired && lock) {
      lock.releaseLock();
    }
  }
}

/* ============================================================================
 * 3. AUTHENTICATION & SERVER-SIDE RBAC
 * ==========================================================================*/

function constantTimeEqual_(a, b) {
  const strA = String(a || '');
  const strB = String(b || '');
  if (!strA || !strB || strA.length !== strB.length) return false;
  let diff = 0;
  for (let i = 0; i < strA.length; i++) {
    diff |= strA.charCodeAt(i) ^ strB.charCodeAt(i);
  }
  return diff === 0;
}

function getConfiguredGasSharedSecret_() {
  return String(
    PropertiesService.getScriptProperties().getProperty('STOCK_GAS_SHARED_SECRET') || ''
  ).trim();
}

function isDirectBrowserLoginAllowed_() {
  const props = PropertiesService.getScriptProperties();
  const flag = String(props.getProperty('ALLOW_DIRECT_BROWSER_LOGIN') || '').trim().toLowerCase();
  if (flag === 'false') return false;
  if (flag === 'true') return true;
  return !getConfiguredGasSharedSecret_();
}

function validateUserForLogin_(ss, emailLower) {
  if (!emailLower) {
    return { ok: false, code: 'EMAIL_REQUIRED', error: AUTH_MESSAGES_.INVALID_DOMAIN };
  }
  if (!isAllowedStockEmail_(emailLower)) {
    appendAudit_(
      ss,
      { userId: 'UNKNOWN', userName: emailLower },
      'LOGIN_DENIED_DOMAIN',
      'Security',
      emailLower,
      'Blocked sign-in attempt from unauthorized email domain'
    );
    return {
      ok: false,
      code: 'DOMAIN_NOT_ALLOWED',
      error: AUTH_MESSAGES_.INVALID_DOMAIN,
    };
  }

  const users = readUsers_(ss);
  const aggregated = aggregateActiveUserLocations_(users, emailLower);

  // SECURITY: Never auto-create an Administrator (or any) account for an unregistered email.
  if (!aggregated.activeRows.length && !aggregated.inactiveRows.length) {
    appendAudit_(
      ss,
      { userId: 'UNKNOWN', userName: emailLower },
      'LOGIN_DENIED_UNREGISTERED',
      'Security',
      emailLower,
      'Blocked sign-in attempt: email is not registered in User Permissions'
    );
    return {
      ok: false,
      code: 'USER_NOT_REGISTERED',
      error: AUTH_MESSAGES_.NOT_AUTHORIZED,
    };
  }

  if (!aggregated.activeRows.length) {
    const inactiveUser = aggregated.inactiveRows[0];
    appendAudit_(
      ss,
      { userId: inactiveUser.userId, userName: inactiveUser.userName },
      'LOGIN_DENIED_INACTIVE',
      'UserAccount',
      inactiveUser.userId,
      'Blocked sign-in attempt by Inactive user'
    );
    return {
      ok: false,
      code: 'ACCOUNT_INACTIVE',
      error: AUTH_MESSAGES_.INACTIVE,
    };
  }

  const matched = aggregated.activeRows[0];
  const safeRole = normalizeRole_(matched.role);
  const safePerm = normalizePermission_(matched.permission, safeRole);
  const locsDir = readLocations_(ss);
  const scope = resolveUserLocationScope_(
    { role: safeRole, permission: safePerm, location: aggregated.combinedLocation },
    locsDir
  );

  if (!scope.hasValidLocation) {
    appendAudit_(
      ss,
      { userId: matched.userId, userName: matched.userName },
      'LOGIN_DENIED_NO_LOCATION',
      'UserAccount',
      matched.userId,
      aggregated.combinedLocation
        ? 'Blocked sign-in attempt: assigned Location ID(s) invalid or inactive in Location Master (' + aggregated.combinedLocation + ')'
        : 'Blocked sign-in attempt: active user has no assigned Location ID'
    );
    return {
      ok: false,
      code: 'LOCATION_REQUIRED',
      error: AUTH_MESSAGES_.LOCATION_REQUIRED,
    };
  }

  const assignedLoc = scope.isAllLocations ? STOCK_CONFIG.ALL_LOCATIONS : scope.locationIds.join(', ');
  const merged = mergeActiveUserPermissions_(users, emailLower);

  return {
    ok: true,
    matched: matched,
    safeRole: safeRole,
    safePerm: safePerm,
    assignedLoc: assignedLoc,
    locationName: resolveLocationNameById_(assignedLoc, locsDir),
    modulePermissions: merged.modulePermissions,
    locationPermissions: merged.locationPermissions,
  };
}

function hasValidGasSharedSecret_(providedSecret) {
  const expected = getConfiguredGasSharedSecret_();
  if (!expected) return false;
  return constantTimeEqual_(providedSecret, expected);
}

function isAllowedStockEmail_(email) {
  const clean = String(email || '').trim().toLowerCase();
  return /^[a-z0-9._%+-]+@magicbusindia\.org$/i.test(clean);
}

const AUTH_MESSAGES_ = {
  INVALID_DOMAIN: 'Please use your official @magicbusindia.org email ID.',
  NOT_AUTHORIZED: 'Your email ID is not authorized to access the Magic Bus Stock Management System. Please contact the Administrator.',
  INACTIVE: 'Your account is currently inactive. Please contact the Administrator.',
  LOCATION_REQUIRED: 'A valid assigned Location is required for every active user.',
  LOCATION_DENIED: 'Access denied. Your account is restricted to its assigned Location.',
  FORBIDDEN: 'Access denied. Your role or permission level does not allow this action.',
};

const VALID_MODULE_KEYS_ = [
  'dashboard', 'masters', 'opening', 'inwards', 'outwards', 'transfers',
  'reports', 'documents', 'users', 'settings', 'audit', 'backups',
];

function normalizeRole_(role) {
  const clean = String(role || '').trim().toLowerCase();
  if (clean === 'admin' || clean === 'administrator') return 'Admin';
  if (clean === 'store manager' || clean === 'stock manager' || clean === 'approver') return 'Store Manager';
  if (clean === 'store officer') return 'Store Officer';
  return 'Viewer';
}

function normalizePermission_(permission, role) {
  const clean = String(permission || '').trim().toLowerCase();
  if (clean === 'full access') return 'Full Access';
  if (clean === 'read only') return 'Read Only';
  if (clean === 'custom') return 'Custom';
  return normalizeRole_(role) === 'Viewer' ? 'Read Only' : 'Full Access';
}

function parseRemarksAndModules_(rawRemarks) {
  const text = String(rawRemarks || '');
  const m = text.match(/\s*\[MODULES:([^\]]*)\]\s*/i);
  if (!m) return { remarks: text.trim(), customModules: [] };
  const mods = [];
  m[1].split(',').forEach(function (part) {
    const clean = part.trim().toLowerCase();
    if (VALID_MODULE_KEYS_.indexOf(clean) !== -1 && mods.indexOf(clean) === -1) {
      mods.push(clean);
    }
  });
  return {
    remarks: text.replace(/\s*\[MODULES:([^\]]*)\]\s*/gi, ' ').replace(/\s+/g, ' ').trim(),
    customModules: mods,
  };
}

function encodeRemarksWithModules_(remarks, permission, customModules) {
  const cleanRemarks = String(remarks || '').replace(/\s*\[MODULES:([^\]]*)\]\s*/gi, ' ').trim();
  if (permission !== 'Custom') return cleanRemarks;
  const mods = [];
  (customModules || []).forEach(function (k) {
    const clean = String(k || '').trim().toLowerCase();
    if (VALID_MODULE_KEYS_.indexOf(clean) !== -1 && mods.indexOf(clean) === -1) {
      mods.push(clean);
    }
  });
  if (!mods.length) return cleanRemarks;
  const tag = '[MODULES:' + mods.join(',') + ']';
  return cleanRemarks ? cleanRemarks + ' ' + tag : tag;
}

function isAllLocationsToken_(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  return clean === STOCK_CONFIG.ALL_LOCATIONS.toLowerCase() || clean === 'all';
}

function parseAssignedLocationTokens_(rawLocation) {
  const raw = String(rawLocation || '').trim();
  if (!raw) return [];
  const seen = {};
  const out = [];
  raw.split(/[,;|\r\n]+/).forEach(function (part) {
    const clean = part.trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (!seen[key]) {
      seen[key] = true;
      out.push(clean);
    }
  });
  return out;
}

function aggregateActiveUserLocations_(users, email) {
  const target = String(email || '').trim().toLowerCase();
  const activeRows = [];
  const inactiveRows = [];
  (users || []).forEach(function (u) {
    if (String(u.email || '').trim().toLowerCase() !== target) return;
    if (String(u.activeStatus || 'Active').trim().toLowerCase() === 'inactive') {
      inactiveRows.push(u);
    } else {
      activeRows.push(u);
    }
  });
  const tokens = [];
  const seen = {};
  let hasExplicitAll = false;
  activeRows.forEach(function (row) {
    parseAssignedLocationTokens_(row.location).forEach(function (tok) {
      if (isAllLocationsToken_(tok)) {
        hasExplicitAll = true;
      } else {
        const k = tok.toLowerCase();
        if (!seen[k]) {
          seen[k] = true;
          tokens.push(tok);
        }
      }
    });
  });
  return {
    activeRows: activeRows,
    inactiveRows: inactiveRows,
    hasExplicitAll: hasExplicitAll,
    combinedLocation: hasExplicitAll ? STOCK_CONFIG.ALL_LOCATIONS : tokens.join(', '),
  };
}

function isGlobalLocationAccess_(user) {
  if (!user) return false;
  const role = normalizeRole_(user.role);
  const perm = normalizePermission_(user.permission, user.role);
  const loc = String(user.location || '').trim();
  if (!loc) return false;
  return role === 'Admin' && perm === 'Full Access' && isAllLocationsToken_(loc);
}

function resolveUserLocationScope_(user, locationsDir) {
  if (!user) {
    return { isAllLocations: false, locationIds: [], hasValidLocation: false, invalidTokens: [] };
  }
  if (isGlobalLocationAccess_(user)) {
    return { isAllLocations: true, locationIds: [], hasValidLocation: true, invalidTokens: [] };
  }
  const tokens = parseAssignedLocationTokens_(user.location);
  if (!tokens.length) {
    return { isAllLocations: false, locationIds: [], hasValidLocation: false, invalidTokens: [] };
  }
  const dir = Array.isArray(locationsDir) ? locationsDir : [];
  const activeById = {};
  if (dir.length > 0) {
    dir.forEach(function (loc) {
      const lid = String(loc.locationId || '').trim();
      const status = String(loc.activeStatus || 'Active').trim().toLowerCase();
      if (lid && status !== 'inactive') {
        activeById[lid.toLowerCase()] = lid;
      }
    });
  }
  const locationIds = [];
  const seen = {};
  const invalidTokens = [];
  tokens.forEach(function (tok) {
    const key = tok.toLowerCase();
    if (isAllLocationsToken_(tok)) {
      invalidTokens.push(tok);
      return;
    }
    if (dir.length > 0) {
      const canonical = activeById[key];
      if (canonical) {
        const ck = canonical.toLowerCase();
        if (!seen[ck]) {
          seen[ck] = true;
          locationIds.push(canonical);
        }
      } else {
        invalidTokens.push(tok);
      }
    } else if (!seen[key]) {
      seen[key] = true;
      locationIds.push(tok);
    }
  });
  return {
    isAllLocations: false,
    locationIds: locationIds,
    hasValidLocation: locationIds.length > 0,
    invalidTokens: invalidTokens,
  };
}

function getAllowedModulesForUser_(user) {
  const role = normalizeRole_(user && user.role);
  const perm = normalizePermission_(user && user.permission, role);
  if (perm === 'Custom' && Array.isArray(user.customModules)) {
    return user.customModules.filter(function (m) {
      return VALID_MODULE_KEYS_.indexOf(m) !== -1;
    });
  }
  if (role === 'Admin') {
    if (perm === 'Read Only') {
      return ['dashboard', 'masters', 'opening', 'inwards', 'outwards', 'transfers', 'reports', 'documents', 'audit'];
    }
    return VALID_MODULE_KEYS_.slice();
  }
  if (role === 'Store Manager') {
    return ['dashboard', 'masters', 'opening', 'inwards', 'outwards', 'transfers', 'reports', 'documents', 'audit'];
  }
  if (role === 'Store Officer') {
    return ['dashboard', 'opening', 'inwards', 'outwards', 'transfers', 'reports', 'documents'];
  }
  return ['dashboard', 'reports', 'documents'];
}

function isReadOnlyUser_(user) {
  if (!user) return true;
  if (normalizeRole_(user.role) === 'Viewer') return true;
  return normalizePermission_(user.permission, user.role) === 'Read Only';
}

function mergeActiveUserPermissions_(users, email) {
  const agg = aggregateActiveUserLocations_(users, email);
  const combined = createEmptyModulePermissions_();
  const locationPermissions = {};
  agg.activeRows.forEach(function (row) {
    const rowPerms = normalizeModulePermissions_(row.modulePermissions);
    GRANULAR_PERMISSION_FIELDS_.forEach(function (f) {
      if (rowPerms[f.key] === true) combined[f.key] = true;
    });
    parseAssignedLocationTokens_(row.location).forEach(function (tok) {
      const locKey = isAllLocationsToken_(tok) ? '*' : tok.toLowerCase();
      if (!locationPermissions[locKey]) {
        locationPermissions[locKey] = createEmptyModulePermissions_();
      }
      GRANULAR_PERMISSION_FIELDS_.forEach(function (f) {
        if (rowPerms[f.key] === true) locationPermissions[locKey][f.key] = true;
      });
    });
  });
  return {
    activeRows: agg.activeRows,
    inactiveRows: agg.inactiveRows,
    combinedLocation: agg.combinedLocation,
    hasExplicitAll: agg.hasExplicitAll,
    modulePermissions: combined,
    locationPermissions: locationPermissions,
  };
}

function hasGranularPermission_(user, permKey, targetLocationId) {
  if (!user || !user.modulePermissions || typeof user.modulePermissions !== 'object') {
    return false;
  }
  if (user.modulePermissions[permKey] !== true) {
    return false;
  }
  const cleanLoc = String(targetLocationId || '').trim().toLowerCase();
  if (!cleanLoc) return true;
  const locMap = user.locationPermissions;
  if (!locMap || typeof locMap !== 'object' || Object.keys(locMap).length === 0) {
    return isGlobalLocationAccess_(user);
  }
  if (locMap['*'] && locMap['*'][permKey] === true && isGlobalLocationAccess_(user)) {
    return true;
  }
  return Boolean(locMap[cleanLoc] && locMap[cleanLoc][permKey] === true);
}

function hasAnyGranularPermission_(user, permKeys, targetLocationId) {
  return (permKeys || []).some(function (k) {
    return hasGranularPermission_(user, k, targetLocationId);
  });
}

function requireGranularPermission_(user, permKey, targetLocationId) {
  if (!user) {
    throw new Error('Authentication required. Direct public access to Magic Bus Stock Management System is disabled.');
  }
  if (!hasGranularPermission_(user, permKey, targetLocationId)) {
    throw new Error(AUTH_MESSAGES_.FORBIDDEN);
  }
}

function requireAnyGranularPermission_(user, permKeys, targetLocationId) {
  if (!user) {
    throw new Error('Authentication required. Direct public access to Magic Bus Stock Management System is disabled.');
  }
  if (!hasAnyGranularPermission_(user, permKeys, targetLocationId)) {
    throw new Error(AUTH_MESSAGES_.FORBIDDEN);
  }
}

function canUserAccessReportType_(user, reportType) {
  const key = String(reportType || '').trim().toLowerCase();
  if (key === 'low-stock') return hasAnyGranularPermission_(user, ['lowStockReport.view', 'reports.view']);
  if (key === 'zero-stock') return hasAnyGranularPermission_(user, ['zeroStockReport.view', 'reports.view']);
  if (key === 'project-stock') return hasAnyGranularPermission_(user, ['projectWiseReport.view', 'reports.view']);
  if (key === 'item-stock') return hasAnyGranularPermission_(user, ['itemWiseReport.view', 'reports.view']);
  if (key === 'location-stock' || key === 'location-summary') return hasAnyGranularPermission_(user, ['locationWiseReport.view', 'reports.view']);
  if (key === 'stock-summary' || key === 'category-stock' || key === 'item-size-stock' || key === 'brand-stock' || key === 'color-stock') {
    return hasAnyGranularPermission_(user, ['stockSummary.view', 'reports.view']);
  }
  if (key === 'stock-register' || key === 'stock-ledger' || key === 'variant-stock') {
    return hasAnyGranularPermission_(user, ['stockRegister.view', 'reports.view']);
  }
  if (key === 'transaction-history' || key === 'movement-history' || key === 'issue-register' || key === 'inward-register' || key === 'opening-register' || key === 'transfer-register') {
    return hasAnyGranularPermission_(user, ['transactionHistory.view', 'reports.view']);
  }
  return hasGranularPermission_(user, 'reports.view');
}

function countActivePermissionAdmins_(users, excludingUserIds) {
  const excl = {};
  (excludingUserIds || []).forEach(function (id) { excl[String(id).trim()] = true; });
  let count = 0;
  (users || []).forEach(function (u) {
    if (u.userId && excl[String(u.userId).trim()]) return;
    if (String(u.activeStatus || 'Active').trim().toLowerCase() === 'inactive') return;
    if (u.modulePermissions && u.modulePermissions['userPermissions.manage'] === true) {
      count++;
    }
  });
  return count;
}

function requireModulePermission_(user, moduleKey, mode) {
  if (!user) {
    throw new Error('Authentication required. Direct public access to Magic Bus Stock Management System is disabled.');
  }
  const mapRead = {
    dashboard: ['dashboard.view'],
    masters: ['items.view', 'variants.view', 'categories.view', 'projects.view', 'locations.view', 'units.view', 'employees.view'],
    opening: ['opening.view'],
    inwards: ['inwards.view'],
    outwards: ['outwards.view'],
    transfers: ['transfers.view'],
    reports: ['reports.view', 'stockSummary.view', 'stockRegister.view'],
    documents: ['documents.view'],
    users: ['userPermissions.manage'],
    settings: ['settings.manage'],
    audit: ['audit.view'],
    backups: ['backups.manage'],
  };
  const mapWrite = {
    masters: ['items.add', 'items.edit', 'variants.add', 'variants.edit', 'categories.add', 'projects.add', 'projects.edit', 'locations.add', 'locations.edit', 'units.add', 'employees.add', 'employees.edit', 'employees.delete'],
    opening: ['opening.add', 'opening.edit', 'opening.delete'],
    inwards: ['inwards.add', 'inwards.edit', 'inwards.delete'],
    outwards: ['outwards.add', 'outwards.edit', 'outwards.delete'],
    transfers: ['transfers.add', 'transfers.edit', 'transfers.delete'],
    reports: ['reports.export', 'reports.view'],
    documents: ['documents.add', 'documents.edit', 'documents.delete'],
    users: ['userPermissions.manage'],
    settings: ['settings.manage'],
    backups: ['backups.manage'],
  };
  const keys = mode === 'write' ? (mapWrite[moduleKey] || []) : (mapRead[moduleKey] || []);
  if (!keys.length || !hasAnyGranularPermission_(user, keys)) {
    throw new Error(AUTH_MESSAGES_.FORBIDDEN);
  }
}

function requireUserManagementPermission_(user) {
  requireGranularPermission_(user, 'userPermissions.manage');
}

function isRecordVisibleForUserLocation_(user, recordLocationId, _recordLocationName, locationsDir) {
  const scope = resolveUserLocationScope_(user, locationsDir);
  if (!scope.hasValidLocation) return false;
  if (scope.isAllLocations) return true;
  const idClean = String(recordLocationId || '').trim().toLowerCase();
  if (!idClean) return false;
  return scope.locationIds.some(function (lid) {
    return String(lid).trim().toLowerCase() === idClean;
  });
}

function assertQueryLocationAllowed_(user, requestedLocationId, ss) {
  const locs = readLocations_(ss);
  const scope = resolveUserLocationScope_(user, locs);
  if (!scope.hasValidLocation) {
    throw new Error(AUTH_MESSAGES_.LOCATION_REQUIRED);
  }
  if (scope.isAllLocations) return;
  const req = String(requestedLocationId || '').trim();
  if (!req || isAllLocationsToken_(req)) return;
  if (!isRecordVisibleForUserLocation_(user, req, '', locs)) {
    throw new Error(AUTH_MESSAGES_.LOCATION_DENIED);
  }
}

function assertPayloadLocationAllowed_(user, locationId, _locationName, ss, requiredPermission) {
  if (requiredPermission) {
    requireGranularPermission_(user, requiredPermission);
  }
  const locs = readLocations_(ss);
  const scope = resolveUserLocationScope_(user, locs);
  if (!scope.hasValidLocation) {
    throw new Error(AUTH_MESSAGES_.LOCATION_REQUIRED);
  }
  if (scope.isAllLocations) {
    if (requiredPermission && !hasGranularPermission_(user, requiredPermission, locationId || '')) {
      throw new Error(AUTH_MESSAGES_.FORBIDDEN);
    }
    return;
  }
  const idVal = String(locationId || '').trim();
  if (!idVal) {
    throw new Error(AUTH_MESSAGES_.LOCATION_DENIED);
  }
  if (!isRecordVisibleForUserLocation_(user, idVal, '', locs)) {
    throw new Error(AUTH_MESSAGES_.LOCATION_DENIED);
  }
  if (requiredPermission && !hasGranularPermission_(user, requiredPermission, idVal)) {
    throw new Error(AUTH_MESSAGES_.FORBIDDEN);
  }
}

function enforceQueryLocation_(user, filter) {
  const out = Object.assign({}, filter || {});
  if (!isGlobalLocationAccess_(user)) {
    const req = String(out.locationId || '').trim();
    if (!req || isAllLocationsToken_(req)) {
      delete out.locationId;
    }
  }
  return out;
}

function scopeDatabasePayloadForUser_(db, user) {
  if (!db) return db;
  const locs = db.locations || [];
  const canSeeOpening = hasGranularPermission_(user, 'opening.view');
  const canSeeInwards = hasGranularPermission_(user, 'inwards.view');
  const canSeeOutwards = hasGranularPermission_(user, 'outwards.view');
  const canSeeTransfers = hasGranularPermission_(user, 'transfers.view');
  const canSeeDocuments = hasGranularPermission_(user, 'documents.view');
  const canSeeAudit = hasGranularPermission_(user, 'audit.view');
  const canSeeBackups = hasGranularPermission_(user, 'backups.manage');
  const canSeeUsers = hasGranularPermission_(user, 'userPermissions.manage');
  const canSeeSummary = hasAnyGranularPermission_(user, ['stockSummary.view', 'dashboard.view', 'stockRegister.view', 'reports.view']);

  const openingStock = canSeeOpening ? (db.openingStock || []).filter(function (o) {
    return isRecordVisibleForUserLocation_(user, o.locationId, o.locationName, locs) &&
      hasGranularPermission_(user, 'opening.view', o.locationId);
  }) : [];
  const inwardsStock = canSeeInwards ? (db.inwardsStock || []).filter(function (i) {
    return isRecordVisibleForUserLocation_(user, i.locationId, i.receivingLocation, locs) &&
      hasGranularPermission_(user, 'inwards.view', i.locationId);
  }) : [];
  const outwardsStock = canSeeOutwards ? (db.outwardsStock || []).filter(function (o) {
    return isRecordVisibleForUserLocation_(user, o.locationId, o.locationName, locs) &&
      hasGranularPermission_(user, 'outwards.view', o.locationId);
  }) : [];
  const interProjectTransfers = canSeeTransfers ? (db.interProjectTransfers || []).filter(function (t) {
    const srcOk = isRecordVisibleForUserLocation_(user, t.sourceLocationId, t.sourceLocationName, locs) &&
      hasGranularPermission_(user, 'transfers.view', t.sourceLocationId);
    const dstOk = isRecordVisibleForUserLocation_(user, t.destinationLocationId, t.destinationLocationName, locs) &&
      hasGranularPermission_(user, 'transfers.view', t.destinationLocationId);
    return srcOk || dstOk;
  }) : [];

  return Object.assign({}, db, {
    openingStock: openingStock,
    inwardsStock: inwardsStock,
    outwardsStock: outwardsStock,
    interProjectTransfers: interProjectTransfers,
    documents: canSeeDocuments ? (db.documents || []) : [],
    auditLogs: canSeeAudit ? (db.auditLogs || []) : [],
    backups: canSeeBackups ? (db.backups || []) : [],
    stockSummary: canSeeSummary ? (db.stockSummary || []) : [],
    users: canSeeUsers ? db.users : (db.users || []).filter(function (u) { return u.userId === user.userId; }),
  });
}

function revokeUserSessionsGas_(userId) {
  const cleanId = String(userId || '').trim();
  if (!cleanId) return;
  const nowStr = String(Date.now());
  try {
    CacheService.getScriptCache().put('REVOKED_BEFORE_' + cleanId, nowStr, STOCK_CONFIG.SESSION_TTL_SECONDS);
  } catch (e) {}
  try {
    PropertiesService.getScriptProperties().setProperty('REVOKED_BEFORE_' + cleanId, nowStr);
  } catch (e) {}
}

function getSessionRevokedBefore_(userId) {
  const cleanId = String(userId || '').trim();
  if (!cleanId) return 0;
  let val = '';
  try {
    val = CacheService.getScriptCache().get('REVOKED_BEFORE_' + cleanId) || '';
  } catch (e) {}
  if (!val) {
    try {
      val = PropertiesService.getScriptProperties().getProperty('REVOKED_BEFORE_' + cleanId) || '';
    } catch (e) {}
  }
  const num = Number(val || 0);
  return isNaN(num) ? 0 : num;
}

function handleLogin_(ss, payload) {
  const hasServerSecret = hasValidGasSharedSecret_(payload && payload.sharedSecret);

  if (!hasServerSecret && !isDirectBrowserLoginAllowed_()) {
    return {
      ok: false,
      code: 'DIRECT_LOGIN_DISABLED',
      error: 'Authentication required. Direct public login is disabled for this deployment.',
    };
  }

  const emailLower = String((payload && payload.email) || '').trim().toLowerCase();
  const check = validateUserForLogin_(ss, emailLower);
  if (!check.ok) return check;

  const matched = check.matched;
  const safeRole = check.safeRole;
  const safePerm = check.safePerm;
  const assignedLoc = check.assignedLoc;

  const now = new Date().toISOString();
  const legacySh = getCachedSheet_(ss, STOCK_CONFIG.SHEETS.USERS);
  if (legacySh && legacySh.getLastRow() > 1) {
    const legacyLastRow = legacySh.getLastRow();
    const idCol = legacySh.getRange(2, 1, legacyLastRow - 1, 1).getValues();
    for (let i = 0; i < idCol.length; i++) {
      if (String(idCol[i][0]) === String(matched.userId)) {
        const headersRow = legacySh.getRange(1, 1, 1, legacySh.getLastColumn()).getValues()[0];
        const loginColIdx = headersRow.findIndex(function (h) {
          return normalizeHeader_(h) === 'last login time';
        });
        if (loginColIdx >= 0) {
          legacySh.getRange(i + 2, loginColIdx + 1).setValue(now);
        }
        break;
      }
    }
  }

  const signedInUser = {
    userId: matched.userId,
    userName: matched.userName,
    email: emailLower,
    role: safeRole,
    department: matched.department || '',
    location: assignedLoc,
    locationName: check.locationName || '',
    permission: safePerm,
    customModules: matched.customModules || [],
    modulePermissions: check.modulePermissions || createEmptyModulePermissions_(),
    locationPermissions: check.locationPermissions || {},
    activeStatus: 'Active',
    lastLoginTime: now,
  };

  const ttlSeconds = STOCK_CONFIG.SESSION_TTL_SECONDS;
  const issuedAt = Date.now();
  const expiresAt = issuedAt + ttlSeconds * 1000;
  const token = Utilities.getUuid() + '-' + Utilities.getUuid();
  CacheService.getScriptCache().put(
    'SESSION_' + token,
    JSON.stringify({
      userId: signedInUser.userId,
      email: signedInUser.email,
      issuedAt: issuedAt,
      expiresAt: expiresAt,
    }),
    ttlSeconds
  );

  appendAudit_(ss, signedInUser, 'USER_LOGIN', 'UserAccount', matched.userId, 'Signed in via User Permissions sheet (' + safeRole + ' / ' + safePerm + ' / ' + assignedLoc + ')');
  const response = {
    ok: true,
    session: {
      token: token,
      expiresAt: expiresAt,
      ttlSeconds: ttlSeconds,
    },
    user: signedInUser,
  };
  if (payload && payload.includeBootstrap === true) {
    response.bootstrap = scopeDatabasePayloadForUser_(buildFullDatabasePayload_(ss), signedInUser);
  }
  return response;
}

function handleLogout_(token) {
  const cleanToken = String(token || '').trim();
  if (cleanToken) {
    CacheService.getScriptCache().remove('SESSION_' + cleanToken);
  }
  return { ok: true };
}

function authenticateToken_(ss, token, operator, sharedSecret) {
  // 1. Server-to-server authenticated calls from the Node/Express Stock server (verified via sharedSecret)
  if (hasValidGasSharedSecret_(sharedSecret)) {
    const users = readUsers_(ss);
    const opObj = operator && typeof operator === 'object' ? operator : {};
    const matched = opObj.userId
      ? users.find(function (u) { return String(u.userId) === String(opObj.userId); })
      : null;
    if (matched) {
      const agg = aggregateActiveUserLocations_(users, matched.email);
      if (!agg.activeRows.length || String(matched.activeStatus || 'Active').toLowerCase() !== 'active') {
        throw new Error(AUTH_MESSAGES_.INACTIVE);
      }
      if (!isAllowedStockEmail_(matched.email)) {
        throw new Error(AUTH_MESSAGES_.INVALID_DOMAIN);
      }
      const mergedMatched = mergeActiveUserPermissions_(users, matched.email);
      const mRole = normalizeRole_(matched.role);
      const mPerm = normalizePermission_(matched.permission, mRole);
      return {
        userId: matched.userId,
        userName: matched.userName,
        email: matched.email,
        role: mRole,
        department: matched.department || '',
        location: mergedMatched.combinedLocation,
        locationName: resolveLocationNameById_(mergedMatched.combinedLocation, readLocations_(ss)),
        permission: mPerm,
        customModules: matched.customModules || [],
        modulePermissions: mergedMatched.modulePermissions,
        locationPermissions: mergedMatched.locationPermissions,
        activeStatus: 'Active',
      };
    }
    const opEmail = String(opObj.email || '').trim().toLowerCase();
    if (opEmail) {
      const mergedEmail = mergeActiveUserPermissions_(users, opEmail);
      if (mergedEmail.activeRows.length) {
        const matchedByEmail = mergedEmail.activeRows[0];
        if (!isAllowedStockEmail_(matchedByEmail.email)) {
          throw new Error(AUTH_MESSAGES_.INVALID_DOMAIN);
        }
        const eRole = normalizeRole_(matchedByEmail.role);
        const ePerm = normalizePermission_(matchedByEmail.permission, eRole);
        return {
          userId: matchedByEmail.userId,
          userName: matchedByEmail.userName,
          email: matchedByEmail.email,
          role: eRole,
          department: matchedByEmail.department || '',
          location: mergedEmail.combinedLocation,
          locationName: resolveLocationNameById_(mergedEmail.combinedLocation, readLocations_(ss)),
          permission: ePerm,
          customModules: matchedByEmail.customModules || [],
          modulePermissions: mergedEmail.modulePermissions,
          locationPermissions: mergedEmail.locationPermissions,
          activeStatus: 'Active',
        };
      }
      if (aggEmail.inactiveRows.length) {
        throw new Error(AUTH_MESSAGES_.INACTIVE);
      }
    }
    const role = normalizeRole_(opObj.role);
    const perm = normalizePermission_(opObj.permission, role);
    return {
      userId: opObj.userId ? String(opObj.userId) : 'SYSTEM-PROXY',
      userName: opObj.userName ? String(opObj.userName) : 'Magic Bus Staff',
      email: opObj.email ? String(opObj.email) : '',
      role: role,
      department: opObj.department ? String(opObj.department) : '',
      location: opObj.location ? String(opObj.location).trim() : '',
      permission: perm,
      customModules: opObj.customModules || [],
      activeStatus: 'Active',
    };
  }

  // 2. Active server-issued CacheService session token (never honors client operator.role/location override)
  const cleanToken = String(token || '').trim();
  if (cleanToken) {
    const cache = CacheService.getScriptCache();
    const cached = cache.get('SESSION_' + cleanToken);
    if (cached) {
      let parsed;
      try {
        parsed = JSON.parse(cached);
      } catch (e) {
        cache.remove('SESSION_' + cleanToken);
        throw new Error('Invalid session token. Please sign in again.');
      }
      if (!parsed || !parsed.expiresAt || Date.now() > Number(parsed.expiresAt)) {
        cache.remove('SESSION_' + cleanToken);
        throw new Error('Session expired. Please sign in again.');
      }
      const revokedBefore = getSessionRevokedBefore_(parsed.userId);
      if (revokedBefore && Number(parsed.issuedAt || 0) <= revokedBefore) {
        cache.remove('SESSION_' + cleanToken);
        throw new Error('Your session has been revoked. Please sign in again.');
      }
      const users = readUsers_(ss);
      const liveUser = users.find(function (u) {
        return String(u.userId) === String(parsed.userId);
      });
      if (!liveUser) {
        cache.remove('SESSION_' + cleanToken);
        throw new Error(AUTH_MESSAGES_.NOT_AUTHORIZED);
      }
      if (!isAllowedStockEmail_(liveUser.email)) {
        cache.remove('SESSION_' + cleanToken);
        throw new Error(AUTH_MESSAGES_.INVALID_DOMAIN);
      }
      const aggLive = aggregateActiveUserLocations_(users, liveUser.email);
      if (!aggLive.activeRows.length || String(liveUser.activeStatus || 'Active').toLowerCase() !== 'active') {
        cache.remove('SESSION_' + cleanToken);
        throw new Error(AUTH_MESSAGES_.INACTIVE);
      }
      const liveRole = normalizeRole_(liveUser.role);
      const livePerm = normalizePermission_(liveUser.permission, liveRole);
      const liveLocsDir = readLocations_(ss);
      const mergedLive = mergeActiveUserPermissions_(users, liveUser.email);
      const liveScope = resolveUserLocationScope_(
        { role: liveRole, permission: livePerm, location: mergedLive.combinedLocation },
        liveLocsDir
      );
      if (!liveScope.hasValidLocation) {
        cache.remove('SESSION_' + cleanToken);
        throw new Error(AUTH_MESSAGES_.LOCATION_REQUIRED);
      }
      const liveLoc = liveScope.isAllLocations ? STOCK_CONFIG.ALL_LOCATIONS : liveScope.locationIds.join(', ');
      return {
        userId: liveUser.userId,
        userName: liveUser.userName,
        email: String(liveUser.email).trim().toLowerCase(),
        role: liveRole,
        department: liveUser.department || '',
        location: liveLoc,
        locationName: resolveLocationNameById_(liveLoc, liveLocsDir),
        permission: livePerm,
        customModules: liveUser.customModules || [],
        modulePermissions: mergedLive.modulePermissions,
        locationPermissions: mergedLive.locationPermissions,
        activeStatus: 'Active',
      };
    }
  }

  throw new Error('Authentication required. Direct public access to Magic Bus Stock Management System is disabled.');
}

function requireRole_(user, allowedRoles) {
  if (!user) {
    throw new Error('Authentication required. Direct public access to Magic Bus Stock Management System is disabled.');
  }
  const userNorm = normalizeRole_(user.role);
  if (userNorm === 'Admin') return;
  const normAllowed = (allowedRoles || []).map(normalizeRole_);
  if (normAllowed.length && normAllowed.indexOf(userNorm) === -1) {
    throw new Error('Role "' + userNorm + '" cannot perform this action. Required: ' + normAllowed.join(' or ') + '.');
  }
}

/* ============================================================================
 * 4. HEADER-DRIVEN SHEET HELPERS, READERS & BOOTSTRAP SERIALIZER
 * ==========================================================================*/

function normalizeHeader_(h) {
  return String(h || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function getSheetHeaders_(sh, fallbackHeaders) {
  if (!sh || sh.getLastRow() === 0) {
    return (fallbackHeaders || []).slice();
  }
  const width = Math.max(sh.getLastColumn(), (fallbackHeaders || []).length);
  if (width === 0) return [];
  const raw = sh.getRange(1, 1, 1, width).getValues()[0];
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    const val = String(raw[i] || '').trim();
    if (val) {
      out.push(val);
    } else if (fallbackHeaders && fallbackHeaders[i]) {
      out.push(fallbackHeaders[i]);
    } else {
      out.push('');
    }
  }
  while (out.length && out[out.length - 1] === '') out.pop();
  return out;
}

function getSheetHeaderMap_(sh, fallbackHeaders) {
  const headers = getSheetHeaders_(sh, fallbackHeaders);
  const map = {};
  headers.forEach(function (h, idx) {
    const norm = normalizeHeader_(h);
    if (norm && map[norm] === undefined) {
      map[norm] = idx;
    }
  });
  return { headers: headers, map: map };
}

const BOOTSTRAP_CACHE_KEY_ = 'BOOTSTRAP_CACHE_V1';
const BOOTSTRAP_CACHE_TTL_SECONDS_ = 60;
const REQUEST_SHEET_CACHE_ = {};
let REQUEST_SHEET_MAP_ = null;
let REQUEST_SHEET_MAP_SS_ = null;

function resetRequestSheetCache_() {
  Object.keys(REQUEST_SHEET_CACHE_).forEach(function (k) {
    delete REQUEST_SHEET_CACHE_[k];
  });
  REQUEST_SHEET_MAP_ = null;
  REQUEST_SHEET_MAP_SS_ = null;
}

function getCachedSheet_(ss, sheetName) {
  if (!ss) return null;
  if (REQUEST_SHEET_MAP_ && REQUEST_SHEET_MAP_SS_ === ss) {
    return Object.prototype.hasOwnProperty.call(REQUEST_SHEET_MAP_, sheetName)
      ? REQUEST_SHEET_MAP_[sheetName]
      : null;
  }
  if (typeof ss.getSheets === 'function') {
    const map = {};
    const all = ss.getSheets();
    for (let i = 0; i < all.length; i++) {
      map[all[i].getName()] = all[i];
    }
    REQUEST_SHEET_MAP_ = map;
    REQUEST_SHEET_MAP_SS_ = ss;
    return Object.prototype.hasOwnProperty.call(map, sheetName) ? map[sheetName] : null;
  }
  return ss.getSheetByName(sheetName);
}

function clearBootstrapCache_() {
  try {
    CacheService.getScriptCache().remove(BOOTSTRAP_CACHE_KEY_);
  } catch (e) {
    // Ignore cache cleanup errors
  }
}

function invalidateSheetCache_(sheetName) {
  if (sheetName) {
    delete REQUEST_SHEET_CACHE_[sheetName];
  } else {
    resetRequestSheetCache_();
  }
  // Any sheet mutation invalidates the short-lived shared bootstrap snapshot.
  clearBootstrapCache_();
}

function paginateRows_(rows, paramsOrPayload) {
  const src = Array.isArray(rows) ? rows : [];
  const p = paramsOrPayload || {};
  const hasPage = p.page !== undefined && p.page !== null && String(p.page).trim() !== '';
  const hasSize = p.pageSize !== undefined && p.pageSize !== null && String(p.pageSize).trim() !== '';
  if (!hasPage && !hasSize) {
    return { rows: src, pagination: null };
  }
  const rawSize = Number(p.pageSize || 50);
  const pageSize = Math.max(1, Math.min(500, isFinite(rawSize) ? Math.floor(rawSize) : 50));
  const total = src.length;
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const rawPage = Number(p.page || 1);
  const page = Math.max(1, Math.min(totalPages, isFinite(rawPage) ? Math.floor(rawPage) : 1));
  const start = (page - 1) * pageSize;
  return {
    rows: src.slice(start, start + pageSize),
    pagination: {
      page: page,
      pageSize: pageSize,
      total: total,
      totalPages: totalPages,
      hasNextPage: page < totalPages,
      hasPreviousPage: page > 1,
    },
  };
}

function executeIdempotentWrite_(action, user, payload, runner) {
  const rawKey = String(
    (payload && (payload.idempotencyKey || payload.clientRequestId || (payload.data && payload.data.clientRequestId))) || ''
  ).trim();
  if (!rawKey) {
    return runner();
  }
  const safeKey = rawKey.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 80);
  const cacheKey = 'IDEMP_' + action + '_' + String((user && user.userId) || 'anon') + '_' + safeKey;
  const cache = CacheService.getScriptCache();
  const cached = cache.get(cacheKey);
  if (cached) {
    return {
      ok: false,
      code: 'DUPLICATE_REQUEST',
      error: 'Duplicate submission blocked. This transaction was already submitted recently.',
    };
  }
  const result = runner();
  if (result && result.ok) {
    cache.put(cacheKey, '1', 300);
  }
  return result;
}

function getSheetObjects_(ss, sheetName, fallbackHeaders) {
  if (Object.prototype.hasOwnProperty.call(REQUEST_SHEET_CACHE_, sheetName)) {
    return REQUEST_SHEET_CACHE_[sheetName];
  }
  const sh = getCachedSheet_(ss, sheetName);
  if (!sh) {
    REQUEST_SHEET_CACHE_[sheetName] = [];
    return [];
  }
  const data = sh.getDataRange().getValues();
  if (!data || data.length <= 1) {
    REQUEST_SHEET_CACHE_[sheetName] = [];
    return [];
  }
  const headers = (data[0] && data[0].length ? data[0] : (fallbackHeaders || [])).map(function (h, i) {
    return String(h || '').trim() || (fallbackHeaders && fallbackHeaders[i]) || '';
  });
  const out = [];
  for (let r = 1; r < data.length; r++) {
    const row = data[r];
    const hasAny = row.some(function (cell) {
      return cell !== '' && cell !== null && cell !== undefined;
    });
    if (!hasAny) continue;
    const byNorm = {};
    for (let c = 0; c < headers.length; c++) {
      const norm = normalizeHeader_(headers[c]);
      if (norm && byNorm[norm] === undefined) {
        byNorm[norm] = row[c];
      }
    }
    out.push({ _rowNumber: r + 1, _raw: row, _byNorm: byNorm, userId: byNorm['user id'] });
  }
  REQUEST_SHEET_CACHE_[sheetName] = out;
  return out;
}

function pickField_(obj, candidateHeaders) {
  const map = obj && obj._byNorm ? obj._byNorm : obj;
  for (let i = 0; i < candidateHeaders.length; i++) {
    const norm = normalizeHeader_(candidateHeaders[i]);
    if (map && Object.prototype.hasOwnProperty.call(map, norm)) {
      const v = map[norm];
      if (v !== '' && v !== null && v !== undefined) return v;
    }
  }
  return '';
}

function buildRowForHeaders_(headers, valueByHeader) {
  const normValues = {};
  Object.keys(valueByHeader || {}).forEach(function (k) {
    normValues[normalizeHeader_(k)] = valueByHeader[k];
  });
  return headers.map(function (h) {
    const norm = normalizeHeader_(h);
    return Object.prototype.hasOwnProperty.call(normValues, norm) ? normValues[norm] : '';
  });
}

function appendRowByHeaders_(sh, fallbackHeaders, valueByHeader) {
  if (!sh) throw new Error('Target worksheet does not exist.');
  if (sh.getLastRow() === 0 && fallbackHeaders && fallbackHeaders.length) {
    sh.appendRow(fallbackHeaders);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, fallbackHeaders.length).setFontWeight('bold');
  }
  const info = getSheetHeaderMap_(sh, fallbackHeaders);
  const row = buildRowForHeaders_(info.headers, valueByHeader);
  sh.appendRow(row);
  invalidateSheetCache_(sh.getName());
  return row;
}

function appendRowsByHeaders_(sh, fallbackHeaders, valueObjects) {
  if (!valueObjects || !valueObjects.length) return;
  if (!sh) throw new Error('Target worksheet does not exist.');
  if (sh.getLastRow() === 0 && fallbackHeaders && fallbackHeaders.length) {
    sh.appendRow(fallbackHeaders);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, fallbackHeaders.length).setFontWeight('bold');
  }
  const info = getSheetHeaderMap_(sh, fallbackHeaders);
  const rows = valueObjects.map(function (obj) {
    return buildRowForHeaders_(info.headers, obj);
  });
  sh.getRange(sh.getLastRow() + 1, 1, rows.length, info.headers.length).setValues(rows);
  invalidateSheetCache_(sh.getName());
}

function patchRowByHeaders_(sh, rowNumber1Based, fallbackHeaders, patchByHeader) {
  if (!sh) return;
  const info = getSheetHeaderMap_(sh, fallbackHeaders);
  Object.keys(patchByHeader || {}).forEach(function (k) {
    const idx = info.map[normalizeHeader_(k)];
    if (idx !== undefined && idx >= 0) {
      sh.getRange(rowNumber1Based, idx + 1).setValue(patchByHeader[k]);
    }
  });
  invalidateSheetCache_(sh.getName());
}

function buildFullDatabasePayload_(ss) {
  try {
    const cachedRaw = CacheService.getScriptCache().get(BOOTSTRAP_CACHE_KEY_);
    if (cachedRaw) {
      const parsed = JSON.parse(cachedRaw);
      if (
        parsed &&
        parsed.settings &&
        typeof parsed.settings === 'object' &&
        Array.isArray(parsed.items) &&
        Array.isArray(parsed.projects) &&
        Array.isArray(parsed.categories) &&
        Array.isArray(parsed.openingStock) &&
        Array.isArray(parsed.inwardsStock) &&
        Array.isArray(parsed.outwardsStock) &&
        Array.isArray(parsed.users)
      ) {
        return parsed;
      }
    }
  } catch (e) {
    // Fall through to live sheet read
  }
  const items = readItems_(ss);
  const variants = readVariants_(ss);
  const projects = readProjects_(ss);
  const projectNameById = {};
  projects.forEach(function (p) {
    if (p.projectId && p.projectName) {
      projectNameById[p.projectId] = p.projectName;
    }
  });
  const categories = readCategories_(ss);
  const units = readUnits_(ss);
  const employees = readEmployees_(ss);
  const rawOpening = readOpeningStock_(ss);
  const rawInwards = readInwardsStock_(ss);
  const rawOutwards = readOutwardsStock_(ss);
  const rawTransfers = readInterProjectTransfers_(ss);
  let locations = readLocations_(ss);
  if (!locations.length) {
    locations = deriveLocationsFromRecords_(rawOpening, rawInwards, rawOutwards, rawTransfers);
  }
  const locNameById = {};
  locations.forEach(function (l) { if (l.locationId && l.locationName) locNameById[l.locationId] = l.locationName; });
  const openingStock = rawOpening.map(function (o) {
    return Object.assign({}, o, {
      projectName: projectNameById[o.projectId] || o.projectName,
      locationName: (o.locationId && locNameById[o.locationId]) || o.locationName,
    });
  });
  const inwardsStock = rawInwards.map(function (i) {
    return Object.assign({}, i, {
      projectName: projectNameById[i.projectId] || i.projectName,
      receivingLocation: (i.locationId && locNameById[i.locationId]) || i.receivingLocation,
    });
  });
  const outwardsStock = rawOutwards.map(function (out) {
    return Object.assign({}, out, {
      projectName: projectNameById[out.projectId] || out.projectName,
      locationName: (out.locationId && locNameById[out.locationId]) || out.locationName,
    });
  });
  const interProjectTransfers = rawTransfers.map(function (tr) {
    return Object.assign({}, tr, {
      sourceProjectName: projectNameById[tr.sourceProjectId] || tr.sourceProjectName,
      destinationProjectName: projectNameById[tr.destinationProjectId] || tr.destinationProjectName,
      sourceLocationName: (tr.sourceLocationId && locNameById[tr.sourceLocationId]) || tr.sourceLocationName,
      destinationLocationName: (tr.destinationLocationId && locNameById[tr.destinationLocationId]) || tr.destinationLocationName,
    });
  });
  const documents = readDocuments_(ss).map(function (d) {
    return Object.assign({}, d, { projectName: projectNameById[d.projectId] || d.projectName });
  });
  const users = readUsers_(ss);
  const auditLogs = readAuditLogs_(ss);
  const backups = readBackups_(ss);
  let settings;
  try {
    settings = readSettings_(ss);
  } catch (e) {
    settings = {
      organizationName: 'Magic Bus India Foundation',
      driveRootFolder: STOCK_CONFIG.ROOT_FOLDER_NAME,
      databaseFolderId: getConfiguredDatabaseFolderId_(),
      spreadsheetId: getConfiguredSpreadsheetId_(),
      appsScriptWebAppUrl: '',
      useAppsScriptBackend: true,
      autoBackupEnabled: true,
      allowAdminNegativeOverride: false,
    };
  }
  const instructions = readInstructions_(ss);

  const partialDb = {
    items: items,
    variants: variants,
    projects: projects,
    categories: categories,
    units: units,
    employees: employees,
    locations: locations,
    openingStock: openingStock,
    inwardsStock: inwardsStock,
    outwardsStock: outwardsStock,
    interProjectTransfers: interProjectTransfers,
    documents: documents,
    users: users,
    auditLogs: auditLogs,
    backups: backups,
    settings: settings,
    instructions: instructions,
  };
  partialDb.stockSummary = computeStockSummaryRows_(partialDb, {});
  try {
    const serialized = JSON.stringify(partialDb);
    // Keep safely below CacheService 100 KB per-key limit
    if (serialized.length < 90000) {
      CacheService.getScriptCache().put(BOOTSTRAP_CACHE_KEY_, serialized, BOOTSTRAP_CACHE_TTL_SECONDS_);
    }
  } catch (e) {
    // Ignore cache write errors for large datasets
  }
  return partialDb;
}

function getRows_(ss, sheetName) {
  const sh = getCachedSheet_(ss, sheetName);
  if (!sh) return [];
  const vals = sh.getDataRange().getValues();
  return vals && vals.length > 1 ? vals.slice(1) : [];
}

function readInstructions_(ss) {
  return getSheetObjects_(ss, STOCK_CONFIG.SHEETS.INSTRUCTIONS, SHEET_HEADERS['Instructions']).map(function (o) {
    return {
      purpose: String(pickField_(o, ['Purpose']) || ''),
      stockFormula: String(pickField_(o, ['Stock formula', 'Stock Formula']) || ''),
      projectMatching: String(pickField_(o, ['Project matching', 'Project Matching']) || ''),
      itemMatching: String(pickField_(o, ['Item matching', 'Item Matching']) || ''),
      inwardControl: String(pickField_(o, ['Inward control', 'Inward Control']) || ''),
      outwardControl: String(pickField_(o, ['Outward control', 'Outward Control']) || ''),
    };
  });
}

function readItems_(ss) {
  return getSheetObjects_(ss, STOCK_CONFIG.SHEETS.ITEM_MASTER, SHEET_HEADERS['Item Master']).map(function (o) {
    const vtRaw = String(pickField_(o, ['Variant Tracking (Yes/No)', 'Variant Tracking']) || '').trim().toLowerCase();
    return {
      itemId: String(pickField_(o, ['Item ID'])),
      itemCode: String(pickField_(o, ['Item Code'])),
      itemName: String(pickField_(o, ['Item Name'])),
      categoryId: String(pickField_(o, ['Category ID'])),
      categoryName: String(pickField_(o, ['Category Name'])),
      unit: String(pickField_(o, ['Unit'])),
      minStockLevel: Number(pickField_(o, ['Minimum Stock Level'])) || 0,
      reorderLevel: Number(pickField_(o, ['Reorder Level'])) || 0,
      defaultRate: Number(pickField_(o, ['Default Rate (INR)', 'Default Rate'])) || 0,
      activeStatus: String(pickField_(o, ['Active Status', 'Active/Inactive']) || 'Active'),
      remarks: String(pickField_(o, ['Remarks']) || ''),
      variantTracking: vtRaw === 'yes' || vtRaw === 'true' || vtRaw === 'y' || vtRaw === '1' ? 'Yes' : 'No',
    };
  }).filter(function (i) { return Boolean(i.itemId || i.itemCode || i.itemName); });
}

function readVariants_(ss) {
  return getSheetObjects_(ss, STOCK_CONFIG.SHEETS.VARIANT_MASTER, SHEET_HEADERS['Variant Master']).map(function (o) {
    const statusRaw = String(pickField_(o, ['Active Status']) || 'Active').trim().toLowerCase();
    return {
      variantId: String(pickField_(o, ['Variant ID']) || '').trim(),
      itemId: String(pickField_(o, ['Item ID']) || '').trim(),
      itemCode: String(pickField_(o, ['Item Code']) || '').trim(),
      itemName: String(pickField_(o, ['Item Name']) || '').trim(),
      variantSku: String(pickField_(o, ['Variant SKU']) || '').trim(),
      brand: String(pickField_(o, ['Brand']) || '').trim(),
      size: String(pickField_(o, ['Size']) || '').trim(),
      color: String(pickField_(o, ['Color']) || '').trim(),
      sleeveType: String(pickField_(o, ['Sleeve Type']) || '').trim(),
      modelSpec: String(pickField_(o, ['Model / Specification', 'Model Specification']) || '').trim(),
      activeStatus: statusRaw === 'inactive' ? 'Inactive' : 'Active',
      remarks: String(pickField_(o, ['Remarks']) || '').trim(),
      createdBy: String(pickField_(o, ['Created By']) || '').trim(),
      createdDate: formatDateCell_(pickField_(o, ['Created Date'])),
    };
  }).filter(function (v) { return Boolean(v.variantId || v.variantSku); });
}

function readProjects_(ss) {
  return getSheetObjects_(ss, STOCK_CONFIG.SHEETS.PROJECT_MASTER, SHEET_HEADERS['Project Master']).map(function (o) {
    return {
      projectId: String(pickField_(o, ['Project ID'])),
      projectName: String(pickField_(o, ['Project Name'])),
      funderCode: String(pickField_(o, ['Funder Code']) || ''),
      funderName: String(pickField_(o, ['Funder Name']) || ''),
      sof: String(pickField_(o, ['SOF']) || ''),
      location: String(pickField_(o, ['Location']) || ''),
      projectedStartDate: formatDateCell_(pickField_(o, ['Projected Start Date'])),
      projectedEndDate: formatDateCell_(pickField_(o, ['Projected End Date'])),
      department: String(pickField_(o, ['Department']) || ''),
      center: String(pickField_(o, ['Center']) || ''),
      outreachTarget: Number(pickField_(o, ['Outreach / Target'])) || 0,
      totalApprovedBudget: Number(pickField_(o, ['Total Approved Budget'])) || 0,
      currency: String(pickField_(o, ['Currency']) || 'INR'),
      activeStatus: String(pickField_(o, ['Active Status']) || 'Active'),
      remarks: String(pickField_(o, ['Remarks']) || ''),
    };
  }).filter(function (p) { return Boolean(p.projectId || p.projectName); });
}

function readCategories_(ss) {
  return getSheetObjects_(ss, STOCK_CONFIG.SHEETS.CATEGORY_MASTER, SHEET_HEADERS['Category Master']).map(function (o) {
    return {
      categoryId: String(pickField_(o, ['Category ID'])),
      categoryName: String(pickField_(o, ['Category Name'])),
      description: String(pickField_(o, ['Description']) || ''),
      activeStatus: String(pickField_(o, ['Active Status']) || 'Active'),
    };
  }).filter(function (c) { return Boolean(c.categoryId || c.categoryName); });
}

function readUnits_(ss) {
  return getSheetObjects_(ss, STOCK_CONFIG.SHEETS.UNIT_MASTER, SHEET_HEADERS['Unit Master']).map(function (o) {
    return {
      unitCode: String(pickField_(o, ['Unit Code'])),
      unitName: String(pickField_(o, ['Unit Name'])),
      description: String(pickField_(o, ['Description']) || ''),
      activeStatus: String(pickField_(o, ['Active Status']) || 'Active'),
    };
  }).filter(function (u) { return Boolean(u.unitCode || u.unitName); });
}

function readEmployees_(ss) {
  return getSheetObjects_(ss, STOCK_CONFIG.SHEETS.EMPLOYEE_MASTER, SHEET_HEADERS['Employee Master']).map(function (o) {
    return {
      employeeId: String(pickField_(o, ['Employee ID'])),
      employeeName: String(pickField_(o, ['Employee Name'])),
      designation: String(pickField_(o, ['Designation']) || ''),
      department: String(pickField_(o, ['Department']) || ''),
      location: String(pickField_(o, ['Location']) || ''),
      contact: String(pickField_(o, ['Mobile / Email']) || ''),
      activeStatus: String(pickField_(o, ['Active Status']) || 'Active'),
      remarks: String(pickField_(o, ['Remarks']) || ''),
    };
  }).filter(function (e) { return Boolean(e.employeeId || e.employeeName); });
}

const UNSPECIFIED_LOCATION_LABEL_GAS_ = 'Unspecified Location (Historical)';

function normalizeLocationNameGas_(raw) {
  return String(raw || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

function normalizeLocationCodeGas_(raw) {
  return String(raw || '').trim().toUpperCase().replace(/[^A-Z0-9_-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24);
}

function ensureLocationMasterSheet_(ss) {
  const name = STOCK_CONFIG.SHEETS.LOCATION_MASTER;
  const headers = SHEET_HEADERS[name];
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#0B2345').setFontColor('#FFFFFF');
  } else {
    ensureMissingSheetHeaders_(sh, headers);
  }
  return sh;
}

function readLocations_(ss) {
  const name = STOCK_CONFIG.SHEETS.LOCATION_MASTER;
  const sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() <= 1) return [];
  return getSheetObjects_(ss, name, SHEET_HEADERS[name]).map(function (o) {
    const rawCreated = pickField_(o, ['Created Timestamp', 'Created At']);
    const rawMod = pickField_(o, ['Modification Time']);
    const st = String(pickField_(o, ['Active Status']) || 'Active').trim().toLowerCase();
    return {
      locationId: String(pickField_(o, ['Location ID']) || '').trim(),
      locationCode: String(pickField_(o, ['Location Code']) || '').trim(),
      locationName: String(pickField_(o, ['Location Name']) || '').trim().replace(/\s+/g, ' '),
      locationType: String(pickField_(o, ['Location Type']) || '').trim() || 'Other',
      address: String(pickField_(o, ['Address']) || '').trim(),
      city: String(pickField_(o, ['City']) || '').trim(),
      state: String(pickField_(o, ['State']) || '').trim(),
      activeStatus: st === 'inactive' ? 'Inactive' : 'Active',
      remarks: String(pickField_(o, ['Remarks']) || '').trim(),
      createdBy: String(pickField_(o, ['Created By']) || '').trim() || undefined,
      createdAt: (rawCreated instanceof Date ? rawCreated.toISOString() : String(rawCreated || '').trim()) || undefined,
      modifiedBy: String(pickField_(o, ['Modified By']) || '').trim() || undefined,
      modificationTime: (rawMod instanceof Date ? rawMod.toISOString() : String(rawMod || '').trim()) || undefined,
    };
  }).filter(function (l) { return Boolean(l.locationId || l.locationName); });
}

function deriveLocationsFromRecords_(opening, inwards, outwards, transfers) {
  const byNorm = {};
  const add = function (raw) {
    const cleaned = String(raw || '').trim().replace(/\s+/g, ' ');
    if (!cleaned) return;
    const norm = normalizeLocationNameGas_(cleaned);
    if (!norm || norm === '-' || norm === 'n/a' || norm === 'na' || norm === normalizeLocationNameGas_(UNSPECIFIED_LOCATION_LABEL_GAS_)) return;
    if (!byNorm[norm]) byNorm[norm] = cleaned;
  };
  (inwards || []).forEach(function (r) { add(r.receivingLocation); });
  (opening || []).forEach(function (r) { add(r.locationName); });
  (outwards || []).forEach(function (r) { add(r.locationName); });
  (transfers || []).forEach(function (r) { add(r.sourceLocationName); add(r.destinationLocationName); });
  const names = Object.keys(byNorm).map(function (k) { return byNorm[k]; }).sort();
  return names.map(function (name, idx) {
    const id = 'LOC-' + String(idx + 10001).slice(1);
    const code = normalizeLocationCodeGas_(name.split(' ').slice(0, 2).join('-')) || ('LOC-' + (idx + 1));
    return {
      locationId: id, locationCode: code, locationName: name, locationType: 'Other',
      address: '', city: '', state: '', activeStatus: 'Active',
      remarks: 'Discovered from existing Stock Register records', createdBy: 'System', createdAt: '',
    };
  });
}

function resolveEntryLocationKeyGas_(rawId, rawName, locations) {
  const id = String(rawId || '').trim();
  const name = String(rawName || '').trim().replace(/\s+/g, ' ');
  const list = locations || [];
  if (id) {
    const byId = list.find(function (l) { return String(l.locationId || '').toLowerCase() === id.toLowerCase(); });
    if (byId) return { key: byId.locationId, locationId: byId.locationId, locationName: byId.locationName, locationCode: byId.locationCode || '', isUnspecified: false };
    return { key: id, locationId: id, locationName: name || id, locationCode: '', isUnspecified: false };
  }
  if (name) {
    const norm = normalizeLocationNameGas_(name);
    if (norm === normalizeLocationNameGas_(UNSPECIFIED_LOCATION_LABEL_GAS_)) {
      return { key: '', locationId: '', locationName: UNSPECIFIED_LOCATION_LABEL_GAS_, locationCode: '', isUnspecified: true };
    }
    const byName = list.find(function (l) { return normalizeLocationNameGas_(l.locationName) === norm; });
    if (byName) return { key: byName.locationId, locationId: byName.locationId, locationName: byName.locationName, locationCode: byName.locationCode || '', isUnspecified: false };
    return { key: 'NAME::' + norm, locationId: '', locationName: name, locationCode: '', isUnspecified: false };
  }
  return { key: '', locationId: '', locationName: UNSPECIFIED_LOCATION_LABEL_GAS_, locationCode: '', isUnspecified: true };
}

function resolveActiveLocationGas_(locations, rawLocationId, label) {
  const lbl = label || 'Location';
  const cleanId = String(rawLocationId || '').trim();
  if (!cleanId) throw new Error(lbl + ' is required. Please select an active location.');
  const matched = (locations || []).find(function (l) { return String(l.locationId || '').toLowerCase() === cleanId.toLowerCase(); });
  if (!matched) throw new Error(lbl + ' "' + cleanId + '" not found in Location Master.');
  if (matched.activeStatus !== 'Active') throw new Error(lbl + ' "' + matched.locationName + '" is Inactive and cannot be used in new transactions.');
  return { locationId: matched.locationId, locationName: matched.locationName };
}

function createLocation_(ss, data, user) {
  data = data || {};
  const name = String(data.locationName || '').trim().replace(/\s+/g, ' ');
  if (!name || name.length > 160) throw new Error('Location Name is required (max 160 characters).');
  const norm = normalizeLocationNameGas_(name);
  if (norm === normalizeLocationNameGas_(UNSPECIFIED_LOCATION_LABEL_GAS_)) throw new Error('That location name is reserved.');
  const sh = ensureLocationMasterSheet_(ss);
  const existing = readLocations_(ss);
  if (existing.some(function (l) { return normalizeLocationNameGas_(l.locationName) === norm; })) {
    throw new Error('Location "' + name + '" already exists.');
  }
  let code = data.locationCode ? normalizeLocationCodeGas_(data.locationCode) : (normalizeLocationCodeGas_(name.split(' ').slice(0, 2).join('-')) || 'LOC');
  if (existing.some(function (l) { return String(l.locationCode || '').toLowerCase() === code.toLowerCase(); })) {
    if (data.locationCode) throw new Error('Location Code "' + code + '" already exists.');
    let n = 2;
    while (existing.some(function (l) { return String(l.locationCode || '').toLowerCase() === (code + '-' + n).toLowerCase(); })) n++;
    code = code + '-' + n;
  }
  const locationId = nextMasterId_('LOC', existing.map(function (l) { return l.locationId; }), 4);
  const now = new Date().toISOString();
  const entry = {
    locationId: locationId,
    locationCode: code,
    locationName: name,
    locationType: String(data.locationType || '').trim() || 'Other',
    address: String(data.address || '').trim(),
    city: String(data.city || '').trim(),
    state: String(data.state || '').trim(),
    activeStatus: data.activeStatus === 'Inactive' ? 'Inactive' : 'Active',
    remarks: String(data.remarks || '').trim(),
    createdBy: user.userName,
    createdAt: now,
  };
  appendRowByHeaders_(sh, SHEET_HEADERS['Location Master'], {
    'Location ID': entry.locationId,
    'Location Code': sanitizeOutwardSheetText_(entry.locationCode),
    'Location Name': sanitizeOutwardSheetText_(entry.locationName),
    'Location Type': sanitizeOutwardSheetText_(entry.locationType),
    'Address': sanitizeOutwardSheetText_(entry.address),
    'City': sanitizeOutwardSheetText_(entry.city),
    'State': sanitizeOutwardSheetText_(entry.state),
    'Active Status': entry.activeStatus,
    'Remarks': sanitizeOutwardSheetText_(entry.remarks),
    'Created By': sanitizeOutwardSheetText_(entry.createdBy),
    'Created Timestamp': entry.createdAt,
    'Modified By': '',
    'Modification Time': '',
  });
  appendAudit_(ss, user, 'CREATE_LOCATION', 'LocationMaster', locationId, 'Created location ' + entry.locationName);
  return entry;
}

function updateLocation_(ss, locationId, data, user) {
  data = data || {};
  const id = String(locationId || '').trim();
  const sh = ensureLocationMasterSheet_(ss);
  const headers = SHEET_HEADERS['Location Master'];
  const objs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.LOCATION_MASTER, headers);
  const existingList = readLocations_(ss);
  const existing = existingList.find(function (l) { return l.locationId === id; });
  const rowObj = objs.find(function (o) { return String(pickField_(o, ['Location ID']) || '').trim() === id; });
  if (!existing || !rowObj) throw new Error('Location not found: ' + id);
  const nextName = data.locationName !== undefined ? String(data.locationName).trim().replace(/\s+/g, ' ') : existing.locationName;
  if (!nextName || nextName.length > 160) throw new Error('Location Name is required (max 160 characters).');
  const norm = normalizeLocationNameGas_(nextName);
  if (norm === normalizeLocationNameGas_(UNSPECIFIED_LOCATION_LABEL_GAS_)) throw new Error('That location name is reserved.');
  if (existingList.some(function (l) { return l.locationId !== id && normalizeLocationNameGas_(l.locationName) === norm; })) {
    throw new Error('Location "' + nextName + '" already exists.');
  }
  const nextCode = data.locationCode !== undefined && String(data.locationCode).trim()
    ? normalizeLocationCodeGas_(data.locationCode)
    : existing.locationCode;
  if (existingList.some(function (l) { return l.locationId !== id && String(l.locationCode || '').toLowerCase() === nextCode.toLowerCase(); })) {
    throw new Error('Location Code "' + nextCode + '" already exists.');
  }
  const now = new Date().toISOString();
  const updated = Object.assign({}, existing, {
    locationName: nextName,
    locationCode: nextCode,
    locationType: data.locationType !== undefined ? (String(data.locationType).trim() || 'Other') : existing.locationType,
    address: data.address !== undefined ? String(data.address).trim() : existing.address,
    city: data.city !== undefined ? String(data.city).trim() : existing.city,
    state: data.state !== undefined ? String(data.state).trim() : existing.state,
    activeStatus: data.activeStatus === 'Inactive' ? 'Inactive' : (data.activeStatus === 'Active' ? 'Active' : existing.activeStatus),
    remarks: data.remarks !== undefined ? String(data.remarks).trim() : existing.remarks,
    modifiedBy: user.userName,
    modificationTime: now,
  });
  patchRowByHeaders_(sh, rowObj._rowNumber, headers, {
    'Location Code': sanitizeOutwardSheetText_(updated.locationCode),
    'Location Name': sanitizeOutwardSheetText_(updated.locationName),
    'Location Type': sanitizeOutwardSheetText_(updated.locationType),
    'Address': sanitizeOutwardSheetText_(updated.address),
    'City': sanitizeOutwardSheetText_(updated.city),
    'State': sanitizeOutwardSheetText_(updated.state),
    'Active Status': updated.activeStatus,
    'Remarks': sanitizeOutwardSheetText_(updated.remarks),
    'Modified By': sanitizeOutwardSheetText_(updated.modifiedBy),
    'Modification Time': updated.modificationTime,
  });
  if (updated.locationName !== existing.locationName) {
    const cascade = function (sheetName, idCol, nameCol) {
      const tSh = ss.getSheetByName(sheetName);
      if (!tSh || tSh.getLastRow() <= 1) return;
      const tObjs = getSheetObjects_(ss, sheetName, SHEET_HEADERS[sheetName]);
      tObjs.forEach(function (to) {
        if (String(pickField_(to, [idCol]) || '').trim() === id) {
          const p = {};
          p[nameCol] = sanitizeOutwardSheetText_(updated.locationName);
          patchRowByHeaders_(tSh, to._rowNumber, SHEET_HEADERS[sheetName], p);
        }
      });
    };
    cascade(STOCK_CONFIG.SHEETS.OPENING_STOCK, 'Location ID', 'Location Name');
    cascade(STOCK_CONFIG.SHEETS.INWARDS_STOCK, 'Location ID', 'Receiving Location');
    cascade(STOCK_CONFIG.SHEETS.OUTWARDS_STOCK, 'Location ID', 'Location Name');
    cascade(STOCK_CONFIG.SHEETS.INTER_PROJECT_TRANSFERS, 'Source Location ID', 'Source Location Name');
    cascade(STOCK_CONFIG.SHEETS.INTER_PROJECT_TRANSFERS, 'Destination Location ID', 'Destination Location Name');
  }
  appendAudit_(ss, user, 'UPDATE_LOCATION', 'LocationMaster', id, 'Updated location ' + updated.locationName + ' (' + updated.activeStatus + ')');
  return updated;
}

function readOpeningStock_(ss) {
  return getSheetObjects_(ss, STOCK_CONFIG.SHEETS.OPENING_STOCK, SHEET_HEADERS['Opening Stock']).map(function (o) {
    return {
      openingEntryId: String(pickField_(o, ['Opening Entry ID'])),
      openingDate: formatDateCell_(pickField_(o, ['Opening Date'])),
      projectId: String(pickField_(o, ['Project ID'])),
      projectName: String(pickField_(o, ['Project Name'])),
      locationId: String(pickField_(o, ['Location ID']) || '').trim() || undefined,
      locationName: String(pickField_(o, ['Location Name']) || '').trim() || undefined,
      itemId: String(pickField_(o, ['Item ID'])),
      itemCode: String(pickField_(o, ['Item Code'])),
      itemName: String(pickField_(o, ['Item Name'])),
      categoryName: String(pickField_(o, ['Category Name'])),
      itemQuantity: Number(pickField_(o, ['Item Quantity'])) || 0,
      unit: String(pickField_(o, ['Unit'])),
      remarks: String(pickField_(o, ['Remarks']) || ''),
      enteredBy: String(pickField_(o, ['Entered By']) || ''),
      entryTimestamp: String(pickField_(o, ['Entry Timestamp']) || ''),
      variantId: String(pickField_(o, ['Variant ID']) || '').trim(),
      variantSku: String(pickField_(o, ['Variant SKU']) || '').trim(),
    };
  }).filter(function (o) { return Boolean(o.openingEntryId || o.itemId); });
}

function readInwardsStock_(ss) {
  return getSheetObjects_(ss, STOCK_CONFIG.SHEETS.INWARDS_STOCK, SHEET_HEADERS['Inwards Stock']).map(function (o) {
    const recQty = Number(pickField_(o, ['Received Quantity'])) || 0;
    const rawAcc = pickField_(o, ['Accepted Quantity']);
    const accQty = rawAcc !== '' && rawAcc !== null && rawAcc !== undefined ? (Number(rawAcc) || 0) : recQty;
    const rawRej = pickField_(o, ['Rejected Quantity']);
    const rejQty = rawRej !== '' && rawRej !== null && rawRej !== undefined ? (Number(rawRej) || 0) : Math.max(0, recQty - accQty);
    const rawOrd = pickField_(o, ['Ordered Quantity']);
    const ordQty = rawOrd !== '' && rawOrd !== null && rawOrd !== undefined ? (Number(rawOrd) || 0) : undefined;
    const rate = Number(pickField_(o, ['Unit Rate (INR)', 'Unit Rate'])) || 0;
    const gstRate = Number(pickField_(o, ['GST Rate (%)', 'GST Rate'])) || 0;
    const gstRaw = pickField_(o, ['GST Amount (INR)', 'GST Amount']);
    const lineRaw = pickField_(o, ['Line Amount (INR)', 'Line Amount']);
    const base = accQty * rate;
    const gstAmount = gstRaw !== '' ? Number(gstRaw) || 0 : Number(((base * gstRate) / 100).toFixed(2));
    const lineAmount = lineRaw !== '' ? Number(lineRaw) || 0 : Number((base + gstAmount).toFixed(2));
    const modBy = String(pickField_(o, ['Modified By']) || '').trim();
    const modTime = String(pickField_(o, ['Modification Time']) || '').trim();
    return {
      inwardEntryId: String(pickField_(o, ['Inward Entry ID'])),
      grnDate: formatDateCell_(pickField_(o, ['GRN Date'])),
      grnNo: String(pickField_(o, ['GRN No'])),
      poNo: String(pickField_(o, ['PO No']) || ''),
      poDate: formatDateCell_(pickField_(o, ['PO Date'])),
      projectId: String(pickField_(o, ['Project ID'])),
      projectName: String(pickField_(o, ['Project Name'])),
      vendorName: String(pickField_(o, ['Vendor Name']) || ''),
      vendorInvoiceNo: String(pickField_(o, ['Vendor Invoice No']) || ''),
      itemId: String(pickField_(o, ['Item ID'])),
      itemCode: String(pickField_(o, ['Item Code'])),
      itemName: String(pickField_(o, ['Item Name'])),
      categoryName: String(pickField_(o, ['Category Name'])),
      orderedQuantity: ordQty,
      receivedQuantity: recQty,
      acceptedQuantity: accQty,
      rejectedQuantity: rejQty,
      unit: String(pickField_(o, ['Unit'])),
      unitRate: rate,
      gstRate: gstRate,
      gstAmount: gstAmount,
      lineAmount: lineAmount,
      locationId: String(pickField_(o, ['Location ID']) || '').trim() || undefined,
      receivingLocation: String(pickField_(o, ['Receiving Location']) || ''),
      documentLink: String(pickField_(o, ['Document Link']) || ''),
      postingStatus: String(pickField_(o, ['Posting Status']) || 'Confirmed'),
      enteredBy: String(pickField_(o, ['Entered By']) || ''),
      entryTimestamp: String(pickField_(o, ['Entry Timestamp']) || ''),
      modifiedBy: modBy || undefined,
      modificationTime: modTime || undefined,
      remarks: String(pickField_(o, ['Remarks']) || ''),
      variantId: String(pickField_(o, ['Variant ID']) || '').trim(),
      variantSku: String(pickField_(o, ['Variant SKU']) || '').trim(),
    };
  }).filter(function (i) { return Boolean(i.inwardEntryId || i.grnNo || i.itemId); });
}

function normalizeOutwardApprovalGas_(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'approved') return 'Approved';
  if (clean === 'rejected') return 'Rejected';
  return 'Pending';
}

function normalizeOutwardDispatchGas_(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'dispatched') return 'Dispatched';
  if (clean === 'cancelled' || clean === 'canceled') return 'Cancelled';
  return 'Draft';
}

function readOutwardsStock_(ss) {
  return getSheetObjects_(ss, STOCK_CONFIG.SHEETS.OUTWARDS_STOCK, SHEET_HEADERS['Outwards Stock']).map(function (o) {
    const modBy = String(pickField_(o, ['Modified By']) || '').trim();
    const rawModTime = pickField_(o, ['Modification Time']);
    const modTime = rawModTime instanceof Date ? rawModTime.toISOString() : String(rawModTime || '').trim();
    const rawEntryTime = pickField_(o, ['Entry Timestamp']);
    const entryTime = rawEntryTime instanceof Date ? rawEntryTime.toISOString() : String(rawEntryTime || '').trim();
    return {
      issueNumber: String(pickField_(o, ['Issue Number', 'Issue No']) || '').trim(),
      requisitionNo: String(pickField_(o, ['Requisition No', 'Requisition Number']) || '').trim(),
      requisitionDate: formatDateCell_(pickField_(o, ['Requisition Date'])),
      projectId: String(pickField_(o, ['Project ID']) || '').trim(),
      projectName: String(pickField_(o, ['Project Name']) || '').trim(),
      locationId: String(pickField_(o, ['Location ID']) || '').trim() || undefined,
      locationName: String(pickField_(o, ['Location Name']) || '').trim() || undefined,
      employeeName: String(pickField_(o, ['Issues To / Employee Name', 'Employee Name']) || '').trim(),
      employeeId: String(pickField_(o, ['Employee ID']) || '').trim(),
      itemId: String(pickField_(o, ['Item ID']) || '').trim(),
      itemCode: String(pickField_(o, ['Item Code']) || '').trim(),
      itemName: String(pickField_(o, ['Item Name']) || '').trim(),
      categoryName: String(pickField_(o, ['Category Name', 'Category']) || '').trim(),
      variantId: String(pickField_(o, ['Variant ID']) || '').trim(),
      variantSku: String(pickField_(o, ['Variant SKU', 'SKU']) || '').trim(),
      requiredQuantity: Number(pickField_(o, ['Required Quantity'])) || 0,
      issuedQuantity: Number(pickField_(o, ['Issued Quantity'])) || 0,
      unit: String(pickField_(o, ['Unit']) || '').trim(),
      dispatchDate: formatDateCell_(pickField_(o, ['Issue Date / Dispatch Date', 'Dispatch Date'])),
      approvedBy: String(pickField_(o, ['Approved By']) || '').trim(),
      approvalStatus: normalizeOutwardApprovalGas_(pickField_(o, ['Approval Status'])),
      dispatchStatus: normalizeOutwardDispatchGas_(pickField_(o, ['Dispatch Status'])),
      receivedDate: formatDateCell_(pickField_(o, ['Received Date'])),
      documentLink: String(pickField_(o, ['Document Link']) || '').trim(),
      enteredBy: String(pickField_(o, ['Entered By']) || '').trim(),
      entryTimestamp: entryTime,
      remarks: String(pickField_(o, ['Remarks']) || ''),
      modifiedBy: modBy || undefined,
      modificationTime: modTime || undefined,
      sheetSyncStatus: 'synced',
    };
  }).filter(function (out) { return Boolean(out.issueNumber || out.itemId); });
}

function normalizeTransferStatusGas_(raw) {
  const clean = String(raw || '').trim().toLowerCase();
  if (clean === 'draft') return 'Draft';
  if (clean === 'pending' || clean === 'pending approval') return 'Pending Approval';
  if (clean === 'approved') return 'Approved';
  if (clean === 'dispatched' || clean === 'in transit' || clean === 'in-transit' || clean === 'dispatched / in transit') {
    return 'Dispatched / In Transit';
  }
  if (clean === 'received' || clean === 'completed' || clean === 'received / completed') {
    return 'Received / Completed';
  }
  if (clean === 'rejected') return 'Rejected';
  if (clean === 'cancelled' || clean === 'canceled') return 'Cancelled';
  return 'Draft';
}

function sanitizeTransferDocLinkGas_(raw) {
  const clean = String(raw || '').trim();
  if (!clean) return '';
  if (clean.indexOf('/api/documents/') === 0 && clean.indexOf('//') !== 0 && clean.indexOf('..') === -1) {
    return clean;
  }
  if (/^https?:\/\//i.test(clean)) return clean;
  return '';
}

function ensureInterProjectTransfersSheet_(ss) {
  const name = STOCK_CONFIG.SHEETS.INTER_PROJECT_TRANSFERS;
  const headers = SHEET_HEADERS[name];
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.getRange(1, 1, 1, headers.length).setValues([headers]);
    sh.setFrozenRows(1);
    sh.getRange(1, 1, 1, headers.length).setFontWeight('bold').setBackground('#0B2345').setFontColor('#FFFFFF');
  } else {
    ensureMissingSheetHeaders_(sh, headers);
  }
  return sh;
}

function readInterProjectTransfers_(ss) {
  const name = STOCK_CONFIG.SHEETS.INTER_PROJECT_TRANSFERS;
  const sh = ss.getSheetByName(name);
  if (!sh || sh.getLastRow() <= 1) return [];
  return getSheetObjects_(ss, name, SHEET_HEADERS[name]).map(function (o) {
    const status = normalizeTransferStatusGas_(pickField_(o, ['Status']));
    const reason = String(pickField_(o, ['Status Reason', 'Rejection Reason', 'Cancellation Reason']) || '').trim();
    const rawCreated = pickField_(o, ['Created Timestamp', 'Entry Timestamp']);
    const createdAt = rawCreated instanceof Date ? rawCreated.toISOString() : String(rawCreated || '').trim();
    const rawMod = pickField_(o, ['Modification Time']);
    const modTime = rawMod instanceof Date ? rawMod.toISOString() : String(rawMod || '').trim();
    const modBy = String(pickField_(o, ['Modified By']) || '').trim();
    const varId = String(pickField_(o, ['Variant ID']) || '').trim();
    const varSku = String(pickField_(o, ['Variant SKU', 'SKU']) || '').trim();
    return {
      transferNumber: String(pickField_(o, ['Transfer Number', 'Transfer No']) || '').trim(),
      transferDate: formatDateCell_(pickField_(o, ['Transfer Date', 'Date'])),
      sourceProjectId: String(pickField_(o, ['Source Project ID']) || '').trim(),
      sourceProjectName: String(pickField_(o, ['Source Project Name']) || '').trim(),
      sourceLocationId: String(pickField_(o, ['Source Location ID']) || '').trim() || undefined,
      sourceLocationName: String(pickField_(o, ['Source Location Name']) || '').trim() || undefined,
      destinationProjectId: String(pickField_(o, ['Destination Project ID']) || '').trim(),
      destinationProjectName: String(pickField_(o, ['Destination Project Name']) || '').trim(),
      destinationLocationId: String(pickField_(o, ['Destination Location ID']) || '').trim() || undefined,
      destinationLocationName: String(pickField_(o, ['Destination Location Name']) || '').trim() || undefined,
      itemId: String(pickField_(o, ['Item ID']) || '').trim(),
      itemCode: String(pickField_(o, ['Item Code']) || '').trim(),
      itemName: String(pickField_(o, ['Item Name']) || '').trim(),
      categoryName: String(pickField_(o, ['Category Name', 'Category']) || '').trim(),
      variantId: varId || undefined,
      variantSku: varSku || undefined,
      sourceAvailableQty: Number(pickField_(o, ['Source Available Qty', 'Source Available Quantity']) || 0),
      transferQuantity: Number(pickField_(o, ['Transfer Quantity', 'Quantity', 'Qty']) || 0),
      unit: String(pickField_(o, ['Unit']) || 'Nos').trim(),
      status: status,
      dispatchedBy: String(pickField_(o, ['Dispatched By']) || '').trim(),
      dispatchDate: formatDateCell_(pickField_(o, ['Dispatch Date'])),
      receivedBy: String(pickField_(o, ['Received By']) || '').trim(),
      receivedDate: formatDateCell_(pickField_(o, ['Received Date'])),
      approvedBy: String(pickField_(o, ['Approved By']) || '').trim(),
      approvalDate: formatDateCell_(pickField_(o, ['Approval Date'])),
      statusReason: reason || undefined,
      rejectionReason: status === 'Rejected' ? (reason || undefined) : undefined,
      cancellationReason: status === 'Cancelled' ? (reason || undefined) : undefined,
      documentLink: sanitizeTransferDocLinkGas_(pickField_(o, ['Document Link'])),
      remarks: String(pickField_(o, ['Remarks']) || ''),
      createdBy: String(pickField_(o, ['Created By', 'Entered By']) || '').trim(),
      createdAt: createdAt,
      modifiedBy: modBy || undefined,
      modificationTime: modTime || undefined,
      relatedIssueNumber: String(pickField_(o, ['Related Issue Number', 'Related Outward Issue Number', 'Issue Number']) || '').trim() || undefined,
      sheetSyncStatus: 'synced',
    };
  }).filter(function (tr) { return Boolean(tr.transferNumber || tr.itemId); });
}

function buildEnrichedTransfers_(ss) {
  const projMap = {};
  readProjects_(ss).forEach(function (p) { projMap[p.projectId] = p.projectName; });
  const itemMap = {};
  readItems_(ss).forEach(function (it) { itemMap[it.itemId] = it; });
  const varMap = {};
  readVariants_(ss).forEach(function (v) { varMap[v.variantId] = v; });
  return readInterProjectTransfers_(ss).map(function (r) {
    const it = itemMap[r.itemId];
    const vr = r.variantId ? varMap[r.variantId] : null;
    return Object.assign({}, r, {
      sourceProjectName: projMap[r.sourceProjectId] || r.sourceProjectName,
      destinationProjectName: projMap[r.destinationProjectId] || r.destinationProjectName,
      itemCode: (it && it.itemCode) || r.itemCode,
      itemName: (it && it.itemName) || r.itemName,
      categoryName: (it && it.categoryName) || r.categoryName,
      unit: (it && it.unit) || r.unit,
      variantSku: (vr && vr.variantSku) || r.variantSku,
    });
  });
}

function readStockSummary_(ss) {
  return getSheetObjects_(ss, STOCK_CONFIG.SHEETS.STOCK_SUMMARY, SHEET_HEADERS['Stock Summary']).map(function (o) {
    return {
      projectId: String(pickField_(o, ['Project ID'])),
      projectName: String(pickField_(o, ['Project Name'])),
      itemId: String(pickField_(o, ['Item ID'])),
      itemCode: String(pickField_(o, ['Item Code'])),
      itemName: String(pickField_(o, ['Item Name'])),
      categoryName: String(pickField_(o, ['Category Name'])),
      unit: String(pickField_(o, ['Unit'])),
      openingQty: Number(pickField_(o, ['Opening Qty'])) || 0,
      totalInwardQty: Number(pickField_(o, ['Total Inward Qty'])) || 0,
      totalOutwardQty: Number(pickField_(o, ['Total Outward Qty'])) || 0,
      stockInHand: Number(pickField_(o, ['Stock in Hand'])) || 0,
      minStockLevel: Number(pickField_(o, ['Minimum Stock Level'])) || 0,
      reorderAlert: String(pickField_(o, ['Reorder Alert']) || ''),
      variantId: String(pickField_(o, ['Variant ID']) || '').trim(),
      variantSku: String(pickField_(o, ['Variant SKU']) || '').trim(),
      brand: String(pickField_(o, ['Brand']) || '').trim(),
      size: String(pickField_(o, ['Size']) || '').trim(),
      color: String(pickField_(o, ['Color']) || '').trim(),
      sleeveType: String(pickField_(o, ['Sleeve Type']) || '').trim(),
    };
  }).filter(function (s) { return Boolean(s.projectId && s.itemId); });
}

function readDocuments_(ss) {
  return getSheetObjects_(ss, STOCK_CONFIG.SHEETS.DOCUMENT_REGISTER, SHEET_HEADERS['Document Register']).map(function (o) {
    const rawUpload = pickField_(o, ['Upload Date & Time', 'Upload Date']);
    return {
      documentId: String(pickField_(o, ['Document ID'])),
      documentType: String(pickField_(o, ['Document Type'])),
      documentNumber: String(pickField_(o, ['Document Number'])),
      documentDate: formatDateCell_(pickField_(o, ['Document Date'])),
      projectId: String(pickField_(o, ['Project ID']) || ''),
      projectName: String(pickField_(o, ['Project Name']) || ''),
      relatedTransactionId: String(pickField_(o, ['Related Transaction ID']) || ''),
      originalFileName: String(pickField_(o, ['Original File Name'])),
      driveFileId: String(pickField_(o, ['Google Drive File ID'])),
      driveUrl: String(pickField_(o, ['Google Drive URL'])),
      uploadDate: rawUpload instanceof Date ? rawUpload.toISOString() : String(rawUpload || ''),
      uploadedBy: String(pickField_(o, ['Uploaded By']) || ''),
      extractionStatus: String(pickField_(o, ['Extraction Status']) || 'Manual'),
      reviewStatus: String(pickField_(o, ['Review Status']) || 'Pending Review'),
      remarks: String(pickField_(o, ['Remarks']) || ''),
    };
  }).filter(function (d) { return Boolean(d.documentId || d.originalFileName); }).reverse();
}

function readUsers_(ss) {
  const permSh = ensureUserPermissionsSheet_(ss);
  if (!permSh || permSh.getLastRow() <= 1) return [];
  const lastLoginByUserId = {};
  const legacySh = ss.getSheetByName(STOCK_CONFIG.SHEETS.USERS);
  if (legacySh && legacySh.getLastRow() > 1) {
    getSheetObjects_(ss, STOCK_CONFIG.SHEETS.USERS, SHEET_HEADERS['User Access']).forEach(function (lo) {
      const uid = String(pickField_(lo, ['User ID']) || '');
      if (uid) lastLoginByUserId[uid] = String(pickField_(lo, ['Last Login Time']) || '');
    });
  }
  return getSheetObjects_(ss, STOCK_CONFIG.SHEETS.USER_PERMISSIONS, SHEET_HEADERS['User Permissions']).map(function (o) {
    const userId = String(pickField_(o, ['User ID']) || '');
    const email = String(pickField_(o, ['User Email', 'Email ID', 'Email']) || '').trim().toLowerCase();
    const role = normalizeRole_(pickField_(o, ['Role']));
    const permission = normalizePermission_(pickField_(o, ['Permission']), role);
    const parsedRemarks = parseRemarksAndModules_(pickField_(o, ['Remarks']));
    const addedDateVal = pickField_(o, ['Created Date', 'Added Date']);
    const modDateVal = pickField_(o, ['Modified Date']);
    const locId = String(pickField_(o, ['Location ID', 'Location']) || '').trim();
    const locName = String(pickField_(o, ['Location Name']) || '').trim();
    const modulePermissions = createEmptyModulePermissions_();
    GRANULAR_PERMISSION_FIELDS_.forEach(function (f) {
      modulePermissions[f.key] = parseSheetBoolean_(pickField_(o, [f.header]));
    });
    const locationPermissions = {};
    parseAssignedLocationTokens_(locId).forEach(function (tok) {
      const k = isAllLocationsToken_(tok) ? '*' : tok.toLowerCase();
      locationPermissions[k] = Object.assign({}, modulePermissions);
    });
    return {
      userId: userId,
      userName: String(pickField_(o, ['User Name', 'Employee Name']) || ''),
      email: email,
      location: locId,
      locationName: locName,
      role: role,
      permission: permission,
      customModules: parsedRemarks.customModules,
      modulePermissions: modulePermissions,
      locationPermissions: locationPermissions,
      department: '',
      activeStatus: String(pickField_(o, ['User Status', 'Status', 'Active Status']) || 'Active'),
      lastLoginTime: lastLoginByUserId[userId] || '',
      addedDate: addedDateVal instanceof Date ? addedDateVal.toISOString() : String(addedDateVal || ''),
      addedBy: String(pickField_(o, ['Created By', 'Added By']) || ''),
      modifiedDate: modDateVal instanceof Date ? modDateVal.toISOString() : String(modDateVal || ''),
      modifiedBy: String(pickField_(o, ['Modified By']) || ''),
      remarks: parsedRemarks.remarks,
    };
  }).filter(function (u) { return Boolean(u.userId || u.email); });
}

function readAuditLogs_(ss) {
  return getSheetObjects_(ss, STOCK_CONFIG.SHEETS.AUDIT_LOG, SHEET_HEADERS['Audit Trail']).map(function (o) {
    const ts = pickField_(o, ['Timestamp']);
    return {
      logId: String(pickField_(o, ['Log ID'])),
      timestamp: ts instanceof Date ? ts.toISOString() : String(ts || ''),
      userId: String(pickField_(o, ['User ID'])),
      userName: String(pickField_(o, ['User Name'])),
      action: String(pickField_(o, ['Action'])),
      entityType: String(pickField_(o, ['Entity Type'])),
      entityId: String(pickField_(o, ['Entity ID'])),
      details: String(pickField_(o, ['Details'])),
    };
  }).filter(function (a) { return Boolean(a.logId || a.action); }).reverse();
}

function readBackups_(ss) {
  return getSheetObjects_(ss, STOCK_CONFIG.SHEETS.BACKUPS, SHEET_HEADERS['Backup Log']).map(function (o) {
    const createdAt = pickField_(o, ['Created At']);
    return {
      backupId: String(pickField_(o, ['Backup ID'])),
      filename: String(pickField_(o, ['Filename'])),
      createdAt: createdAt instanceof Date ? createdAt.toISOString() : String(createdAt || ''),
      createdBy: String(pickField_(o, ['Created By'])),
      status: String(pickField_(o, ['Status'])),
      totalRecords: Number(pickField_(o, ['Total Records'])) || 0,
      notes: String(pickField_(o, ['Notes']) || ''),
      driveFileId: String(pickField_(o, ['Drive File ID']) || ''),
      driveUrl: String(pickField_(o, ['Drive URL']) || ''),
    };
  }).filter(function (b) { return Boolean(b.backupId || b.filename); }).reverse();
}

function readSettings_(ss) {
  const map = {};
  getSheetObjects_(ss, STOCK_CONFIG.SHEETS.SETTINGS, SHEET_HEADERS['System Settings']).forEach(function (o) {
    const k = String(pickField_(o, ['Key']) || '').trim();
    if (k !== '') {
      const v = pickField_(o, ['Value']);
      map[k] = v === undefined || v === null ? '' : String(v);
    }
  });
  return {
    organizationName: map.organizationName || 'Magic Bus India Foundation',
    driveRootFolder: map.driveRootFolder || STOCK_CONFIG.ROOT_FOLDER_NAME,
    databaseFolderId: map.databaseFolderId || getConfiguredDatabaseFolderId_(),
    spreadsheetId: map.spreadsheetId || getConfiguredSpreadsheetId_(),
    appsScriptWebAppUrl: map.appsScriptWebAppUrl || '',
    useAppsScriptBackend: map.useAppsScriptBackend === 'true',
    autoBackupEnabled: map.autoBackupEnabled !== 'false',
    allowAdminNegativeOverride: map.allowAdminNegativeOverride === 'true',
    lastBackupAt: map.lastBackupAt || undefined,
  };
}

/* ============================================================================
 * 5. MASTER DATA CRUD OPERATIONS (EXACT HEADER MAPPING)
 * ==========================================================================*/

function createItem_(ss, data, user) {
  if (!data || !String(data.itemCode || '').trim() || !String(data.itemName || '').trim()) {
    throw new Error('Item Code and Item Name are required.');
  }
  const items = readItems_(ss);
  const codeLower = String(data.itemCode).trim().toLowerCase();
  if (items.some(function (i) { return i.itemCode.toLowerCase() === codeLower; })) {
    throw new Error('Duplicate Item Code "' + data.itemCode + '" already exists.');
  }
  const categories = readCategories_(ss);
  const cat = categories.find(function (c) { return c.categoryId === data.categoryId; });
  const itemId = nextMasterId_('ITM', items.map(function (i) { return i.itemId; }), 4);
  const sh = ss.getSheetByName(STOCK_CONFIG.SHEETS.ITEM_MASTER);

  const itemCode = String(data.itemCode).trim();
  const itemName = String(data.itemName).trim();
  const categoryId = cat ? cat.categoryId : (data.categoryId || 'CAT-0001');
  const categoryName = cat ? cat.categoryName : (data.categoryName || 'General');
  const unit = data.unit || 'Nos';
  const minStockLevel = Number(data.minStockLevel) || 0;
  const reorderLevel = Number(data.reorderLevel) || 0;
  const defaultRate = Number(data.defaultRate) || 0;
  const activeStatus = data.activeStatus || 'Active';
  const remarks = data.remarks || '';
  const variantTracking = String(data.variantTracking || '').trim().toLowerCase() === 'yes' ? 'Yes' : 'No';

  appendRowByHeaders_(sh, SHEET_HEADERS['Item Master'], {
    'Item ID': itemId,
    'Item Code': itemCode,
    'Item Name': itemName,
    'Category ID': categoryId,
    'Category Name': categoryName,
    'Unit': unit,
    'Minimum Stock Level': minStockLevel,
    'Reorder Level': reorderLevel,
    'Default Rate (INR)': defaultRate,
    'Default Rate': defaultRate,
    'Active Status': activeStatus,
    'Active/Inactive': activeStatus,
    'Remarks': remarks,
    'Variant Tracking (Yes/No)': variantTracking,
  });
  appendAudit_(ss, user, 'CREATE_ITEM', 'ItemMaster', itemId, 'Added ' + itemCode + ' (' + itemName + ', Variants: ' + variantTracking + ')');
  refreshStockSummarySheet_(ss);
  return {
    itemId: itemId, itemCode: itemCode, itemName: itemName,
    categoryId: categoryId, categoryName: categoryName, unit: unit,
    minStockLevel: minStockLevel, reorderLevel: reorderLevel,
    defaultRate: defaultRate, activeStatus: activeStatus, remarks: remarks,
    variantTracking: variantTracking,
  };
}

function updateItem_(ss, itemId, data, user) {
  data = data || {};
  const sh = ss.getSheetByName(STOCK_CONFIG.SHEETS.ITEM_MASTER);
  const items = readItems_(ss);
  const objs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.ITEM_MASTER, SHEET_HEADERS['Item Master']);
  const categories = readCategories_(ss);

  for (let i = 0; i < objs.length; i++) {
    const curId = String(pickField_(objs[i], ['Item ID']));
    if (curId === String(itemId)) {
      const existing = items.find(function (it) { return String(it.itemId) === String(itemId); });
      if (!existing) continue;
      if (data.itemCode) {
        const dup = items.some(function (it) {
          return String(it.itemId) !== String(existing.itemId) && it.itemCode.trim().toLowerCase() === String(data.itemCode).trim().toLowerCase();
        });
        if (dup) throw new Error('Duplicate Item Code "' + data.itemCode + '".');
      }
      const cat = data.categoryId ? categories.find(function (c) { return c.categoryId === data.categoryId; }) : null;
      const nextTracking = data.variantTracking !== undefined
        ? (String(data.variantTracking).trim().toLowerCase() === 'yes' ? 'Yes' : 'No')
        : (existing.variantTracking || 'No');
      const updated = {
        itemId: existing.itemId,
        itemCode: data.itemCode !== undefined ? String(data.itemCode).trim() : existing.itemCode,
        itemName: data.itemName !== undefined ? String(data.itemName).trim() : existing.itemName,
        categoryId: cat ? cat.categoryId : (data.categoryId || existing.categoryId),
        categoryName: cat ? cat.categoryName : (data.categoryName || existing.categoryName),
        unit: data.unit !== undefined ? data.unit : existing.unit,
        minStockLevel: data.minStockLevel !== undefined ? Number(data.minStockLevel) : existing.minStockLevel,
        reorderLevel: data.reorderLevel !== undefined ? Number(data.reorderLevel) : existing.reorderLevel,
        defaultRate: data.defaultRate !== undefined ? Number(data.defaultRate) : existing.defaultRate,
        activeStatus: data.activeStatus !== undefined ? data.activeStatus : existing.activeStatus,
        remarks: data.remarks !== undefined ? data.remarks : existing.remarks,
        variantTracking: nextTracking,
      };
      patchRowByHeaders_(sh, objs[i]._rowNumber, SHEET_HEADERS['Item Master'], {
        'Item Code': updated.itemCode,
        'Item Name': updated.itemName,
        'Category ID': updated.categoryId,
        'Category Name': updated.categoryName,
        'Unit': updated.unit,
        'Minimum Stock Level': updated.minStockLevel,
        'Reorder Level': updated.reorderLevel,
        'Default Rate (INR)': updated.defaultRate,
        'Default Rate': updated.defaultRate,
        'Active Status': updated.activeStatus,
        'Active/Inactive': updated.activeStatus,
        'Remarks': updated.remarks,
        'Variant Tracking (Yes/No)': updated.variantTracking,
      });

      const varSh = ss.getSheetByName(STOCK_CONFIG.SHEETS.VARIANT_MASTER);
      if (varSh && varSh.getLastRow() > 1) {
        const varObjs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.VARIANT_MASTER, SHEET_HEADERS['Variant Master']);
        varObjs.forEach(function (vo) {
          if (String(pickField_(vo, ['Item ID'])) === String(itemId)) {
            patchRowByHeaders_(varSh, vo._rowNumber, SHEET_HEADERS['Variant Master'], {
              'Item Code': updated.itemCode,
              'Item Name': updated.itemName,
            });
          }
        });
      }

      appendAudit_(ss, user, 'UPDATE_ITEM', 'ItemMaster', itemId, 'Updated ' + updated.itemCode + ' (Variants: ' + updated.variantTracking + ')');
      refreshStockSummarySheet_(ss);
      return updated;
    }
  }
  throw new Error('Item not found.');
}

function normalizeVariantComboKey_(itemId, brand, size, color, sleeveType, modelSpec) {
  function clean(s) {
    return String(s || '').trim().toLowerCase().replace(/\s+/g, ' ');
  }
  return [clean(itemId), clean(brand), clean(size), clean(color), clean(sleeveType), clean(modelSpec)].join('|');
}

function generateVariantSku_(itemCode, brand, size, color, sleeveType, modelSpec, existingSkus) {
  function seg(v, maxLen) {
    return String(v || '').trim().toUpperCase().replace(/[^A-Z0-9]+/g, '').slice(0, maxLen || 6);
  }
  const parts = [
    seg(itemCode, 10) || 'ITM',
    seg(brand, 6),
    seg(color, 5),
    seg(size, 6),
    seg(sleeveType, 4),
    seg(modelSpec, 6),
  ].filter(Boolean);
  const base = parts.length > 1 ? parts.join('-') : (parts[0] + '-STD');
  const seen = {};
  (existingSkus || []).forEach(function (s) { seen[String(s || '').trim().toLowerCase()] = true; });
  if (!seen[base.toLowerCase()]) return base;
  let seq = 2;
  while (seen[(base + '-' + seq).toLowerCase()]) seq++;
  return base + '-' + seq;
}

function validateVariantCandidate_(candidate, existingVariants, excludeVariantId) {
  const sku = String(candidate.variantSku || '').trim();
  if (!sku) return { valid: false, reason: 'Variant SKU is required.' };
  const hasAttr = Boolean(
    String(candidate.brand || '').trim() ||
    String(candidate.size || '').trim() ||
    String(candidate.color || '').trim() ||
    String(candidate.sleeveType || '').trim() ||
    String(candidate.modelSpec || '').trim()
  );
  if (!hasAttr) {
    return { valid: false, reason: 'Enter at least one variant attribute (Brand, Size, Color, Sleeve Type, or Model/Spec).' };
  }
  const skuLower = sku.toLowerCase();
  for (let i = 0; i < existingVariants.length; i++) {
    const v = existingVariants[i];
    if (excludeVariantId && v.variantId === excludeVariantId) continue;
    if (String(v.variantSku || '').trim().toLowerCase() === skuLower) {
      return { valid: false, reason: 'Duplicate Variant SKU "' + sku + '" already exists.' };
    }
  }
  if ((candidate.activeStatus || 'Active') === 'Active') {
    const key = normalizeVariantComboKey_(candidate.itemId, candidate.brand, candidate.size, candidate.color, candidate.sleeveType, candidate.modelSpec);
    for (let j = 0; j < existingVariants.length; j++) {
      const ev = existingVariants[j];
      if (excludeVariantId && ev.variantId === excludeVariantId) continue;
      if (ev.activeStatus !== 'Active') continue;
      if (normalizeVariantComboKey_(ev.itemId, ev.brand, ev.size, ev.color, ev.sleeveType, ev.modelSpec) === key) {
        return { valid: false, reason: 'An active variant with the exact same attribute combination already exists (' + ev.variantSku + ').' };
      }
    }
  }
  return { valid: true };
}

function createVariant_(ss, data, user) {
  data = data || {};
  const itemId = String(data.itemId || '').trim();
  if (!itemId) throw new Error('Item ID is required.');
  const items = readItems_(ss);
  const item = items.find(function (i) { return i.itemId === itemId; });
  if (!item) throw new Error('Item "' + itemId + '" not found in Item Master.');

  const existing = readVariants_(ss);
  const brand = String(data.brand || '').trim();
  const size = String(data.size || '').trim();
  const color = String(data.color || '').trim();
  const sleeveType = String(data.sleeveType || '').trim();
  const modelSpec = String(data.modelSpec || '').trim();
  const activeStatus = String(data.activeStatus || '').trim().toLowerCase() === 'inactive' ? 'Inactive' : 'Active';
  const variantSku = String(data.variantSku || '').trim() ||
    generateVariantSku_(item.itemCode, brand, size, color, sleeveType, modelSpec, existing.map(function (v) { return v.variantSku; }));

  const check = validateVariantCandidate_({
    itemId: item.itemId, variantSku: variantSku, brand: brand, size: size,
    color: color, sleeveType: sleeveType, modelSpec: modelSpec, activeStatus: activeStatus,
  }, existing, null);
  if (!check.valid) throw new Error(check.reason || 'Invalid variant.');

  const variantId = nextMasterId_('VAR', existing.map(function (v) { return v.variantId; }), 4);
  const createdDate = formatDateCell_(new Date());
  const variant = {
    variantId: variantId,
    itemId: item.itemId,
    itemCode: item.itemCode,
    itemName: item.itemName,
    variantSku: variantSku,
    brand: brand,
    size: size,
    color: color,
    sleeveType: sleeveType,
    modelSpec: modelSpec,
    activeStatus: activeStatus,
    remarks: String(data.remarks || '').trim(),
    createdBy: user.userName,
    createdDate: createdDate,
  };
  appendRowByHeaders_(ss.getSheetByName(STOCK_CONFIG.SHEETS.VARIANT_MASTER), SHEET_HEADERS['Variant Master'], {
    'Variant ID': variant.variantId,
    'Item ID': variant.itemId,
    'Item Code': variant.itemCode,
    'Item Name': variant.itemName,
    'Variant SKU': variant.variantSku,
    'Brand': variant.brand,
    'Size': variant.size,
    'Color': variant.color,
    'Sleeve Type': variant.sleeveType,
    'Model / Specification': variant.modelSpec,
    'Active Status': variant.activeStatus,
    'Remarks': variant.remarks,
    'Created By': variant.createdBy,
    'Created Date': variant.createdDate,
  });
  appendAudit_(ss, user, 'CREATE_VARIANT', 'VariantMaster', variantId, 'Added variant ' + variant.variantSku + ' for ' + item.itemName);
  return variant;
}

function updateVariant_(ss, variantId, data, user) {
  data = data || {};
  const sh = ss.getSheetByName(STOCK_CONFIG.SHEETS.VARIANT_MASTER);
  const existing = readVariants_(ss);
  const objs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.VARIANT_MASTER, SHEET_HEADERS['Variant Master']);
  const items = readItems_(ss);

  for (let i = 0; i < objs.length; i++) {
    if (String(pickField_(objs[i], ['Variant ID'])) === String(variantId)) {
      const cur = existing.find(function (v) { return v.variantId === String(variantId); });
      if (!cur) continue;
      const item = items.find(function (it) { return it.itemId === (data.itemId || cur.itemId); });
      if (!item) throw new Error('Linked item not found.');

      const next = {
        variantId: cur.variantId,
        itemId: item.itemId,
        itemCode: item.itemCode,
        itemName: item.itemName,
        variantSku: data.variantSku !== undefined ? String(data.variantSku).trim() : cur.variantSku,
        brand: data.brand !== undefined ? String(data.brand).trim() : cur.brand,
        size: data.size !== undefined ? String(data.size).trim() : cur.size,
        color: data.color !== undefined ? String(data.color).trim() : cur.color,
        sleeveType: data.sleeveType !== undefined ? String(data.sleeveType).trim() : cur.sleeveType,
        modelSpec: data.modelSpec !== undefined ? String(data.modelSpec).trim() : cur.modelSpec,
        activeStatus: data.activeStatus !== undefined
          ? (String(data.activeStatus).trim().toLowerCase() === 'inactive' ? 'Inactive' : 'Active')
          : cur.activeStatus,
        remarks: data.remarks !== undefined ? String(data.remarks).trim() : cur.remarks,
        createdBy: cur.createdBy,
        createdDate: cur.createdDate,
      };
      const check = validateVariantCandidate_(next, existing, variantId);
      if (!check.valid) throw new Error(check.reason || 'Invalid variant update.');

      patchRowByHeaders_(sh, objs[i]._rowNumber, SHEET_HEADERS['Variant Master'], {
        'Item ID': next.itemId,
        'Item Code': next.itemCode,
        'Item Name': next.itemName,
        'Variant SKU': next.variantSku,
        'Brand': next.brand,
        'Size': next.size,
        'Color': next.color,
        'Sleeve Type': next.sleeveType,
        'Model / Specification': next.modelSpec,
        'Active Status': next.activeStatus,
        'Remarks': next.remarks,
      });

      const txSpecs = [
        STOCK_CONFIG.SHEETS.OPENING_STOCK,
        STOCK_CONFIG.SHEETS.INWARDS_STOCK,
        STOCK_CONFIG.SHEETS.OUTWARDS_STOCK,
      ];
      txSpecs.forEach(function (sheetName) {
        const txSh = ss.getSheetByName(sheetName);
        if (!txSh || txSh.getLastRow() <= 1) return;
        const txObjs = getSheetObjects_(ss, sheetName, SHEET_HEADERS[sheetName]);
        txObjs.forEach(function (row) {
          if (String(pickField_(row, ['Variant ID'])).trim() === String(variantId)) {
            patchRowByHeaders_(txSh, row._rowNumber, SHEET_HEADERS[sheetName], {
              'Variant SKU': next.variantSku,
            });
          }
        });
      });

      appendAudit_(ss, user, 'UPDATE_VARIANT', 'VariantMaster', variantId, 'Updated variant ' + next.variantSku + ' (' + next.activeStatus + ')');
      refreshStockSummarySheet_(ss);
      return next;
    }
  }
  throw new Error('Variant not found.');
}

function resolveLineVariant_(variants, item, rawVariantId, rawVariantSku) {
  const cleanId = String(rawVariantId || '').trim();
  const cleanSku = String(rawVariantSku || '').trim();
  if (cleanId === 'LEGACY-UNSPECIFIED' || cleanSku === 'LEGACY-UNSPECIFIED') {
    if (item.variantTracking === 'Yes') {
      throw new Error('Please select a registered active variant for "' + item.itemName + '" instead of legacy placeholder.');
    }
    return { variantId: 'LEGACY-UNSPECIFIED', variantSku: 'LEGACY-UNSPECIFIED' };
  }
  let matched = null;
  if (cleanId) {
    matched = variants.find(function (v) { return v.variantId === cleanId; });
    if (!matched) throw new Error('Variant ID "' + cleanId + '" not found in Variant Master.');
  } else if (cleanSku) {
    matched = variants.find(function (v) { return String(v.variantSku || '').toLowerCase() === cleanSku.toLowerCase(); });
    if (!matched) throw new Error('Variant SKU "' + cleanSku + '" not found in Variant Master.');
  }
  if (matched) {
    if (matched.itemId !== item.itemId) {
      throw new Error('Variant "' + matched.variantSku + '" belongs to "' + matched.itemName + '", not "' + item.itemName + '".');
    }
    if (matched.activeStatus !== 'Active') {
      throw new Error('Variant "' + matched.variantSku + '" is Inactive and cannot be used in new transactions.');
    }
    return { variantId: matched.variantId, variantSku: matched.variantSku };
  }
  if (item.variantTracking === 'Yes') {
    throw new Error('Variant selection is required for "' + item.itemName + '" because Variant Tracking is enabled.');
  }
  return { variantId: '', variantSku: '' };
}

function assignHistoricalVariant_(ss, data, user) {
  data = data || {};
  const recordType = String(data.recordType || '').trim();
  const recordId = String(data.recordId || '').trim();
  const targetVariantId = String(data.variantId || '').trim();
  if (['OpeningStock', 'InwardsStock', 'OutwardsStock'].indexOf(recordType) === -1 || !recordId || !targetVariantId) {
    throw new Error('recordType (OpeningStock, InwardsStock, OutwardsStock), recordId, and variantId are required.');
  }

  let sheetName = STOCK_CONFIG.SHEETS.OPENING_STOCK;
  let idCol = 'Opening Entry ID';
  if (recordType === 'InwardsStock') {
    sheetName = STOCK_CONFIG.SHEETS.INWARDS_STOCK;
    idCol = 'Inward Entry ID';
  } else if (recordType === 'OutwardsStock') {
    sheetName = STOCK_CONFIG.SHEETS.OUTWARDS_STOCK;
    idCol = 'Issue Number';
  }

  const sh = ss.getSheetByName(sheetName);
  const objs = getSheetObjects_(ss, sheetName, SHEET_HEADERS[sheetName]);
  const targetRow = objs.find(function (o) {
    return String(pickField_(o, [idCol])).trim() === recordId;
  });
  if (!targetRow) throw new Error(recordType + ' record "' + recordId + '" not found.');

  const rowItemId = String(pickField_(targetRow, ['Item ID'])).trim();
  const rowItemName = String(pickField_(targetRow, ['Item Name'])).trim();
  const prevVar = String(pickField_(targetRow, ['Variant ID'])).trim() || '(Unassigned)';

  let nextVarId = 'LEGACY-UNSPECIFIED';
  let nextVarSku = 'LEGACY-UNSPECIFIED';
  if (targetVariantId !== 'LEGACY-UNSPECIFIED') {
    const matched = readVariants_(ss).find(function (v) { return v.variantId === targetVariantId; });
    if (!matched) throw new Error('Variant "' + targetVariantId + '" not found in Variant Master.');
    if (matched.itemId !== rowItemId) {
      throw new Error('Variant "' + matched.variantSku + '" belongs to "' + matched.itemName + '", not "' + rowItemName + '".');
    }
    nextVarId = matched.variantId;
    nextVarSku = matched.variantSku;
  }

  patchRowByHeaders_(sh, targetRow._rowNumber, SHEET_HEADERS[sheetName], {
    'Variant ID': nextVarId,
    'Variant SKU': nextVarSku,
  });
  appendAudit_(
    ss,
    user,
    'MIGRATE_HISTORICAL_VARIANT',
    recordType,
    recordId,
    'Assigned variant ' + prevVar + ' -> ' + nextVarSku + ' (' + nextVarId + '). Reason: ' + (data.auditReason || 'Historical variant migration')
  );
  refreshStockSummarySheet_(ss);
  return { ok: true, recordType: recordType, recordId: recordId, variantId: nextVarId, variantSku: nextVarSku };
}

function createProject_(ss, data, user) {
  if (!data || !String(data.projectId || '').trim() || !String(data.projectName || '').trim()) {
    throw new Error('Project ID and Project Name are required.');
  }
  const projects = readProjects_(ss);
  const projectId = String(data.projectId).trim();
  if (projects.some(function (p) { return p.projectId.toLowerCase() === projectId.toLowerCase(); })) {
    throw new Error('Project ID "' + data.projectId + '" already exists.');
  }
  const project = {
    projectId: projectId,
    projectName: String(data.projectName).trim(),
    funderCode: data.funderCode || '',
    funderName: data.funderName || '',
    sof: data.sof || '',
    location: data.location || '',
    projectedStartDate: data.projectedStartDate || '',
    projectedEndDate: data.projectedEndDate || '',
    department: data.department || '',
    center: data.center || '',
    outreachTarget: Number(data.outreachTarget) || 0,
    totalApprovedBudget: Number(data.totalApprovedBudget) || 0,
    currency: data.currency || 'INR',
    activeStatus: data.activeStatus || 'Active',
    remarks: data.remarks || '',
  };
  appendRowByHeaders_(ss.getSheetByName(STOCK_CONFIG.SHEETS.PROJECT_MASTER), SHEET_HEADERS['Project Master'], {
    'Project ID': project.projectId,
    'Project Name': project.projectName,
    'Funder Code': project.funderCode,
    'Funder Name': project.funderName,
    'SOF': project.sof,
    'Location': project.location,
    'Projected Start Date': project.projectedStartDate,
    'Projected End Date': project.projectedEndDate,
    'Department': project.department,
    'Center': project.center,
    'Outreach / Target': project.outreachTarget,
    'Total Approved Budget': project.totalApprovedBudget,
    'Currency': project.currency,
    'Active Status': project.activeStatus,
    'Remarks': project.remarks,
  });
  appendAudit_(ss, user, 'CREATE_PROJECT', 'ProjectMaster', project.projectId, 'Added project ' + project.projectName);
  refreshStockSummarySheet_(ss);
  return project;
}

function syncProjectNamesAcrossSheets_(ss, projectNameById) {
  if (!projectNameById) return;
  const targetSheets = [
    STOCK_CONFIG.SHEETS.OPENING_STOCK,
    STOCK_CONFIG.SHEETS.INWARDS_STOCK,
    STOCK_CONFIG.SHEETS.OUTWARDS_STOCK,
    STOCK_CONFIG.SHEETS.DOCUMENT_REGISTER,
  ];
  targetSheets.forEach(function (sheetName) {
    const sh = ss.getSheetByName(sheetName);
    if (!sh) return;
    const headers = SHEET_HEADERS[sheetName] || [];
    const objs = getSheetObjects_(ss, sheetName, headers);
    objs.forEach(function (o) {
      const pid = String(pickField_(o, ['Project ID']) || '').trim();
      const nextName = pid ? projectNameById[pid] : '';
      if (!nextName) return;
      const currentName = String(pickField_(o, ['Project Name']) || '').trim();
      if (currentName !== nextName) {
        patchRowByHeaders_(sh, o._rowNumber, headers, {
          'Project Name': nextName,
        });
      }
    });
  });

  const trName = STOCK_CONFIG.SHEETS.INTER_PROJECT_TRANSFERS;
  const trSh = ss.getSheetByName(trName);
  if (trSh && trSh.getLastRow() > 1) {
    const trHeaders = SHEET_HEADERS[trName] || [];
    getSheetObjects_(ss, trName, trHeaders).forEach(function (o) {
      const srcId = String(pickField_(o, ['Source Project ID']) || '').trim();
      const dstId = String(pickField_(o, ['Destination Project ID']) || '').trim();
      const patch = {};
      if (srcId && projectNameById[srcId] && String(pickField_(o, ['Source Project Name']) || '').trim() !== projectNameById[srcId]) {
        patch['Source Project Name'] = projectNameById[srcId];
      }
      if (dstId && projectNameById[dstId] && String(pickField_(o, ['Destination Project Name']) || '').trim() !== projectNameById[dstId]) {
        patch['Destination Project Name'] = projectNameById[dstId];
      }
      if (Object.keys(patch).length > 0) {
        patchRowByHeaders_(trSh, o._rowNumber, trHeaders, patch);
      }
    });
  }
}

function updateProject_(ss, projectId, data, user) {
  data = data || {};
  const sh = ss.getSheetByName(STOCK_CONFIG.SHEETS.PROJECT_MASTER);
  const projects = readProjects_(ss);
  const objs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.PROJECT_MASTER, SHEET_HEADERS['Project Master']);
  for (let i = 0; i < objs.length; i++) {
    if (String(pickField_(objs[i], ['Project ID'])) === String(projectId)) {
      const existing = projects.find(function (p) { return String(p.projectId) === String(projectId); });
      if (!existing) continue;
      const nextName =
        data.projectName !== undefined && String(data.projectName).trim()
          ? String(data.projectName).trim()
          : existing.projectName;
      const updated = {
        projectId: existing.projectId,
        projectName: nextName,
        funderCode: data.funderCode !== undefined ? data.funderCode : existing.funderCode,
        funderName: data.funderName !== undefined ? data.funderName : existing.funderName,
        sof: data.sof !== undefined ? data.sof : existing.sof,
        location: data.location !== undefined ? data.location : existing.location,
        projectedStartDate: data.projectedStartDate !== undefined ? data.projectedStartDate : existing.projectedStartDate,
        projectedEndDate: data.projectedEndDate !== undefined ? data.projectedEndDate : existing.projectedEndDate,
        department: data.department !== undefined ? data.department : existing.department,
        center: data.center !== undefined ? data.center : existing.center,
        outreachTarget: data.outreachTarget !== undefined ? Number(data.outreachTarget) : existing.outreachTarget,
        totalApprovedBudget: data.totalApprovedBudget !== undefined ? Number(data.totalApprovedBudget) : existing.totalApprovedBudget,
        currency: data.currency !== undefined ? data.currency : (existing.currency || 'INR'),
        activeStatus: data.activeStatus !== undefined ? data.activeStatus : existing.activeStatus,
        remarks: data.remarks !== undefined ? data.remarks : (existing.remarks || ''),
      };
      patchRowByHeaders_(sh, objs[i]._rowNumber, SHEET_HEADERS['Project Master'], {
        'Project Name': updated.projectName,
        'Funder Code': updated.funderCode,
        'Funder Name': updated.funderName,
        'SOF': updated.sof,
        'Location': updated.location,
        'Projected Start Date': updated.projectedStartDate,
        'Projected End Date': updated.projectedEndDate,
        'Department': updated.department,
        'Center': updated.center,
        'Outreach / Target': updated.outreachTarget,
        'Total Approved Budget': updated.totalApprovedBudget,
        'Currency': updated.currency,
        'Active Status': updated.activeStatus,
        'Remarks': updated.remarks,
      });
      const cascadeMap = {};
      cascadeMap[updated.projectId] = updated.projectName;
      syncProjectNamesAcrossSheets_(ss, cascadeMap);
      appendAudit_(ss, user, 'UPDATE_PROJECT', 'ProjectMaster', projectId, 'Updated project ' + updated.projectName);
      refreshStockSummarySheet_(ss);
      return updated;
    }
  }
  throw new Error('Project not found.');
}

function importProjects_(ss, rows, user) {
  let added = 0;
  let updated = 0;
  const sh = ss.getSheetByName(STOCK_CONFIG.SHEETS.PROJECT_MASTER);
  const objs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.PROJECT_MASTER, SHEET_HEADERS['Project Master']);
  const toInsert = [];
  const cascadeMap = {};

  rows.forEach(function (row) {
    if (!row.projectId || !row.projectName) return;
    const pid = String(row.projectId).trim();
    const pname = String(row.projectName).trim();
    const match = objs.find(function (o) {
      return String(pickField_(o, ['Project ID'])).trim().toLowerCase() === pid.toLowerCase();
    });
    const record = {
      'Project ID': pid,
      'Project Name': pname,
      'Funder Code': row.funderCode || '',
      'Funder Name': row.funderName || '',
      'SOF': row.sof || '',
      'Location': row.location || '',
      'Projected Start Date': row.projectedStartDate || '',
      'Projected End Date': row.projectedEndDate || '',
      'Department': row.department || '',
      'Center': row.center || '',
      'Outreach / Target': Number(row.outreachTarget) || 0,
      'Total Approved Budget': Number(row.totalApprovedBudget) || 0,
      'Currency': row.currency || 'INR',
      'Active Status': row.activeStatus || 'Active',
      'Remarks': row.remarks || '',
    };
    cascadeMap[pid] = pname;
    if (!match) {
      toInsert.push(record);
      added++;
    } else {
      patchRowByHeaders_(sh, match._rowNumber, SHEET_HEADERS['Project Master'], record);
      updated++;
    }
  });
  if (toInsert.length > 0) {
    appendRowsByHeaders_(sh, SHEET_HEADERS['Project Master'], toInsert);
  }
  if (updated > 0) {
    syncProjectNamesAcrossSheets_(ss, cascadeMap);
  }
  appendAudit_(ss, user, 'IMPORT_PROJECTS_EXCEL', 'ProjectMaster', 'BULK', added + ' added, ' + updated + ' updated');
  refreshStockSummarySheet_(ss);
  return { added: added, updated: updated };
}

function createCategory_(ss, data, user) {
  if (!data || !String(data.categoryName || '').trim()) throw new Error('Category Name is required.');
  const existing = readCategories_(ss);
  const catId = nextMasterId_('CAT', existing.map(function (c) { return c.categoryId; }), 4);
  const cat = {
    categoryId: catId,
    categoryName: String(data.categoryName).trim(),
    description: data.description || '',
    activeStatus: data.activeStatus || 'Active',
  };
  appendRowByHeaders_(ss.getSheetByName(STOCK_CONFIG.SHEETS.CATEGORY_MASTER), SHEET_HEADERS['Category Master'], {
    'Category ID': cat.categoryId,
    'Category Name': cat.categoryName,
    'Description': cat.description,
    'Active Status': cat.activeStatus,
  });
  appendAudit_(ss, user, 'CREATE_CATEGORY', 'CategoryMaster', catId, 'Added ' + cat.categoryName);
  return cat;
}

function createUnit_(ss, data) {
  if (!data || !String(data.unitCode || '').trim() || !String(data.unitName || '').trim()) {
    throw new Error('Unit Code and Unit Name are required.');
  }
  const existing = readUnits_(ss);
  if (existing.some(function (u) { return u.unitCode.toLowerCase() === String(data.unitCode).trim().toLowerCase(); })) {
    throw new Error('Unit Code already exists.');
  }
  const unit = {
    unitCode: String(data.unitCode).trim(),
    unitName: String(data.unitName).trim(),
    description: data.description || '',
    activeStatus: data.activeStatus || 'Active',
  };
  appendRowByHeaders_(ss.getSheetByName(STOCK_CONFIG.SHEETS.UNIT_MASTER), SHEET_HEADERS['Unit Master'], {
    'Unit Code': unit.unitCode,
    'Unit Name': unit.unitName,
    'Description': unit.description,
    'Active Status': unit.activeStatus,
  });
  return unit;
}

function createEmployee_(ss, data, user) {
  if (!data || !String(data.employeeId || '').trim() || !String(data.employeeName || '').trim()) {
    throw new Error('Employee ID and Employee Name are required.');
  }
  const existing = readEmployees_(ss);
  const empId = String(data.employeeId).trim();
  if (existing.some(function (e) { return e.employeeId.toLowerCase() === empId.toLowerCase(); })) {
    throw new Error('Employee ID already exists.');
  }
  const emp = {
    employeeId: empId,
    employeeName: String(data.employeeName).trim(),
    designation: data.designation || '',
    department: data.department || '',
    location: data.location || '',
    contact: data.contact || '',
    activeStatus: data.activeStatus || 'Active',
    remarks: data.remarks || '',
  };
  appendRowByHeaders_(ss.getSheetByName(STOCK_CONFIG.SHEETS.EMPLOYEE_MASTER), SHEET_HEADERS['Employee Master'], {
    'Employee ID': emp.employeeId,
    'Employee Name': emp.employeeName,
    'Designation': emp.designation,
    'Department': emp.department,
    'Location': emp.location,
    'Mobile / Email': emp.contact,
    'Active Status': emp.activeStatus,
    'Remarks': emp.remarks,
  });
  appendAudit_(ss, user, 'CREATE_EMPLOYEE', 'EmployeeMaster', emp.employeeId, 'Added ' + emp.employeeName);
  return emp;
}

function updateEmployee_(ss, employeeId, data, user) {
  const id = String(employeeId || (data && data.employeeId) || '').trim();
  if (!id) throw new Error('Employee ID is required.');
  const sh = ss.getSheetByName(STOCK_CONFIG.SHEETS.EMPLOYEE_MASTER);
  const headers = SHEET_HEADERS['Employee Master'];
  const objs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.EMPLOYEE_MASTER, headers);
  const existingList = readEmployees_(ss);
  const existing = existingList.find(function (e) { return String(e.employeeId || '').trim().toLowerCase() === id.toLowerCase(); });
  const rowObj = objs.find(function (o) { return String(pickField_(o, ['Employee ID']) || '').trim().toLowerCase() === id.toLowerCase(); });
  if (!existing || !rowObj) throw new Error('Employee not found: ' + id);
  const nextName = data && data.employeeName !== undefined ? String(data.employeeName).trim().replace(/\s+/g, ' ') : existing.employeeName;
  if (!nextName || nextName.length > 160) throw new Error('Employee Name is required (max 160 characters).');
  const updated = {
    employeeId: existing.employeeId,
    employeeName: nextName,
    designation: data && data.designation !== undefined ? String(data.designation).trim() : (existing.designation || ''),
    department: data && data.department !== undefined ? String(data.department).trim() : (existing.department || ''),
    location: data && data.location !== undefined ? String(data.location).trim() : (existing.location || ''),
    contact: data && data.contact !== undefined ? String(data.contact).trim() : (existing.contact || ''),
    activeStatus: data && data.activeStatus === 'Inactive' ? 'Inactive' : (data && data.activeStatus === 'Active' ? 'Active' : (existing.activeStatus || 'Active')),
    remarks: data && data.remarks !== undefined ? String(data.remarks).trim() : (existing.remarks || ''),
  };
  patchRowByHeaders_(sh, rowObj._rowNumber, headers, {
    'Employee Name': updated.employeeName,
    'Designation': updated.designation,
    'Department': updated.department,
    'Location': updated.location,
    'Mobile / Email': updated.contact,
    'Active Status': updated.activeStatus,
    'Remarks': updated.remarks,
  });
  if (updated.employeeName !== existing.employeeName) {
    const outSh = ss.getSheetByName(STOCK_CONFIG.SHEETS.OUTWARDS_STOCK);
    if (outSh && outSh.getLastRow() > 1) {
      const outHeaders = SHEET_HEADERS['Outwards Stock'];
      const outObjs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.OUTWARDS_STOCK, outHeaders);
      outObjs.forEach(function (to) {
        if (String(pickField_(to, ['Employee ID']) || '').trim().toLowerCase() === id.toLowerCase()) {
          patchRowByHeaders_(outSh, to._rowNumber, outHeaders, {
            'Issued To': sanitizeOutwardSheetText_(updated.employeeName),
          });
        }
      });
    }
  }
  appendAudit_(ss, user, 'UPDATE_EMPLOYEE', 'EmployeeMaster', updated.employeeId, 'Updated ' + updated.employeeName);
  return updated;
}

function deleteEmployee_(ss, employeeId, user) {
  const id = String(employeeId || '').trim();
  if (!id) throw new Error('Employee ID is required.');
  const sh = ss.getSheetByName(STOCK_CONFIG.SHEETS.EMPLOYEE_MASTER);
  const headers = SHEET_HEADERS['Employee Master'];
  const objs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.EMPLOYEE_MASTER, headers);
  const rowObj = objs.find(function (o) { return String(pickField_(o, ['Employee ID']) || '').trim().toLowerCase() === id.toLowerCase(); });
  if (!rowObj) throw new Error('Employee not found: ' + id);
  const deletedName = String(pickField_(rowObj, ['Employee Name']) || '').trim();
  sh.deleteRow(rowObj._rowNumber);
  invalidateSheetCache_(STOCK_CONFIG.SHEETS.EMPLOYEE_MASTER);
  appendAudit_(ss, user, 'DELETE_EMPLOYEE', 'EmployeeMaster', id, 'Deleted ' + (deletedName || id));
  return { ok: true, deletedEmployeeId: id, deletedEmployeeName: deletedName };
}

/* ============================================================================
 * 6. OPENING STOCK, INWARDS (GRN) & OUTWARDS (ISSUE) TRANSACTIONS
 * ==========================================================================*/

function addOpeningStock_(ss, data, user) {
  if (!data || !data.openingDate || !data.projectId || !data.lines || !data.lines.length) {
    throw new Error('Opening date, project, and at least one item line are required.');
  }
  const project = readProjects_(ss).find(function (p) { return p.projectId === data.projectId; });
  if (!project) throw new Error('Selected project not found.');

  const items = readItems_(ss);
  const variants = readVariants_(ss);
  const locations = readLocations_(ss);
  const sh = ss.getSheetByName(STOCK_CONFIG.SHEETS.OPENING_STOCK);
  ensureMissingSheetHeaders_(sh, SHEET_HEADERS['Opening Stock']);
  const existingIds = readOpeningStock_(ss).map(function (o) { return o.openingEntryId; });
  const now = new Date().toISOString();
  const rowsToInsert = [];

  data.lines.forEach(function (line) {
    const item = items.find(function (i) { return i.itemId === line.itemId; });
    if (!item) throw new Error('Item not found: ' + line.itemId);
    const loc = resolveActiveLocationGas_(locations, line.locationId || data.locationId, 'Location');
    const resolvedVar = resolveLineVariant_(variants, item, line.variantId, line.variantSku);
    const qty = Number(line.itemQuantity);
    if (isNaN(qty) || qty < 0) throw new Error('Invalid quantity for ' + item.itemName);

    const entryId = nextMasterId_('OPN', existingIds, 4);
    existingIds.push(entryId);

    rowsToInsert.push({
      'Opening Entry ID': entryId,
      'Opening Date': data.openingDate,
      'Project ID': project.projectId,
      'Project Name': project.projectName,
      'Item ID': item.itemId,
      'Item Code': item.itemCode,
      'Item Name': item.itemName,
      'Category Name': item.categoryName,
      'Item Quantity': qty,
      'Unit': item.unit,
      'Remarks': line.remarks || data.remarks || '',
      'Entered By': user.userName,
      'Entry Timestamp': now,
      'Variant ID': resolvedVar.variantId || '',
      'Variant SKU': resolvedVar.variantSku || '',
      'Location ID': loc.locationId,
      'Location Name': sanitizeOutwardSheetText_(loc.locationName),
    });
  });

  if (rowsToInsert.length > 0) {
    appendRowsByHeaders_(sh, SHEET_HEADERS['Opening Stock'], rowsToInsert);
  }
  appendAudit_(ss, user, 'ADD_OPENING_STOCK', 'OpeningStock', project.projectId, 'Added ' + rowsToInsert.length + ' line(s)');
  refreshStockSummarySheet_(ss);
  return { count: rowsToInsert.length };
}

function editOpeningStock_(ss, openingEntryId, data, user) {
  data = data || {};
  const sh = ss.getSheetByName(STOCK_CONFIG.SHEETS.OPENING_STOCK);
  ensureMissingSheetHeaders_(sh, SHEET_HEADERS['Opening Stock']);
  const entries = readOpeningStock_(ss);
  const objs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.OPENING_STOCK, SHEET_HEADERS['Opening Stock']);
  for (let i = 0; i < objs.length; i++) {
    if (String(pickField_(objs[i], ['Opening Entry ID'])) === String(openingEntryId)) {
      const existing = entries.find(function (e) { return String(e.openingEntryId) === String(openingEntryId); });
      if (!existing) continue;
      const prevQty = existing.itemQuantity;
      const nextQty = Number(data.itemQuantity);
      if (isNaN(nextQty) || nextQty < 0) throw new Error('Opening quantity must be 0 or positive.');

      const patch = { 'Item Quantity': nextQty };
      if (data.locationId !== undefined && String(data.locationId).trim() !== '') {
        const nextLoc = resolveActiveLocationGas_(readLocations_(ss), data.locationId, 'Location');
        patch['Location ID'] = nextLoc.locationId;
        patch['Location Name'] = sanitizeOutwardSheetText_(nextLoc.locationName);
      }
      if (data.remarks !== undefined) patch['Remarks'] = data.remarks;
      patchRowByHeaders_(sh, objs[i]._rowNumber, SHEET_HEADERS['Opening Stock'], patch);

      appendAudit_(
        ss, user, 'EDIT_OPENING_STOCK', 'OpeningStock', openingEntryId,
        'Modified qty from ' + prevQty + ' to ' + nextQty + '. Reason: ' + (data.auditReason || 'Admin correction')
      );
      refreshStockSummarySheet_(ss);
      return { openingEntryId: openingEntryId, itemQuantity: nextQty };
    }
  }
  throw new Error('Opening entry not found.');
}

function createInward_(ss, data, user) {
  if (!data || !data.grnDate || !data.projectId || !data.lines || !data.lines.length) {
    throw new Error('GRN date, project, and at least one item line are required.');
  }
  const project = readProjects_(ss).find(function (p) { return p.projectId === data.projectId; });
  if (!project) throw new Error('Selected project not found.');
  const receivingLoc = resolveActiveLocationGas_(readLocations_(ss), data.locationId, 'Receiving Location');

  const items = readItems_(ss);
  const variants = readVariants_(ss);
  const existingInwards = readInwardsStock_(ss);
  const existingIds = existingInwards.map(function (r) { return r.inwardEntryId; });
  const grnNo = (data.grnNo && String(data.grnNo).trim()) || generateSequentialNumber_(ss, 'GRN', data.grnDate);
  const now = new Date().toISOString();
  const status = data.postingStatus || 'Confirmed';
  const rowsToInsert = [];

  data.lines.forEach(function (line) {
    const item = items.find(function (i) { return i.itemId === line.itemId; });
    if (!item) throw new Error('Item not found: ' + line.itemId);
    const resolvedVar = resolveLineVariant_(variants, item, line.variantId, line.variantSku);
    const recQty = Number(line.receivedQuantity);
    if (isNaN(recQty) || recQty <= 0) throw new Error('Received qty must be > 0 for ' + item.itemName);

    const hasAcc = line.acceptedQuantity !== undefined && line.acceptedQuantity !== null && String(line.acceptedQuantity).trim() !== '';
    const accQty = hasAcc ? Number(line.acceptedQuantity) : recQty;
    if (isNaN(accQty) || accQty < 0 || accQty > recQty) {
      throw new Error('Accepted qty for ' + item.itemName + ' must be between 0 and Received qty (' + recQty + ').');
    }
    const hasRej = line.rejectedQuantity !== undefined && line.rejectedQuantity !== null && String(line.rejectedQuantity).trim() !== '';
    const rejQty = hasRej ? Number(line.rejectedQuantity) : Number(Math.max(0, recQty - accQty).toFixed(4));
    if (isNaN(rejQty) || rejQty < 0 || accQty + rejQty > recQty + 0.0001) {
      throw new Error('Accepted + Rejected qty cannot exceed Received qty for ' + item.itemName);
    }

    const dup = existingInwards.some(function (row) {
      if (row.postingStatus === 'Cancelled') return false;
      const sameVar = String(row.variantId || '').trim() === String(resolvedVar.variantId || '').trim();
      if (row.grnNo.toLowerCase() === grnNo.toLowerCase() && row.itemId === item.itemId && sameVar) return true;
      if (
        data.vendorInvoiceNo && data.poNo &&
        row.vendorInvoiceNo.toLowerCase() === String(data.vendorInvoiceNo).trim().toLowerCase() &&
        row.poNo.toLowerCase() === String(data.poNo).trim().toLowerCase() &&
        row.projectId === project.projectId && row.itemId === item.itemId && sameVar
      ) return true;
      return false;
    });
    if (dup) throw new Error('Duplicate inward transaction detected for ' + item.itemName + (resolvedVar.variantSku ? ' (' + resolvedVar.variantSku + ')' : ''));

    const hasExplicitRate = line.unitRate !== undefined && line.unitRate !== null && String(line.unitRate).trim() !== '';
    const rate = hasExplicitRate ? Number(line.unitRate) : (Number(item.defaultRate) || 0);
    if (isNaN(rate) || rate < 0) throw new Error('Invalid unit rate for ' + item.itemName);
    const hasExplicitGst = line.gstRate !== undefined && line.gstRate !== null && String(line.gstRate).trim() !== '';
    const gstRate = hasExplicitGst ? Number(line.gstRate) : 0;
    if (isNaN(gstRate) || gstRate < 0) throw new Error('Invalid GST rate for ' + item.itemName);
    const base = accQty * rate;
    const gstAmt = Number(((base * gstRate) / 100).toFixed(2));
    const lineAmt = Number((base + gstAmt).toFixed(2));

    const inwardId = nextMasterId_('INW', existingIds, 4);
    existingIds.push(inwardId);
    existingInwards.push({
      inwardEntryId: inwardId,
      grnNo: grnNo,
      poNo: data.poNo || '',
      vendorInvoiceNo: data.vendorInvoiceNo || '',
      projectId: project.projectId,
      itemId: item.itemId,
      variantId: resolvedVar.variantId || '',
      postingStatus: status,
    });

    const hasOrdQty = line.orderedQuantity !== undefined && line.orderedQuantity !== null && String(line.orderedQuantity).trim() !== '';
    rowsToInsert.push({
      'Inward Entry ID': inwardId,
      'GRN Date': data.grnDate,
      'GRN No': grnNo,
      'PO No': data.poNo || '',
      'PO Date': data.poDate || '',
      'Project ID': project.projectId,
      'Project Name': project.projectName,
      'Vendor Name': data.vendorName || '',
      'Vendor Invoice No': data.vendorInvoiceNo || '',
      'Item ID': item.itemId,
      'Item Code': item.itemCode,
      'Item Name': item.itemName,
      'Category Name': item.categoryName,
      'Ordered Quantity': hasOrdQty ? Number(line.orderedQuantity) : '',
      'Received Quantity': recQty,
      'Accepted Quantity': accQty,
      'Rejected Quantity': rejQty,
      'Unit': item.unit,
      'Unit Rate (INR)': rate,
      'Unit Rate': rate,
      'GST Rate (%)': gstRate,
      'GST Rate': gstRate,
      'GST Amount (INR)': gstAmt,
      'GST Amount': gstAmt,
      'Line Amount (INR)': lineAmt,
      'Line Amount': lineAmt,
      'Receiving Location': sanitizeOutwardSheetText_(receivingLoc.locationName),
      'Location ID': receivingLoc.locationId,
      'Document Link': data.documentLink || '',
      'Posting Status': status,
      'Entered By': user.userName,
      'Entry Timestamp': now,
      'Modified By': '',
      'Modification Time': '',
      'Remarks': line.remarks || data.remarks || '',
      'Variant ID': resolvedVar.variantId || '',
      'Variant SKU': resolvedVar.variantSku || '',
    });
  });

  const sh = ss.getSheetByName(STOCK_CONFIG.SHEETS.INWARDS_STOCK);
  ensureMissingSheetHeaders_(sh, SHEET_HEADERS['Inwards Stock']);
  appendRowsByHeaders_(sh, SHEET_HEADERS['Inwards Stock'], rowsToInsert);

  appendAudit_(
    ss, user, status === 'Confirmed' ? 'CONFIRM_GRN' : 'SAVE_GRN_DRAFT',
    'InwardsStock', grnNo, status + ' GRN ' + grnNo + ' (' + rowsToInsert.length + ' lines)'
  );
  if (status === 'Confirmed') {
    refreshStockSummarySheet_(ss);
  }
  return { grnNo: grnNo, count: rowsToInsert.length };
}

function updateInwardStatus_(ss, inwardEntryId, data, user) {
  data = data || {};
  const sh = ss.getSheetByName(STOCK_CONFIG.SHEETS.INWARDS_STOCK);
  const inwards = readInwardsStock_(ss);
  const objs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.INWARDS_STOCK, SHEET_HEADERS['Inwards Stock']);
  for (let i = 0; i < objs.length; i++) {
    if (String(pickField_(objs[i], ['Inward Entry ID'])) === String(inwardEntryId)) {
      const existing = inwards.find(function (r) { return String(r.inwardEntryId) === String(inwardEntryId); });
      if (!existing) continue;
      if (existing.postingStatus === 'Confirmed' && user.role !== 'Administrator') {
        throw new Error('Only Administrators can modify or cancel a Confirmed GRN.');
      }
      const patch = {
        'Posting Status': data.postingStatus,
      };
      let nextRec = existing.receivedQuantity;
      let nextAcc = existing.acceptedQuantity !== undefined ? existing.acceptedQuantity : existing.receivedQuantity;
      if (data.receivedQuantity !== undefined) {
        const q = Number(data.receivedQuantity);
        if (isNaN(q) || q <= 0) throw new Error('Quantity must be greater than 0.');
        nextRec = q;
        patch['Received Quantity'] = q;
        if (data.acceptedQuantity === undefined && existing.acceptedQuantity === undefined) {
          nextAcc = q;
          patch['Accepted Quantity'] = q;
          patch['Rejected Quantity'] = 0;
        }
      }
      if (data.acceptedQuantity !== undefined) {
        const a = Number(data.acceptedQuantity);
        if (isNaN(a) || a < 0 || a > nextRec) throw new Error('Accepted qty must be between 0 and Received qty.');
        nextAcc = a;
        patch['Accepted Quantity'] = a;
        patch['Rejected Quantity'] = data.rejectedQuantity !== undefined
          ? Number(data.rejectedQuantity)
          : Number(Math.max(0, nextRec - a).toFixed(4));
      }
      const rate = existing.unitRate || 0;
      const gst = existing.gstRate || 0;
      const base = nextAcc * rate;
      const gstAmt = Number(((base * gst) / 100).toFixed(2));
      const lineAmt = Number((base + gstAmt).toFixed(2));
      patch['GST Amount (INR)'] = gstAmt;
      patch['GST Amount'] = gstAmt;
      patch['Line Amount (INR)'] = lineAmt;
      patch['Line Amount'] = lineAmt;

      if (data.remarks !== undefined) patch['Remarks'] = data.remarks;
      patch['Modified By'] = user.userName;
      patch['Modification Time'] = new Date().toISOString();
      patchRowByHeaders_(sh, objs[i]._rowNumber, SHEET_HEADERS['Inwards Stock'], patch);

      appendAudit_(ss, user, 'INWARD_' + String(data.postingStatus).toUpperCase(), 'InwardsStock', existing.grnNo, 'Updated ' + inwardEntryId + ' to ' + data.postingStatus);
      refreshStockSummarySheet_(ss);
      return { inwardEntryId: inwardEntryId, postingStatus: data.postingStatus };
    }
  }
  throw new Error('Inward entry not found.');
}

function sanitizeOutwardSheetText_(val) {
  const str = String(val === undefined || val === null ? '' : val);
  if (/^[=+\-@\t\r]/.test(str)) return "'" + str;
  return str;
}

function buildOutwardSheetRowObj_(entry) {
  const rawDoc = String(entry.documentLink || '').trim();
  const safeDoc =
    !rawDoc ||
    /^https?:\/\//i.test(rawDoc) ||
    (rawDoc.indexOf('/api/documents/') === 0 && rawDoc.indexOf('..') === -1)
      ? rawDoc
      : '';
  return {
    'Issue Number': String(entry.issueNumber || '').trim(),
    'Requisition No': sanitizeOutwardSheetText_(entry.requisitionNo || ''),
    'Requisition Date': String(entry.requisitionDate || '').trim(),
    'Project ID': String(entry.projectId || '').trim(),
    'Project Name': sanitizeOutwardSheetText_(entry.projectName || ''),
    'Issues To / Employee Name': sanitizeOutwardSheetText_(entry.employeeName || ''),
    'Employee Name': sanitizeOutwardSheetText_(entry.employeeName || ''),
    'Employee ID': String(entry.employeeId || '').trim(),
    'Item ID': String(entry.itemId || '').trim(),
    'Item Code': String(entry.itemCode || '').trim(),
    'Item Name': sanitizeOutwardSheetText_(entry.itemName || ''),
    'Category Name': sanitizeOutwardSheetText_(entry.categoryName || ''),
    'Variant ID': String(entry.variantId || '').trim(),
    'Variant SKU': sanitizeOutwardSheetText_(entry.variantSku || ''),
    'Required Quantity': Number(entry.requiredQuantity) || 0,
    'Issued Quantity': Number(entry.issuedQuantity) || 0,
    'Unit': sanitizeOutwardSheetText_(entry.unit || ''),
    'Issue Date / Dispatch Date': String(entry.dispatchDate || '').trim(),
    'Dispatch Date': String(entry.dispatchDate || '').trim(),
    'Approved By': sanitizeOutwardSheetText_(entry.approvedBy || ''),
    'Approval Status': normalizeOutwardApprovalGas_(entry.approvalStatus),
    'Dispatch Status': normalizeOutwardDispatchGas_(entry.dispatchStatus),
    'Received Date': String(entry.receivedDate || '').trim(),
    'Document Link': safeDoc,
    'Entered By': sanitizeOutwardSheetText_(entry.enteredBy || ''),
    'Entry Timestamp': String(entry.entryTimestamp || '').trim(),
    'Remarks': sanitizeOutwardSheetText_(entry.remarks || ''),
    'Modified By': sanitizeOutwardSheetText_(entry.modifiedBy || ''),
    'Modification Time': String(entry.modificationTime || '').trim(),
    'Location ID': String(entry.locationId || '').trim(),
    'Location Name': sanitizeOutwardSheetText_(entry.locationName || ''),
  };
}

function createOutward_(ss, data, user) {
  if (!data || !data.requisitionDate || !data.projectId || !data.employeeId || !data.lines || !data.lines.length) {
    throw new Error('Requisition date, project, employee, and item lines are required.');
  }
  const db = buildFullDatabasePayload_(ss);
  const project = db.projects.find(function (p) { return p.projectId === data.projectId; });
  if (!project) throw new Error('Selected project not found.');
  const receivingLoc = resolveActiveLocationGas_(db.locations || [], data.locationId, 'Receiving Location');
  const emp = db.employees.find(function (e) { return e.employeeId === data.employeeId; });
  if (!emp) throw new Error('Selected employee not found.');

  const hasAnyAllocations = data.lines.some(function (l) {
    return l && Array.isArray(l.transferAllocations) && l.transferAllocations.length > 0;
  });
  const shouldDispatch = Boolean(data.confirmDispatchNow);
  if (shouldDispatch && hasAnyAllocations) {
    throw new Error('Save the requisition with shortage transfers first, or post the transfer before issuing.');
  }
  const existingOutwards = db.outwardsStock.slice();
  const existingIssueNos = existingOutwards.map(function (o) { return o.issueNumber; });
  const existingTransfers = (db.interProjectTransfers || []).slice();
  const transferNumberPool = existingTransfers.map(function (t) { return t.transferNumber; });
  const now = new Date().toISOString();
  const rowsToInsert = [];
  const createdEntries = [];
  const createdTransfers = [];
  const transferRowsToInsert = [];
  const issueNumbers = [];
  const allocatedByVariant = {};
  const stagedByDonorKey = {};
  const explicitDocLink = String(data.documentLink || '').trim();
  const batchReqNo =
    (data.requisitionNo && String(data.requisitionNo).trim()) ||
    generateNextRequisitionNo_(
      existingOutwards.map(function (o) { return o.requisitionNo; }),
      4
    );
  let firstIssueNumber = '';
  const openOutgoingStatuses = { 'Draft': true, 'Pending Approval': true, 'Approved': true };
  const activeLinkedStatuses = { 'Draft': true, 'Pending Approval': true, 'Approved': true, 'Dispatched / In Transit': true };

  data.lines.forEach(function (line) {
    const item = db.items.find(function (i) { return i.itemId === line.itemId; });
    if (!item) throw new Error('Item not found: ' + line.itemId);
    const resolvedVar = resolveLineVariant_(db.variants || [], item, line.variantId, line.variantSku);

    const stock = calculateProjectLocationItemBalanceGas_(project.projectId, receivingLoc.locationId, item.itemId, db, resolvedVar.variantId);
    const reqQty = Number(line.requiredQuantity);
    const hasIssued = line.issuedQuantity !== undefined && line.issuedQuantity !== null && String(line.issuedQuantity).trim() !== '';
    const issQty = hasIssued ? Number(line.issuedQuantity) : 0;
    if (isNaN(reqQty) || reqQty <= 0 || isNaN(issQty) || issQty < 0) throw new Error('Invalid quantities for ' + item.itemName);
    if (issQty > reqQty) throw new Error('Issued qty cannot exceed required qty for ' + item.itemName);

    const allocKey = item.itemId + '::' + (resolvedVar.variantId || '');
    const alreadyAllocated = allocatedByVariant[allocKey] || 0;
    const availableStock = Number((stock.closingStock - alreadyAllocated).toFixed(4));

    const requestedIssue = line.issueNumber ? String(line.issueNumber).trim() : '';
    const issueNumber =
      requestedIssue && existingIssueNos.indexOf(requestedIssue) === -1
        ? requestedIssue
        : computeNextSeqFromList_('ISS', existingIssueNos, data.dispatchDate || data.requisitionDate);
    if (!firstIssueNumber) firstIssueNumber = issueNumber;

    const dup = existingOutwards.some(function (row) {
      if (String(row.issueNumber || '').trim().toLowerCase() === issueNumber.toLowerCase()) return true;
      if (row.dispatchStatus === 'Cancelled' || row.approvalStatus === 'Rejected') return false;
      const sameTarget =
        row.projectId === project.projectId &&
        row.itemId === item.itemId &&
        String(row.variantId || '').trim() === String(resolvedVar.variantId || '').trim();
      if (!sameTarget) return false;
      if (batchReqNo && String(row.requisitionNo || '').trim().toLowerCase() === batchReqNo.toLowerCase()) return true;
      if (explicitDocLink && String(row.documentLink || '').trim().toLowerCase() === explicitDocLink.toLowerCase()) return true;
      return false;
    });
    if (dup) {
      throw new Error(
        'Duplicate outward transaction detected for ' +
          item.itemName +
          (resolvedVar.variantSku ? ' (' + resolvedVar.variantSku + ')' : '') +
          ' under ' + batchReqNo
      );
    }

    if (shouldDispatch && issQty > availableStock + 1e-6) {
      throw new Error(
        'Insufficient stock at ' + receivingLoc.locationName + ' for ' + item.itemName +
        (resolvedVar.variantSku ? ' (' + resolvedVar.variantSku + ')' : '') +
        ': available ' + availableStock + ', issued ' + issQty +
        '. Save as a Pending Requisition and use "Select Stock from Other Projects" to transfer the shortage first.'
      );
    }
    allocatedByVariant[allocKey] = alreadyAllocated + issQty;

    const lineAllocs = Array.isArray(line.transferAllocations) ? line.transferAllocations : [];
    if (lineAllocs.length > 0) {
      const shortage = Number(Math.max(0, reqQty - availableStock).toFixed(4));
      if (shortage <= 1e-6) {
        throw new Error('No shortage remains for ' + item.itemName + '.');
      }
      const seenSources = {};
      let totalAlloc = 0;
      const trfDate = String(data.requisitionDate || now.slice(0, 10)).trim();
      for (let a = 0; a < lineAllocs.length; a++) {
        const rawAlloc = lineAllocs[a] || {};
        const srcId = String(rawAlloc.sourceProjectId || '').trim();
        const srcLocIdRaw = String(rawAlloc.sourceLocationId || '').trim();
        const srcLoc = srcLocIdRaw ? resolveActiveLocationGas_(db.locations || [], srcLocIdRaw, 'Source Location') : { locationId: '', locationName: '' };
        const tQty = Number(rawAlloc.transferQuantity);
        if (!srcId) {
          throw new Error('Source Project is required for transfer allocation.');
        }
        if (srcId === project.projectId && srcLoc.locationId === receivingLoc.locationId) {
          throw new Error('Source Project/Location must differ from destination Project/Location.');
        }
        const routeKey = srcId + '::' + srcLoc.locationId;
        if (seenSources[routeKey]) {
          throw new Error('Duplicate source route selected for ' + item.itemName + '.');
        }
        seenSources[routeKey] = true;
        if (isNaN(tQty) || !isFinite(tQty) || tQty <= 0) {
          throw new Error('Transfer quantity must be greater than 0.');
        }
        const srcProj = db.projects.find(function (p) { return p.projectId === srcId; });
        if (!srcProj) throw new Error('Source Project not found: ' + srcId);
        const dupTrf = existingTransfers.some(function (t) {
          return activeLinkedStatuses[normalizeTransferStatusGas_(t.status)] &&
            String(t.relatedIssueNumber || '').trim().toLowerCase() === issueNumber.toLowerCase() &&
            t.sourceProjectId === srcId &&
            String(t.sourceLocationId || '').trim() === srcLoc.locationId &&
            t.destinationProjectId === project.projectId &&
            String(t.destinationLocationId || '').trim() === receivingLoc.locationId &&
            t.itemId === item.itemId &&
            String(t.variantId || '').trim() === String(resolvedVar.variantId || '').trim();
        });
        if (dupTrf) {
          throw new Error('Duplicate active transfer from ' + srcId + ' for ' + issueNumber + '.');
        }
        const srcStock = calculateProjectLocationItemBalanceGas_(srcId, srcLoc.locationId, item.itemId, db, resolvedVar.variantId);
        let openOut = 0;
        for (let tIdx = 0; tIdx < (db.interProjectTransfers || []).length; tIdx++) {
          const et = db.interProjectTransfers[tIdx];
          if (
            et.sourceProjectId === srcId &&
            resolveEntryLocationKeyGas_(et.sourceLocationId, et.sourceLocationName, db.locations).key === (srcLoc.locationId || '') &&
            et.itemId === item.itemId &&
            String(et.variantId || '').trim() === String(resolvedVar.variantId || '').trim() &&
            openOutgoingStatuses[normalizeTransferStatusGas_(et.status)]
          ) {
            openOut += Number(et.transferQuantity) || 0;
          }
        }
        const dKey = srcId + '::' + srcLoc.locationId + '::' + item.itemId + '::' + String(resolvedVar.variantId || '');
        const priorStaged = stagedByDonorKey[dKey] || 0;
        const freeStock = Number(Math.max(0, srcStock.closingStock - openOut - priorStaged).toFixed(4));
        if (tQty > freeStock + 1e-6) {
          throw new Error('Transfer quantity from ' + srcId + (srcLoc.locationName ? ' (' + srcLoc.locationName + ')' : '') + ' (' + tQty + ') exceeds available stock (' + freeStock + ').');
        }
        totalAlloc = Number((totalAlloc + tQty).toFixed(4));
        if (totalAlloc > shortage + 1e-6) {
          throw new Error('Total allocated transfer quantity (' + totalAlloc + ') exceeds shortage (' + shortage + ') for ' + item.itemName + '.');
        }
        stagedByDonorKey[dKey] = Number((priorStaged + tQty).toFixed(4));
        const trfNo = computeNextSeqFromList_('TRF', transferNumberPool, trfDate);
        transferNumberPool.push(trfNo);
        const trfEntry = {
          transferNumber: trfNo,
          transferDate: trfDate,
          sourceProjectId: srcProj.projectId,
          sourceProjectName: srcProj.projectName,
          sourceLocationId: srcLoc.locationId || undefined,
          sourceLocationName: srcLoc.locationName || undefined,
          destinationProjectId: project.projectId,
          destinationProjectName: project.projectName,
          destinationLocationId: receivingLoc.locationId,
          destinationLocationName: receivingLoc.locationName,
          itemId: item.itemId,
          itemCode: item.itemCode,
          itemName: item.itemName,
          categoryName: item.categoryName,
          variantId: resolvedVar.variantId || '',
          variantSku: resolvedVar.variantSku || '',
          sourceAvailableQty: srcStock.closingStock,
          transferQuantity: Number(tQty.toFixed(4)),
          unit: item.unit,
          status: 'Received / Completed',
          dispatchedBy: user.userName,
          dispatchDate: trfDate,
          receivedBy: user.userName,
          receivedDate: trfDate,
          approvedBy: user.userName,
          approvalDate: trfDate,
          postedBy: user.userName,
          postedByEmail: user.email || '',
          postedAt: now,
          documentLink: explicitDocLink,
          remarks: String(rawAlloc.remarks || '').trim() || ('Auto-posted for outward issue ' + issueNumber + ' (shortage fulfilment)'),
          statusReason: '',
          createdBy: user.userName,
          createdByEmail: user.email || '',
          createdAt: now,
          relatedIssueNumber: issueNumber,
          sheetSyncStatus: 'synced',
        };
        existingTransfers.push(trfEntry);
        createdTransfers.push(trfEntry);
        transferRowsToInsert.push(buildTransferSheetRowObj_(trfEntry));
      }
    }

    existingIssueNos.push(issueNumber);
    issueNumbers.push(issueNumber);

    const entry = {
      issueNumber: issueNumber,
      requisitionNo: batchReqNo,
      requisitionDate: data.requisitionDate,
      projectId: project.projectId,
      projectName: project.projectName,
      locationId: receivingLoc.locationId,
      locationName: receivingLoc.locationName,
      employeeName: emp.employeeName,
      employeeId: emp.employeeId,
      itemId: item.itemId,
      itemCode: item.itemCode,
      itemName: item.itemName,
      categoryName: item.categoryName,
      variantId: resolvedVar.variantId || '',
      variantSku: resolvedVar.variantSku || '',
      requiredQuantity: reqQty,
      issuedQuantity: issQty,
      unit: item.unit,
      dispatchDate: shouldDispatch ? (data.dispatchDate || data.requisitionDate) : '',
      approvedBy: shouldDispatch ? user.userName : '',
      approvalStatus: shouldDispatch ? 'Approved' : 'Pending',
      dispatchStatus: shouldDispatch ? 'Dispatched' : 'Draft',
      receivedDate: shouldDispatch ? (data.receivedDate || '') : '',
      documentLink: explicitDocLink,
      enteredBy: user.userName,
      entryTimestamp: now,
      createdByEmail: user.email || '',
      postedBy: shouldDispatch ? user.userName : '',
      postedByEmail: shouldDispatch ? (user.email || '') : '',
      postedAt: shouldDispatch ? now : '',
      remarks: line.remarks || data.remarks || '',
      modifiedBy: '',
      modificationTime: '',
      sheetSyncStatus: 'synced',
    };
    existingOutwards.push(entry);
    createdEntries.push(entry);
    rowsToInsert.push(buildOutwardSheetRowObj_(entry));
  });

  const sh = ss.getSheetByName(STOCK_CONFIG.SHEETS.OUTWARDS_STOCK);
  ensureMissingSheetHeaders_(sh, SHEET_HEADERS['Outwards Stock']);
  appendRowsByHeaders_(sh, SHEET_HEADERS['Outwards Stock'], rowsToInsert);
  const transferNumbers = createdTransfers.map(function (t) { return t.transferNumber; });
  const actorTag = user.userName + (user.email ? ' <' + user.email + '>' : '');
  if (transferRowsToInsert.length > 0) {
    const trfSh = ensureInterProjectTransfersSheet_(ss);
    appendRowsByHeaders_(trfSh, SHEET_HEADERS['Inter-Project Transfers'], transferRowsToInsert);
    createdTransfers.forEach(function (t) {
      appendAudit_(ss, user, 'POST_TRANSFER', 'InterProjectTransfer', t.transferNumber, 'Auto-posted (Posted) for ' + t.relatedIssueNumber + ': ' + t.transferQuantity + ' ' + t.unit + ' from ' + t.sourceProjectId + ' to ' + t.destinationProjectId + ' · By: ' + actorTag);
    });
  }
  appendAudit_(ss, user, shouldDispatch ? 'POST_MATERIAL_ISSUE' : 'CREATE_REQUISITION_DRAFT', 'OutwardsStock', firstIssueNumber, (shouldDispatch ? 'Posted ' : 'Draft ') + rowsToInsert.length + ' line(s) (' + batchReqNo + ' / ' + issueNumbers.join(', ') + ') · Status: ' + (shouldDispatch ? 'Posted' : 'Draft') + ' · By: ' + actorTag + (transferNumbers.length ? ' · Linked transfers: ' + transferNumbers.join(', ') : ''));
  if (shouldDispatch || transferRowsToInsert.length > 0) {
    refreshStockSummarySheet_(ss);
  }
  return {
    count: rowsToInsert.length,
    firstIssueNumber: firstIssueNumber,
    issueNumbers: issueNumbers,
    requisitionNo: batchReqNo,
    entries: createdEntries,
    createdTransfers: createdTransfers,
    transferNumbers: transferNumbers,
  };
}

function handleOutwardAction_(ss, issueNumber, data, user) {
  data = data || {};
  const sh = ss.getSheetByName(STOCK_CONFIG.SHEETS.OUTWARDS_STOCK);
  const outwards = readOutwardsStock_(ss);
  const objs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.OUTWARDS_STOCK, SHEET_HEADERS['Outwards Stock']);
  const db = buildFullDatabasePayload_(ss);

  for (let i = 0; i < objs.length; i++) {
    if (String(pickField_(objs[i], ['Issue Number'])) === String(issueNumber)) {
      const existing = outwards.find(function (r) { return String(r.issueNumber) === String(issueNumber); });
      if (!existing) continue;
      const act = String(data.action || '').trim().toLowerCase();
      if (act === 'approve' || act === 'reject') {
        throw new Error('Approval workflow has been removed. Use direct posting (Print Preview → Submit) instead.');
      }
      const isPostAct = act === 'post' || act === 'dispatch';
      if (!isPostAct && act !== 'cancel') {
        throw new Error('Unsupported outward action: ' + act);
      }
      if (act === 'cancel' && existing.dispatchStatus === 'Dispatched' && user.role !== 'Administrator' && user.role !== 'Admin') {
        throw new Error('Only Administrators can cancel a posted issue.');
      }

      const patch = {};
      if (data.issuedQuantity !== undefined) {
        const parsedIss = Number(data.issuedQuantity);
        if (isNaN(parsedIss) || parsedIss < 0) {
          throw new Error('Issued quantity must be 0 or greater.');
        }
        patch['Issued Quantity'] = parsedIss;
      }
      const issQty = data.issuedQuantity !== undefined ? Number(data.issuedQuantity) : existing.issuedQuantity;
      const reqQty = existing.requiredQuantity;
      const now = new Date().toISOString();

      if (isPostAct) {
        if (existing.approvalStatus === 'Rejected' || existing.dispatchStatus === 'Cancelled') {
          throw new Error('Cannot post a cancelled/rejected issue.');
        }
        if (existing.dispatchStatus === 'Dispatched') {
          throw new Error('Issue ' + existing.issueNumber + ' is already Posted.');
        }
        const stock = calculateProjectLocationItemBalanceGas_(existing.projectId, existing.locationId || existing.locationName || '', existing.itemId, db, existing.variantId || '');
        if (issQty > reqQty) throw new Error('Issued quantity cannot exceed required quantity.');
        if (issQty > stock.closingStock + 1e-6) {
          throw new Error(
            'Insufficient stock at ' + (stock.location ? stock.location.locationName : 'selected location') + ': available ' + stock.closingStock + ', issued ' + issQty +
            '. Use "Select Stock from Other Projects" to transfer the shortage first.'
          );
        }
        const dispatchDate = data.dispatchDate || now.slice(0, 10);
        patch['Approved By'] = user.userName;
        patch['Approval Status'] = 'Approved';
        patch['Dispatch Status'] = 'Dispatched';
        patch['Issue Date / Dispatch Date'] = dispatchDate;
        patch['Dispatch Date'] = dispatchDate;
        if (data.receivedDate) patch['Received Date'] = data.receivedDate;
      } else if (act === 'cancel') {
        patch['Dispatch Status'] = 'Cancelled';
      }

      if (data.remarks !== undefined) patch['Remarks'] = data.remarks;
      patch['Modified By'] = user.userName;
      patch['Modification Time'] = now;
      patchRowByHeaders_(sh, objs[i]._rowNumber, SHEET_HEADERS['Outwards Stock'], patch);

      const actorTag = user.userName + (user.email ? ' <' + user.email + '>' : '');
      appendAudit_(ss, user, isPostAct ? 'POST_MATERIAL_ISSUE' : 'OUTWARD_CANCEL', 'OutwardsStock', issueNumber, (isPostAct ? 'Posted' : 'Cancelled') + ' qty: ' + issQty + ' · Status: ' + (isPostAct ? 'Posted' : 'Cancelled') + ' · By: ' + actorTag);
      if (isPostAct || act === 'cancel') {
        refreshStockSummarySheet_(ss);
      }
      return {
        issueNumber: issueNumber,
        action: isPostAct ? 'post' : act,
        status: isPostAct ? 'Posted' : 'Cancelled',
        postedBy: isPostAct ? user.userName : '',
        postedByEmail: isPostAct ? (user.email || '') : '',
        postedAt: isPostAct ? now : '',
      };
    }
  }
  throw new Error('Outward issue not found.');
}

function updateOutward_(ss, issueNumber, data, user) {
  data = data || {};
  const sh = ss.getSheetByName(STOCK_CONFIG.SHEETS.OUTWARDS_STOCK);
  ensureMissingSheetHeaders_(sh, SHEET_HEADERS['Outwards Stock']);
  const outwards = readOutwardsStock_(ss);
  const objs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.OUTWARDS_STOCK, SHEET_HEADERS['Outwards Stock']);
  const locations = readLocations_(ss);
  for (let i = 0; i < objs.length; i++) {
    if (String(pickField_(objs[i], ['Issue Number', 'Issue No'])).trim() === String(issueNumber).trim()) {
      const existing = outwards.find(function (r) { return String(r.issueNumber).trim() === String(issueNumber).trim(); });
      if (!existing) continue;
      const isFinalized = existing.dispatchStatus === 'Dispatched' || existing.dispatchStatus === 'Cancelled';
      if (
        isFinalized &&
        (data.requiredQuantity !== undefined ||
          data.issuedQuantity !== undefined ||
          data.requisitionNo !== undefined ||
          data.requisitionDate !== undefined ||
          data.locationId !== undefined)
      ) {
        throw new Error('Only Received Date and Remarks can be edited after an issue is ' + existing.dispatchStatus + '.');
      }
      const patch = {};
      let nextLoc = null;
      if (!isFinalized) {
        if (data.locationId !== undefined && String(data.locationId).trim() !== '') {
          nextLoc = resolveActiveLocationGas_(locations, data.locationId, 'Receiving Location');
          patch['Location ID'] = nextLoc.locationId;
          patch['Location Name'] = sanitizeOutwardSheetText_(nextLoc.locationName);
        }
        if (data.requisitionNo !== undefined) {
          const reqNo = String(data.requisitionNo).trim();
          if (!reqNo) throw new Error('Requisition No cannot be empty.');
          patch['Requisition No'] = sanitizeOutwardSheetText_(reqNo);
        }
        if (data.requisitionDate !== undefined && String(data.requisitionDate).trim()) {
          patch['Requisition Date'] = String(data.requisitionDate).trim();
        }
        const nextReqQty = data.requiredQuantity !== undefined ? Number(data.requiredQuantity) : existing.requiredQuantity;
        const nextIssQty = data.issuedQuantity !== undefined ? Number(data.issuedQuantity) : existing.issuedQuantity;
        if (isNaN(nextReqQty) || nextReqQty <= 0 || isNaN(nextIssQty) || nextIssQty < 0 || nextIssQty > nextReqQty) {
          throw new Error('Invalid required/issued quantities.');
        }
        patch['Required Quantity'] = nextReqQty;
        patch['Issued Quantity'] = nextIssQty;
        if (data.dispatchDate !== undefined) {
          patch['Issue Date / Dispatch Date'] = String(data.dispatchDate).trim();
          patch['Dispatch Date'] = String(data.dispatchDate).trim();
        }
      }
      if (data.receivedDate !== undefined) patch['Received Date'] = String(data.receivedDate).trim();
      if (data.remarks !== undefined) patch['Remarks'] = sanitizeOutwardSheetText_(data.remarks);
      const now = new Date().toISOString();
      patch['Modified By'] = sanitizeOutwardSheetText_(user.userName);
      patch['Modification Time'] = now;
      patchRowByHeaders_(sh, objs[i]._rowNumber, SHEET_HEADERS['Outwards Stock'], patch);
      appendAudit_(ss, user, 'UPDATE_OUTWARD', 'OutwardsStock', issueNumber, 'Updated outward record');
      return Object.assign({}, existing, {
        issueNumber: issueNumber,
        locationId: nextLoc ? nextLoc.locationId : existing.locationId,
        locationName: nextLoc ? nextLoc.locationName : existing.locationName,
        requisitionNo: !isFinalized && data.requisitionNo !== undefined ? String(data.requisitionNo).trim() : existing.requisitionNo,
        requisitionDate: !isFinalized && data.requisitionDate !== undefined && String(data.requisitionDate).trim() ? String(data.requisitionDate).trim() : existing.requisitionDate,
        requiredQuantity: !isFinalized && data.requiredQuantity !== undefined ? Number(data.requiredQuantity) : existing.requiredQuantity,
        issuedQuantity: !isFinalized && data.issuedQuantity !== undefined ? Number(data.issuedQuantity) : existing.issuedQuantity,
        dispatchDate: !isFinalized && data.dispatchDate !== undefined ? String(data.dispatchDate).trim() : existing.dispatchDate,
        receivedDate: data.receivedDate !== undefined ? String(data.receivedDate).trim() : existing.receivedDate,
        remarks: data.remarks !== undefined ? String(data.remarks) : existing.remarks,
        modifiedBy: user.userName,
        modificationTime: now,
      });
    }
  }
  throw new Error('Outward issue not found.');
}

function upsertOutwards_(ss, entries, user) {
  if (!Array.isArray(entries)) {
    throw new Error('entries array is required for upsertOutwards.');
  }
  if (entries.length === 0) {
    return { count: 0, inserted: 0, updated: 0, issueNumbers: [] };
  }
  const sh = ss.getSheetByName(STOCK_CONFIG.SHEETS.OUTWARDS_STOCK);
  if (!sh) {
    throw new Error('Worksheet "Outwards Stock" not found in Stock Register.');
  }
  ensureMissingSheetHeaders_(sh, SHEET_HEADERS['Outwards Stock']);
  const objs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.OUTWARDS_STOCK, SHEET_HEADERS['Outwards Stock']);
  const byIssue = {};
  const byIssueItemVar = {};
  objs.forEach(function (obj) {
    const iss = String(pickField_(obj, ['Issue Number', 'Issue No']) || '').trim().toLowerCase();
    const itemId = String(pickField_(obj, ['Item ID']) || '').trim().toLowerCase();
    const varId = String(pickField_(obj, ['Variant ID']) || '').trim().toLowerCase();
    if (!iss) return;
    if (!byIssue[iss]) byIssue[iss] = obj._rowNumber;
    byIssueItemVar[iss + '::' + itemId + '::' + varId] = obj._rowNumber;
  });

  const now = new Date().toISOString();
  const rowsToInsert = [];
  const queuedInsertIndex = {};
  const issueNumbers = [];
  let inserted = 0;
  let updated = 0;
  let shouldRefreshSummary = false;

  entries.forEach(function (raw) {
    if (!raw || !raw.issueNumber) return;
    const iss = String(raw.issueNumber).trim();
    const issKey = iss.toLowerCase();
    const itemKey = String(raw.itemId || '').trim().toLowerCase();
    const varKey = String(raw.variantId || '').trim().toLowerCase();
    const matchedRow = byIssueItemVar[issKey + '::' + itemKey + '::' + varKey] || byIssue[issKey];

    const normalizedEntry = Object.assign({}, raw, {
      issueNumber: iss,
      enteredBy: raw.enteredBy || user.userName,
      entryTimestamp: raw.entryTimestamp || now,
      modifiedBy: matchedRow ? (raw.modifiedBy || user.userName) : (raw.modifiedBy || ''),
      modificationTime: matchedRow ? (raw.modificationTime || now) : (raw.modificationTime || ''),
    });
    const rowObj = buildOutwardSheetRowObj_(normalizedEntry);
    const disp = normalizeOutwardDispatchGas_(normalizedEntry.dispatchStatus);
    if (disp === 'Dispatched' || disp === 'Cancelled') {
      shouldRefreshSummary = true;
    }

    if (matchedRow) {
      patchRowByHeaders_(sh, matchedRow, SHEET_HEADERS['Outwards Stock'], rowObj);
      updated += 1;
    } else if (queuedInsertIndex[issKey] !== undefined) {
      rowsToInsert[queuedInsertIndex[issKey]] = rowObj;
    } else {
      queuedInsertIndex[issKey] = rowsToInsert.length;
      rowsToInsert.push(rowObj);
      inserted += 1;
    }
    if (issueNumbers.indexOf(iss) === -1) {
      issueNumbers.push(iss);
    }
  });

  if (rowsToInsert.length > 0) {
    appendRowsByHeaders_(sh, SHEET_HEADERS['Outwards Stock'], rowsToInsert);
  }
  appendAudit_(
    ss,
    user,
    'SYNC_OUTWARDS_SHEET',
    'OutwardsStock',
    issueNumbers[0] || 'BATCH',
    'Upserted ' + issueNumbers.length + ' row(s) (' + inserted + ' inserted, ' + updated + ' updated)'
  );
  if (shouldRefreshSummary) {
    refreshStockSummarySheet_(ss);
  }
  return {
    count: issueNumbers.length,
    inserted: inserted,
    updated: updated,
    issueNumbers: issueNumbers,
  };
}

/* ============================================================================
 * 6B. INTER-PROJECT STOCK TRANSFERS
 * ==========================================================================*/

function buildTransferSheetRowObj_(entry) {
  const status = normalizeTransferStatusGas_(entry.status);
  const reason = entry.statusReason || entry.rejectionReason || entry.cancellationReason || '';
  return {
    'Transfer Number': String(entry.transferNumber || '').trim(),
    'Transfer Date': String(entry.transferDate || '').trim(),
    'Source Project ID': sanitizeOutwardSheetText_(entry.sourceProjectId || ''),
    'Source Project Name': sanitizeOutwardSheetText_(entry.sourceProjectName || ''),
    'Destination Project ID': sanitizeOutwardSheetText_(entry.destinationProjectId || ''),
    'Destination Project Name': sanitizeOutwardSheetText_(entry.destinationProjectName || ''),
    'Item ID': sanitizeOutwardSheetText_(entry.itemId || ''),
    'Item Code': sanitizeOutwardSheetText_(entry.itemCode || ''),
    'Item Name': sanitizeOutwardSheetText_(entry.itemName || ''),
    'Category Name': sanitizeOutwardSheetText_(entry.categoryName || ''),
    'Variant ID': sanitizeOutwardSheetText_(entry.variantId || ''),
    'Variant SKU': sanitizeOutwardSheetText_(entry.variantSku || ''),
    'Source Available Qty': Number(entry.sourceAvailableQty || 0),
    'Transfer Quantity': Number(entry.transferQuantity || 0),
    'Unit': sanitizeOutwardSheetText_(entry.unit || 'Nos'),
    'Status': status,
    'Dispatched By': sanitizeOutwardSheetText_(entry.dispatchedBy || ''),
    'Dispatch Date': String(entry.dispatchDate || '').trim(),
    'Received By': sanitizeOutwardSheetText_(entry.receivedBy || ''),
    'Received Date': String(entry.receivedDate || '').trim(),
    'Approved By': sanitizeOutwardSheetText_(entry.approvedBy || ''),
    'Approval Date': String(entry.approvalDate || '').trim(),
    'Document Link': sanitizeTransferDocLinkGas_(entry.documentLink || ''),
    'Remarks': sanitizeOutwardSheetText_(entry.remarks || ''),
    'Status Reason': sanitizeOutwardSheetText_(reason),
    'Created By': sanitizeOutwardSheetText_(entry.createdBy || ''),
    'Created Timestamp': String(entry.createdAt || '').trim(),
    'Modified By': sanitizeOutwardSheetText_(entry.modifiedBy || ''),
    'Modification Time': String(entry.modificationTime || '').trim(),
    'Related Issue Number': sanitizeOutwardSheetText_(entry.relatedIssueNumber || ''),
    'Source Location ID': String(entry.sourceLocationId || '').trim(),
    'Source Location Name': sanitizeOutwardSheetText_(entry.sourceLocationName || ''),
    'Destination Location ID': String(entry.destinationLocationId || '').trim(),
    'Destination Location Name': sanitizeOutwardSheetText_(entry.destinationLocationName || ''),
  };
}

function createTransfer_(ss, data, user) {
  data = data || {};
  const srcId = String(data.sourceProjectId || '').trim();
  const dstId = String(data.destinationProjectId || '').trim();
  const transferDate = String(data.transferDate || new Date().toISOString().slice(0, 10)).trim();
  if (!srcId || !dstId) {
    throw new Error('Source Project and Destination Project are required.');
  }
  if (!/^\d{4}-\d{2}-\d{2}$/.test(transferDate)) {
    throw new Error('Enter a valid Transfer Date (YYYY-MM-DD).');
  }
  const hasLinesProp = Object.prototype.hasOwnProperty.call(data, 'lines');
  const rawLines = hasLinesProp
    ? (Array.isArray(data.lines) ? data.lines : null)
    : [{
        itemId: data.itemId,
        variantId: data.variantId,
        variantSku: data.variantSku,
        transferQuantity: data.transferQuantity,
        remarks: data.remarks,
      }];
  if (!rawLines || rawLines.length === 0) {
    throw new Error('Add at least one item line to transfer.');
  }
  if (rawLines.length > 100) {
    throw new Error('A single transfer submission supports up to 100 item lines.');
  }
  const db = buildFullDatabasePayload_(ss);
  const srcProj = db.projects.find(function (p) { return p.projectId === srcId; });
  if (!srcProj) throw new Error('Source Project not found: ' + srcId);
  const dstProj = db.projects.find(function (p) { return p.projectId === dstId; });
  if (!dstProj) throw new Error('Destination Project not found: ' + dstId);
  const srcLoc = resolveActiveLocationGas_(db.locations || [], data.sourceLocationId, 'Source Location');
  const dstLoc = resolveActiveLocationGas_(db.locations || [], data.destinationLocationId, 'Destination Location');
  if (srcId === dstId && srcLoc.locationId === dstLoc.locationId) {
    throw new Error('Source and Destination cannot have the exact same Project and Location.');
  }

  const safeDocLink = sanitizeTransferDocLinkGas_(data.documentLink || '');
  const now = new Date().toISOString();
  const postNow = Boolean(data.postNow) || Boolean(data.submitForApproval);
  const status = postNow ? 'Received / Completed' : 'Draft';
  const dispatchedBy = String(data.dispatchedBy || '').trim();
  const receivedBy = String(data.receivedBy || '').trim();
  const headerRemarks = String(data.remarks || '').trim();
  const relatedIssueNumber = String(data.relatedIssueNumber || '').trim().slice(0, 80);
  const activeLinkedStatusesGas = { 'Draft': true, 'Pending Approval': true, 'Approved': true, 'Dispatched / In Transit': true };
  const multi = rawLines.length > 1;
  const seenKeys = {};
  const allocatedByKey = {};
  const numberPool = (db.interProjectTransfers || []).map(function (t) { return t.transferNumber; });
  const createdEntries = [];
  const rowsToInsert = [];

  for (var i = 0; i < rawLines.length; i++) {
    var line = rawLines[i] || {};
    var lineNo = i + 1;
    var prefix = multi ? ('Line ' + lineNo + ': ') : '';
    var itemId = String(line.itemId || '').trim();
    var qty = Number(line.transferQuantity);
    if (!itemId) {
      throw new Error(prefix + 'Select an Item to transfer.');
    }
    var item = db.items.find(function (it) { return it.itemId === itemId; });
    if (!item) throw new Error(prefix + 'Item not found: ' + itemId);
    var resolvedVar = resolveLineVariant_(db.variants || [], item, line.variantId, line.variantSku);
    var lineKey = item.itemId + '::' + String(resolvedVar.variantId || '');
    if (seenKeys[lineKey]) {
      throw new Error(
        'Line ' + lineNo + ': Duplicate item/variant (' + item.itemCode + ' — ' + item.itemName +
        (resolvedVar.variantSku ? ' [' + resolvedVar.variantSku + ']' : '') +
        ') — already added on Line ' + seenKeys[lineKey] + '.'
      );
    }
    if (isNaN(qty) || !isFinite(qty) || qty <= 0) {
      throw new Error(prefix + 'Transfer Quantity must be greater than 0.');
    }
    var stock = calculateProjectLocationItemBalanceGas_(srcProj.projectId, srcLoc.locationId, item.itemId, db, resolvedVar.variantId);
    var priorAllocated = allocatedByKey[lineKey] || 0;
    var remaining = Number((stock.closingStock - priorAllocated).toFixed(4));
    if (qty > remaining) {
      throw new Error(prefix + 'Insufficient stock at ' + srcLoc.locationName + '. Available: ' + remaining + ', Requested: ' + qty + '.');
    }
    if (relatedIssueNumber) {
      var relKeyGas = relatedIssueNumber.toLowerCase();
      var dupLinkedGas = (db.interProjectTransfers || []).find(function (t) {
        return activeLinkedStatusesGas[normalizeTransferStatusGas_(t.status)] &&
          String(t.relatedIssueNumber || '').trim().toLowerCase() === relKeyGas &&
          t.sourceProjectId === srcProj.projectId &&
          t.destinationProjectId === dstProj.projectId &&
          t.itemId === item.itemId &&
          String(t.variantId || '') === String(resolvedVar.variantId || '');
      });
      if (dupLinkedGas) {
        throw new Error(prefix + 'An active transfer (' + dupLinkedGas.transferNumber + ') from ' + srcProj.projectId + ' already exists for outward issue ' + relatedIssueNumber + '.');
      }
    }
    seenKeys[lineKey] = lineNo;
    allocatedByKey[lineKey] = Number((priorAllocated + qty).toFixed(4));

    var transferNumber = computeNextSeqFromList_('TRF', numberPool, transferDate);
    numberPool.push(transferNumber);
    var lineRemarks = line.remarks !== undefined && String(line.remarks).trim() !== ''
      ? String(line.remarks).trim()
      : headerRemarks;
    var entry = {
      transferNumber: transferNumber,
      transferDate: transferDate,
      sourceProjectId: srcProj.projectId,
      sourceProjectName: srcProj.projectName,
      sourceLocationId: srcLoc.locationId,
      sourceLocationName: srcLoc.locationName,
      destinationProjectId: dstProj.projectId,
      destinationProjectName: dstProj.projectName,
      destinationLocationId: dstLoc.locationId,
      destinationLocationName: dstLoc.locationName,
      itemId: item.itemId,
      itemCode: item.itemCode,
      itemName: item.itemName,
      categoryName: item.categoryName,
      variantId: resolvedVar.variantId || undefined,
      variantSku: resolvedVar.variantSku || undefined,
      sourceAvailableQty: stock.closingStock,
      transferQuantity: Number(qty.toFixed(4)),
      unit: item.unit,
      status: status,
      dispatchedBy: postNow ? (dispatchedBy || user.userName) : dispatchedBy,
      dispatchDate: postNow ? transferDate : '',
      receivedBy: postNow ? (receivedBy || user.userName) : receivedBy,
      receivedDate: postNow ? transferDate : '',
      approvedBy: postNow ? user.userName : '',
      approvalDate: postNow ? transferDate : '',
      postedBy: postNow ? user.userName : '',
      postedByEmail: postNow ? (user.email || '') : '',
      postedAt: postNow ? now : '',
      documentLink: safeDocLink,
      remarks: lineRemarks,
      statusReason: '',
      createdBy: user.userName,
      createdByEmail: user.email || '',
      createdAt: now,
      relatedIssueNumber: relatedIssueNumber || undefined,
      sheetSyncStatus: 'synced',
    };
    createdEntries.push(entry);
    rowsToInsert.push(buildTransferSheetRowObj_(entry));
  }

  const sh = ensureInterProjectTransfersSheet_(ss);
  appendRowsByHeaders_(sh, SHEET_HEADERS['Inter-Project Transfers'], rowsToInsert);
  const transferNumbers = createdEntries.map(function (e) { return e.transferNumber; });
  const actorTag = user.userName + (user.email ? ' <' + user.email + '>' : '');
  createdEntries.forEach(function (e) {
    appendAudit_(
      ss,
      user,
      postNow ? 'POST_TRANSFER' : 'CREATE_TRANSFER',
      'InterProjectTransfer',
      e.transferNumber,
      (postNow ? 'Posted ' : 'Created draft ') + e.transferNumber + ' (' + (postNow ? 'Posted' : 'Draft') + '): ' + e.transferQuantity + ' ' + e.unit +
      ' ' + e.itemCode + ' ' + srcId + ' (' + srcLoc.locationName + ') -> ' + dstId + ' (' + dstLoc.locationName + ') · By: ' + actorTag +
      (multi ? ' [Batch of ' + createdEntries.length + ']' : '')
    );
  });
  if (postNow) {
    refreshStockSummarySheet_(ss);
  }
  return Object.assign({}, createdEntries[0], {
    entry: createdEntries[0],
    entries: createdEntries,
    transferNumbers: transferNumbers,
    count: createdEntries.length,
  });
}

function handleTransferAction_(ss, transferNumber, data, user) {
  data = data || {};
  const trNo = String(transferNumber || '').trim();
  const rawAct = String(data.action || '').trim().toLowerCase();
  if (rawAct === 'approve' || rawAct === 'reject') {
    throw new Error('Approval workflow has been removed. Use direct posting (Print Preview → Submit) instead.');
  }
  const act = rawAct === 'submit' ? 'post' : rawAct;
  const allowedTransitions = {
    post: { from: ['Draft', 'Pending Approval', 'Approved', 'Dispatched / In Transit'], to: 'Received / Completed' },
    dispatch: { from: ['Approved'], to: 'Dispatched / In Transit' },
    receive: { from: ['Dispatched / In Transit'], to: 'Received / Completed' },
    cancel: { from: ['Draft', 'Pending Approval', 'Approved'], to: 'Cancelled' },
  };
  const rule = allowedTransitions[act];
  if (!rule) throw new Error('Unsupported transfer action: ' + rawAct);
  const sh = ensureInterProjectTransfersSheet_(ss);
  const headers = SHEET_HEADERS['Inter-Project Transfers'];
  const objs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.INTER_PROJECT_TRANSFERS, headers);
  const db = buildFullDatabasePayload_(ss);
  const existing = (db.interProjectTransfers || []).find(function (t) { return t.transferNumber === trNo; });
  const rowObj = objs.find(function (o) { return String(pickField_(o, ['Transfer Number']) || '').trim() === trNo; });
  if (!existing || !rowObj) throw new Error('Transfer not found: ' + trNo);
  const curStatus = normalizeTransferStatusGas_(existing.status);
  if (rule.from.indexOf(curStatus) === -1) {
    throw new Error('Cannot ' + act + ' transfer ' + trNo + ' while status is "' + curStatus + '".');
  }
  const now = new Date().toISOString();
  const today = now.slice(0, 10);
  const needsSourceCheck = act === 'dispatch' || (act === 'post' && curStatus !== 'Dispatched / In Transit');
  if (needsSourceCheck) {
    const stock = calculateProjectLocationItemBalanceGas_(existing.sourceProjectId, existing.sourceLocationId || existing.sourceLocationName || '', existing.itemId, db, existing.variantId || '');
    if (existing.transferQuantity > stock.closingStock + 1e-6) {
      throw new Error('Insufficient stock at ' + (stock.location ? stock.location.locationName : 'source location') + '. Available: ' + stock.closingStock + ', Transfer Qty: ' + existing.transferQuantity + '.');
    }
    existing.sourceAvailableQty = stock.closingStock;
  }
  if (act === 'post') {
    existing.dispatchedBy = String(data.dispatchedBy || '').trim() || existing.dispatchedBy || user.userName;
    existing.dispatchDate = existing.dispatchDate || String(data.dispatchDate || '').trim() || existing.transferDate || today;
    existing.receivedBy = String(data.receivedBy || '').trim() || existing.receivedBy || user.userName;
    existing.receivedDate = String(data.receivedDate || '').trim() || today;
    existing.approvedBy = user.userName;
    existing.approvalDate = today;
    existing.postedBy = user.userName;
    existing.postedByEmail = user.email || '';
    existing.postedAt = now;
  } else if (act === 'dispatch') {
    existing.dispatchedBy = String(data.dispatchedBy || '').trim() || existing.dispatchedBy || user.userName;
    existing.dispatchDate = String(data.dispatchDate || '').trim() || today;
  } else if (act === 'receive') {
    existing.receivedBy = String(data.receivedBy || '').trim() || existing.receivedBy || user.userName;
    existing.receivedDate = String(data.receivedDate || '').trim() || today;
    existing.postedBy = existing.postedBy || user.userName;
    existing.postedByEmail = existing.postedByEmail || user.email || '';
    existing.postedAt = existing.postedAt || now;
  } else if (act === 'cancel') {
    existing.statusReason = String(data.reason || '').trim();
    existing.cancellationReason = existing.statusReason;
  }
  if (data.remarks !== undefined && String(data.remarks).trim()) {
    const extra = String(data.remarks).trim();
    existing.remarks = existing.remarks && act === 'receive' && existing.remarks.indexOf(extra) === -1
      ? (existing.remarks + ' | Receipt: ' + extra)
      : extra;
  }
  existing.status = rule.to;
  existing.modifiedBy = user.userName;
  existing.modificationTime = now;
  patchRowByHeaders_(sh, rowObj._rowNumber, headers, buildTransferSheetRowObj_(existing));
  const actorTag = user.userName + (user.email ? ' <' + user.email + '>' : '');
  appendAudit_(ss, user, act.toUpperCase() + '_TRANSFER', 'InterProjectTransfer', trNo, trNo + ': ' + curStatus + ' -> ' + (rule.to === 'Received / Completed' ? 'Posted' : rule.to) + ' · By: ' + actorTag);
  if (act === 'post' || act === 'dispatch' || act === 'receive') {
    refreshStockSummarySheet_(ss);
  }
  return Object.assign({}, existing, { entry: existing });
}

function updateTransfer_(ss, transferNumber, data, user) {
  data = data || {};
  const trNo = String(transferNumber || '').trim();
  const sh = ensureInterProjectTransfersSheet_(ss);
  const headers = SHEET_HEADERS['Inter-Project Transfers'];
  const objs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.INTER_PROJECT_TRANSFERS, headers);
  const db = buildFullDatabasePayload_(ss);
  const existing = (db.interProjectTransfers || []).find(function (t) { return t.transferNumber === trNo; });
  const rowObj = objs.find(function (o) { return String(pickField_(o, ['Transfer Number']) || '').trim() === trNo; });
  if (!existing || !rowObj) throw new Error('Transfer not found: ' + trNo);
  const curStatus = normalizeTransferStatusGas_(existing.status);
  if (curStatus !== 'Draft' && curStatus !== 'Pending Approval') {
    throw new Error('Transfer ' + trNo + ' is "' + curStatus + '" and cannot be modified.');
  }
  const nextSrcId = data.sourceProjectId !== undefined ? String(data.sourceProjectId).trim() : existing.sourceProjectId;
  const nextDstId = data.destinationProjectId !== undefined ? String(data.destinationProjectId).trim() : existing.destinationProjectId;
  const nextSrcLoc = data.sourceLocationId !== undefined
    ? resolveActiveLocationGas_(db.locations || [], data.sourceLocationId, 'Source Location')
    : { locationId: existing.sourceLocationId || '', locationName: existing.sourceLocationName || '' };
  const nextDstLoc = data.destinationLocationId !== undefined
    ? resolveActiveLocationGas_(db.locations || [], data.destinationLocationId, 'Destination Location')
    : { locationId: existing.destinationLocationId || '', locationName: existing.destinationLocationName || '' };
  const nextItemId = data.itemId !== undefined ? String(data.itemId).trim() : existing.itemId;
  const nextQty = data.transferQuantity !== undefined ? Number(data.transferQuantity) : existing.transferQuantity;
  if (nextSrcId === nextDstId && nextSrcLoc.locationId === nextDstLoc.locationId) {
    throw new Error('Source and Destination cannot have the exact same Project and Location.');
  }
  if (isNaN(nextQty) || nextQty <= 0) throw new Error('Transfer Quantity must be greater than 0.');
  const srcProj = db.projects.find(function (p) { return p.projectId === nextSrcId; });
  const dstProj = db.projects.find(function (p) { return p.projectId === nextDstId; });
  const item = db.items.find(function (i) { return i.itemId === nextItemId; });
  if (!srcProj || !dstProj || !item) throw new Error('Invalid project or item reference.');
  const resolvedVar = resolveLineVariant_(db.variants || [], item, data.variantId !== undefined ? data.variantId : existing.variantId, data.variantSku !== undefined ? data.variantSku : existing.variantSku);
  const stock = calculateProjectLocationItemBalanceGas_(srcProj.projectId, nextSrcLoc.locationId || nextSrcLoc.locationName || '', item.itemId, db, resolvedVar.variantId);
  if (nextQty > stock.closingStock) {
    throw new Error('Insufficient stock at ' + (stock.location ? stock.location.locationName : 'source location') + '. Available: ' + stock.closingStock + ', Requested: ' + nextQty + '.');
  }
  existing.transferDate = data.transferDate !== undefined ? String(data.transferDate).trim() : existing.transferDate;
  existing.sourceProjectId = srcProj.projectId;
  existing.sourceProjectName = srcProj.projectName;
  existing.sourceLocationId = nextSrcLoc.locationId || undefined;
  existing.sourceLocationName = nextSrcLoc.locationName || undefined;
  existing.destinationProjectId = dstProj.projectId;
  existing.destinationProjectName = dstProj.projectName;
  existing.destinationLocationId = nextDstLoc.locationId || undefined;
  existing.destinationLocationName = nextDstLoc.locationName || undefined;
  existing.itemId = item.itemId;
  existing.itemCode = item.itemCode;
  existing.itemName = item.itemName;
  existing.categoryName = item.categoryName;
  existing.unit = item.unit;
  existing.variantId = resolvedVar.variantId || undefined;
  existing.variantSku = resolvedVar.variantSku || undefined;
  existing.sourceAvailableQty = stock.closingStock;
  existing.transferQuantity = Number(nextQty.toFixed(4));
  if (data.dispatchedBy !== undefined) existing.dispatchedBy = String(data.dispatchedBy).trim();
  if (data.receivedBy !== undefined) existing.receivedBy = String(data.receivedBy).trim();
  if (data.remarks !== undefined) existing.remarks = String(data.remarks).trim();
  if (data.documentLink !== undefined) existing.documentLink = sanitizeTransferDocLinkGas_(data.documentLink);
  existing.modifiedBy = user.userName;
  existing.modificationTime = new Date().toISOString();
  patchRowByHeaders_(sh, rowObj._rowNumber, headers, buildTransferSheetRowObj_(existing));
  appendAudit_(ss, user, 'UPDATE_TRANSFER', 'InterProjectTransfer', trNo, 'Updated ' + trNo);
  return Object.assign({}, existing, { entry: existing });
}

function upsertTransfers_(ss, entries, user) {
  if (!Array.isArray(entries)) {
    throw new Error('entries array is required for upsertTransfers.');
  }
  if (entries.length === 0) {
    return { count: 0, inserted: 0, updated: 0, transferNumbers: [] };
  }
  const sh = ensureInterProjectTransfersSheet_(ss);
  const headers = SHEET_HEADERS['Inter-Project Transfers'];
  const objs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.INTER_PROJECT_TRANSFERS, headers);
  const byTransferNo = {};
  objs.forEach(function (obj) {
    const no = String(pickField_(obj, ['Transfer Number', 'Transfer No']) || '').trim().toLowerCase();
    if (no && !byTransferNo[no]) byTransferNo[no] = obj._rowNumber;
  });
  const now = new Date().toISOString();
  const rowsToInsert = [];
  const queuedIndex = {};
  const transferNumbers = [];
  let inserted = 0;
  let updated = 0;
  let shouldRefreshSummary = false;

  entries.forEach(function (raw) {
    if (!raw || !raw.transferNumber) return;
    const trNo = String(raw.transferNumber).trim();
    const key = trNo.toLowerCase();
    const matchedRow = byTransferNo[key];
    const status = normalizeTransferStatusGas_(raw.status);
    if (status === 'Dispatched / In Transit' || status === 'Received / Completed') {
      shouldRefreshSummary = true;
    }
    const normalized = Object.assign({}, raw, {
      transferNumber: trNo,
      status: status,
      createdBy: raw.createdBy || user.userName,
      createdAt: raw.createdAt || now,
      modifiedBy: matchedRow ? (raw.modifiedBy || user.userName) : (raw.modifiedBy || ''),
      modificationTime: matchedRow ? (raw.modificationTime || now) : (raw.modificationTime || ''),
    });
    const rowObj = buildTransferSheetRowObj_(normalized);
    if (matchedRow) {
      patchRowByHeaders_(sh, matchedRow, headers, rowObj);
      updated += 1;
    } else if (queuedIndex[key] !== undefined) {
      rowsToInsert[queuedIndex[key]] = rowObj;
    } else {
      queuedIndex[key] = rowsToInsert.length;
      rowsToInsert.push(rowObj);
      inserted += 1;
    }
    if (transferNumbers.indexOf(trNo) === -1) transferNumbers.push(trNo);
  });

  if (rowsToInsert.length > 0) {
    appendRowsByHeaders_(sh, headers, rowsToInsert);
  }
  appendAudit_(
    ss,
    user,
    'SYNC_TRANSFERS_SHEET',
    'InterProjectTransfer',
    transferNumbers[0] || 'BATCH',
    'Upserted ' + transferNumbers.length + ' transfer row(s) (' + inserted + ' inserted, ' + updated + ' updated)'
  );
  if (shouldRefreshSummary) {
    refreshStockSummarySheet_(ss);
  }
  return {
    count: transferNumbers.length,
    inserted: inserted,
    updated: updated,
    transferNumbers: transferNumbers,
  };
}

/* ============================================================================
 * 7. STOCK CALCULATION ENGINE & REPORTS
 * ==========================================================================*/

function getEffectiveInwardAcceptedQty_(entry) {
  if (entry && entry.acceptedQuantity !== undefined && entry.acceptedQuantity !== null && entry.acceptedQuantity !== '') {
    return Number(entry.acceptedQuantity) || 0;
  }
  return Number((entry && entry.receivedQuantity) || 0) || 0;
}

function formatVariantLabel_(v) {
  if (!v) return '';
  return [v.brand, v.color, v.size, v.sleeveType, v.modelSpec].filter(Boolean).join(' / ');
}

function calculateProjectItemBalance_(projectId, itemId, db, variantId) {
  const filterByVariant = variantId !== undefined;
  const targetVar = filterByVariant ? String(variantId || '').trim() : null;
  let openingQty = 0;
  let inwardQty = 0;
  let outwardQty = 0;
  let transferInQty = 0;
  let transferOutQty = 0;
  let inTransitOutQty = 0;
  let inTransitInQty = 0;

  db.openingStock.forEach(function (o) {
    if (o.projectId !== projectId || o.itemId !== itemId) return;
    if (filterByVariant && String(o.variantId || '').trim() !== targetVar) return;
    openingQty += Number(o.itemQuantity) || 0;
  });
  db.inwardsStock.forEach(function (i) {
    if (i.projectId !== projectId || i.itemId !== itemId || i.postingStatus !== 'Confirmed') return;
    if (filterByVariant && String(i.variantId || '').trim() !== targetVar) return;
    inwardQty += getEffectiveInwardAcceptedQty_(i);
  });
  db.outwardsStock.forEach(function (out) {
    if (out.projectId !== projectId || out.itemId !== itemId || out.dispatchStatus !== 'Dispatched' || out.approvalStatus === 'Rejected') return;
    if (filterByVariant && String(out.variantId || '').trim() !== targetVar) return;
    outwardQty += Number(out.issuedQuantity) || 0;
  });
  (db.interProjectTransfers || []).forEach(function (tr) {
    if (tr.itemId !== itemId) return;
    if (filterByVariant && String(tr.variantId || '').trim() !== targetVar) return;
    const st = normalizeTransferStatusGas_(tr.status);
    const qty = Number(tr.transferQuantity) || 0;
    if (qty <= 0) return;
    if (st === 'Dispatched / In Transit') {
      if (tr.sourceProjectId === projectId) {
        transferOutQty += qty;
        inTransitOutQty += qty;
      }
      if (tr.destinationProjectId === projectId) {
        inTransitInQty += qty;
      }
    } else if (st === 'Received / Completed') {
      if (tr.sourceProjectId === projectId) transferOutQty += qty;
      if (tr.destinationProjectId === projectId) transferInQty += qty;
    }
  });

  return {
    openingQty: openingQty,
    inwardQty: inwardQty,
    outwardQty: outwardQty,
    transferInQty: Number(transferInQty.toFixed(4)),
    transferOutQty: Number(transferOutQty.toFixed(4)),
    inTransitOutQty: Number(inTransitOutQty.toFixed(4)),
    inTransitInQty: Number(inTransitInQty.toFixed(4)),
    closingStock: Number((openingQty + inwardQty + transferInQty - outwardQty - transferOutQty).toFixed(4)),
  };
}

function inDateRangeGas_(dateStr, dateFrom, dateTo) {
  const s = String(dateStr || '').trim().slice(0, 10);
  if (!s) return true;
  if (dateFrom && s < dateFrom) return false;
  if (dateTo && s > dateTo) return false;
  return true;
}

function getFyRangeGas_(fy) {
  const clean = String(fy || '').trim().replace(/^FY\s*/i, '');
  if (!clean) return null;
  const m = clean.match(/^(\d{4})\s*[-–/]\s*(\d{2}|\d{4})$/);
  if (!m) return null;
  const start = Number(m[1]);
  if (!start || start < 2000 || start > 2100) return null;
  return { dateFrom: start + '-04-01', dateTo: (start + 1) + '-03-31' };
}

function resolveTargetLocationGas_(rawInput, locations) {
  const s = String(rawInput || '').trim();
  if (!s || s === '__UNSPECIFIED__') {
    return resolveEntryLocationKeyGas_('', '', locations);
  }
  if (s.indexOf('NAME::') === 0) {
    return resolveEntryLocationKeyGas_('', s.slice(6), locations);
  }
  const byIdOrCode = (locations || []).find(function (l) {
    return String(l.locationId || '').toLowerCase() === s.toLowerCase() ||
      String(l.locationCode || '').toLowerCase() === s.toLowerCase();
  });
  if (byIdOrCode) return resolveEntryLocationKeyGas_(byIdOrCode.locationId, byIdOrCode.locationName, locations);
  return resolveEntryLocationKeyGas_('', s, locations);
}

function matchesLocationFilterGas_(resolvedLoc, filterValue, locations) {
  const clean = String(filterValue || '').trim();
  if (!clean || clean.toUpperCase() === 'ALL') return true;
  if (clean === '__UNSPECIFIED__') return Boolean(resolvedLoc.isUnspecified);
  const target = resolveTargetLocationGas_(clean, locations);
  return resolvedLoc.key === target.key;
}

function getTransferHistStateGas_(tr, dateTo) {
  const st = normalizeTransferStatusGas_(tr.status);
  if (st !== 'Dispatched / In Transit' && st !== 'Received / Completed') return 'none';
  if (!dateTo) return st === 'Received / Completed' ? 'received' : 'in-transit';
  const dDate = String(tr.dispatchDate || tr.transferDate || '').trim().slice(0, 10);
  const rDate = String(tr.receivedDate || tr.dispatchDate || tr.transferDate || '').trim().slice(0, 10);
  if (dDate && dDate > dateTo) return 'none';
  if (st === 'Received / Completed' && (!rDate || rDate <= dateTo)) return 'received';
  return 'in-transit';
}

function calculateProjectLocationItemBalanceGas_(projectId, locationIdOrName, itemId, db, variantId, dateFrom, dateTo) {
  const locations = (db && db.locations) || [];
  const targetLoc = resolveTargetLocationGas_(locationIdOrName, locations);
  const pId = String(projectId || '').trim();
  const iId = String(itemId || '').trim();
  const filterByVariant = variantId !== undefined;
  const targetVar = filterByVariant ? String(variantId || '').trim() : null;
  let openingQty = 0;
  let inwardQty = 0;
  let outwardQty = 0;
  let transferInQty = 0;
  let transferOutQty = 0;
  let inTransitOutQty = 0;
  let inTransitInQty = 0;

  if (!pId || !iId) {
    return { location: targetLoc, openingQty: 0, inwardQty: 0, transferInQty: 0, transferOutQty: 0, outwardQty: 0, inTransitOutQty: 0, inTransitInQty: 0, closingStock: 0 };
  }

  (db.openingStock || []).forEach(function (o) {
    if (o.projectId !== pId || o.itemId !== iId) return;
    if (filterByVariant && String(o.variantId || '').trim() !== targetVar) return;
    if (!inDateRangeGas_(o.openingDate, dateFrom, dateTo)) return;
    if (resolveEntryLocationKeyGas_(o.locationId, o.locationName, locations).key !== targetLoc.key) return;
    openingQty += Number(o.itemQuantity) || 0;
  });

  (db.inwardsStock || []).forEach(function (i) {
    if (i.projectId !== pId || i.itemId !== iId || i.postingStatus !== 'Confirmed') return;
    if (filterByVariant && String(i.variantId || '').trim() !== targetVar) return;
    if (!inDateRangeGas_(i.grnDate, dateFrom, dateTo)) return;
    if (resolveEntryLocationKeyGas_(i.locationId, i.receivingLocation, locations).key !== targetLoc.key) return;
    inwardQty += getEffectiveInwardAcceptedQty_(i);
  });

  (db.outwardsStock || []).forEach(function (out) {
    if (out.projectId !== pId || out.itemId !== iId || out.dispatchStatus !== 'Dispatched' || out.approvalStatus === 'Rejected') return;
    if (filterByVariant && String(out.variantId || '').trim() !== targetVar) return;
    if (!inDateRangeGas_(out.dispatchDate || out.requisitionDate, dateFrom, dateTo)) return;
    if (resolveEntryLocationKeyGas_(out.locationId, out.locationName, locations).key !== targetLoc.key) return;
    outwardQty += Number(out.issuedQuantity) || 0;
  });

  (db.interProjectTransfers || []).forEach(function (tr) {
    if (tr.itemId !== iId) return;
    if (filterByVariant && String(tr.variantId || '').trim() !== targetVar) return;
    const histState = getTransferHistStateGas_(tr, dateTo);
    if (histState === 'none') return;
    const qty = Number(tr.transferQuantity) || 0;
    if (qty <= 0) return;
    const dDate = tr.dispatchDate || tr.transferDate;
    const rDate = tr.receivedDate || tr.dispatchDate || tr.transferDate;
    const srcLoc = resolveEntryLocationKeyGas_(tr.sourceLocationId, tr.sourceLocationName, locations);
    const dstLoc = resolveEntryLocationKeyGas_(tr.destinationLocationId, tr.destinationLocationName, locations);
    if (inDateRangeGas_(dDate, dateFrom, dateTo)) {
      if (tr.sourceProjectId === pId && srcLoc.key === targetLoc.key) {
        transferOutQty += qty;
        if (histState === 'in-transit') inTransitOutQty += qty;
      }
      if (histState === 'in-transit' && tr.destinationProjectId === pId && dstLoc.key === targetLoc.key) {
        inTransitInQty += qty;
      }
    }
    if (histState === 'received' && tr.destinationProjectId === pId && dstLoc.key === targetLoc.key && inDateRangeGas_(rDate, dateFrom, dateTo)) {
      transferInQty += qty;
    }
  });

  return {
    location: targetLoc,
    openingQty: Number(openingQty.toFixed(4)),
    inwardQty: Number(inwardQty.toFixed(4)),
    transferInQty: Number(transferInQty.toFixed(4)),
    transferOutQty: Number(transferOutQty.toFixed(4)),
    outwardQty: Number(outwardQty.toFixed(4)),
    inTransitOutQty: Number(inTransitOutQty.toFixed(4)),
    inTransitInQty: Number(inTransitInQty.toFixed(4)),
    closingStock: Number((openingQty + inwardQty + transferInQty - transferOutQty - outwardQty).toFixed(4)),
  };
}

function computeProjectLocationItemLedgerGas_(db, filter) {
  filter = filter || {};
  const fyRange = getFyRangeGas_(filter.financialYear);
  const rawFrom = String(filter.dateFrom || '').trim();
  const rawTo = String(filter.dateTo || '').trim();
  const dateFrom = fyRange ? (rawFrom && rawFrom > fyRange.dateFrom ? rawFrom : fyRange.dateFrom) : rawFrom;
  const dateTo = fyRange ? (rawTo && rawTo < fyRange.dateTo ? rawTo : fyRange.dateTo) : rawTo;
  const locations = (db && db.locations) || [];
  const itemMap = {};
  (db.items || []).forEach(function (it) { itemMap[it.itemId] = it; });
  const projMap = {};
  (db.projects || []).forEach(function (p) { projMap[p.projectId] = p; });
  const varMap = {};
  (db.variants || []).forEach(function (v) { varMap[v.variantId] = v; });

  const buckets = {};
  function ensureBucket(projectId, pName, loc, itemId, iCode, iName, cat, unit, rawVarId, rawVarSku) {
    const vId = String(rawVarId || '').trim();
    const k = projectId + '::' + loc.key + '::' + itemId + '::' + vId;
    if (!buckets[k]) {
      const it = itemMap[itemId];
      const pr = projMap[projectId];
      const vr = vId ? varMap[vId] : null;
      buckets[k] = {
        projectId: projectId,
        projectName: pr ? pr.projectName : pName,
        locationKey: loc.key,
        locationId: loc.locationId,
        locationName: loc.locationName,
        locationCode: loc.locationCode || '',
        isUnspecifiedLocation: Boolean(loc.isUnspecified),
        itemId: itemId,
        itemCode: it ? it.itemCode : iCode,
        itemName: it ? it.itemName : iName,
        categoryName: it ? it.categoryName : cat,
        unit: it ? it.unit : unit,
        variantId: vId,
        variantSku: vr ? vr.variantSku : (String(rawVarSku || '').trim() || (vId === 'LEGACY-UNSPECIFIED' ? 'LEGACY-UNSPECIFIED' : '')),
        brand: vr ? vr.brand : '',
        size: vr ? vr.size : '',
        color: vr ? vr.color : '',
        sleeveType: vr ? vr.sleeveType : '',
        modelSpec: vr ? vr.modelSpec : '',
        openingQty: 0, inwardQty: 0, transferInQty: 0, transferOutQty: 0,
        outwardQty: 0, inTransitOutQty: 0, inTransitInQty: 0,
      };
    }
    return buckets[k];
  }

  (db.openingStock || []).forEach(function (o) {
    if (!inDateRangeGas_(o.openingDate, dateFrom, dateTo)) return;
    const loc = resolveEntryLocationKeyGas_(o.locationId, o.locationName, locations);
    ensureBucket(o.projectId, o.projectName, loc, o.itemId, o.itemCode, o.itemName, o.categoryName, o.unit, o.variantId, o.variantSku).openingQty += Number(o.itemQuantity) || 0;
  });
  (db.inwardsStock || []).forEach(function (i) {
    if (i.postingStatus !== 'Confirmed' || !inDateRangeGas_(i.grnDate, dateFrom, dateTo)) return;
    const loc = resolveEntryLocationKeyGas_(i.locationId, i.receivingLocation, locations);
    ensureBucket(i.projectId, i.projectName, loc, i.itemId, i.itemCode, i.itemName, i.categoryName, i.unit, i.variantId, i.variantSku).inwardQty += getEffectiveInwardAcceptedQty_(i);
  });
  (db.outwardsStock || []).forEach(function (out) {
    if (out.dispatchStatus !== 'Dispatched' || out.approvalStatus === 'Rejected') return;
    if (!inDateRangeGas_(out.dispatchDate || out.requisitionDate, dateFrom, dateTo)) return;
    const loc = resolveEntryLocationKeyGas_(out.locationId, out.locationName, locations);
    ensureBucket(out.projectId, out.projectName, loc, out.itemId, out.itemCode, out.itemName, out.categoryName, out.unit, out.variantId, out.variantSku).outwardQty += Number(out.issuedQuantity) || 0;
  });
  (db.interProjectTransfers || []).forEach(function (tr) {
    const histState = getTransferHistStateGas_(tr, dateTo);
    if (histState === 'none') return;
    const qty = Number(tr.transferQuantity) || 0;
    if (qty <= 0) return;
    const dDate = tr.dispatchDate || tr.transferDate;
    const rDate = tr.receivedDate || tr.dispatchDate || tr.transferDate;
    const srcLoc = resolveEntryLocationKeyGas_(tr.sourceLocationId, tr.sourceLocationName, locations);
    const dstLoc = resolveEntryLocationKeyGas_(tr.destinationLocationId, tr.destinationLocationName, locations);
    if (inDateRangeGas_(dDate, dateFrom, dateTo)) {
      const sRow = ensureBucket(tr.sourceProjectId, tr.sourceProjectName, srcLoc, tr.itemId, tr.itemCode, tr.itemName, tr.categoryName, tr.unit, tr.variantId, tr.variantSku);
      sRow.transferOutQty += qty;
      if (histState === 'in-transit') {
        sRow.inTransitOutQty += qty;
        ensureBucket(tr.destinationProjectId, tr.destinationProjectName, dstLoc, tr.itemId, tr.itemCode, tr.itemName, tr.categoryName, tr.unit, tr.variantId, tr.variantSku).inTransitInQty += qty;
      }
    }
    if (histState === 'received' && inDateRangeGas_(rDate, dateFrom, dateTo)) {
      ensureBucket(tr.destinationProjectId, tr.destinationProjectName, dstLoc, tr.itemId, tr.itemCode, tr.itemName, tr.categoryName, tr.unit, tr.variantId, tr.variantSku).transferInQty += qty;
    }
  });

  const pNameQ = String(filter.projectName || '').trim().toLowerCase();
  const pIdQ = String(filter.projectIdQuery || '').trim().toLowerCase();
  const iNameQ = String(filter.itemName || '').trim().toLowerCase();
  const iCodeQ = String(filter.itemCode || '').trim().toLowerCase();
  const vSkuQ = String(filter.variantSku || '').trim().toLowerCase();
  const searchQ = String(filter.search || '').trim().toLowerCase();
  const stFilter = filter.stockStatus && filter.stockStatus !== 'All' ? String(filter.stockStatus) : '';

  const rows = [];
  Object.keys(buckets).forEach(function (k) {
    const r = buckets[k];
    if (filter.projectId && r.projectId !== filter.projectId) return;
    if (pNameQ && String(r.projectName || '').toLowerCase().indexOf(pNameQ) === -1) return;
    if (pIdQ && String(r.projectId || '').toLowerCase().indexOf(pIdQ) === -1) return;
    if (filter.locationId && !matchesLocationFilterGas_({ key: r.locationKey, isUnspecified: r.isUnspecifiedLocation }, filter.locationId, locations)) return;
    if (filter.categoryName && r.categoryName !== filter.categoryName) return;
    if (filter.itemId && r.itemId !== filter.itemId) return;
    if (iNameQ && String(r.itemName || '').toLowerCase().indexOf(iNameQ) === -1) return;
    if (iCodeQ && String(r.itemCode || '').toLowerCase().indexOf(iCodeQ) === -1) return;
    if (filter.variantId && r.variantId !== filter.variantId) return;
    if (vSkuQ && String(r.variantSku || '').toLowerCase().indexOf(vSkuQ) === -1) return;
    if (searchQ) {
      const hay = [r.projectId, r.projectName, r.locationId, r.locationName, r.locationCode, r.itemId, r.itemCode, r.itemName, r.categoryName, r.variantSku].join(' ').toLowerCase();
      if (hay.indexOf(searchQ) === -1) return;
    }
    const it = itemMap[r.itemId];
    const minLvl = it ? (Number(it.minStockLevel) || 0) : 0;
    const reordLvl = it ? (Number(it.reorderLevel) || 0) : 0;
    const closing = Number((r.openingQty + r.inwardQty + r.transferInQty - r.transferOutQty - r.outwardQty).toFixed(4));
    const status = closing <= 0 ? 'Out of Stock' : ((minLvl > 0 && closing <= minLvl) || (reordLvl > 0 && closing <= reordLvl) ? 'Low Stock' : 'Healthy');
    if (stFilter && status !== stFilter) return;
    rows.push(Object.assign({}, r, {
      openingQty: Number(r.openingQty.toFixed(4)),
      inwardQty: Number(r.inwardQty.toFixed(4)),
      transferInQty: Number(r.transferInQty.toFixed(4)),
      transferOutQty: Number(r.transferOutQty.toFixed(4)),
      outwardQty: Number(r.outwardQty.toFixed(4)),
      inTransitOutQty: Number(r.inTransitOutQty.toFixed(4)),
      inTransitInQty: Number(r.inTransitInQty.toFixed(4)),
      closingStock: closing,
      minStockLevel: minLvl,
      reorderLevel: reordLvl,
      status: status,
    }));
  });
  return rows;
}

function getLocationStockPayloadGas_(db, payload) {
  payload = payload || {};
  const filter = payload.filter || payload;
  const mode = String(payload.mode || filter.mode || '').trim().toLowerCase();
  const pId = String(payload.projectId || filter.projectId || '').trim();
  const iId = String(payload.itemId || filter.itemId || '').trim();
  const lId = String(payload.locationId || filter.locationId || '').trim();
  const vId = String(payload.variantId || filter.variantId || '').trim();

  if (pId && iId && lId && mode !== 'ledger' && lId !== '__UNSPECIFIED__' && lId.toUpperCase() !== 'ALL') {
    const locBal = calculateProjectLocationItemBalanceGas_(pId, lId, iId, db, vId);
    const projBal = calculateProjectItemBalance_(pId, iId, db, vId);
    return Object.assign({
      projectId: pId,
      locationId: (locBal.location && locBal.location.locationId) || lId,
      locationName: (locBal.location && locBal.location.locationName) || '',
      itemId: iId,
      variantId: vId,
      overallProjectStock: projBal.closingStock,
    }, locBal);
  }

  const rows = computeProjectLocationItemLedgerGas_(db, filter);
  const distinctLocs = {};
  const distinctItems = {};
  const qtyByLoc = {};
  let totalStockQuantity = 0;
  let itemsWithZeroStock = 0;
  let itemsWithLowStock = 0;
  rows.forEach(function (r) {
    const lk = r.isUnspecifiedLocation ? '__UNSPECIFIED__' : r.locationKey;
    distinctLocs[lk] = true;
    if (r.itemId) distinctItems[r.itemId] = true;
    totalStockQuantity += r.closingStock;
    qtyByLoc[lk] = (qtyByLoc[lk] || 0) + r.closingStock;
    if (r.closingStock <= 0) itemsWithZeroStock += 1;
    else if (r.status === 'Low Stock') itemsWithLowStock += 1;
  });
  let locationsWithAvailableStock = 0;
  Object.keys(qtyByLoc).forEach(function (lk) {
    if (qtyByLoc[lk] > 1e-6) locationsWithAvailableStock += 1;
  });
  return {
    rows: rows,
    summaryCards: {
      totalLocations: Object.keys(distinctLocs).length,
      totalUniqueItems: Object.keys(distinctItems).length,
      totalStockQuantity: Number(totalStockQuantity.toFixed(4)),
      locationsWithAvailableStock: locationsWithAvailableStock,
      itemsWithZeroStock: itemsWithZeroStock,
      itemsWithLowStock: itemsWithLowStock,
    },
  };
}

function computeProjectItemLedger_(db, filter) {
  filter = filter || {};
  const locations = (db && db.locations) || [];
  const locFilter = String(filter.locationId || '').trim();
  const hasLocFilter = Boolean(locFilter) && locFilter.toUpperCase() !== 'ALL';
  const itemMap = {};
  (db.items || []).forEach(function (it) { itemMap[it.itemId] = it; });
  const projMap = {};
  (db.projects || []).forEach(function (p) { projMap[p.projectId] = p; });
  const varMap = {};
  (db.variants || []).forEach(function (v) { varMap[v.variantId] = v; });

  const pairs = {};
  function ensurePair(projectId, pName, itemId, iCode, iName, cat, unit, rawVarId, rawVarSku) {
    const cleanVarId = String(rawVarId || '').trim();
    const k = projectId + '::' + itemId + '::' + cleanVarId;
    if (!pairs[k]) {
      const it = itemMap[itemId];
      const pr = projMap[projectId];
      const vr = cleanVarId ? varMap[cleanVarId] : null;
      const sku = vr ? vr.variantSku : (String(rawVarSku || '').trim() || (cleanVarId === 'LEGACY-UNSPECIFIED' ? 'LEGACY-UNSPECIFIED' : ''));
      const label = vr ? formatVariantLabel_(vr) : (cleanVarId === 'LEGACY-UNSPECIFIED' ? 'Legacy / Unspecified' : '');
      pairs[k] = {
        projectId: projectId, projectName: pr ? pr.projectName : pName,
        itemId: itemId, itemCode: it ? it.itemCode : iCode,
        itemName: it ? it.itemName : iName, categoryName: it ? it.categoryName : cat,
        unit: it ? it.unit : unit,
        variantId: cleanVarId, variantSku: sku, variantLabel: label,
        brand: vr ? vr.brand : '', size: vr ? vr.size : '', color: vr ? vr.color : '',
        sleeveType: vr ? vr.sleeveType : '', modelSpec: vr ? vr.modelSpec : '',
        openingQty: 0, inwardQty: 0, outwardQty: 0,
        transferInQty: 0, transferOutQty: 0, inTransitOutQty: 0, inTransitInQty: 0,
      };
    }
    return pairs[k];
  }

  db.openingStock.forEach(function (o) {
    if (hasLocFilter && !matchesLocationFilterGas_(resolveEntryLocationKeyGas_(o.locationId, o.locationName, locations), locFilter, locations)) return;
    ensurePair(o.projectId, o.projectName, o.itemId, o.itemCode, o.itemName, o.categoryName, o.unit, o.variantId, o.variantSku).openingQty += o.itemQuantity;
  });
  db.inwardsStock.forEach(function (i) {
    if (i.postingStatus === 'Confirmed') {
      if (hasLocFilter && !matchesLocationFilterGas_(resolveEntryLocationKeyGas_(i.locationId, i.receivingLocation, locations), locFilter, locations)) return;
      ensurePair(i.projectId, i.projectName, i.itemId, i.itemCode, i.itemName, i.categoryName, i.unit, i.variantId, i.variantSku).inwardQty += getEffectiveInwardAcceptedQty_(i);
    }
  });
  db.outwardsStock.forEach(function (out) {
    if (out.dispatchStatus === 'Dispatched' && out.approvalStatus !== 'Rejected') {
      if (hasLocFilter && !matchesLocationFilterGas_(resolveEntryLocationKeyGas_(out.locationId, out.locationName, locations), locFilter, locations)) return;
      ensurePair(out.projectId, out.projectName, out.itemId, out.itemCode, out.itemName, out.categoryName, out.unit, out.variantId, out.variantSku).outwardQty += out.issuedQuantity;
    }
  });
  (db.interProjectTransfers || []).forEach(function (tr) {
    const st = normalizeTransferStatusGas_(tr.status);
    if (st !== 'Dispatched / In Transit' && st !== 'Received / Completed') return;
    const qty = Number(tr.transferQuantity) || 0;
    if (qty <= 0) return;
    const srcMatches = !hasLocFilter || matchesLocationFilterGas_(resolveEntryLocationKeyGas_(tr.sourceLocationId, tr.sourceLocationName, locations), locFilter, locations);
    const dstMatches = !hasLocFilter || matchesLocationFilterGas_(resolveEntryLocationKeyGas_(tr.destinationLocationId, tr.destinationLocationName, locations), locFilter, locations);
    if (srcMatches) {
      const srcRow = ensurePair(tr.sourceProjectId, tr.sourceProjectName, tr.itemId, tr.itemCode, tr.itemName, tr.categoryName, tr.unit, tr.variantId, tr.variantSku);
      srcRow.transferOutQty += qty;
      if (st === 'Dispatched / In Transit') srcRow.inTransitOutQty += qty;
    }
    if (dstMatches) {
      if (st === 'Dispatched / In Transit') {
        ensurePair(tr.destinationProjectId, tr.destinationProjectName, tr.itemId, tr.itemCode, tr.itemName, tr.categoryName, tr.unit, tr.variantId, tr.variantSku).inTransitInQty += qty;
      } else if (st === 'Received / Completed') {
        ensurePair(tr.destinationProjectId, tr.destinationProjectName, tr.itemId, tr.itemCode, tr.itemName, tr.categoryName, tr.unit, tr.variantId, tr.variantSku).transferInQty += qty;
      }
    }
  });

  const out = [];
  Object.keys(pairs).forEach(function (k) {
    const row = pairs[k];
    if (filter.projectId && row.projectId !== filter.projectId) return;
    if (filter.categoryName && row.categoryName !== filter.categoryName) return;
    if (filter.itemId && row.itemId !== filter.itemId) return;
    if (filter.variantId && row.variantId !== filter.variantId) return;
    if (filter.brand && row.brand.toLowerCase() !== String(filter.brand).trim().toLowerCase()) return;
    if (filter.size && row.size.toLowerCase() !== String(filter.size).trim().toLowerCase()) return;
    if (filter.color && row.color.toLowerCase() !== String(filter.color).trim().toLowerCase()) return;
    const it = itemMap[row.itemId];
    const closing = Number((row.openingQty + row.inwardQty + row.transferInQty - row.outwardQty - row.transferOutQty).toFixed(4));
    const minLvl = it ? it.minStockLevel : 0;
    const reordLvl = it ? it.reorderLevel : 0;
    out.push({
      projectId: row.projectId, projectName: row.projectName, itemId: row.itemId,
      itemCode: row.itemCode, itemName: row.itemName, categoryName: row.categoryName,
      unit: row.unit,
      variantId: row.variantId, variantSku: row.variantSku, variantLabel: row.variantLabel,
      brand: row.brand, size: row.size, color: row.color,
      sleeveType: row.sleeveType, modelSpec: row.modelSpec,
      openingQty: row.openingQty, inwardQty: row.inwardQty,
      outwardQty: row.outwardQty,
      transferInQty: Number(row.transferInQty.toFixed(4)),
      transferOutQty: Number(row.transferOutQty.toFixed(4)),
      inTransitOutQty: Number(row.inTransitOutQty.toFixed(4)),
      inTransitInQty: Number(row.inTransitInQty.toFixed(4)),
      closingStock: closing,
      minStockLevel: minLvl, reorderLevel: reordLvl,
      status: closing <= 0 ? 'Out of Stock' : (closing <= minLvl || closing <= reordLvl ? 'Low Stock' : 'Healthy'),
    });
  });
  return out;
}

function computeStockSummaryRows_(db, filter) {
  return computeProjectItemLedger_(db, filter || {}).map(function (row) {
    let alert = 'Healthy';
    if (row.closingStock <= 0) {
      alert = 'Out of Stock';
    } else if (row.closingStock <= row.minStockLevel) {
      alert = 'Below Min Level';
    } else if (row.closingStock <= row.reorderLevel) {
      alert = 'Reorder Required';
    }
    return {
      projectId: row.projectId,
      projectName: row.projectName,
      itemId: row.itemId,
      itemCode: row.itemCode,
      itemName: row.itemName,
      categoryName: row.categoryName,
      unit: row.unit,
      openingQty: row.openingQty,
      totalInwardQty: row.inwardQty,
      totalOutwardQty: row.outwardQty,
      stockInHand: row.closingStock,
      minStockLevel: row.minStockLevel,
      reorderAlert: alert,
      variantId: row.variantId || '',
      variantSku: row.variantSku || '',
      brand: row.brand || '',
      size: row.size || '',
      color: row.color || '',
      sleeveType: row.sleeveType || '',
    };
  });
}

function refreshStockSummarySheet_(ss) {
  const sh = ss.getSheetByName(STOCK_CONFIG.SHEETS.STOCK_SUMMARY);
  if (!sh) return [];
  const db = {
    items: readItems_(ss),
    variants: readVariants_(ss),
    projects: readProjects_(ss),
    openingStock: readOpeningStock_(ss),
    inwardsStock: readInwardsStock_(ss),
    outwardsStock: readOutwardsStock_(ss),
    interProjectTransfers: readInterProjectTransfers_(ss),
  };
  const summaryRows = computeStockSummaryRows_(db, {});
  const lastRow = sh.getLastRow();
  const lastCol = Math.max(sh.getLastColumn(), SHEET_HEADERS['Stock Summary'].length);
  if (lastRow > 1 && lastCol > 0) {
    sh.getRange(2, 1, lastRow - 1, lastCol).clearContent();
    invalidateSheetCache_(STOCK_CONFIG.SHEETS.STOCK_SUMMARY);
  }
  if (summaryRows.length > 0) {
    appendRowsByHeaders_(
      sh,
      SHEET_HEADERS['Stock Summary'],
      summaryRows.map(function (r) {
        return {
          'Project ID': r.projectId,
          'Project Name': r.projectName,
          'Item ID': r.itemId,
          'Item Code': r.itemCode,
          'Item Name': r.itemName,
          'Category Name': r.categoryName,
          'Unit': r.unit,
          'Opening Qty': r.openingQty,
          'Total Inward Qty': r.totalInwardQty,
          'Total Outward Qty': r.totalOutwardQty,
          'Stock in Hand': r.stockInHand,
          'Minimum Stock Level': r.minStockLevel,
          'Reorder Alert': r.reorderAlert,
          'Variant ID': r.variantId || '',
          'Variant SKU': r.variantSku || '',
          'Brand': r.brand || '',
          'Size': r.size || '',
          'Color': r.color || '',
          'Sleeve Type': r.sleeveType || '',
        };
      })
    );
  }
  return summaryRows;
}

function generateServerReport_(db, reportType, filter) {
  filter = filter || {};
  if (reportType === 'location-stock') {
    return { title: 'Location-wise Stock Balance', rows: computeProjectLocationItemLedgerGas_(db, filter) };
  }
  const ledger = computeProjectItemLedger_(db, filter);
  if (reportType === 'project-stock' || reportType === 'project-variant-stock') {
    return { title: reportType, rows: ledger };
  }
  if (reportType === 'low-stock-variant') {
    return {
      title: reportType,
      rows: ledger.filter(function (r) { return r.status !== 'Healthy'; }),
    };
  }
  if (reportType === 'category-stock') {
    const cats = {};
    ledger.forEach(function (r) {
      if (!cats[r.categoryName]) {
        cats[r.categoryName] = { categoryName: r.categoryName, totalItems: 0, openingQty: 0, inwardQty: 0, outwardQty: 0, closingStock: 0 };
      }
      cats[r.categoryName].totalItems += 1;
      cats[r.categoryName].openingQty += r.openingQty;
      cats[r.categoryName].inwardQty += r.inwardQty;
      cats[r.categoryName].outwardQty += r.outwardQty;
      cats[r.categoryName].closingStock += r.closingStock;
    });
    return { title: 'Category-wise Stock in Hand', rows: Object.keys(cats).map(function (k) { return cats[k]; }) };
  }
  if (reportType === 'item-stock') {
    const itemsAgg = {};
    ledger.forEach(function (r) {
      if (!itemsAgg[r.itemId]) {
        itemsAgg[r.itemId] = { itemCode: r.itemCode, itemName: r.itemName, categoryName: r.categoryName, unit: r.unit, openingQty: 0, inwardQty: 0, outwardQty: 0, closingStock: 0, minStockLevel: r.minStockLevel };
      }
      itemsAgg[r.itemId].openingQty += r.openingQty;
      itemsAgg[r.itemId].inwardQty += r.inwardQty;
      itemsAgg[r.itemId].outwardQty += r.outwardQty;
      itemsAgg[r.itemId].closingStock += r.closingStock;
    });
    return { title: 'Item-wise Stock in Hand', rows: Object.keys(itemsAgg).map(function (k) { return itemsAgg[k]; }) };
  }
  if (reportType === 'item-size-stock' || reportType === 'size-distribution') {
    const sizeAgg = {};
    ledger.forEach(function (r) {
      const sz = r.size || 'Unspecified';
      const k = reportType === 'size-distribution' ? sz : (r.itemId + '::' + sz);
      if (!sizeAgg[k]) {
        sizeAgg[k] = {
          itemId: r.itemId, itemCode: r.itemCode, itemName: r.itemName, size: sz,
          variantCount: 0, openingQty: 0, inwardQty: 0, outwardQty: 0, closingStock: 0,
        };
      }
      sizeAgg[k].variantCount += 1;
      sizeAgg[k].openingQty += r.openingQty;
      sizeAgg[k].inwardQty += r.inwardQty;
      sizeAgg[k].outwardQty += r.outwardQty;
      sizeAgg[k].closingStock += r.closingStock;
    });
    return { title: reportType, rows: Object.keys(sizeAgg).map(function (k) { return sizeAgg[k]; }) };
  }
  if (reportType === 'brand-stock') {
    const brandAgg = {};
    ledger.forEach(function (r) {
      const b = r.brand || 'Unbranded / Legacy';
      if (!brandAgg[b]) {
        brandAgg[b] = { brand: b, skuCount: 0, openingQty: 0, inwardQty: 0, outwardQty: 0, closingStock: 0 };
      }
      brandAgg[b].skuCount += 1;
      brandAgg[b].openingQty += r.openingQty;
      brandAgg[b].inwardQty += r.inwardQty;
      brandAgg[b].outwardQty += r.outwardQty;
      brandAgg[b].closingStock += r.closingStock;
    });
    return { title: reportType, rows: Object.keys(brandAgg).map(function (k) { return brandAgg[k]; }) };
  }
  if (reportType === 'color-stock') {
    const colorAgg = {};
    ledger.forEach(function (r) {
      const c = r.color || 'Unspecified';
      if (!colorAgg[c]) {
        colorAgg[c] = { color: c, skuCount: 0, openingQty: 0, inwardQty: 0, outwardQty: 0, closingStock: 0 };
      }
      colorAgg[c].skuCount += 1;
      colorAgg[c].openingQty += r.openingQty;
      colorAgg[c].inwardQty += r.inwardQty;
      colorAgg[c].outwardQty += r.outwardQty;
      colorAgg[c].closingStock += r.closingStock;
    });
    return { title: reportType, rows: Object.keys(colorAgg).map(function (k) { return colorAgg[k]; }) };
  }
  const transfers = db.interProjectTransfers || [];
  if (reportType === 'pending-transfers') {
    return {
      title: reportType,
      rows: transfers.filter(function (t) {
        return t.status === 'Draft' || t.status === 'Pending Approval' || t.status === 'Approved';
      }),
    };
  }
  if (reportType === 'in-transit-stock') {
    return {
      title: reportType,
      rows: transfers.filter(function (t) { return t.status === 'Dispatched / In Transit'; }),
    };
  }
  if (reportType === 'source-transfers' || reportType === 'destination-receipts' || reportType === 'item-variant-transfer-history' || reportType === 'project-transfers') {
    return { title: reportType, rows: transfers };
  }
  return { title: reportType, rows: ledger };
}

/* ============================================================================
 * 8. GOOGLE DRIVE PDF UPLOAD, RETRIEVAL & OCR EXTRACTION
 * ==========================================================================*/

function uploadDriveDocument_(ss, payload, user) {
  if (!payload || !String(payload.fileName || '').trim()) {
    throw new Error('Document fileName is required.');
  }
  const rawBase64 = String(payload.base64 || payload.base64Pdf || '').split(',').pop().trim();
  if (!rawBase64) {
    throw new Error('Document file content (base64) is required.');
  }
  const rootFolder = getRootFolder_();
  const docsFolder = getOrCreateFolder_(rootFolder, 'Documents');
  const subFolderName = payload.subFolder || (payload.documentType === 'Inter-Project Transfer' ? 'Inter-Project Transfers' : 'Purchase Orders');
  const targetFolder = getOrCreateFolder_(docsFolder, subFolderName);

  const cleanFileName = String(payload.fileName).trim();
  const extMatch = cleanFileName.toLowerCase().match(/\.[a-z0-9]+$/);
  const ext = extMatch ? extMatch[0] : '.pdf';
  const mimeMap = {
    '.pdf': 'application/pdf',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.webp': 'image/webp',
    '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  };
  const mimeType = mimeMap[ext] || 'application/pdf';
  const blob = Utilities.newBlob(Utilities.base64Decode(rawBase64), mimeType, cleanFileName);
  const file = targetFolder.createFile(blob);

  const projectId = String(payload.projectId || '').trim();
  const matchedProj = projectId
    ? readProjects_(ss).find(function (p) { return p.projectId === projectId; })
    : null;
  const projectName = matchedProj ? matchedProj.projectName : (payload.projectName || '');

  const docId = nextMasterId_('DOC', readDocuments_(ss).map(function (d) { return d.documentId; }), 4);
  const nowIso = new Date().toISOString();
  const nowDate = nowIso.slice(0, 10);

  appendRowByHeaders_(ss.getSheetByName(STOCK_CONFIG.SHEETS.DOCUMENT_REGISTER), SHEET_HEADERS['Document Register'], {
    'Document ID': docId,
    'Document Type': payload.documentType || 'Purchase Order',
    'Document Number': payload.documentNumber || '',
    'Document Date': payload.documentDate || nowDate,
    'Project ID': projectId,
    'Project Name': projectName,
    'Related Transaction ID': payload.relatedTransactionId || '',
    'Original File Name': payload.fileName,
    'Google Drive File ID': file.getId(),
    'Google Drive URL': file.getUrl(),
    'Upload Date & Time': nowIso,
    'Upload Date': nowIso,
    'Uploaded By': user.userName,
    'Extraction Status': payload.extractionStatus || 'Manual',
    'Review Status': payload.reviewStatus || 'Pending Review',
    'Remarks': payload.remarks || '',
  });

  return { documentId: docId, fileId: file.getId(), fileUrl: file.getUrl() };
}

function retrieveDriveDocument_(fileId) {
  if (!fileId) throw new Error('fileId is required.');
  const file = DriveApp.getFileById(fileId);
  const dbFolderId = getConfiguredDatabaseFolderId_();
  let allowed = dbFolderId ? isDescendantOfFolder_(file, dbFolderId) : false;
  if (!allowed) {
    try {
      const rootFolder = getRootFolder_();
      if (rootFolder && isDescendantOfFolder_(file, rootFolder.getId())) {
        allowed = true;
      }
    } catch (e) {
      // Deny if root folder cannot be verified
    }
  }
  if (!allowed) {
    throw new Error('Access denied: Requested Drive file is outside the Stock Management folders.');
  }
  const blob = file.getBlob();
  return {
    fileId: file.getId(),
    fileName: file.getName(),
    mimeType: blob.getContentType(),
    fileUrl: file.getUrl(),
    base64: Utilities.base64Encode(blob.getBytes()),
  };
}

function normalizeMatchText_(s) {
  return String(s || '').toLowerCase().replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim();
}

function matchProjectFromMaster_(rawName, projects) {
  const q = normalizeMatchText_(rawName);
  if (!q || !projects || !projects.length) return null;
  let found = projects.find(function (p) {
    return normalizeMatchText_(p.projectName) === q || normalizeMatchText_(p.projectId) === q;
  });
  if (found) return found;
  found = projects.find(function (p) {
    const pn = normalizeMatchText_(p.projectName);
    return pn && (pn.indexOf(q) !== -1 || q.indexOf(pn) !== -1);
  });
  return found || null;
}

function matchItemFromMaster_(rawName, items) {
  const q = normalizeMatchText_(rawName);
  if (!q || !items || !items.length) return null;
  let found = items.find(function (it) {
    return normalizeMatchText_(it.itemName) === q || normalizeMatchText_(it.itemCode) === q;
  });
  if (found) return found;
  found = items.find(function (it) {
    const nm = normalizeMatchText_(it.itemName);
    return nm && (nm.indexOf(q) !== -1 || q.indexOf(nm) !== -1);
  });
  return found || null;
}

function matchEmployeeFromMaster_(rawValue, employees) {
  const q = normalizeMatchText_(rawValue);
  if (!q || !employees || !employees.length) return null;
  let found = employees.find(function (e) {
    return normalizeMatchText_(e.employeeId) === q || normalizeMatchText_(e.employeeName) === q;
  });
  if (found) return found;
  found = employees.find(function (e) {
    const nm = normalizeMatchText_(e.employeeName);
    return nm && (nm.indexOf(q) !== -1 || q.indexOf(nm) !== -1);
  });
  return found || null;
}

function processPdfBatch_(ss, files, kind, user) {
  const fileList = Array.isArray(files) ? files : [];
  const results = [];
  const geminiKey = PropertiesService.getScriptProperties().getProperty('GEMINI_API_KEY');
  const db = buildFullDatabasePayload_(ss);
  const docSheet = ss.getSheetByName(STOCK_CONFIG.SHEETS.DOCUMENT_REGISTER);

  fileList.forEach(function (f) {
    const subFolder = kind === 'PO' ? 'Purchase Orders' : 'Materials Dispatch';
    const docType = kind === 'PO' ? 'Purchase Order' : 'Materials Dispatch';
    const uploaded = uploadDriveDocument_(ss, {
      fileName: f.fileName,
      base64Pdf: f.base64Pdf,
      subFolder: subFolder,
      documentType: docType,
      extractionStatus: 'Pending',
    }, user);

    let extracted = null;
    if (geminiKey) {
      try {
        extracted = callGeminiPdfExtraction_(geminiKey, f.base64Pdf, kind);
      } catch (geminiErr) {
        const ocrText = extractTextViaDriveOcr_(uploaded.fileId);
        extracted = {
          warnings: [
            'AI extraction temporarily unavailable (' + geminiErr.message + '). Drive OCR text captured for manual mapping.',
          ],
          rawOcrPreview: ocrText.slice(0, 1000),
          items: [],
        };
      }
    } else {
      const ocrText = extractTextViaDriveOcr_(uploaded.fileId);
      extracted = {
        warnings: ['GEMINI_API_KEY not set in Script Properties; raw Drive OCR text extracted for manual mapping.'],
        rawOcrPreview: ocrText.slice(0, 1000),
        items: [],
      };
    }

    const matchedProject = matchProjectFromMaster_(extracted.projectName, db.projects);
    if (matchedProject) {
      extracted.matchedProjectId = matchedProject.projectId;
      extracted.projectName = matchedProject.projectName;
      if (kind === 'PO') {
        extracted.funderName = matchedProject.funderName || extracted.funderName || '';
        extracted.department = matchedProject.department || extracted.department || '';
        extracted.placeOfDelivery = matchedProject.center || matchedProject.location || extracted.placeOfDelivery || '';
      }
    }

    if (kind === 'DISPATCH') {
      const matchedEmp = matchEmployeeFromMaster_(extracted.employeeId || extracted.employeeName, db.employees);
      if (matchedEmp) {
        extracted.matchedEmployeeId = matchedEmp.employeeId;
        extracted.employeeName = matchedEmp.employeeName;
      }
    }

    const hasWarnings = Array.isArray(extracted.warnings) && extracted.warnings.length > 0;
    const finalExtractionStatus = geminiKey && !hasWarnings ? 'Extracted' : 'Needs Review';

    if (docSheet) {
      const docObjs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.DOCUMENT_REGISTER, SHEET_HEADERS['Document Register']);
      const docRow = docObjs.find(function (r) {
        return String(pickField_(r, ['Document ID'])) === uploaded.documentId;
      });
      if (docRow) {
        const docPatch = {
          'Document Number': extracted.poNumber || extracted.requisitionNo || '',
          'Document Date': extracted.poCreatedDate || extracted.requisitionDate || '',
          'Extraction Status': finalExtractionStatus,
        };
        if (matchedProject) {
          docPatch['Project ID'] = matchedProject.projectId;
          docPatch['Project Name'] = matchedProject.projectName;
        }
        patchRowByHeaders_(docSheet, docRow._rowNumber, SHEET_HEADERS['Document Register'], docPatch);
      }
    }

    if (Array.isArray(extracted.items)) {
      extracted.items = extracted.items.map(function (line, idx) {
        const matchedItem = matchItemFromMaster_(line.itemName, db.items);
        if (kind === 'PO') {
          const orderedQty = Number(line.orderedQuantity) || 0;
          const hasRecQty = line.receivedQuantity !== undefined && line.receivedQuantity !== null && String(line.receivedQuantity).trim() !== '';
          const receivedQty = hasRecQty ? (Number(line.receivedQuantity) || 0) : orderedQty;
          const unitPrice = Number(line.unitPrice) || 0;
          const gstRate = Number(line.gstRate) || 0;
          const gstAmount = Number(line.gstAmount) || 0;
          const lineAmount = Number(line.lineAmount) || Number(((receivedQty * unitPrice) + gstAmount).toFixed(2));
          return Object.assign({}, line, {
            matchedItemId: matchedItem ? matchedItem.itemId : (line.matchedItemId || ''),
            matchedItemCode: matchedItem ? matchedItem.itemCode : (line.matchedItemCode || ''),
            lineNumber: line.lineNumber || (idx + 1),
            orderedQuantity: orderedQty,
            receivedQuantity: receivedQty,
            unitPrice: unitPrice,
            gstRate: gstRate,
            gstAmount: gstAmount,
            lineAmount: lineAmount,
          });
        }
        const reqQty = Number(line.requiredQuantity) || 0;
        const hasIssQty = line.issuedQuantity !== undefined && line.issuedQuantity !== null && String(line.issuedQuantity).trim() !== '';
        const issQty = hasIssQty ? (Number(line.issuedQuantity) || 0) : reqQty;
        return Object.assign({}, line, {
          matchedItemId: matchedItem ? matchedItem.itemId : (line.matchedItemId || ''),
          matchedItemCode: matchedItem ? matchedItem.itemCode : (line.matchedItemCode || ''),
          serialNumber: line.serialNumber || (idx + 1),
          requiredQuantity: reqQty,
          issuedQuantity: issQty,
        });
      });
    }

    results.push(Object.assign({
      fileName: f.fileName,
      storedFileId: uploaded.fileId,
      storedFileUrl: uploaded.fileUrl,
      overallConfidence: finalExtractionStatus === 'Extracted' ? 'High' : 'Low',
      warnings: extracted.warnings || [],
      items: extracted.items || [],
    }, extracted));
  });

  return results;
}

function extractTextViaDriveOcr_(fileId) {
  try {
    if (typeof Drive === 'undefined' || !Drive.Files || typeof Drive.Files.copy !== 'function') {
      return 'Enable Drive Advanced Service (v2/v3) for Drive OCR or set GEMINI_API_KEY in Script Properties.';
    }
    const file = DriveApp.getFileById(fileId);
    let copy;
    try {
      copy = Drive.Files.copy({ title: 'TEMP_OCR_' + file.getName() }, fileId, { ocr: true });
    } catch (v2Err) {
      copy = Drive.Files.copy(
        { name: 'TEMP_OCR_' + file.getName(), mimeType: 'application/vnd.google-apps.document' },
        fileId
      );
    }
    const docText = DocumentApp.openById(copy.id).getBody().getText();
    DriveApp.getFileById(copy.id).setTrashed(true);
    return docText;
  } catch (e) {
    return 'Enable Drive Advanced Service (v2/v3) for Drive OCR or set GEMINI_API_KEY in Script Properties.';
  }
}

function callGeminiPdfExtraction_(apiKey, base64Pdf, kind) {
  const cleanB64 = String(base64Pdf).split(',').pop();
  const prompt = kind === 'PO'
    ? 'Extract Purchase Order header (poNumber, poCreatedDate, vendorName, vendorAddress, projectName, funderName, department, projectPeriod, budgetLine, placeOfDelivery) and items[] (lineNumber, itemName, itemVariant, orderedQuantity, unit, unitPrice, gstRate, gstAmount, lineAmount) as JSON.'
    : 'Extract Materials Dispatch / Requisition header (requisitionNo, requisitionDate, employeeName, employeeId, projectName, supervisor, approvedBy, receivedDate, dispatchDate, signatureInfo) and items[] (serialNumber, itemName, requiredQuantity, issuedQuantity, unit) as JSON.';

  const models = ['gemini-4-hydrogen', 'gemini-3.1-flash-lite'];
  let lastError = 'AI service temporarily unavailable.';

  for (let m = 0; m < models.length; m++) {
    const url =
      'https://generativelanguage.googleapis.com/v1beta/models/' +
      models[m] +
      ':generateContent?key=' +
      encodeURIComponent(apiKey);

    for (let attempt = 1; attempt <= 2; attempt++) {
      const res = UrlFetchApp.fetch(url, {
        method: 'post',
        contentType: 'application/json',
        muteHttpExceptions: true,
        payload: JSON.stringify({
          contents: [{ parts: [{ inlineData: { mimeType: 'application/pdf', data: cleanB64 } }, { text: prompt }] }],
          generationConfig: { responseMimeType: 'application/json' },
        }),
      });
      const code = res.getResponseCode();
      const bodyText = res.getContentText();
      if (code >= 200 && code < 300) {
        const json = JSON.parse(bodyText);
        const text =
          json &&
          json.candidates &&
          json.candidates[0] &&
          json.candidates[0].content &&
          json.candidates[0].content.parts &&
          json.candidates[0].content.parts[0] &&
          json.candidates[0].content.parts[0].text;
        if (!text) {
          lastError = 'Gemini returned an empty or filtered extraction payload.';
          break;
        }
        const cleanedJsonText = String(text)
          .trim()
          .replace(/^```(?:json)?\s*/i, '')
          .replace(/\s*```$/i, '')
          .trim();
        return JSON.parse(cleanedJsonText);
      }
      lastError = 'HTTP ' + code;
      try {
        const errJson = JSON.parse(bodyText);
        if (errJson && errJson.error && errJson.error.message) {
          lastError = errJson.error.message;
        }
      } catch (ignore) {}

      if (code !== 503 && code !== 429 && code < 500) {
        throw new Error(lastError);
      }
      Utilities.sleep(attempt * 1000);
    }
  }
  throw new Error(lastError);
}

/* ============================================================================
 * 9. USERS, SETTINGS & AUTOMATED DAILY BACKUPS / RESTORATION
 * ==========================================================================*/

function createUser_(ss, data, actor) {
  if (!data || !String(data.email || '').trim() || !String(data.userName || '').trim()) {
    throw new Error('Employee Name and Official Email ID are required.');
  }
  const emailLower = String(data.email).trim().toLowerCase();
  if (!isAllowedStockEmail_(emailLower)) {
    throw new Error(AUTH_MESSAGES_.INVALID_DOMAIN);
  }
  const existing = readUsers_(ss);
  const locsDir = readLocations_(ss);
  const role = normalizeRole_(data.role || 'Viewer');
  const permission = normalizePermission_(data.permission, role);
  const status = String(data.activeStatus || data.status || 'Active').toLowerCase() === 'inactive' ? 'Inactive' : 'Active';
  const rawLoc = String(data.location || data.locationId || '').trim();
  if (status === 'Active' && !rawLoc) {
    throw new Error(AUTH_MESSAGES_.LOCATION_REQUIRED);
  }
  if (isAllLocationsToken_(rawLoc) && !(role === 'Admin' && permission === 'Full Access')) {
    throw new Error('Only Admin users with Full Access can be assigned "All Locations".');
  }
  let location = rawLoc;
  if (status === 'Active') {
    const scope = resolveUserLocationScope_({ role: role, permission: permission, location: rawLoc }, locsDir);
    if (!scope.hasValidLocation || scope.invalidTokens.length > 0) {
      throw new Error(
        scope.invalidTokens.length > 0
          ? 'Invalid or inactive Location ID(s): ' + scope.invalidTokens.join(', ') + '. Use active Location IDs from Location Master.'
          : AUTH_MESSAGES_.LOCATION_REQUIRED
      );
    }
    location = scope.isAllLocations ? STOCK_CONFIG.ALL_LOCATIONS : scope.locationIds.join(', ');
  }
  const dupRow = existing.some(function (u) {
    return String(u.email || '').trim().toLowerCase() === emailLower &&
      String(u.location || '').trim().toLowerCase() === location.toLowerCase();
  });
  if (dupRow) {
    throw new Error('A permission row for "' + emailLower + '" at location "' + location + '" already exists.');
  }
  const locationName = resolveLocationNameById_(location, locsDir);
  const modulePermissions = data.modulePermissions
    ? normalizeModulePermissions_(data.modulePermissions)
    : createEmptyModulePermissions_();
  const customModules = Array.isArray(data.customModules) ? data.customModules : [];
  const encodedRemarks = encodeRemarksWithModules_(data.remarks || '', permission, customModules);
  const now = new Date().toISOString();
  const actorEmail = (actor && actor.email) || (actor && actor.userName) || 'Administrator';
  const userId = nextMasterId_('USR', existing.map(function (u) { return u.userId; }), 3);

  const permSh = ensureUserPermissionsSheet_(ss);
  appendRowByHeaders_(
    permSh,
    SHEET_HEADERS['User Permissions'],
    Object.assign(
      {
        'User ID': userId,
        'User Email': emailLower,
        'User Name': String(data.userName).trim(),
        'Role': role,
        'Location ID': location,
        'Location Name': locationName,
        'User Status': status,
        'Permission': permission,
        'Remarks': encodedRemarks,
        'Created By': actorEmail,
        'Created Date': now,
        'Modified By': actorEmail,
        'Modified Date': now,
      },
      modulePermissionsToSheetFields_(modulePermissions)
    )
  );

  const legacySh = ss.getSheetByName(STOCK_CONFIG.SHEETS.USERS);
  if (legacySh) {
    appendRowByHeaders_(legacySh, SHEET_HEADERS['User Access'], {
      'User ID': userId,
      'User Name': String(data.userName).trim(),
      'Email': emailLower,
      'Role': role,
      'Department': data.department || '',
      'Active Status': status,
      'Last Login Time': '',
    });
  }

  const parsedRem = parseRemarksAndModules_(encodedRemarks);
  const locPermMap = {};
  parseAssignedLocationTokens_(location).forEach(function (tok) {
    locPermMap[isAllLocationsToken_(tok) ? '*' : tok.toLowerCase()] = Object.assign({}, modulePermissions);
  });
  const newUser = {
    userId: userId,
    userName: String(data.userName).trim(),
    email: emailLower,
    location: location,
    locationName: locationName,
    role: role,
    permission: permission,
    customModules: parsedRem.customModules,
    modulePermissions: modulePermissions,
    locationPermissions: locPermMap,
    department: data.department || '',
    activeStatus: status,
    addedDate: now,
    addedBy: actorEmail,
    modifiedDate: now,
    modifiedBy: actorEmail,
    remarks: parsedRem.remarks,
    lastLoginTime: '',
  };
  appendAudit_(ss, actor, 'CREATE_USER', 'UserPermissions', userId, 'Created user ' + newUser.userName + ' (' + role + ' / ' + location + ')');
  return newUser;
}

function updateUser_(ss, userId, data, actor) {
  data = data || {};
  const permSh = ensureUserPermissionsSheet_(ss);
  const users = readUsers_(ss);
  const locsDir = readLocations_(ss);
  const objs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.USER_PERMISSIONS, SHEET_HEADERS['User Permissions']);
  for (let i = 0; i < objs.length; i++) {
    if (String(pickField_(objs[i], ['User ID'])) === String(userId)) {
      const existing = users.find(function (u) { return String(u.userId) === String(userId); });
      if (!existing) continue;

      const nextName = data.userName !== undefined ? String(data.userName).trim() : existing.userName;
      if (!nextName) throw new Error('Employee Name cannot be empty.');

      let nextEmail = existing.email;
      if (data.email !== undefined) {
        nextEmail = String(data.email).trim().toLowerCase();
        if (!isAllowedStockEmail_(nextEmail)) {
          throw new Error(AUTH_MESSAGES_.INVALID_DOMAIN);
        }
      }

      const nextRole = data.role !== undefined ? normalizeRole_(data.role) : normalizeRole_(existing.role);
      const nextPermission = data.permission !== undefined ? normalizePermission_(data.permission, nextRole) : normalizePermission_(existing.permission, nextRole);
      const nextStatus = data.activeStatus !== undefined || data.status !== undefined
        ? (String(data.activeStatus !== undefined ? data.activeStatus : data.status).toLowerCase() === 'inactive' ? 'Inactive' : 'Active')
        : existing.activeStatus;

      const rawNextLoc = data.location !== undefined || data.locationId !== undefined
        ? String(data.location !== undefined ? data.location : data.locationId).trim()
        : String(existing.location || '').trim();
      if (nextStatus === 'Active' && !rawNextLoc) {
        throw new Error(AUTH_MESSAGES_.LOCATION_REQUIRED);
      }
      if (isAllLocationsToken_(rawNextLoc) && !(nextRole === 'Admin' && nextPermission === 'Full Access')) {
        throw new Error('Only Admin users with Full Access can be assigned "All Locations".');
      }
      let nextLocation = rawNextLoc;
      if (nextStatus === 'Active') {
        const nextScope = resolveUserLocationScope_({ role: nextRole, permission: nextPermission, location: rawNextLoc }, locsDir);
        if (!nextScope.hasValidLocation || nextScope.invalidTokens.length > 0) {
          throw new Error(
            nextScope.invalidTokens.length > 0
              ? 'Invalid or inactive Location ID(s): ' + nextScope.invalidTokens.join(', ') + '. Use active Location IDs from Location Master.'
              : AUTH_MESSAGES_.LOCATION_REQUIRED
          );
        }
        nextLocation = nextScope.isAllLocations ? STOCK_CONFIG.ALL_LOCATIONS : nextScope.locationIds.join(', ');
      }

      const dupRow = users.some(function (u) {
        return String(u.userId) !== String(userId) &&
          String(u.email || '').trim().toLowerCase() === nextEmail &&
          String(u.location || '').trim().toLowerCase() === nextLocation.toLowerCase();
      });
      if (dupRow) {
        throw new Error('A permission row for "' + nextEmail + '" at location "' + nextLocation + '" already exists.');
      }

      const nextModulePermissions = data.modulePermissions !== undefined
        ? normalizeModulePermissions_(data.modulePermissions)
        : normalizeModulePermissions_(existing.modulePermissions);

      // Prevent deactivating or removing User Permissions Manage from the last active permission admin
      const wasPermAdmin = String(existing.activeStatus || 'Active').toLowerCase() !== 'inactive' &&
        existing.modulePermissions && existing.modulePermissions['userPermissions.manage'] === true;
      const staysPermAdmin = nextStatus !== 'Inactive' && nextModulePermissions['userPermissions.manage'] === true;
      if (wasPermAdmin && !staysPermAdmin && countActivePermissionAdmins_(users, [String(userId)]) === 0) {
        throw new Error('At least one active user with User Permissions Manage enabled must remain in the system.');
      }

      const nextLocationName = resolveLocationNameById_(nextLocation, locsDir);
      const nextCustomModules = data.customModules !== undefined
        ? (Array.isArray(data.customModules) ? data.customModules : [])
        : (existing.customModules || []);
      const nextRawRemarks = data.remarks !== undefined ? data.remarks : existing.remarks;
      const encodedRemarks = encodeRemarksWithModules_(nextRawRemarks, nextPermission, nextCustomModules);
      const now = new Date().toISOString();
      const actorEmail = (actor && actor.email) || (actor && actor.userName) || 'Administrator';

      patchRowByHeaders_(
        permSh,
        objs[i]._rowNumber,
        SHEET_HEADERS['User Permissions'],
        Object.assign(
          {
            'User Email': nextEmail,
            'User Name': nextName,
            'Role': nextRole,
            'Location ID': nextLocation,
            'Location Name': nextLocationName,
            'User Status': nextStatus,
            'Permission': nextPermission,
            'Remarks': encodedRemarks,
            'Modified By': actorEmail,
            'Modified Date': now,
          },
          modulePermissionsToSheetFields_(nextModulePermissions)
        )
      );

      // Keep legacy User Access sheet aligned if row exists
      const legacySh = ss.getSheetByName(STOCK_CONFIG.SHEETS.USERS);
      if (legacySh && legacySh.getLastRow() > 1) {
        const lObjs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.USERS, SHEET_HEADERS['User Access']);
        for (let j = 0; j < lObjs.length; j++) {
          if (String(pickField_(lObjs[j], ['User ID'])) === String(userId)) {
            patchRowByHeaders_(legacySh, lObjs[j]._rowNumber, SHEET_HEADERS['User Access'], {
              'User Name': nextName,
              'Email': nextEmail,
              'Role': nextRole,
              'Active Status': nextStatus,
            });
            break;
          }
        }
      }

      // Immediately revoke active sessions whenever any permission row is edited
      revokeUserSessionsGas_(userId);

      appendAudit_(ss, actor, 'UPDATE_USER', 'UserPermissions', userId, 'Updated user ' + nextName + ' (' + nextRole + ' / ' + nextLocation + ' / ' + nextStatus + ')');
      const parsedRem = parseRemarksAndModules_(encodedRemarks);
      const nextLocPermMap = {};
      parseAssignedLocationTokens_(nextLocation).forEach(function (tok) {
        nextLocPermMap[isAllLocationsToken_(tok) ? '*' : tok.toLowerCase()] = Object.assign({}, nextModulePermissions);
      });
      return {
        userId: userId,
        userName: nextName,
        email: nextEmail,
        location: nextLocation,
        locationName: nextLocationName,
        role: nextRole,
        permission: nextPermission,
        customModules: parsedRem.customModules,
        modulePermissions: nextModulePermissions,
        locationPermissions: nextLocPermMap,
        department: existing.department || '',
        activeStatus: nextStatus,
        addedDate: existing.addedDate || '',
        addedBy: existing.addedBy || '',
        modifiedDate: now,
        modifiedBy: actorEmail,
        remarks: parsedRem.remarks,
      };
    }
  }
  throw new Error('User not found.');
}

function deleteUser_(ss, userId, actor, hardDelete) {
  const permSh = ensureUserPermissionsSheet_(ss);
  const users = readUsers_(ss);
  const existing = users.find(function (u) { return String(u.userId) === String(userId); });
  if (!existing) throw new Error('User not found.');

  const wasPermAdmin = String(existing.activeStatus || 'Active').toLowerCase() !== 'inactive' &&
    existing.modulePermissions && existing.modulePermissions['userPermissions.manage'] === true;
  if (wasPermAdmin && countActivePermissionAdmins_(users, [String(userId)]) === 0) {
    throw new Error('At least one active user with User Permissions Manage enabled must remain in the system.');
  }

  // Always revoke active sessions immediately
  revokeUserSessionsGas_(userId);

  const now = new Date().toISOString();
  const actorEmail = (actor && actor.email) || (actor && actor.userName) || 'Administrator';
  const objs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.USER_PERMISSIONS, SHEET_HEADERS['User Permissions']);
  for (let i = 0; i < objs.length; i++) {
    if (String(pickField_(objs[i], ['User ID'])) === String(userId)) {
      if (hardDelete && typeof permSh.deleteRow === 'function') {
        permSh.deleteRow(objs[i]._rowNumber);
        resetRequestSheetCache_();
        appendAudit_(ss, actor, 'DELETE_USER', 'UserPermissions', userId, 'Permanently deleted user ' + existing.email);
        return { userId: userId, deleted: true, softDeleted: false };
      }
      const nextRemarks = ((existing.remarks || '') + ' [Deactivated/deleted by ' + actorEmail + ' on ' + now.slice(0, 10) + ']').trim();
      patchRowByHeaders_(permSh, objs[i]._rowNumber, SHEET_HEADERS['User Permissions'], {
        'User Status': 'Inactive',
        'Modified Date': now,
        'Modified By': actorEmail,
        'Remarks': encodeRemarksWithModules_(nextRemarks, existing.permission, existing.customModules),
      });
      const legacySh = ss.getSheetByName(STOCK_CONFIG.SHEETS.USERS);
      if (legacySh && legacySh.getLastRow() > 1) {
        const lObjs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.USERS, SHEET_HEADERS['User Access']);
        for (let j = 0; j < lObjs.length; j++) {
          if (String(pickField_(lObjs[j], ['User ID'])) === String(userId)) {
            patchRowByHeaders_(legacySh, lObjs[j]._rowNumber, SHEET_HEADERS['User Access'], { 'Active Status': 'Inactive' });
            break;
          }
        }
      }
      appendAudit_(ss, actor, 'SOFT_DELETE_USER', 'UserPermissions', userId, 'Deactivated/deleted user ' + existing.email);
      return { userId: userId, deleted: true, softDeleted: true, activeStatus: 'Inactive' };
    }
  }
  throw new Error('User not found.');
}

function updateSettings_(ss, data, actor) {
  if (!data || typeof data !== 'object') {
    throw new Error('Settings payload is required.');
  }
  const sh = ss.getSheetByName(STOCK_CONFIG.SHEETS.SETTINGS);
  const props = PropertiesService.getScriptProperties();

  const nextDbFolder = data.databaseFolderId && String(data.databaseFolderId).trim()
    ? String(data.databaseFolderId).trim()
    : getConfiguredDatabaseFolderId_();
  const nextSpreadsheetId = data.spreadsheetId && String(data.spreadsheetId).trim()
    ? String(data.spreadsheetId).trim()
    : getConfiguredSpreadsheetId_();

  if (data.databaseFolderId || data.spreadsheetId) {
    const prevSpreadsheetId = getConfiguredSpreadsheetId_();
    const prevDbFolderId = getConfiguredDatabaseFolderId_();
    verifyDatabaseBinding_(nextSpreadsheetId, nextDbFolder);
    clearDbBindingCache_(prevSpreadsheetId, prevDbFolderId);
    clearBootstrapCache_();
    if (data.databaseFolderId && String(data.databaseFolderId).trim()) {
      props.setProperty('DATABASE_FOLDER_ID_OVERRIDE', nextDbFolder);
    }
    if (data.spreadsheetId && String(data.spreadsheetId).trim()) {
      props.setProperty('SPREADSHEET_ID_OVERRIDE', nextSpreadsheetId);
    }
  }

  const objs = getSheetObjects_(ss, STOCK_CONFIG.SHEETS.SETTINGS, SHEET_HEADERS['System Settings']);
  Object.keys(data).forEach(function (k) {
    if (data[k] === undefined || data[k] === null) return;
    const valStr = String(data[k]);
    const match = objs.find(function (o) {
      return String(pickField_(o, ['Key'])) === k;
    });
    if (match) {
      patchRowByHeaders_(sh, match._rowNumber, SHEET_HEADERS['System Settings'], { Value: valStr });
    } else {
      appendRowByHeaders_(sh, SHEET_HEADERS['System Settings'], { Key: k, Value: valStr });
    }
  });
  appendAudit_(ss, actor, 'UPDATE_SETTINGS', 'AppSettings', 'GLOBAL', 'Updated settings');
  return readSettings_(ss);
}

function runDailyBackup(actorName) {
  const ss = getSpreadsheet_();
  const rootFolder = getRootFolder_();
  const backupRoot = getOrCreateFolder_(rootFolder, 'Backup');
  const dailyFolder = getOrCreateFolder_(backupRoot, 'Daily Backup');

  const stamp = Utilities.formatDate(new Date(), STOCK_CONFIG.TIMEZONE, 'yyyy-MM-dd_HH-mm-ss');
  const filename = 'Stock_Register_Backup_' + stamp;
  const copy = DriveApp.getFileById(ss.getId()).makeCopy(filename, dailyFolder);

  const db = buildFullDatabasePayload_(ss);
  const totalRecords =
    db.items.length + (db.variants ? db.variants.length : 0) + db.projects.length +
    db.openingStock.length + db.inwardsStock.length + db.outwardsStock.length + db.documents.length;

  const backupId = nextMasterId_('BKP', db.backups.map(function (b) { return b.backupId; }), 4);
  const nowIso = new Date().toISOString();

  appendRowByHeaders_(ss.getSheetByName(STOCK_CONFIG.SHEETS.BACKUPS), SHEET_HEADERS['Backup Log'], {
    'Backup ID': backupId,
    'Filename': filename,
    'Created At': nowIso,
    'Created By': actorName || 'Daily Trigger',
    'Status': 'Success',
    'Total Records': totalRecords,
    'Notes': 'Automated / Manual immutable snapshot',
    'Drive File ID': copy.getId(),
    'Drive URL': copy.getUrl(),
  });
  updateSettings_(ss, { lastBackupAt: nowIso }, { userId: 'SYSTEM', userName: actorName || 'System' });

  return { backupId: backupId, filename: filename, fileId: copy.getId(), url: copy.getUrl(), createdAt: nowIso };
}

function restoreBackupFromDrive_(ss, filename, user) {
  const match = readBackups_(ss).find(function (b) { return String(b.filename) === String(filename); });
  if (!match || !match.driveFileId) throw new Error('Backup file not found in Backup Log.');

  const backupSs = SpreadsheetApp.openById(String(match.driveFileId));
  Object.keys(SHEET_HEADERS).forEach(function (name) {
    if (name === STOCK_CONFIG.SHEETS.BACKUPS || name === STOCK_CONFIG.SHEETS.AUDIT_LOG || name === STOCK_CONFIG.SHEETS.INSTRUCTIONS) return;
    const srcSh = backupSs.getSheetByName(name);
    const dstSh = ss.getSheetByName(name);
    if (srcSh && dstSh && srcSh.getLastRow() > 0) {
      const vals = srcSh.getDataRange().getValues();
      if (vals.length > 0 && vals[0].length > 0) {
        dstSh.clearContents();
        dstSh.getRange(1, 1, vals.length, vals[0].length).setValues(vals);
        invalidateSheetCache_(name);
      }
    }
  });
  initializeSheets_(ss);
  refreshStockSummarySheet_(ss);
  appendAudit_(ss, user, 'RESTORE_BACKUP', 'BackupRecord', filename, 'Restored Stock Register from ' + filename);
  return { ok: true };
}

/* ============================================================================
 * 10. SHARED HELPERS (FY NUMBERING, AUDIT TRAIL, FOLDERS)
 * ==========================================================================*/

function getIndianFY_(dateInput) {
  const d = new Date(dateInput);
  const safe = isNaN(d.getTime()) ? new Date() : d;
  const y = Number(Utilities.formatDate(safe, STOCK_CONFIG.TIMEZONE, 'yyyy'));
  const m = Number(Utilities.formatDate(safe, STOCK_CONFIG.TIMEZONE, 'MM'));
  const start = m >= 4 ? y : y - 1;
  return start + '-' + String((start + 1) % 100).padStart(2, '0');
}

function computeNextSeqFromList_(prefix, existingNumbers, dateInput) {
  const fy = getIndianFY_(dateInput);
  const re = new RegExp('^' + prefix + '/' + fy + '/(\\d+)$');
  let maxSeq = 0;
  existingNumbers.forEach(function (val) {
    const m = String(val || '').trim().match(re);
    if (m) maxSeq = Math.max(maxSeq, parseInt(m[1], 10));
  });
  return prefix + '/' + fy + '/' + String(maxSeq + 1).padStart(4, '0');
}

function generateSequentialNumber_(ss, prefix, dateInput) {
  if (prefix === 'ISS') {
    const list = readOutwardsStock_(ss).map(function (o) { return o.issueNumber; });
    return computeNextSeqFromList_(prefix, list, dateInput);
  }
  if (prefix === 'TRF') {
    const list = readInterProjectTransfers_(ss).map(function (t) { return t.transferNumber; });
    return computeNextSeqFromList_(prefix, list, dateInput);
  }
  const list = readInwardsStock_(ss).map(function (i) { return i.grnNo; });
  return computeNextSeqFromList_(prefix, list, dateInput);
}

function nextMasterId_(prefix, existingIds, padLen) {
  const re = new RegExp('^' + prefix + '-(\\d+)$');
  let maxNum = 0;
  existingIds.forEach(function (id) {
    const m = String(id || '').trim().match(re);
    if (m) maxNum = Math.max(maxNum, parseInt(m[1], 10));
  });
  return prefix + '-' + String(maxNum + 1).padStart(padLen || 4, '0');
}

function generateNextRequisitionNo_(existingRequisitionNos, padLen) {
  const re = /^REQ-(\d+)$/i;
  let maxNum = 0;
  (existingRequisitionNos || []).forEach(function (val) {
    const m = String(val || '').trim().match(re);
    if (m) {
      const parsed = parseInt(m[1], 10);
      if (isFinite(parsed) && parsed > maxNum) maxNum = parsed;
    }
  });
  return 'REQ-' + String(maxNum + 1).padStart(padLen || 4, '0');
}

function appendAudit_(ss, user, action, entityType, entityId, details) {
  let sh = getCachedSheet_(ss, STOCK_CONFIG.SHEETS.AUDIT_LOG);
  if (!sh) {
    sh = ss.insertSheet(STOCK_CONFIG.SHEETS.AUDIT_LOG);
    if (REQUEST_SHEET_MAP_ && REQUEST_SHEET_MAP_SS_ === ss) {
      REQUEST_SHEET_MAP_[STOCK_CONFIG.SHEETS.AUDIT_LOG] = sh;
    }
  }
  const lastRow = sh.getLastRow();
  let logId = 'AUD-0001';
  if (lastRow > 1) {
    const lastCell = String(sh.getRange(lastRow, 1).getValue() || '').trim();
    const m = lastCell.match(/^AUD-(\d+)$/);
    if (m) {
      logId = 'AUD-' + String(parseInt(m[1], 10) + 1).padStart(4, '0');
    } else {
      const existing = getRows_(ss, STOCK_CONFIG.SHEETS.AUDIT_LOG).map(function (r) { return r[0]; });
      logId = nextMasterId_('AUD', existing, 4);
    }
  }
  appendRowByHeaders_(sh, SHEET_HEADERS['Audit Trail'], {
    'Log ID': logId,
    'Timestamp': new Date().toISOString(),
    'User ID': user ? user.userId : 'SYSTEM',
    'User Name': user ? user.userName : 'System',
    'Action': action,
    'Entity Type': entityType,
    'Entity ID': entityId,
    'Details': details,
  });
}

function formatDateCell_(val) {
  if (!val) return '';
  if (val instanceof Date) {
    return Utilities.formatDate(val, STOCK_CONFIG.TIMEZONE, 'yyyy-MM-dd');
  }
  return String(val).slice(0, 10);
}

function getOrCreateFolder_(parent, name) {
  const it = parent.getFoldersByName(name);
  return it.hasNext() ? it.next() : parent.createFolder(name);
}

function jsonResponse_(obj) {
  return ContentService.createTextOutput(JSON.stringify(obj)).setMimeType(ContentService.MimeType.JSON);
}

/* ============================================================================
 * 11. DRIVE CONFINEMENT, DATABASE VALIDATION & BACKUP VERIFICATION
 * ==========================================================================*/

function isDescendantOfFolder_(item, targetFolderId) {
  if (!item || !targetFolderId) return false;
  const visited = {};
  const queue = [];
  try {
    const initialParents = item.getParents();
    while (initialParents.hasNext()) {
      queue.push({ folder: initialParents.next(), depth: 1 });
    }
  } catch (e) {
    return false;
  }

  while (queue.length > 0) {
    const current = queue.shift();
    if (!current || !current.folder) continue;
    const id = current.folder.getId();
    if (id === targetFolderId) return true;
    if (visited[id] || current.depth >= STOCK_CONFIG.MAX_DRIVE_TRAVERSAL_DEPTH) continue;
    visited[id] = true;
    try {
      const nextParents = current.folder.getParents();
      while (nextParents.hasNext()) {
        queue.push({ folder: nextParents.next(), depth: current.depth + 1 });
      }
    } catch (e) {
      // Stop traversing unreachable parent
    }
  }
  return false;
}

function findDuplicateValues_(values) {
  const counts = {};
  const dups = [];
  (values || []).forEach(function (v) {
    const key = String(v || '').trim();
    if (!key) return;
    counts[key] = (counts[key] || 0) + 1;
  });
  Object.keys(counts).forEach(function (k) {
    if (counts[k] > 1) dups.push({ value: k, count: counts[k] });
  });
  return dups;
}

/**
 * Read-only validation function. Safe to run directly from the Apps Script editor
 * before any structural update. Never deletes, modifies, or creates data.
 */
function validateStockDatabase() {
  const spreadsheetId = getConfiguredSpreadsheetId_();
  const databaseFolderId = getConfiguredDatabaseFolderId_();
  const binding = verifyDatabaseBinding_(spreadsheetId, databaseFolderId);
  const ss = binding.ss;
  const audit = auditSheetHeaders_(ss);

  const rowCounts = {};
  audit.expectedSheets.forEach(function (name) {
    const sh = ss.getSheetByName(name);
    rowCounts[name] = sh ? Math.max(0, sh.getLastRow() - 1) : 0;
  });

  const duplicateChecks = {
    users: findDuplicateValues_(readUsers_(ss).map(function (u) { return u.email.toLowerCase(); })),
    categories: findDuplicateValues_(readCategories_(ss).map(function (c) { return c.categoryId; })),
    items: findDuplicateValues_(readItems_(ss).map(function (i) { return i.itemId; })),
    variants: findDuplicateValues_(readVariants_(ss).map(function (v) { return v.variantId; })),
    projects: findDuplicateValues_(readProjects_(ss).map(function (p) { return p.projectId; })),
    units: findDuplicateValues_(readUnits_(ss).map(function (u) { return u.unitCode; })),
    employees: findDuplicateValues_(readEmployees_(ss).map(function (e) { return e.employeeId; })),
    locations: findDuplicateValues_(readLocations_(ss).map(function (l) { return l.locationId; })),
    openingStock: findDuplicateValues_(readOpeningStock_(ss).map(function (o) { return o.openingEntryId; })),
    inwardsStock: findDuplicateValues_(readInwardsStock_(ss).map(function (i) { return i.inwardEntryId; })),
    outwardsStock: findDuplicateValues_(readOutwardsStock_(ss).map(function (o) { return o.issueNumber + '|' + o.itemId + '|' + (o.variantId || ''); })),
    transfers: findDuplicateValues_(readInterProjectTransfers_(ss).map(function (t) { return t.transferNumber + '|' + t.itemId + '|' + (t.variantId || ''); })),
    documents: findDuplicateValues_(readDocuments_(ss).map(function (d) { return d.documentId; })),
  };

  const missingHeadersTotal = Object.keys(audit.headerAudit).reduce(function (sum, k) {
    return sum + audit.headerAudit[k].missingHeaders.length;
  }, 0);
  const duplicateIssuesTotal = Object.keys(duplicateChecks).reduce(function (sum, k) {
    return sum + duplicateChecks[k].length;
  }, 0);

  const activeAdmins = readUsers_(ss).filter(function (u) {
    return String(u.activeStatus || 'Active').toLowerCase() === 'active' && normalizeRole_(u.role) === 'Admin';
  });

  const valid =
    binding.folderVerified &&
    audit.missingSheets.length === 0 &&
    missingHeadersTotal === 0 &&
    duplicateIssuesTotal === 0 &&
    activeAdmins.length > 0;

  return {
    ok: true,
    valid: valid,
    version: STOCK_CONFIG.SCRIPT_VERSION,
    timezone: STOCK_CONFIG.TIMEZONE,
    checkedAt: Utilities.formatDate(new Date(), STOCK_CONFIG.TIMEZONE, 'yyyy-MM-dd HH:mm:ss z'),
    spreadsheetId: ss.getId(),
    spreadsheetName: ss.getName(),
    databaseFolderId: binding.dbFolder.getId(),
    databaseFolderName: binding.dbFolder.getName(),
    folderVerified: binding.folderVerified,
    expectedSheetCount: audit.expectedSheets.length,
    matchedSheetCount: audit.matchedSheetCount,
    missingSheets: audit.missingSheets,
    missingHeadersTotal: missingHeadersTotal,
    headerAudit: audit.headerAudit,
    rowCounts: rowCounts,
    duplicateChecks: duplicateChecks,
    duplicateIssuesTotal: duplicateIssuesTotal,
    activeAdminCount: activeAdmins.length,
    warnings: activeAdmins.length === 0
      ? ['No Active Admin row found in "User Permissions". Add at least one active @magicbusindia.org Admin email before deploying.']
      : [],
  };
}

/**
 * Creates a timestamped backup copy in Backup/Daily Backup BEFORE creating any
 * missing sheets or missing column headers. Existing rows are never overwritten.
 */
function backupAndValidateDatabase(actorName) {
  const preCheck = validateStockDatabase();
  const backup = runDailyBackup(actorName || 'Pre-Update Validation');
  const ss = getSpreadsheet_();
  initializeSheets_(ss);
  const postCheck = validateStockDatabase();
  return {
    ok: true,
    backup: backup,
    before: preCheck,
    after: postCheck,
  };
}

/**
 * Convenience alias to run from the Apps Script editor.
 */
function verifyStockEnvironment() {
  return validateStockDatabase();
}
