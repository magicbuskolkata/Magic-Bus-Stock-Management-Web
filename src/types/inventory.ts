export type ActiveStatus = 'Active' | 'Inactive';
export type VariantTrackingFlag = 'Yes' | 'No';
export type CanonicalUserRole = 'Admin' | 'Store Manager' | 'Store Officer' | 'Viewer';
export type UserRole =
  | CanonicalUserRole
  | 'Administrator'
  | 'Stock Manager'
  | 'Approver';
export type UserPermissionLevel = 'Full Access' | 'Read Only' | 'Custom';
export type PermissionModuleKey =
  | 'dashboard'
  | 'masters'
  | 'opening'
  | 'inwards'
  | 'outwards'
  | 'transfers'
  | 'reports'
  | 'documents'
  | 'users'
  | 'settings'
  | 'audit'
  | 'backups';

export type GranularPermissionAction = 'view' | 'add' | 'edit' | 'delete' | 'export' | 'manage';
export type GranularPermissionGroupKey =
  | 'dashboard'
  | 'masters'
  | 'transactions'
  | 'reports'
  | 'admin';

export type GranularPermissionKey =
  | 'dashboard.view'
  | 'items.view'
  | 'items.add'
  | 'items.edit'
  | 'items.delete'
  | 'variants.view'
  | 'variants.add'
  | 'variants.edit'
  | 'variants.delete'
  | 'categories.view'
  | 'categories.add'
  | 'categories.edit'
  | 'categories.delete'
  | 'projects.view'
  | 'projects.add'
  | 'projects.edit'
  | 'projects.delete'
  | 'locations.view'
  | 'locations.add'
  | 'locations.edit'
  | 'locations.delete'
  | 'units.view'
  | 'units.add'
  | 'units.edit'
  | 'units.delete'
  | 'employees.view'
  | 'employees.add'
  | 'employees.edit'
  | 'employees.delete'
  | 'opening.view'
  | 'opening.add'
  | 'opening.edit'
  | 'opening.delete'
  | 'inwards.view'
  | 'inwards.add'
  | 'inwards.edit'
  | 'inwards.delete'
  | 'outwards.view'
  | 'outwards.add'
  | 'outwards.edit'
  | 'outwards.delete'
  | 'transfers.view'
  | 'transfers.add'
  | 'transfers.edit'
  | 'transfers.delete'
  | 'documents.view'
  | 'documents.add'
  | 'documents.edit'
  | 'documents.delete'
  | 'stockSummary.view'
  | 'stockRegister.view'
  | 'reports.view'
  | 'reports.export'
  | 'transactionHistory.view'
  | 'lowStockReport.view'
  | 'zeroStockReport.view'
  | 'projectWiseReport.view'
  | 'itemWiseReport.view'
  | 'locationWiseReport.view'
  | 'userPermissions.manage'
  | 'audit.view'
  | 'settings.manage'
  | 'backups.manage';

export type GranularPermissionRecord = Partial<Record<GranularPermissionKey, boolean>>;
export type LocationPermissionMap = Record<string, GranularPermissionRecord>;

export interface UserPermissionsMigrationLog {
  migratedAt: string;
  addedColumns: string[];
  preservedRows: number;
  defaultedFalseCells: number;
  alreadyUpToDate: boolean;
  notes: string[];
}

export type InwardPostingStatus = 'Draft' | 'Confirmed' | 'Cancelled';
export type ApprovalStatus = 'Pending' | 'Approved' | 'Rejected';
export type DispatchStatus = 'Draft' | 'Dispatched' | 'Cancelled';
export type SheetSyncStatus = 'synced' | 'pending' | 'failed';
export type TransferStatus =
  | 'Draft'
  | 'Pending Approval'
  | 'Approved'
  | 'Dispatched / In Transit'
  | 'Received / Completed'
  | 'Rejected'
  | 'Cancelled';

