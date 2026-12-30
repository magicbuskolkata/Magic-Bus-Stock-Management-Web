import type { StockDatabase } from '../types/inventory';
import { createFullModulePermissions } from '../utils/userPermissions.ts';

/**
 * Public client-safe defaults for Magic Bus Stock Management System.
 * Private Google Sheet IDs, Drive Folder IDs, and Apps Script secrets are intentionally
 * NOT embedded here; they are loaded from the authenticated backend after sign-in.
 */
export const STOCK_DATABASE_FOLDER_ID = '';
export const STOCK_SPREADSHEET_ID = '';
export const STOCK_APPS_SCRIPT_URL = '';

/**
 * Creates a clean production-ready baseline structure with zero demo records.
 * Only standard units of measurement and initial administrator access are included.
 */
export function createSeedDatabase(): StockDatabase {
  const adminPerms = createFullModulePermissions();
  return {
    units: [
      { unitCode: 'Nos', unitName: 'Numbers', description: 'Individual countable units', activeStatus: 'Active' },
      { unitCode: 'Pcs', unitName: 'Pieces', description: 'Discrete pieces', activeStatus: 'Active' },
      { unitCode: 'Set', unitName: 'Set', description: 'Complete bundled kit or set', activeStatus: 'Active' },
      { unitCode: 'Box', unitName: 'Box', description: 'Boxed cartons or packs', activeStatus: 'Active' },
      { unitCode: 'Pack', unitName: 'Pack', description: 'Sealed multipack', activeStatus: 'Active' },
      { unitCode: 'Kg', unitName: 'Kilogram', description: 'Weight in kilograms', activeStatus: 'Active' },
      { unitCode: 'Litre', unitName: 'Litre', description: 'Liquid volume in litres', activeStatus: 'Active' },
      { unitCode: 'Pair', unitName: 'Pair', description: 'Matched pair (footwear, gloves)', activeStatus: 'Active' },
      { unitCode: 'Metre', unitName: 'Metre', description: 'Length in metres', activeStatus: 'Active' },
    ],
    categories: [],
    projects: [],
    items: [],
    variants: [],
    employees: [],
    locations: [],
    openingStock: [],
    inwardsStock: [],
    outwardsStock: [],
    interProjectTransfers: [],
    documents: [],
    users: [
      {
        userId: 'USR-001',
        userName: 'Magic Bus Admin',
        email: 'sanju.kumar@magicbusindia.org',
        role: 'Admin',
        department: 'Operations & Inventory',
        location: 'All Locations',
        locationName: 'All Locations',
        permission: 'Full Access',
        modulePermissions: adminPerms,
        locationPermissions: { '*': { ...adminPerms } },
        activeStatus: 'Active',
        lastLoginTime: '',
        addedDate: '',
        addedBy: 'System',
        modifiedDate: '',
        modifiedBy: '',
        remarks: 'Initial Administrator account',
      },
    ],
    auditLogs: [],
    backups: [],
    settings: {
      organizationName: 'Magic Bus India Foundation',
      driveRootFolder: 'Magic Bus Stock Management System',
      databaseFolderId: STOCK_DATABASE_FOLDER_ID,
      spreadsheetId: STOCK_SPREADSHEET_ID,
      appsScriptWebAppUrl: STOCK_APPS_SCRIPT_URL,
      useAppsScriptBackend: false,
      autoBackupEnabled: true,
      allowAdminNegativeOverride: false,
      lastBackupAt: undefined,
    },
  };
}