export type DocumentType =
  | 'Purchase Order'
  | 'GRN'
  | 'Requisition'
  | 'Materials Dispatch'
  | 'Inter-Project Transfer';

export interface ItemMaster {
  itemId: string;
  itemCode: string;
  itemName: string;
  categoryId: string;
  categoryName: string;
  unit: string;
  minStockLevel: number;
  reorderLevel: number;
  defaultRate: number;
  activeStatus: ActiveStatus;
  remarks: string;
  variantTracking?: VariantTrackingFlag;
}

export interface VariantMaster {
  variantId: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  variantSku: string;
  brand: string;
  size: string;
  color: string;
  sleeveType: string;
  modelSpec: string;
  activeStatus: ActiveStatus;
  remarks: string;
  createdBy: string;
  createdDate: string;
}

export interface ProjectMaster {
  projectId: string;
  projectName: string;
  funderCode: string;
  funderName: string;
  sof: string;
  location: string;
  projectedStartDate: string;
  projectedEndDate: string;
  department: string;
  center: string;
  outreachTarget: number;
  totalApprovedBudget: number;
  currency?: string;
  activeStatus: ActiveStatus;
  remarks?: string;
}

export interface CategoryMaster {
  categoryId: string;
  categoryName: string;
  description: string;
  activeStatus: ActiveStatus;
}

export interface UnitMaster {
  unitCode: string;
  unitName: string;
  description: string;
  activeStatus: ActiveStatus;
}

export interface EmployeeMaster {
  employeeId: string;
  employeeName: string;
  designation: string;
  department: string;
  location: string;
  contact: string;
  activeStatus: ActiveStatus;
  remarks?: string;
}

export interface LocationMaster {
  locationId: string;
  locationCode: string;
  locationName: string;
  locationType?: string;
  address?: string;
  city?: string;
  state?: string;
  activeStatus: ActiveStatus;
  remarks?: string;
  createdBy?: string;
  createdAt?: string;
  modifiedBy?: string;
  modificationTime?: string;
}

export interface DatabaseInstructionRow {
  purpose: string;
  stockFormula: string;
  projectMatching: string;
  itemMatching: string;
  inwardControl: string;
  outwardControl: string;
}

export interface StockSummaryRow {
  projectId: string;
  projectName: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  categoryName: string;
  unit: string;
  openingQty: number;
  totalInwardQty: number;
  totalOutwardQty: number;
  stockInHand: number;
  minStockLevel: number;
  reorderAlert: string;
  variantId?: string;
  variantSku?: string;
  brand?: string;
  size?: string;
  color?: string;
  sleeveType?: string;
  modelSpec?: string;
  transferInQty?: number;
  transferOutQty?: number;
  inTransitOutQty?: number;
  inTransitInQty?: number;
}

export interface OpeningStockEntry {
  openingEntryId: string;
  openingDate: string;
  projectId: string;
  projectName: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  categoryName: string;
  itemQuantity: number;
  unit: string;
  remarks: string;
  enteredBy: string;
  entryTimestamp: string;
  modifiedBy?: string;
  modificationTime?: string;
  variantId?: string;
  variantSku?: string;
  locationId?: string;
  locationName?: string;
}

export interface InwardStockEntry {
  inwardEntryId: string;
  grnDate: string;
  grnNo: string;
  poNo: string;
  poDate: string;
  projectId: string;
  projectName: string;
  vendorName: string;
  vendorInvoiceNo: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  categoryName: string;
  orderedQuantity?: number;
  receivedQuantity: number;
  acceptedQuantity?: number;
  rejectedQuantity?: number;
  unit: string;
  unitRate: number;
  gstRate: number;
  gstAmount: number;
  lineAmount: number;
  receivingLocation: string;
  documentLink: string;
  postingStatus: InwardPostingStatus;
  enteredBy: string;
  entryTimestamp: string;
  modifiedBy?: string;
  modificationTime?: string;
  remarks: string;
  variantId?: string;
  variantSku?: string;
  locationId?: string;
}

export interface OutwardStockEntry {
  issueNumber: string;
  requisitionNo: string;
  requisitionDate: string;
  projectId: string;
  projectName: string;
  employeeName: string;
  employeeId: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  categoryName: string;
  requiredQuantity: number;
  issuedQuantity: number;
  unit: string;
  dispatchDate: string;
  approvedBy: string;
  approvalStatus: ApprovalStatus;
  dispatchStatus: DispatchStatus;
  receivedDate: string;
  documentLink: string;
  enteredBy: string;
  entryTimestamp: string;
  modifiedBy?: string;
  modificationTime?: string;
  remarks: string;
  variantId?: string;
  variantSku?: string;
  locationId?: string;
  locationName?: string;
  postedBy?: string;
  postedByEmail?: string;
  postedAt?: string;
  createdByEmail?: string;
  sheetSyncStatus?: SheetSyncStatus;
  sheetSyncError?: string;
  lastSyncedAt?: string;
}

export interface InterProjectTransferEntry {
  transferNumber: string;
  transferDate: string;
  sourceProjectId: string;
  sourceProjectName: string;
  destinationProjectId: string;
  destinationProjectName: string;
  itemId: string;
  itemCode: string;
  itemName: string;
  categoryName: string;
  variantId?: string;
  variantSku?: string;
  sourceAvailableQty: number;
  transferQuantity: number;
  unit: string;
  status: TransferStatus;
  dispatchedBy: string;
  dispatchDate: string;
  receivedBy: string;
  receivedDate: string;
  approvedBy: string;
  approvalDate: string;
  rejectedBy?: string;
  rejectedDate?: string;
  rejectionReason?: string;
  cancelledBy?: string;
  cancelledDate?: string;
  cancellationReason?: string;
  submittedBy?: string;
  submittedAt?: string;
  statusReason?: string;
  documentLink: string;
  remarks: string;
  createdBy: string;
  createdAt: string;
  modifiedBy?: string;
  modificationTime?: string;
  relatedIssueNumber?: string;
  sourceLocationId?: string;
  sourceLocationName?: string;
  destinationLocationId?: string;
  destinationLocationName?: string;
  postedBy?: string;
  postedByEmail?: string;
  postedAt?: string;
  createdByEmail?: string;
  sheetSyncStatus?: SheetSyncStatus;
  sheetSyncError?: string;
  lastSyncedAt?: string;
}

export interface DocumentRecord {
  documentId: string;
  documentType: DocumentType;
  documentNumber: string;
  documentDate: string;
  projectId: string;
  projectName: string;
  relatedTransactionId: string;
  originalFileName: string;
  driveFileId: string;
  driveUrl: string;
  driveFolderPath: string;
  uploadDate: string;
  uploadedBy: string;
  extractionStatus: 'Extracted' | 'Needs Review' | 'Manual' | 'Failed';
  reviewStatus: 'Pending Review' | 'Verified' | 'Posted';
  remarks: string;
}

export interface OperatorIdentity {
  userId: string;
  userName: string;
  email?: string;
  role: UserRole;
  department?: string;
  location?: string;
  locationName?: string;
  permission?: UserPermissionLevel;
  customModules?: PermissionModuleKey[];
  modulePermissions?: GranularPermissionRecord;
  locationPermissions?: LocationPermissionMap;
}

export interface UserAccount {
  userId: string;
  userName: string;
  email: string;
  role: UserRole;
  department: string;
  location?: string;
  locationName?: string;
  permission?: UserPermissionLevel;
  customModules?: PermissionModuleKey[];
  modulePermissions?: GranularPermissionRecord;
  locationPermissions?: LocationPermissionMap;
  activeStatus: ActiveStatus;
  lastLoginTime?: string;
  addedDate?: string;
  addedBy?: string;
  modifiedDate?: string;
  modifiedBy?: string;
  remarks?: string;
  hasPassword?: boolean;
}

export interface AuditLogEntry {
  logId: string;
  timestamp: string;
  userId: string;
  userName: string;
  action: string;
  entityType: string;
  entityId: string;
  details: string;
}

export interface BackupRecord {
  backupId: string;
  filename: string;
  createdAt: string;
  createdBy: string;
  status: 'Success' | 'Failed';
  totalRecords: number;
  notes: string;
  driveFileId?: string;
  driveUrl?: string;
}

export interface AppSettings {
  organizationName: string;
  driveRootFolder: string;
  databaseFolderId?: string;
  spreadsheetId?: string;
  appsScriptWebAppUrl: string;
  useAppsScriptBackend?: boolean;
  autoBackupEnabled: boolean;
  allowAdminNegativeOverride: boolean;
  lastBackupAt?: string;
}

export interface StockDatabase {
  instructions?: DatabaseInstructionRow[];
  items: ItemMaster[];
  variants?: VariantMaster[];
  projects: ProjectMaster[];
  categories: CategoryMaster[];
  units: UnitMaster[];
  employees: EmployeeMaster[];
  locations?: LocationMaster[];
  openingStock: OpeningStockEntry[];
  inwardsStock: InwardStockEntry[];
  outwardsStock: OutwardStockEntry[];
  interProjectTransfers?: InterProjectTransferEntry[];
  stockSummary?: StockSummaryRow[];
  documents: DocumentRecord[];
  users: UserAccount[];
  auditLogs: AuditLogEntry[];
  backups: BackupRecord[];
  settings: AppSettings;
}

export interface ExtractedPOItem {
  lineNumber: number;
  itemName: string;
  itemVariant: string;
  brand?: string;
  size?: string;
  color?: string;
  sleeveType?: string;
  modelSpec?: string;
  matchedItemId: string;
  matchedItemCode: string;
  matchedVariantId?: string;
  matchedVariantSku?: string;
  orderedQuantity: number;
  receivedQuantity: number;
  unit: string;
  unitPrice: number;
  gstRate: number;
  gstAmount: number;
  lineAmount: number;
  confidence: 'High' | 'Medium' | 'Low';
  notes: string;
}

export interface ExtractedPODocument {
  fileName: string;
  storedFileId: string;
  storedFileUrl: string;
  poNumber: string;
  poCreatedDate: string;
  vendorName: string;
  vendorAddress: string;
  projectName: string;
  matchedProjectId: string;
  funderName: string;
  department: string;
  projectPeriod: string;
  budgetLine: string;
  placeOfDelivery: string;
  matchedLocationId?: string;
  overallConfidence: 'High' | 'Medium' | 'Low';
  warnings: string[];
  items: ExtractedPOItem[];
}

export interface ExtractedDispatchItem {
  serialNumber: number;
  itemName: string;
  brand?: string;
  size?: string;
  color?: string;
  sleeveType?: string;
  modelSpec?: string;
  matchedItemId: string;
  matchedItemCode: string;
  matchedVariantId?: string;
  matchedVariantSku?: string;
  requiredQuantity: number;
  issuedQuantity: number;
  unit: string;
  confidence: 'High' | 'Medium' | 'Low';
  notes: string;
}

export interface ExtractedDispatchDocument {
  fileName: string;
  storedFileId: string;
  storedFileUrl: string;
  requisitionNo: string;
  requisitionDate: string;
  employeeName: string;
  employeeId: string;
  matchedEmployeeId: string;
  projectName: string;
  matchedProjectId: string;
  matchedLocationId?: string;
  supervisor: string;
  approvedBy: string;
  receivedDate: string;
  dispatchDate: string;
  signatureInfo: string;
  overallConfidence: 'High' | 'Medium' | 'Low';
  warnings: string[];
  items: ExtractedDispatchItem[];
}
