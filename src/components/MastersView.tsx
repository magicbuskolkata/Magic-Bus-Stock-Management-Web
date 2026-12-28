import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Download,
  Edit3,
  FileSpreadsheet,
  LayoutGrid,
  Layers,
  List,
  MapPin,
  Plus,
  Power,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type {
  EmployeeMaster,
  ItemMaster,
  LocationMaster,
  ProjectMaster,
  StockDatabase,
  UserRole,
  VariantMaster,
  VariantTrackingFlag,
} from '../types/inventory';
import { apiRequest } from '../utils/apiClient';
import { exportTableToExcel, parseProjectsFromExcel } from '../utils/excelAndPdf';
import {
  LOCATION_TYPE_OPTIONS,
  generateLocationCode,
  validateLocationCandidate,
} from '../utils/locationHelpers';
import {
  buildItemStockSummary,
  buildProjectItemStockLedger,
  generateVariantSku,
  validateVariantCandidate,
} from '../utils/stockEngine';
import {
  EMPLOYEE_MASTER_SHEET_NAME,
  countEmployeeOutwardReferences,
} from '../utils/employeeMaster';
import { isAdminRole, normalizeUserRole } from '../utils/userPermissions';
import { ItemVisualPreview, StockLevelTag } from './ItemVisualPreview';
import { QuickAddEmployeeModal, type EmployeeSyncMeta } from './QuickAddEmployeeModal';
import { SearchableSelect } from './SearchableSelect';

export type MasterTab = 'items' | 'variants' | 'projects' | 'categories' | 'locations' | 'employees' | 'units';

interface MastersViewProps {
  db: StockDatabase;
  userRole: UserRole;
  onRefresh: () => Promise<void>;
  onNotify: (type: 'success' | 'error', msg: string) => void;
  controlledTab?: MasterTab;
  onTabChange?: (tab: MasterTab) => void;
  initialVariantItemId?: string;
  onVariantItemFilterChange?: (itemId: string) => void;
}

export function MastersView({
  db,
  userRole,
  onRefresh,
  onNotify,
  controlledTab,
  onTabChange,
  initialVariantItemId = '',
  onVariantItemFilterChange,
}: MastersViewProps) {
  const [internalTab, setInternalTab] = useState<MasterTab>('items');
  const tab = controlledTab ?? internalTab;
  const setTab = (next: MasterTab) => {
    setInternalTab(next);
    onTabChange?.(next);
  };
  const [search, setSearch] = useState('');
  const [itemViewMode, setItemViewMode] = useState<'grid' | 'table'>('grid');
  const [groupByCategory, setGroupByCategory] = useState(false);
  const [itemCategoryFilter, setItemCategoryFilter] = useState('');
  const [itemSortBy, setItemSortBy] = useState<'name' | 'qty-desc' | 'val-desc'>('name');
  const [detailItem, setDetailItem] = useState<ItemMaster | null>(null);
  const [saving, setSaving] = useState(false);

  const canonicalRole = normalizeUserRole(userRole);
  const canEdit = canonicalRole === 'Admin' || canonicalRole === 'Store Manager';
  const isAdmin = isAdminRole(userRole);

  // Item Modal state
  const [showItemModal, setShowItemModal] = useState(false);
  const [editingItem, setEditingItem] = useState<ItemMaster | null>(null);
  const [itemForm, setItemForm] = useState({
    itemCode: '',
    itemName: '',
    categoryId: db.categories[0]?.categoryId || '',
    unit: db.units[0]?.unitCode || 'Nos',
    minStockLevel: '10',
    reorderLevel: '15',
    defaultRate: '0',
    variantTracking: 'No' as VariantTrackingFlag,
    remarks: '',
  });

  // Variant Master state & Modal
  const [variantFilterItemId, setVariantFilterItemId] = useState(initialVariantItemId);
  useEffect(() => {
    setVariantFilterItemId(initialVariantItemId);
  }, [initialVariantItemId]);
  const [showVariantModal, setShowVariantModal] = useState(false);
  const [editingVariant, setEditingVariant] = useState<VariantMaster | null>(null);
  const [variantError, setVariantError] = useState<string | null>(null);
  const [skuManuallyEdited, setSkuManuallyEdited] = useState(false);
  const [variantForm, setVariantForm] = useState({
    itemId: '',
    variantSku: '',
    brand: '',
    size: '',
    color: '',
    sleeveType: '',
    modelSpec: '',
    activeStatus: 'Active' as 'Active' | 'Inactive',
    remarks: '',
  });

  // Project Modal state
  const [showProjModal, setShowProjModal] = useState(false);
  const [editingProject, setEditingProject] = useState<ProjectMaster | null>(null);
  const [projForm, setProjForm] = useState({
    projectId: '',
    projectName: '',
    funderCode: '',
    funderName: '',
    sof: '',
    location: '',
    projectedStartDate: '',
    projectedEndDate: '',
    department: '',
    center: '',
    outreachTarget: '0',
    totalApprovedBudget: '0',
    currency: 'INR',
    remarks: '',
  });

  // Category, Unit, Employee inline forms
  const [catName, setCatName] = useState('');
  const [catDesc, setCatDesc] = useState('');
  const [unitCode, setUnitCode] = useState('');
  const [unitName, setUnitName] = useState('');
  const [empForm, setEmpForm] = useState({
    employeeId: '',
    employeeName: '',
    designation: '',
    department: '',
    location: '',
    contact: '',
    remarks: '',
  });
  const [editingEmployee, setEditingEmployee] = useState<EmployeeMaster | null>(null);
  const [showEmpModal, setShowEmpModal] = useState(false);
  const [deletingEmployee, setDeletingEmployee] = useState<EmployeeMaster | null>(null);
  const [deletingEmpBusy, setDeletingEmpBusy] = useState(false);

  // Location Master state & modal (Admin-only writes)
  const [locationStatusFilter, setLocationStatusFilter] = useState<'all' | 'Active' | 'Inactive'>('all');
  const [showLocationModal, setShowLocationModal] = useState(false);
  const [editingLocation, setEditingLocation] = useState<LocationMaster | null>(null);
  const [locationError, setLocationError] = useState<string | null>(null);
  const [locCodeManuallyEdited, setLocCodeManuallyEdited] = useState(false);
  const [locationForm, setLocationForm] = useState({
    locationName: '',
    locationCode: '',
    locationType: 'Warehouse / Store',
    address: '',
    city: '',
    state: '',
    activeStatus: 'Active' as 'Active' | 'Inactive',
    remarks: '',
  });

  const itemStockMap = useMemo(() => {
    const summaryRows = buildItemStockSummary(db);
    return new Map(summaryRows.map((row) => [row.itemId, row]));
  }, [db]);

  const filteredItems = useMemo(() => {
    const q = search.trim().toLowerCase();
    const list = db.items.filter((i) => {
      if (itemCategoryFilter && i.categoryId !== itemCategoryFilter && i.categoryName !== itemCategoryFilter) {
        return false;
      }
      if (!q) return true;
      return `${i.itemId} ${i.itemCode} ${i.itemName} ${i.categoryName}`.toLowerCase().includes(q);
    });
    return [...list].sort((a, b) => {
      if (itemSortBy === 'qty-desc') {
        const qa = itemStockMap.get(a.itemId)?.closingStock ?? 0;
        const qb = itemStockMap.get(b.itemId)?.closingStock ?? 0;
        return qb - qa || a.itemName.localeCompare(b.itemName);
      }
      if (itemSortBy === 'val-desc') {
        const va = (itemStockMap.get(a.itemId)?.closingStock ?? 0) * (a.defaultRate || 0);
        const vb = (itemStockMap.get(b.itemId)?.closingStock ?? 0) * (b.defaultRate || 0);
        return vb - va || a.itemName.localeCompare(b.itemName);
      }
      return a.itemName.localeCompare(b.itemName);
    });
  }, [db.items, search, itemCategoryFilter, itemSortBy, itemStockMap]);

  const catalogMetrics = useMemo(() => {
    const categorySet = new Set(filteredItems.map((i) => i.categoryName).filter(Boolean));
    let totalQty = 0;
    let totalValue = 0;
    for (const item of filteredItems) {
      const qty = itemStockMap.get(item.itemId)?.closingStock ?? 0;
      totalQty += qty;
      totalValue += qty * (Number(item.defaultRate) || 0);
    }
    return {
      categoryCount: categorySet.size,
      itemCount: filteredItems.length,
      totalQty,
      totalValue,
    };
  }, [filteredItems, itemStockMap]);

  const groupedItemSections = useMemo(() => {
    if (!groupByCategory) {
      return [{ categoryName: 'All Items', items: filteredItems }];
    }
    const groups = new Map<string, ItemMaster[]>();
    for (const item of filteredItems) {
      const cat = item.categoryName || 'Uncategorized';
      const arr = groups.get(cat) || [];
      arr.push(item);
      groups.set(cat, arr);
    }
    return Array.from(groups.entries()).map(([categoryName, items]) => ({
      categoryName,
      items,
    }));
  }, [filteredItems, groupByCategory]);

  const detailItemLedger = useMemo(() => {
    if (!detailItem) return [];
    return buildProjectItemStockLedger(db, { itemId: detailItem.itemId });
  }, [db, detailItem]);

  const filteredProjects = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return db.projects;
    return db.projects.filter((p) =>
      `${p.projectId} ${p.projectName} ${p.funderName} ${p.location} ${p.department}`
        .toLowerCase()
        .includes(q),
    );
  }, [db.projects, search]);

  const variants = useMemo(() => db.variants || [], [db.variants]);

  const variantCountByItem = useMemo(() => {
    const map = new Map<string, number>();
    for (const v of variants) {
      map.set(v.itemId, (map.get(v.itemId) || 0) + 1);
    }
    return map;
  }, [variants]);

  const filteredVariants = useMemo(() => {
    const q = search.trim().toLowerCase();
    return variants.filter((v) => {
      if (variantFilterItemId && v.itemId !== variantFilterItemId) return false;
      if (!q) return true;
      return `${v.variantId} ${v.itemCode} ${v.itemName} ${v.variantSku} ${v.brand} ${v.size} ${v.color} ${v.sleeveType} ${v.modelSpec}`
        .toLowerCase()
        .includes(q);
    });
  }, [variants, variantFilterItemId, search]);

  const filteredEmployees = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return db.employees;
    return db.employees.filter((e) =>
      `${e.employeeId} ${e.employeeName} ${e.department} ${e.location}`.toLowerCase().includes(q),
    );
  }, [db.employees, search]);

  const locations = useMemo(() => db.locations || [], [db.locations]);

  const filteredLocations = useMemo(() => {
    const q = search.trim().toLowerCase();
    return locations
      .filter((loc) => {
        if (locationStatusFilter !== 'all' && loc.activeStatus !== locationStatusFilter) {
          return false;
        }
        if (!q) return true;
        return `${loc.locationId} ${loc.locationCode} ${loc.locationName} ${loc.locationType} ${loc.city} ${loc.state} ${loc.address} ${loc.remarks}`
          .toLowerCase()
          .includes(q);
      })
      .sort((a, b) => a.locationName.localeCompare(b.locationName, undefined, { sensitivity: 'base' }));
  }, [locations, locationStatusFilter, search]);

  const getUnitOptionValue = (u: { unitCode: string; unitName: string }) =>
    /^U\d+$/i.test(u.unitCode.trim()) && u.unitName.trim() ? u.unitName.trim() : u.unitCode.trim();

  const resolveItemUnitValue = (rawUnit: string) => {
    const trimmed = String(rawUnit || '').trim();
    if (!trimmed) {
      return db.units[0] ? getUnitOptionValue(db.units[0]) : 'Nos';
    }
    const matched = db.units.find(
      (u) =>
        u.unitCode.trim().toLowerCase() === trimmed.toLowerCase() ||
        u.unitName.trim().toLowerCase() === trimmed.toLowerCase(),
    );
    return matched ? getUnitOptionValue(matched) : trimmed;
  };

  const openNewItemModal = () => {
    setEditingItem(null);
    setItemForm({
      itemCode: '',
      itemName: '',
      categoryId: db.categories[0]?.categoryId || '',
      unit: db.units[0] ? getUnitOptionValue(db.units[0]) : 'Nos',
      minStockLevel: '10',
      reorderLevel: '15',
      defaultRate: '0',
      variantTracking: 'No',
      remarks: '',
    });
    setShowItemModal(true);
  };

  const openEditItemModal = (item: ItemMaster) => {
    setEditingItem(item);
    setItemForm({
      itemCode: item.itemCode,
      itemName: item.itemName,
      categoryId: item.categoryId,
      unit: resolveItemUnitValue(item.unit),
      minStockLevel: String(item.minStockLevel),
      reorderLevel: String(item.reorderLevel),
      defaultRate: String(item.defaultRate),
      variantTracking: item.variantTracking === 'Yes' ? 'Yes' : 'No',
      remarks: item.remarks,
    });
    setShowItemModal(true);
  };

  const handleSaveItem = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...itemForm,
        minStockLevel: Number(itemForm.minStockLevel) || 0,
        reorderLevel: Number(itemForm.reorderLevel) || 0,
        defaultRate: Number(itemForm.defaultRate) || 0,
      };
      if (editingItem) {
        await apiRequest(`/api/masters/items/${editingItem.itemId}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onNotify('success', `Item ${itemForm.itemCode} updated.`);
      } else {
        await apiRequest('/api/masters/items', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onNotify('success', `Item ${itemForm.itemCode} added to Item Master.`);
      }
      setShowItemModal(false);
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const toggleItemStatus = async (item: ItemMaster) => {
    try {
      const nextStatus = item.activeStatus === 'Active' ? 'Inactive' : 'Active';
      await apiRequest(`/api/masters/items/${item.itemId}`, {
        method: 'PUT',
        body: JSON.stringify({ activeStatus: nextStatus }),
      });
      onNotify('success', `${item.itemName} marked ${nextStatus}.`);
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const computeSuggestedSku = (form: typeof variantForm, excludeVariantId?: string) => {
    const item = db.items.find((i) => i.itemId === form.itemId);
    if (!item) return '';
    const existingSkus = variants
      .filter((v) => v.variantId !== excludeVariantId)
      .map((v) => v.variantSku);
    return generateVariantSku(
      {
        itemCode: item.itemCode,
        brand: form.brand,
        size: form.size,
        color: form.color,
        sleeveType: form.sleeveType,
        modelSpec: form.modelSpec,
      },
      existingSkus,
    );
  };

  const updateVariantField = (patch: Partial<typeof variantForm>) => {
    setVariantError(null);
    setVariantForm((prev) => {
      const next = { ...prev, ...patch };
      if (!skuManuallyEdited && !editingVariant && next.itemId) {
        const hasAttr = [next.brand, next.size, next.color, next.sleeveType, next.modelSpec].some(
          (val) => val.trim().length > 0,
        );
        if (hasAttr) {
          next.variantSku = computeSuggestedSku(next);
        }
      }
      return next;
    });
  };

  const openNewVariantModal = (preselectItemId?: string) => {
    const defaultItemId =
      preselectItemId ||
      variantFilterItemId ||
      db.items.find((i) => i.activeStatus === 'Active' && i.variantTracking === 'Yes')?.itemId ||
      db.items.find((i) => i.activeStatus === 'Active')?.itemId ||
      '';
    setEditingVariant(null);
    setVariantError(null);
    setSkuManuallyEdited(false);
    setVariantForm({
      itemId: defaultItemId,
      variantSku: '',
      brand: '',
      size: '',
      color: '',
      sleeveType: '',
      modelSpec: '',
      activeStatus: 'Active',
      remarks: '',
    });
    setShowVariantModal(true);
  };

  const openEditVariantModal = (variant: VariantMaster) => {
    setEditingVariant(variant);
    setVariantError(null);
    setSkuManuallyEdited(true);
    setVariantForm({
      itemId: variant.itemId,
      variantSku: variant.variantSku,
      brand: variant.brand,
      size: variant.size,
      color: variant.color,
      sleeveType: variant.sleeveType,
      modelSpec: variant.modelSpec,
      activeStatus: variant.activeStatus,
      remarks: variant.remarks,
    });
    setShowVariantModal(true);
  };

  const handleSaveVariant = async (e: React.FormEvent) => {
    e.preventDefault();
    setVariantError(null);
    const check = validateVariantCandidate({
      candidate: {
        itemId: variantForm.itemId,
        variantSku: variantForm.variantSku,
        brand: variantForm.brand,
        size: variantForm.size,
        color: variantForm.color,
        sleeveType: variantForm.sleeveType,
        modelSpec: variantForm.modelSpec,
        activeStatus: variantForm.activeStatus,
      },
      existingVariants: variants,
      excludeVariantId: editingVariant?.variantId,
    });
    if (!check.valid) {
      setVariantError(check.reason || 'Invalid variant data.');
      onNotify('error', check.reason || 'Invalid variant data.');
      return;
    }

    setSaving(true);
    try {
      if (editingVariant) {
        await apiRequest(`/api/masters/variants/${encodeURIComponent(editingVariant.variantId)}`, {
          method: 'PUT',
          body: JSON.stringify(variantForm),
        });
        onNotify('success', `Variant ${variantForm.variantSku} updated.`);
      } else {
        await apiRequest('/api/masters/variants', {
          method: 'POST',
          body: JSON.stringify(variantForm),
        });
        onNotify('success', `Variant ${variantForm.variantSku} added to Variant Master.`);
      }
      setShowVariantModal(false);
      await onRefresh();
    } catch (err) {
      const msg = (err as Error).message;
      setVariantError(msg);
      onNotify('error', msg);
    } finally {
      setSaving(false);
    }
  };

  const toggleVariantStatus = async (variant: VariantMaster) => {
    try {
      const nextStatus = variant.activeStatus === 'Active' ? 'Inactive' : 'Active';
      await apiRequest(`/api/masters/variants/${encodeURIComponent(variant.variantId)}`, {
        method: 'PUT',
        body: JSON.stringify({ activeStatus: nextStatus }),
      });
      onNotify('success', `Variant ${variant.variantSku} marked ${nextStatus}.`);
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const openNewProjectModal = () => {
    setEditingProject(null);
    setProjForm({
      projectId: '',
      projectName: '',
      funderCode: '',
      funderName: '',
      sof: '',
      location: '',
      projectedStartDate: '',
      projectedEndDate: '',
      department: '',
      center: '',
      outreachTarget: '0',
      totalApprovedBudget: '0',
      currency: 'INR',
      remarks: '',
    });
    setShowProjModal(true);
  };

  const openEditProjectModal = (p: ProjectMaster) => {
    setEditingProject(p);
    setProjForm({
      projectId: p.projectId,
      projectName: p.projectName,
      funderCode: p.funderCode,
      funderName: p.funderName,
      sof: p.sof,
      location: p.location,
      projectedStartDate: p.projectedStartDate,
      projectedEndDate: p.projectedEndDate,
      department: p.department,
      center: p.center,
      outreachTarget: String(p.outreachTarget),
      totalApprovedBudget: String(p.totalApprovedBudget),
      currency: p.currency || 'INR',
      remarks: p.remarks || '',
    });
    setShowProjModal(true);
  };

  const handleSaveProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const payload = {
        ...projForm,
        outreachTarget: Number(projForm.outreachTarget) || 0,
        totalApprovedBudget: Number(projForm.totalApprovedBudget) || 0,
      };
      if (editingProject) {
        await apiRequest(`/api/masters/projects/${encodeURIComponent(editingProject.projectId)}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onNotify('success', `Project ${editingProject.projectId} updated.`);
      } else {
        await apiRequest('/api/masters/projects', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onNotify('success', `Project ${projForm.projectId} created.`);
      }
      setShowProjModal(false);
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const toggleProjectStatus = async (p: ProjectMaster) => {
    try {
      const nextStatus = p.activeStatus === 'Active' ? 'Inactive' : 'Active';
      await apiRequest(`/api/masters/projects/${encodeURIComponent(p.projectId)}`, {
        method: 'PUT',
        body: JSON.stringify({ activeStatus: nextStatus }),
      });
      onNotify('success', `Project ${p.projectId} marked ${nextStatus}.`);
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleProjectExcelImport = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setSaving(true);
    try {
      const rows = await parseProjectsFromExcel(file);
      if (rows.length === 0) {
        throw new Error('No valid project rows found. Ensure columns Project ID and Project Name exist.');
      }
      const res = await apiRequest<{ added: number; updated: number }>(
        '/api/masters/projects/import',
        {
          method: 'POST',
          body: JSON.stringify({ rows }),
        },
      );
      onNotify('success', `Imported Project Master: ${res.added} added, ${res.updated} updated.`);
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSaving(false);
      e.target.value = '';
    }
  };

  const handleAddCategory = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!catName.trim()) return;
    try {
      await apiRequest('/api/masters/categories', {
        method: 'POST',
        body: JSON.stringify({ categoryName: catName, description: catDesc }),
      });
      setCatName('');
      setCatDesc('');
      onNotify('success', 'Category added.');
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleAddUnit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!unitCode.trim() || !unitName.trim()) return;
    try {
      await apiRequest('/api/masters/units', {
        method: 'POST',
        body: JSON.stringify({ unitCode, unitName }),
      });
      setUnitCode('');
      setUnitName('');
      onNotify('success', 'Unit added.');
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleAddEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const saved = await apiRequest<EmployeeMaster & EmployeeSyncMeta>('/api/masters/employees', {
        method: 'POST',
        body: JSON.stringify(empForm),
      });
      setEmpForm({
        employeeId: '',
        employeeName: '',
        designation: '',
        department: '',
        location: '',
        contact: '',
        remarks: '',
      });
      if (saved.sheetSynced) {
        onNotify(
          'success',
          `Added ${saved.employeeName} to database & ${EMPLOYEE_MASTER_SHEET_NAME} sheet.`,
        );
      } else if (saved.syncError) {
        onNotify(
          'success',
          `Added ${saved.employeeName} to database. Sheet sync pending: ${saved.syncError}`,
        );
      } else {
        onNotify('success', `Employee ${saved.employeeName} added.`);
      }
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    }
  };

  const handleConfirmDeleteEmployee = async () => {
    if (!deletingEmployee) return;
    setDeletingEmpBusy(true);
    try {
      const res = await apiRequest<{
        ok: boolean;
        deletedEmployeeId: string;
        deletedEmployeeName: string;
        linkedOutwardCount?: number;
        sheetSynced?: boolean;
        syncError?: string;
      }>(`/api/masters/employees/${encodeURIComponent(deletingEmployee.employeeId)}`, {
        method: 'DELETE',
      });
      setDeletingEmployee(null);
      const preserved =
        res.linkedOutwardCount && res.linkedOutwardCount > 0
          ? ` (${res.linkedOutwardCount} linked outward record(s) preserved)`
          : '';
      if (res.sheetSynced) {
        onNotify(
          'success',
          `Deleted ${res.deletedEmployeeName} from database & ${EMPLOYEE_MASTER_SHEET_NAME} sheet${preserved}.`,
        );
      } else if (res.syncError) {
        onNotify(
          'success',
          `Deleted ${res.deletedEmployeeName} from database${preserved}. Sheet sync pending: ${res.syncError}`,
        );
      } else {
        onNotify('success', `Deleted ${res.deletedEmployeeName}${preserved}.`);
      }
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setDeletingEmpBusy(false);
    }
  };

  const openNewLocationModal = () => {
    setEditingLocation(null);
    setLocationError(null);
    setLocCodeManuallyEdited(false);
    setLocationForm({
      locationName: '',
      locationCode: '',
      locationType: 'Warehouse / Store',
      address: '',
      city: '',
      state: '',
      activeStatus: 'Active',
      remarks: '',
    });
    setShowLocationModal(true);
  };

  const openEditLocationModal = (loc: LocationMaster) => {
    setEditingLocation(loc);
    setLocationError(null);
    setLocCodeManuallyEdited(true);
    setLocationForm({
      locationName: loc.locationName || '',
      locationCode: loc.locationCode || '',
      locationType: loc.locationType || 'Other',
      address: loc.address || '',
      city: loc.city || '',
      state: loc.state || '',
      activeStatus: loc.activeStatus === 'Inactive' ? 'Inactive' : 'Active',
      remarks: loc.remarks || '',
    });
    setShowLocationModal(true);
  };

  const handleSaveLocation = async (e: React.FormEvent) => {
    e.preventDefault();
    setLocationError(null);
    const check = validateLocationCandidate({
      candidate: locationForm,
      existingLocations: locations,
      excludeLocationId: editingLocation?.locationId,
    });
    if (!check.valid) {
      setLocationError(check.reason || 'Please check the location details.');
      return;
    }
    setSaving(true);
    try {
      const payload = {
        locationName: locationForm.locationName.trim().replace(/\s+/g, ' '),
        locationCode: locationForm.locationCode.trim(),
        locationType: locationForm.locationType,
        address: locationForm.address.trim(),
        city: locationForm.city.trim(),
        state: locationForm.state.trim(),
        activeStatus: locationForm.activeStatus,
        remarks: locationForm.remarks.trim(),
      };
      if (editingLocation) {
        await apiRequest(`/api/masters/locations/${encodeURIComponent(editingLocation.locationId)}`, {
          method: 'PUT',
          body: JSON.stringify(payload),
        });
        onNotify('success', `Updated location "${payload.locationName}".`);
      } else {
        await apiRequest('/api/masters/locations', {
          method: 'POST',
          body: JSON.stringify(payload),
        });
        onNotify('success', `Added location "${payload.locationName}".`);
      }
      setShowLocationModal(false);
      setEditingLocation(null);
      await onRefresh();
    } catch (err) {
      const msg = (err as Error).message;
      setLocationError(msg);
      onNotify('error', msg);
    } finally {
      setSaving(false);
    }
  };

  const handleToggleLocationStatus = async (loc: LocationMaster) => {
    const nextStatus = loc.activeStatus === 'Active' ? 'Inactive' : 'Active';
    setSaving(true);
    try {
      await apiRequest(`/api/masters/locations/${encodeURIComponent(loc.locationId)}`, {
        method: 'PUT',
        body: JSON.stringify({ activeStatus: nextStatus }),
      });
      onNotify('success', `Marked "${loc.locationName}" as ${nextStatus}.`);
      await onRefresh();
    } catch (err) {
      onNotify('error', (err as Error).message);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      {/* Top Masters Header */}
      {tab === 'items' ? (
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-[#0B2E59]">
              All Inventory Items
            </h1>
            <p className="mt-0.5 text-xs text-slate-500">
              Manage all inventory items, stock balances, and unit rates across projects in real-time.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() =>
                exportTableToExcel(
                  'MagicBus_Item_Master',
                  'Item Master',
                  ['Item ID', 'Item Code', 'Item Name', 'Category', 'Unit', 'Min Level', 'Reorder Level', 'Default Rate', 'Variant Tracking', 'Status'],
                  filteredItems.map((i) => [
                    i.itemId,
                    i.itemCode,
                    i.itemName,
                    i.categoryName,
                    i.unit,
                    i.minStockLevel,
                    i.reorderLevel,
                    i.defaultRate,
                    i.variantTracking === 'Yes' ? 'Yes' : 'No',
                    i.activeStatus,
                  ]),
                )
              }
              className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
            >
              <Download className="h-3.5 w-3.5 text-[#0B2E59]" />
              Export Excel
            </button>
            {canEdit && (
              <>
                <button
                  type="button"
                  onClick={() => setTab('categories')}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Add Category
                </button>
                <button
                  type="button"
                  onClick={openNewItemModal}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0B2E59] px-4 text-xs font-semibold text-white hover:bg-[#12417A] whitespace-nowrap shrink-0"
                >
                  <Plus className="h-4 w-4" />
                  Add Item
                </button>
              </>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-4 rounded-2xl border border-slate-200 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h1 className="text-xl font-bold text-[#0B2E59]">Master Data Management</h1>
            <p className="text-xs text-slate-500">
              Maintain Item Master, Variant Master, Project Master, Categories, Location Master, Employees, and Units
            </p>
          </div>
          <div className="flex flex-wrap gap-1 rounded-xl bg-slate-100 p-1">
            {(
              [
                ['items', 'Item Master'],
                ['variants', 'Variant Master'],
                ['projects', 'Project Master'],
                ['categories', 'Categories'],
                ['locations', 'Locations'],
                ['employees', 'Employees'],
                ['units', 'Units'],
              ] as Array<[MasterTab, string]>
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => {
                  setTab(id);
                  setSearch('');
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                  tab === id
                    ? 'bg-white text-[#0B2E59] font-semibold shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Item Master */}
      {tab === 'items' && (
        <div className="space-y-4">
          {/* Search, Category Filter, Group Toggle & View Switcher */}
          <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/90 bg-white/90 p-3.5 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-1 flex-wrap items-center gap-2.5">
              <div className="relative w-full sm:w-72">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search item code, name, category..."
                  aria-label="Search Item Master"
                  className="h-9 w-full rounded-xl border border-slate-200 bg-white pl-9 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-[#2563EB] focus:outline-none"
                />
              </div>
              <SearchableSelect
                ariaLabel="Filter items by category"
                size="compact"
                className="w-44"
                placeholder="All Categories"
                searchPlaceholder="Search category..."
                value={itemCategoryFilter}
                onChange={setItemCategoryFilter}
                options={[
                  { value: '', label: 'All Categories' },
                  ...db.categories.map((c) => ({
                    value: c.categoryId,
                    label: c.categoryName,
                    keywords: c.categoryId,
                  })),
                ]}
              />
              <button
                type="button"
                onClick={() => setTab('units')}
                className="h-9 rounded-xl border border-slate-200 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                Units Master
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-3 shrink-0">
              <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700">
                <span>Group Items</span>
                <button
                  type="button"
                  role="switch"
                  aria-checked={groupByCategory}
                  aria-label="Group Items"
                  onClick={() => setGroupByCategory((v) => !v)}
                  className={`relative inline-flex h-5 w-9 shrink-0 items-center rounded-full transition-colors ${
                    groupByCategory ? 'bg-[#0B2E59]' : 'bg-slate-200'
                  }`}
                >
                  <span
                    className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white transition-transform ${
                      groupByCategory ? 'translate-x-4.5' : 'translate-x-1'
                    }`}
                  />
                </button>
              </label>

              <SearchableSelect
                ariaLabel="Sort items"
                size="compact"
                clearable={false}
                className="w-44"
                searchPlaceholder="Search sort option..."
                value={itemSortBy}
                onChange={(val) => setItemSortBy(val as 'name' | 'qty-desc' | 'val-desc')}
                options={[
                  { value: 'name', label: 'Sort: Name (A–Z)' },
                  { value: 'qty-desc', label: 'Sort: Highest Stock' },
                  { value: 'val-desc', label: 'Sort: Highest Value' },
                ]}
              />

              <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5">
                <button
                  type="button"
                  onClick={() => setItemViewMode('grid')}
                  aria-label="Card grid view"
                  className={`inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-xs font-medium transition-colors ${
                    itemViewMode === 'grid'
                      ? 'bg-white text-[#1E3A8A] shadow-xs'
                      : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <LayoutGrid className="h-3.5 w-3.5" />
                  <span>Grid</span>
                </button>
                <button
                  type="button"
                  onClick={() => setItemViewMode('table')}
                  aria-label="Table list view"
                  className={`inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-xs font-medium transition-colors ${
                    itemViewMode === 'table'
                      ? 'bg-white text-[#1E3A8A] shadow-xs'
                      : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <List className="h-3.5 w-3.5" />
                  <span>Table</span>
                </button>
              </div>
            </div>
          </div>

          {/* Summary Strip matching reference metrics row */}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-1.5 px-1 text-xs text-slate-500">
            <span>
              Categories:{' '}
              <strong className="font-mono font-bold tabular-nums text-slate-900">
                {catalogMetrics.categoryCount}
              </strong>
            </span>
            <span>
              Items:{' '}
              <strong className="font-mono font-bold tabular-nums text-slate-900">
                {catalogMetrics.itemCount}
              </strong>
            </span>
            <span>
              Total Quantity:{' '}
              <strong className="font-mono font-bold tabular-nums text-slate-900">
                {catalogMetrics.totalQty.toLocaleString('en-IN')}
              </strong>
            </span>
            <span>
              Total Value:{' '}
              <strong className="font-mono font-bold tabular-nums text-slate-900">
                ₹{catalogMetrics.totalValue.toLocaleString('en-IN')}
              </strong>
            </span>
          </div>

          {filteredItems.length === 0 ? (
            <section className="rounded-2xl border border-slate-200 bg-white p-10 text-center">
              <p className="text-sm font-semibold text-slate-900">No matching inventory items found</p>
              <p className="mt-1 text-xs text-slate-500">
                Clear filters or add a new item to Item Master to start tracking stock balances.
              </p>
              {canEdit && (
                <button
                  type="button"
                  onClick={openNewItemModal}
                  className="mt-4 inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0B2E59] px-4 text-xs font-semibold text-white hover:bg-[#12417A]"
                >
                  <Plus className="h-4 w-4" />
                  Add First Item
                </button>
              )}
            </section>
          ) : itemViewMode === 'grid' ? (
            <div className="space-y-6">
              {groupedItemSections.map((group) => (
                <div key={group.categoryName} className="space-y-3">
                  {groupByCategory && (
                    <div className="flex items-center justify-between border-b border-slate-200 pb-1.5">
                      <h2 className="text-sm font-bold text-[#0B2E59]">{group.categoryName}</h2>
                      <span className="font-mono text-xs text-slate-500">
                        {group.items.length} item(s)
                      </span>
                    </div>
                  )}
                  <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
                    {group.items.map((item) => {
                      const summary = itemStockMap.get(item.itemId);
                      const qty = summary?.closingStock ?? 0;
                      const totalVal = qty * (Number(item.defaultRate) || 0);
                      const status = summary?.status || 'Out of Stock';
                      const vCount = variantCountByItem.get(item.itemId) || 0;
                      return (
                        <article
                          key={item.itemId}
                          className="flex flex-col justify-between rounded-2xl border border-slate-200/90 bg-white p-3.5 transition-all hover:border-[#93C5FD] hover:shadow-md"
                        >
                          <div>
                            <div className="relative flex aspect-[4/3] items-center justify-center rounded-xl bg-[#F3F5F8] p-3">
                              <div className="absolute left-2.5 top-2.5">
                                <StockLevelTag status={status} />
                              </div>
                              {item.activeStatus === 'Inactive' && (
                                <span className="absolute right-2.5 top-2.5 rounded bg-slate-200 px-1.5 py-0.5 text-[10px] font-semibold text-slate-700">
                                  Inactive
                                </span>
                              )}
                              <ItemVisualPreview
                                itemName={item.itemName}
                                categoryName={item.categoryName}
                                itemCode={item.itemCode}
                                className="h-28 w-32"
                              />
                            </div>

                            <div className="mt-3 flex items-center justify-between gap-2">
                              <span className="font-mono text-[11px] font-medium text-slate-500">
                                {item.itemCode}
                              </span>
                              <span className="truncate text-[10px] font-medium text-slate-400">
                                {item.variantTracking === 'Yes' || vCount > 0
                                  ? `${vCount} variant${vCount === 1 ? '' : 's'}`
                                  : item.categoryName}
                              </span>
                            </div>

                            <h3
                              className="mt-0.5 truncate text-sm font-bold text-[#0B2E59]"
                              title={item.itemName}
                            >
                              {item.itemName}
                            </h3>

                            <div className="mt-2.5 grid grid-cols-2 gap-2 rounded-xl border border-slate-100 bg-slate-50/80 px-2.5 py-2">
                              <div>
                                <p className="text-[10px] text-slate-500">Quantity</p>
                                <p className="font-mono text-xs font-bold tabular-nums text-slate-900">
                                  {qty.toLocaleString('en-IN')} {item.unit}
                                </p>
                              </div>
                              <div className="text-right">
                                <p className="text-[10px] text-slate-500">
                                  {totalVal > 0 ? 'Total Value' : 'Unit Rate'}
                                </p>
                                <p className="font-mono text-xs font-bold tabular-nums text-slate-900">
                                  ₹{(totalVal > 0 ? totalVal : item.defaultRate).toLocaleString('en-IN')}
                                </p>
                              </div>
                            </div>
                          </div>

                          <div className="mt-3 flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setDetailItem(item)}
                              aria-label={`View Details for ${item.itemName}`}
                              className="h-8 flex-1 rounded-xl bg-[#EFF3F8] text-xs font-semibold text-[#1E293B] transition-colors hover:bg-[#E2E8F0]"
                            >
                              View Details
                            </button>
                            {canEdit && (
                              <button
                                type="button"
                                onClick={() => openEditItemModal(item)}
                                aria-label={`Edit ${item.itemName}`}
                                title={`Edit ${item.itemName}`}
                                className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-500 hover:border-[#2563EB] hover:text-[#1E3A8A]"
                              >
                                <Edit3 className="h-3.5 w-3.5" />
                              </button>
                            )}
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <section className="rounded-2xl border border-slate-200 bg-white p-5">
              <div className="overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-slate-200 text-slate-500">
                      <th className="py-2.5 pr-3 font-medium">Item ID</th>
                      <th className="py-2.5 pr-3 font-medium">Item Code</th>
                      <th className="py-2.5 pr-3 font-medium">Item Name</th>
                      <th className="py-2.5 pr-3 font-medium">Category</th>
                      <th className="py-2.5 pr-3 font-medium">Unit</th>
                      <th className="py-2.5 pr-3 text-right font-medium">Available</th>
                      <th className="py-2.5 pr-3 text-right font-medium">Min</th>
                      <th className="py-2.5 pr-3 text-right font-medium">Reorder</th>
                      <th className="py-2.5 pr-3 text-right font-medium">Default Rate</th>
                      <th className="py-2.5 pr-3 font-medium">Variants</th>
                      <th className="py-2.5 pr-3 font-medium">Status</th>
                      {canEdit && <th className="py-2.5 text-right font-medium">Actions</th>}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredItems.map((item) => {
                      const vCount = variantCountByItem.get(item.itemId) || 0;
                      const vtFlag = item.variantTracking === 'Yes';
                      const stockQty = itemStockMap.get(item.itemId)?.closingStock ?? 0;
                      return (
                        <tr key={item.itemId} className="hover:bg-slate-50">
                          <td className="py-2.5 pr-3 font-mono text-slate-500">{item.itemId}</td>
                          <td className="py-2.5 pr-3 font-mono font-medium text-slate-800">
                            {item.itemCode}
                          </td>
                          <td className="py-2.5 pr-3 font-medium text-slate-900">
                            <button
                              type="button"
                              onClick={() => setDetailItem(item)}
                              className="text-left font-semibold text-slate-900 hover:text-[#1E3A8A] hover:underline"
                            >
                              {item.itemName}
                            </button>
                          </td>
                          <td className="py-2.5 pr-3 text-slate-600">{item.categoryName}</td>
                          <td className="py-2.5 pr-3 text-slate-600">{item.unit}</td>
                          <td className="py-2.5 pr-3 text-right font-mono font-semibold tabular-nums text-slate-900">
                            {stockQty.toLocaleString('en-IN')}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                            {item.minStockLevel}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                            {item.reorderLevel}
                          </td>
                          <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                            ₹{item.defaultRate.toLocaleString('en-IN')}
                          </td>
                          <td className="py-2.5 pr-3">
                            <button
                              type="button"
                              onClick={() => {
                                setVariantFilterItemId(item.itemId);
                                onVariantItemFilterChange?.(item.itemId);
                                setSearch('');
                                setTab('variants');
                              }}
                              title={`View variants for ${item.itemName}`}
                              className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                                vtFlag
                                  ? 'bg-blue-50 text-[#1E3A8A] hover:bg-blue-100'
                                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                              }`}
                            >
                              <Layers className="h-3 w-3" />
                              <span>{vtFlag ? `Yes (${vCount})` : vCount > 0 ? `No (${vCount})` : 'No'}</span>
                            </button>
                          </td>
                          <td className="py-2.5 pr-3">
                            <span
                              className={`font-medium ${
                                item.activeStatus === 'Active' ? 'text-emerald-700' : 'text-slate-400'
                              }`}
                            >
                              {item.activeStatus}
                            </span>
                          </td>
                          {canEdit && (
                            <td className="py-2.5 text-right">
                              <div className="inline-flex items-center gap-2">
                                <button
                                  type="button"
                                  onClick={() => openEditItemModal(item)}
                                  aria-label={`Edit ${item.itemName}`}
                                  className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                                >
                                  <Edit3 className="h-3.5 w-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => toggleItemStatus(item)}
                                  aria-label={`Toggle status for ${item.itemName}`}
                                  className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                                >
                                  <Power className="h-3.5 w-3.5" />
                                </button>
                              </div>
                            </td>
                          )}
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </section>
          )}
        </div>
      )}

      {/* Variant Master */}
      {tab === 'variants' && (
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
              <div className="relative w-full sm:w-64">
                <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search SKU, brand, size, color..."
                  aria-label="Search Variant Master"
                  className="h-9 w-full rounded-lg border border-slate-300 pl-9 pr-3 text-xs focus:border-[#2563EB] focus:outline-none"
                />
              </div>
              <SearchableSelect
                ariaLabel="Filter variants by item"
                size="compact"
                className="sm:w-64"
                placeholder={`All Items (${variants.length} variants)`}
                searchPlaceholder="Search item code or name..."
                value={variantFilterItemId}
                onChange={(val) => {
                  setVariantFilterItemId(val);
                  onVariantItemFilterChange?.(val);
                }}
                options={[
                  { value: '', label: `All Items (${variants.length} variants)` },
                  ...db.items.map((it) => ({
                    value: it.itemId,
                    label: `${it.itemCode} — ${it.itemName} (${variantCountByItem.get(it.itemId) || 0})`,
                    sublabel: it.categoryName || undefined,
                    keywords: `${it.itemCode} ${it.itemName} ${it.itemId}`,
                  })),
                ]}
              />
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  exportTableToExcel(
                    'MagicBus_Variant_Master',
                    'Variant Master',
                    [
                      'Variant ID',
                      'Item ID',
                      'Item Code',
                      'Item Name',
                      'Variant SKU',
                      'Brand',
                      'Size',
                      'Color',
                      'Sleeve Type',
                      'Model / Specification',
                      'Active Status',
                      'Remarks',
                      'Created By',
                      'Created Date',
                    ],
                    filteredVariants.map((v) => [
                      v.variantId,
                      v.itemId,
                      v.itemCode,
                      v.itemName,
                      v.variantSku,
                      v.brand,
                      v.size,
                      v.color,
                      v.sleeveType,
                      v.modelSpec,
                      v.activeStatus,
                      v.remarks,
                      v.createdBy,
                      v.createdDate,
                    ]),
                  )
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5 text-emerald-700" />
                Export Excel
              </button>
              {canEdit && (
                <button
                  type="button"
                  onClick={() => openNewVariantModal()}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0B2E59] px-3.5 text-xs font-medium text-white hover:bg-[#12417A] whitespace-nowrap shrink-0"
                >
                  <Plus className="h-4 w-4" />
                  Add Variant
                </button>
              )}
            </div>
          </div>

          <div className="mt-4 overflow-x-auto">
            {filteredVariants.length === 0 ? (
              <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50 p-6 text-center text-xs text-slate-500">
                No product variants found for the current filter. Enable Variant Tracking on items like T-Shirts, Lowers, Track Suits, Cones, Footballs, or Shoes and click &ldquo;Add Variant&rdquo;.
              </div>
            ) : (
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2.5 pr-3 font-medium">Variant ID</th>
                    <th className="py-2.5 pr-3 font-medium">Item</th>
                    <th className="py-2.5 pr-3 font-medium">Variant SKU</th>
                    <th className="py-2.5 pr-3 font-medium">Brand</th>
                    <th className="py-2.5 pr-3 font-medium">Size</th>
                    <th className="py-2.5 pr-3 font-medium">Color</th>
                    <th className="py-2.5 pr-3 font-medium">Sleeve Type</th>
                    <th className="py-2.5 pr-3 font-medium">Model / Spec</th>
                    <th className="py-2.5 pr-3 font-medium">Status</th>
                    {canEdit && <th className="py-2.5 text-right font-medium">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredVariants.map((v) => (
                    <tr key={v.variantId} className="hover:bg-slate-50">
                      <td className="py-2.5 pr-3 font-mono text-slate-500">{v.variantId}</td>
                      <td className="py-2.5 pr-3">
                        <span className="font-mono text-slate-500">{v.itemCode}</span> ·{' '}
                        <span className="font-medium text-slate-900">{v.itemName}</span>
                      </td>
                      <td className="py-2.5 pr-3 font-mono font-semibold text-[#1E3A8A]">
                        {v.variantSku}
                      </td>
                      <td className="py-2.5 pr-3 text-slate-700">{v.brand || '—'}</td>
                      <td className="py-2.5 pr-3 text-slate-700">{v.size || '—'}</td>
                      <td className="py-2.5 pr-3 text-slate-700">{v.color || '—'}</td>
                      <td className="py-2.5 pr-3 text-slate-700">{v.sleeveType || '—'}</td>
                      <td className="py-2.5 pr-3 text-slate-700">{v.modelSpec || '—'}</td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`font-medium ${
                            v.activeStatus === 'Active' ? 'text-emerald-700' : 'text-slate-400'
                          }`}
                        >
                          {v.activeStatus}
                        </span>
                      </td>
                      {canEdit && (
                        <td className="py-2.5 text-right">
                          <div className="inline-flex items-center gap-2">
                            <button
                              type="button"
                              onClick={() => openEditVariantModal(v)}
                              aria-label={`Edit variant ${v.variantSku}`}
                              className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                            >
                              <Edit3 className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => toggleVariantStatus(v)}
                              aria-label={`Toggle status for variant ${v.variantSku}`}
                              className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                            >
                              <Power className="h-3.5 w-3.5" />
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>
      )}

      {/* Project Master */}
      {tab === 'projects' && (
        <section className="rounded-xl border border-slate-200 bg-white p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:max-w-xs">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search Project ID, Name, Funder..."
                aria-label="Search Project Master"
                className="h-9 w-full rounded-lg border border-slate-300 pl-9 pr-3 text-xs focus:border-[#2563EB] focus:outline-none"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  exportTableToExcel(
                    'MagicBus_Project_Master',
                    'Project Master',
                    ['Project ID', 'Project Name', 'Funder Code', 'Funder Name', 'SOF', 'Location', 'Department', 'Center', 'Target', 'Approved Budget', 'Status'],
                    filteredProjects.map((p) => [
                      p.projectId,
                      p.projectName,
                      p.funderCode,
                      p.funderName,
                      p.sof,
                      p.location,
                      p.department,
                      p.center,
                      p.outreachTarget,
                      p.totalApprovedBudget,
                      p.activeStatus,
                    ]),
                  )
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap shrink-0"
              >
                <Download className="h-3.5 w-3.5 text-emerald-700" />
                Export Excel
              </button>
              {isAdmin && (
                <>
                  <label className="inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 text-xs font-medium text-slate-700 hover:bg-slate-50">
                    <FileSpreadsheet className="h-4 w-4 text-[#1E3A8A]" />
                    <span>Import Funder List (.xlsx)</span>
                    <input
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      onChange={handleProjectExcelImport}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={openNewProjectModal}
                    className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0B2E59] px-3.5 text-xs font-medium text-white hover:bg-[#12417A] whitespace-nowrap shrink-0"
                  >
                    <Plus className="h-4 w-4" />
                    Add Project
                  </button>
                </>
              )}
            </div>
          </div>

          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2.5 pr-3 font-medium">Project ID</th>
                  <th className="py-2.5 pr-3 font-medium">Project Name</th>
                  <th className="py-2.5 pr-3 font-medium">Funder</th>
                  <th className="py-2.5 pr-3 font-medium">SOF</th>
                  <th className="py-2.5 pr-3 font-medium">Location / Center</th>
                  <th className="py-2.5 pr-3 font-medium">Department</th>
                  <th className="py-2.5 pr-3 text-right font-medium">Target</th>
                  <th className="py-2.5 pr-3 text-right font-medium">Approved Budget</th>
                  <th className="py-2.5 pr-3 font-medium">Status</th>
                  {isAdmin && <th className="py-2.5 text-right font-medium">Toggle</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filteredProjects.map((p) => (
                  <tr key={p.projectId} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 font-mono font-medium text-slate-800">
                      {p.projectId}
                    </td>
                    <td className="py-2.5 pr-3 font-medium text-slate-900">{p.projectName}</td>
                    <td className="py-2.5 pr-3 text-slate-600">
                      {p.funderCode ? `${p.funderCode} · ` : ''}
                      {p.funderName}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-slate-600">{p.sof}</td>
                    <td className="py-2.5 pr-3 text-slate-600">
                      {p.location}
                      {p.center ? ` · ${p.center}` : ''}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-600">{p.department}</td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      {p.outreachTarget.toLocaleString('en-IN')}
                    </td>
                    <td className="py-2.5 pr-3 text-right font-mono tabular-nums">
                      ₹{p.totalApprovedBudget.toLocaleString('en-IN')}
                    </td>
                    <td className="py-2.5 pr-3">
                      <span
                        className={`font-medium ${
                          p.activeStatus === 'Active' ? 'text-emerald-700' : 'text-slate-400'
                        }`}
                      >
                        {p.activeStatus}
                      </span>
                    </td>
                    {isAdmin && (
                      <td className="py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEditProjectModal(p)}
                            aria-label={`Edit project ${p.projectName}`}
                            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                          >
                            <Edit3 className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => toggleProjectStatus(p)}
                            aria-label={`Toggle status for ${p.projectName}`}
                            className="rounded p-1 text-slate-500 hover:bg-slate-100 hover:text-slate-900"
                          >
                            <Power className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Categories */}
      {tab === 'categories' && (
        <div className="grid gap-6 lg:grid-cols-3">
          {canEdit && (
            <form
              onSubmit={handleAddCategory}
              className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
            >
              <h2 className="text-sm font-semibold text-[#0B2E59]">New Category</h2>
              <div>
                <label htmlFor="cat-name" className="mb-1 block text-xs font-medium text-slate-700">
                  Category Name
                </label>
                <input
                  id="cat-name"
                  required
                  value={catName}
                  onChange={(e) => setCatName(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="cat-desc" className="mb-1 block text-xs font-medium text-slate-700">
                  Description
                </label>
                <input
                  id="cat-desc"
                  value={catDesc}
                  onChange={(e) => setCatDesc(e.target.value)}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <button
                type="submit"
                className="h-9 w-full rounded-lg bg-[#0B2E59] text-xs font-medium text-white hover:bg-[#12417A]"
              >
                Save Category
              </button>
            </form>
          )}
          <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-2">
            <h2 className="text-sm font-semibold text-[#0B2E59]">Category Master</h2>
            <table className="mt-3 w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-medium">Category ID</th>
                  <th className="py-2 pr-3 font-medium">Category Name</th>
                  <th className="py-2 pr-3 font-medium">Description</th>
                  <th className="py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {db.categories.map((c) => (
                  <tr key={c.categoryId}>
                    <td className="py-2.5 pr-3 font-mono text-slate-600">{c.categoryId}</td>
                    <td className="py-2.5 pr-3 font-medium text-slate-900">{c.categoryName}</td>
                    <td className="py-2.5 pr-3 text-slate-600">{c.description}</td>
                    <td className="py-2.5 text-emerald-700">{c.activeStatus}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {/* Location Master */}
      {tab === 'locations' && (
        <section className="space-y-4 rounded-2xl border border-slate-200 bg-white p-5">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex items-start gap-2.5">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-blue-50 text-[#1E3A8A]">
                <MapPin className="h-4.5 w-4.5" />
              </div>
              <div>
                <h2 className="text-base font-bold text-[#0B2E59]">Location Master</h2>
                <p className="text-xs text-slate-500">
                  Manage active warehouses, offices, and field centres for location-wise stock tracking.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={() =>
                  exportTableToExcel(
                    'MagicBus_Location_Master',
                    'Location Master',
                    ['Location ID', 'Location Code', 'Location Name', 'Location Type', 'Address', 'City', 'State', 'Active Status', 'Remarks'],
                    filteredLocations.map((l): Array<string | number> => [
                      l.locationId || '',
                      l.locationCode || '',
                      l.locationName || '',
                      l.locationType || '',
                      l.address || '',
                      l.city || '',
                      l.state || '',
                      l.activeStatus || 'Active',
                      l.remarks || '',
                    ]),
                  )
                }
                className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5 text-[#0B2E59]" />
                Export Excel
              </button>
              {isAdmin && (
                <button
                  type="button"
                  onClick={openNewLocationModal}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0B2E59] px-4 text-xs font-semibold text-white hover:bg-[#12417A] whitespace-nowrap"
                >
                  <Plus className="h-4 w-4" />
                  Add Location
                </button>
              )}
            </div>
          </div>

          {!isAdmin && (
            <div className="rounded-xl border border-blue-200 bg-blue-50/70 px-3.5 py-2.5 text-xs text-[#0B2E59]">
              Read-only view. Only Administrators can add, rename, edit, or deactivate locations.
            </div>
          )}

          <div className="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
            <div className="relative w-full sm:w-80">
              <Search className="pointer-events-none absolute left-3 top-2.5 h-4 w-4 text-slate-400" />
              <input
                type="search"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search by name, code, city, or state..."
                aria-label="Search locations"
                className="h-9 w-full rounded-xl border border-slate-300 bg-white pl-9 pr-3 text-xs text-slate-900 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
              />
            </div>
            <div className="flex items-center gap-2">
              <label htmlFor="loc-status-filter" className="text-xs font-medium text-slate-600">
                Status
              </label>
              <SearchableSelect
                id="loc-status-filter"
                ariaLabel="Status"
                size="compact"
                menuAlign="right"
                className="w-36"
                emptyValue="all"
                placeholder={`All (${locations.length})`}
                searchPlaceholder="Search status..."
                value={locationStatusFilter}
                onChange={(val) =>
                  setLocationStatusFilter((val || 'all') as 'all' | 'Active' | 'Inactive')
                }
                options={[
                  { value: 'all', label: `All (${locations.length})` },
                  {
                    value: 'Active',
                    label: `Active (${locations.filter((l) => l.activeStatus === 'Active').length})`,
                  },
                  {
                    value: 'Inactive',
                    label: `Inactive (${locations.filter((l) => l.activeStatus === 'Inactive').length})`,
                  },
                ]}
              />
            </div>
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-200">
            <table className="min-w-full divide-y divide-slate-200 text-left text-xs">
              <thead className="bg-slate-50 text-[11px] font-semibold uppercase tracking-wide text-slate-600">
                <tr>
                  <th className="px-3 py-2.5">Location ID</th>
                  <th className="px-3 py-2.5">Code</th>
                  <th className="px-3 py-2.5">Location Name</th>
                  <th className="px-3 py-2.5">Type</th>
                  <th className="px-3 py-2.5">City / State</th>
                  <th className="px-3 py-2.5">Address</th>
                  <th className="px-3 py-2.5">Status</th>
                  <th className="px-3 py-2.5">Remarks</th>
                  {isAdmin && <th className="px-3 py-2.5 text-right">Actions</th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 bg-white">
                {filteredLocations.length === 0 ? (
                  <tr>
                    <td colSpan={isAdmin ? 9 : 8} className="px-4 py-10 text-center text-xs text-slate-500">
                      {locations.length === 0
                        ? 'No locations added yet. Administrators can create locations using "Add Location".'
                        : 'No locations match the current search or status filter.'}
                    </td>
                  </tr>
                ) : (
                  filteredLocations.map((loc) => (
                    <tr key={loc.locationId} className="hover:bg-slate-50/70">
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono text-slate-600">{loc.locationId}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 font-mono font-semibold text-[#1E3A8A]">
                        {loc.locationCode || '—'}
                      </td>
                      <td className="px-3 py-2.5 font-semibold text-slate-900">{loc.locationName}</td>
                      <td className="whitespace-nowrap px-3 py-2.5 text-slate-600">{loc.locationType || 'Other'}</td>
                      <td className="px-3 py-2.5 text-slate-600">
                        {[loc.city, loc.state].filter(Boolean).join(', ') || '—'}
                      </td>
                      <td className="max-w-xs truncate px-3 py-2.5 text-slate-600" title={loc.address || ''}>
                        {loc.address || '—'}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2.5">
                        <span
                          className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-semibold ${
                            loc.activeStatus === 'Active'
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-slate-100 text-slate-600'
                          }`}
                        >
                          {loc.activeStatus}
                        </span>
                      </td>
                      <td className="max-w-xs truncate px-3 py-2.5 text-slate-500" title={loc.remarks || ''}>
                        {loc.remarks || '—'}
                      </td>
                      {isAdmin && (
                        <td className="whitespace-nowrap px-3 py-2.5 text-right">
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => openEditLocationModal(loc)}
                              className="inline-flex h-7 items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-50"
                            >
                              <Edit3 className="h-3 w-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => handleToggleLocationStatus(loc)}
                              className={`inline-flex h-7 items-center gap-1 rounded-lg border px-2.5 text-[11px] font-medium disabled:opacity-50 ${
                                loc.activeStatus === 'Active'
                                  ? 'border-amber-200 bg-amber-50/70 text-amber-800 hover:bg-amber-100'
                                  : 'border-emerald-200 bg-emerald-50/70 text-emerald-800 hover:bg-emerald-100'
                              }`}
                            >
                              <Power className="h-3 w-3" />
                              {loc.activeStatus === 'Active' ? 'Deactivate' : 'Activate'}
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* Employees */}
      {tab === 'employees' && (
        <div className="grid gap-6 lg:grid-cols-3">
          {canEdit && (
            <form
              onSubmit={handleAddEmployee}
              className="rounded-xl border border-slate-200 bg-white p-5 space-y-3"
            >
              <h2 className="text-sm font-semibold text-[#0B2E59]">Add Employee</h2>
              <div>
                <label htmlFor="emp-id" className="mb-1 block text-xs font-medium text-slate-700">
                  Employee ID
                </label>
                <input
                  id="emp-id"
                  required
                  value={empForm.employeeId}
                  onChange={(e) => setEmpForm({ ...empForm, employeeId: e.target.value })}
                  placeholder="MB-EMP-105"
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="emp-name" className="mb-1 block text-xs font-medium text-slate-700">
                  Employee Name
                </label>
                <input
                  id="emp-name"
                  required
                  value={empForm.employeeName}
                  onChange={(e) => setEmpForm({ ...empForm, employeeName: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="emp-desig" className="mb-1 block text-xs font-medium text-slate-700">
                    Designation
                  </label>
                  <input
                    id="emp-desig"
                    value={empForm.designation}
                    onChange={(e) => setEmpForm({ ...empForm, designation: e.target.value })}
                    className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="emp-dept" className="mb-1 block text-xs font-medium text-slate-700">
                    Department
                  </label>
                  <input
                    id="emp-dept"
                    value={empForm.department}
                    onChange={(e) => setEmpForm({ ...empForm, department: e.target.value })}
                    className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label htmlFor="emp-loc" className="mb-1 block text-xs font-medium text-slate-700">
                    Location
                  </label>
                  <input
                    id="emp-loc"
                    value={empForm.location}
                    onChange={(e) => setEmpForm({ ...empForm, location: e.target.value })}
                    className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                  />
                </div>
                <div>
                  <label htmlFor="emp-contact" className="mb-1 block text-xs font-medium text-slate-700">
                    Mobile / Email
                  </label>
                  <input
                    id="emp-contact"
                    value={empForm.contact}
                    onChange={(e) => setEmpForm({ ...empForm, contact: e.target.value })}
                    className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                  />
                </div>
              </div>
              <div>
                <label htmlFor="emp-remarks" className="mb-1 block text-xs font-medium text-slate-700">
                  Remarks
                </label>
                <input
                  id="emp-remarks"
                  value={empForm.remarks}
                  onChange={(e) => setEmpForm({ ...empForm, remarks: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <button
                type="submit"
                className="h-9 w-full rounded-lg bg-[#0B2E59] text-xs font-medium text-white hover:bg-[#12417A]"
              >
                Save Employee
              </button>
            </form>
          )}
          <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="text-sm font-semibold text-[#0B2E59]">Employee Master</h2>
                <p className="text-[11px] text-slate-500">
                  Linked Sheet: <span className="font-medium text-slate-700">{EMPLOYEE_MASTER_SHEET_NAME}</span>
                </p>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder="Search employees..."
                  aria-label="Search Employees"
                  className="h-8 w-52 rounded-lg border border-slate-300 px-3 text-xs"
                />
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      setEditingEmployee(null);
                      setShowEmpModal(true);
                    }}
                    className="inline-flex h-8 items-center gap-1 rounded-lg bg-[#0B2E59] px-3 text-xs font-medium text-white hover:bg-[#12417A]"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    Add
                  </button>
                )}
              </div>
            </div>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-slate-500">
                    <th className="py-2 pr-3 font-medium">Employee ID</th>
                    <th className="py-2 pr-3 font-medium">Name</th>
                    <th className="py-2 pr-3 font-medium">Designation</th>
                    <th className="py-2 pr-3 font-medium">Department</th>
                    <th className="py-2 pr-3 font-medium">Location</th>
                    <th className="py-2 pr-3 font-medium">Contact</th>
                    <th className="py-2 pr-3 font-medium">Status</th>
                    {canEdit && <th className="py-2 text-right font-medium">Actions</th>}
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredEmployees.map((emp) => (
                    <tr key={emp.employeeId} className="hover:bg-slate-50/70">
                      <td className="py-2.5 pr-3 font-mono text-slate-700">{emp.employeeId}</td>
                      <td className="py-2.5 pr-3 font-medium text-slate-900">{emp.employeeName}</td>
                      <td className="py-2.5 pr-3 text-slate-600">{emp.designation}</td>
                      <td className="py-2.5 pr-3 text-slate-600">{emp.department}</td>
                      <td className="py-2.5 pr-3 text-slate-600">{emp.location}</td>
                      <td className="py-2.5 pr-3 text-slate-600">{emp.contact}</td>
                      <td className="py-2.5 pr-3">
                        <span
                          className={`inline-block rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                            emp.activeStatus === 'Inactive'
                              ? 'bg-slate-200 text-slate-700'
                              : 'bg-emerald-50 text-emerald-700'
                          }`}
                        >
                          {emp.activeStatus === 'Inactive' ? 'Inactive' : 'Active'}
                        </span>
                      </td>
                      {canEdit && (
                        <td className="py-2.5 text-right">
                          <div className="inline-flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => {
                                setEditingEmployee(emp);
                                setShowEmpModal(true);
                              }}
                              title={`Edit ${emp.employeeName}`}
                              aria-label={`Edit ${emp.employeeName}`}
                              className="inline-flex items-center gap-1 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] font-medium text-[#0B2E59] hover:border-[#0B2E59]/40 hover:bg-[#F0F6FC]"
                            >
                              <Edit3 className="h-3 w-3" />
                              Edit
                            </button>
                            <button
                              type="button"
                              onClick={() => setDeletingEmployee(emp)}
                              title={`Delete ${emp.employeeName}`}
                              aria-label={`Delete ${emp.employeeName}`}
                              className="inline-flex items-center gap-1 rounded-md border border-red-200 bg-white px-2 py-1 text-[11px] font-medium text-red-700 hover:bg-red-50"
                            >
                              <Trash2 className="h-3 w-3" />
                              Delete
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                  {filteredEmployees.length === 0 && (
                    <tr>
                      <td
                        colSpan={canEdit ? 8 : 7}
                        className="py-6 text-center text-xs text-slate-500"
                      >
                        No matching employees found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      {/* Units */}
      {tab === 'units' && (
        <div className="grid gap-6 lg:grid-cols-3">
          {canEdit && (
            <form
              onSubmit={handleAddUnit}
              className="rounded-xl border border-slate-200 bg-white p-5 space-y-4"
            >
              <h2 className="text-sm font-semibold text-[#0B2E59]">New Unit of Measure</h2>
              <div>
                <label htmlFor="unit-code" className="mb-1 block text-xs font-medium text-slate-700">
                  Unit Code
                </label>
                <input
                  id="unit-code"
                  required
                  value={unitCode}
                  onChange={(e) => setUnitCode(e.target.value)}
                  placeholder="e.g. Carton"
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="unit-name" className="mb-1 block text-xs font-medium text-slate-700">
                  Unit Name
                </label>
                <input
                  id="unit-name"
                  required
                  value={unitName}
                  onChange={(e) => setUnitName(e.target.value)}
                  placeholder="e.g. Standard Carton"
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <button
                type="submit"
                className="h-9 w-full rounded-lg bg-[#0B2E59] text-xs font-medium text-white hover:bg-[#12417A]"
              >
                Save Unit
              </button>
            </form>
          )}
          <section className="rounded-xl border border-slate-200 bg-white p-5 lg:col-span-2">
            <h2 className="text-sm font-semibold text-[#0B2E59]">Unit Master</h2>
            <table className="mt-3 w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-medium">Unit Code</th>
                  <th className="py-2 pr-3 font-medium">Unit Name</th>
                  <th className="py-2 pr-3 font-medium">Description</th>
                  <th className="py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {db.units.map((u) => (
                  <tr key={u.unitCode}>
                    <td className="py-2.5 pr-3 font-mono font-medium text-slate-800">
                      {u.unitCode}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-900">{u.unitName}</td>
                    <td className="py-2.5 pr-3 text-slate-600">{u.description}</td>
                    <td className="py-2.5 text-emerald-700">{u.activeStatus}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
        </div>
      )}

      {/* Item Modal */}
      {showItemModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={editingItem ? 'Edit Item' : 'Add New Item'}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <form
            onSubmit={handleSaveItem}
            className="w-full max-w-lg rounded-xl border border-slate-200 bg-white p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#0B2E59]">
                {editingItem ? `Edit Item (${editingItem.itemId})` : 'Add New Item'}
              </h2>
              <button
                type="button"
                onClick={() => setShowItemModal(false)}
                className="text-xs text-slate-500 hover:text-slate-900"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="m-item-code" className="mb-1 block text-xs font-medium text-slate-700">
                  Item Code *
                </label>
                <input
                  id="m-item-code"
                  required
                  value={itemForm.itemCode}
                  onChange={(e) => setItemForm({ ...itemForm, itemCode: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="m-item-unit" className="mb-1 block text-xs font-medium text-slate-700">
                  Unit *
                </label>
                <select
                  id="m-item-unit"
                  value={itemForm.unit}
                  onChange={(e) => setItemForm({ ...itemForm, unit: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                >
                  {!db.units.some((u) => getUnitOptionValue(u) === itemForm.unit) &&
                    itemForm.unit && (
                      <option value={itemForm.unit}>{itemForm.unit}</option>
                    )}
                  {db.units.map((u) => {
                    const optionVal = getUnitOptionValue(u);
                    const detail =
                      u.description && u.description !== u.unitName
                        ? u.description
                        : u.unitName !== optionVal
                          ? u.unitName
                          : u.unitCode;
                    return (
                      <option key={u.unitCode} value={optionVal}>
                        {detail ? `${optionVal} — ${detail}` : optionVal}
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>
            <div>
              <label htmlFor="m-item-name" className="mb-1 block text-xs font-medium text-slate-700">
                Item Name *
              </label>
              <input
                id="m-item-name"
                required
                value={itemForm.itemName}
                onChange={(e) => setItemForm({ ...itemForm, itemName: e.target.value })}
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="m-item-cat" className="mb-1 block text-xs font-medium text-slate-700">
                  Category *
                </label>
                <select
                  id="m-item-cat"
                  value={itemForm.categoryId}
                  onChange={(e) => setItemForm({ ...itemForm, categoryId: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                >
                  {db.categories.map((c) => (
                    <option key={c.categoryId} value={c.categoryId}>
                      {c.categoryName}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="m-item-variant-tracking"
                  className="mb-1 block text-xs font-medium text-slate-700"
                >
                  Variant Tracking (Yes/No)
                </label>
                <select
                  id="m-item-variant-tracking"
                  value={itemForm.variantTracking}
                  onChange={(e) =>
                    setItemForm({
                      ...itemForm,
                      variantTracking: e.target.value as VariantTrackingFlag,
                    })
                  }
                  className="h-9 w-full rounded-lg border border-slate-300 px-2.5 text-xs"
                >
                  <option value="No">No — Track by Item only</option>
                  <option value="Yes">Yes — Track by Size / Color / Brand / Variant</option>
                </select>
              </div>
            </div>
            <div className="grid grid-cols-3 gap-3">
              <div>
                <label htmlFor="m-min" className="mb-1 block text-xs font-medium text-slate-700">
                  Min Stock Level
                </label>
                <input
                  id="m-min"
                  type="number"
                  min={0}
                  value={itemForm.minStockLevel}
                  onChange={(e) => setItemForm({ ...itemForm, minStockLevel: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="m-reorder" className="mb-1 block text-xs font-medium text-slate-700">
                  Reorder Level
                </label>
                <input
                  id="m-reorder"
                  type="number"
                  min={0}
                  value={itemForm.reorderLevel}
                  onChange={(e) => setItemForm({ ...itemForm, reorderLevel: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="m-rate" className="mb-1 block text-xs font-medium text-slate-700">
                  Default Rate (₹)
                </label>
                <input
                  id="m-rate"
                  type="number"
                  min={0}
                  step="0.01"
                  value={itemForm.defaultRate}
                  onChange={(e) => setItemForm({ ...itemForm, defaultRate: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
            </div>
            <div>
              <label htmlFor="m-remarks" className="mb-1 block text-xs font-medium text-slate-700">
                Remarks
              </label>
              <input
                id="m-remarks"
                value={itemForm.remarks}
                onChange={(e) => setItemForm({ ...itemForm, remarks: e.target.value })}
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowItemModal(false)}
                className="h-9 rounded-lg border border-slate-300 px-4 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0B2E59] px-4 text-xs font-medium text-white hover:bg-[#12417A]"
              >
                <CheckCircle2 className="h-4 w-4" />
                {saving ? 'Saving...' : 'Save Item'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Variant Modal */}
      {showVariantModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={editingVariant ? 'Edit Variant' : 'Add New Variant'}
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <form
            onSubmit={handleSaveVariant}
            className="w-full max-w-xl rounded-xl border border-slate-200 bg-white p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#0B2E59]">
                {editingVariant
                  ? `Edit Variant (${editingVariant.variantId})`
                  : 'Add Product Variant'}
              </h2>
              <button
                type="button"
                onClick={() => setShowVariantModal(false)}
                className="text-xs text-slate-500 hover:text-slate-900"
              >
                Close
              </button>
            </div>

            {variantError && (
              <div
                role="alert"
                className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
              >
                {variantError}
              </div>
            )}

            <div>
              <label htmlFor="v-item-id" className="mb-1 block text-xs font-medium text-slate-700">
                Item (Item Master) *
              </label>
              <select
                id="v-item-id"
                required
                disabled={Boolean(editingVariant)}
                value={variantForm.itemId}
                onChange={(e) => updateVariantField({ itemId: e.target.value })}
                className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs disabled:bg-slate-100"
              >
                <option value="">-- Select Item --</option>
                {db.items.map((it) => (
                  <option key={it.itemId} value={it.itemId}>
                    {it.itemCode} — {it.itemName}
                    {it.variantTracking === 'Yes' ? ' [Variant Tracking: Yes]' : ''}
                  </option>
                ))}
              </select>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="v-brand" className="mb-1 block text-xs font-medium text-slate-700">
                  Brand
                </label>
                <input
                  id="v-brand"
                  value={variantForm.brand}
                  onChange={(e) => updateVariantField({ brand: e.target.value })}
                  placeholder="e.g. Nike, Nivia, Magic Bus"
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="v-size" className="mb-1 block text-xs font-medium text-slate-700">
                  Size
                </label>
                <input
                  id="v-size"
                  list="v-size-suggestions"
                  value={variantForm.size}
                  onChange={(e) => updateVariantField({ size: e.target.value })}
                  placeholder="e.g. S, M, L, XL, Size 5, 9"
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
                <datalist id="v-size-suggestions">
                  {['XS', 'S', 'M', 'L', 'XL', 'XXL', 'Free Size', 'Size 4', 'Size 5', '9 inch', '12 inch', 'UK 7', 'UK 8', 'UK 9'].map(
                    (s) => (
                      <option key={s} value={s} />
                    ),
                  )}
                </datalist>
              </div>
              <div>
                <label htmlFor="v-color" className="mb-1 block text-xs font-medium text-slate-700">
                  Color
                </label>
                <input
                  id="v-color"
                  value={variantForm.color}
                  onChange={(e) => updateVariantField({ color: e.target.value })}
                  placeholder="e.g. Red, Navy Blue, Black"
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="v-sleeve" className="mb-1 block text-xs font-medium text-slate-700">
                  Sleeve Type
                </label>
                <input
                  id="v-sleeve"
                  list="v-sleeve-suggestions"
                  value={variantForm.sleeveType}
                  onChange={(e) => updateVariantField({ sleeveType: e.target.value })}
                  placeholder="Half Sleeve / Full Sleeve / N/A"
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
                <datalist id="v-sleeve-suggestions">
                  <option value="Half Sleeve" />
                  <option value="Full Sleeve" />
                  <option value="Sleeveless" />
                </datalist>
              </div>
            </div>

            <div>
              <label htmlFor="v-model" className="mb-1 block text-xs font-medium text-slate-700">
                Model / Specification
              </label>
              <input
                id="v-model"
                value={variantForm.modelSpec}
                onChange={(e) => updateVariantField({ modelSpec: e.target.value })}
                placeholder="e.g. Dri-Fit Round Neck, FIFA Match Grade, High-Grip Turf"
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>

            <div className="grid grid-cols-3 gap-3 items-end">
              <div className="col-span-2">
                <label htmlFor="v-sku" className="mb-1 block text-xs font-medium text-slate-700">
                  Variant SKU *
                </label>
                <div className="flex gap-2">
                  <input
                    id="v-sku"
                    required
                    value={variantForm.variantSku}
                    onChange={(e) => {
                      setSkuManuallyEdited(true);
                      setVariantError(null);
                      setVariantForm((prev) => ({ ...prev, variantSku: e.target.value }));
                    }}
                    placeholder="e.g. TSH-NIKE-L-RED-HS"
                    className="h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs"
                  />
                  <button
                    type="button"
                    onClick={() => {
                      const nextSku = computeSuggestedSku(variantForm, editingVariant?.variantId);
                      setSkuManuallyEdited(false);
                      setVariantError(null);
                      setVariantForm((prev) => ({ ...prev, variantSku: nextSku }));
                    }}
                    className="inline-flex h-9 items-center gap-1 rounded-lg border border-slate-300 bg-slate-50 px-2.5 text-[11px] font-medium text-slate-700 hover:bg-slate-100 whitespace-nowrap shrink-0"
                  >
                    <Sparkles className="h-3.5 w-3.5 text-[#1E3A8A]" />
                    Auto-Generate SKU
                  </button>
                </div>
              </div>
              <div>
                <label htmlFor="v-status" className="mb-1 block text-xs font-medium text-slate-700">
                  Active Status
                </label>
                <select
                  id="v-status"
                  value={variantForm.activeStatus}
                  onChange={(e) =>
                    updateVariantField({
                      activeStatus: e.target.value as 'Active' | 'Inactive',
                    })
                  }
                  className="h-9 w-full rounded-lg border border-slate-300 bg-white px-2.5 text-xs"
                >
                  <option value="Active">Active</option>
                  <option value="Inactive">Inactive</option>
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="v-remarks" className="mb-1 block text-xs font-medium text-slate-700">
                Remarks
              </label>
              <input
                id="v-remarks"
                value={variantForm.remarks}
                onChange={(e) => setVariantForm({ ...variantForm, remarks: e.target.value })}
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
              />
            </div>

            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowVariantModal(false)}
                className="h-9 rounded-lg border border-slate-300 px-4 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#0B2E59] px-4 text-xs font-medium text-white hover:bg-[#12417A]"
              >
                <CheckCircle2 className="h-4 w-4" />
                {saving ? 'Saving...' : editingVariant ? 'Update Variant' : 'Save Variant'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Project Modal */}
      {showProjModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Add Project"
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
        >
          <form
            onSubmit={handleSaveProject}
            className="w-full max-w-xl rounded-xl border border-slate-200 bg-white p-6 space-y-4"
          >
            <div className="flex items-center justify-between">
              <h2 className="text-base font-semibold text-[#0B2E59]">
                {editingProject ? `Edit Project (${editingProject.projectId})` : 'Add New Project'}
              </h2>
              <button
                type="button"
                onClick={() => setShowProjModal(false)}
                className="text-xs text-slate-500 hover:text-slate-900"
              >
                Close
              </button>
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="p-id" className="mb-1 block text-xs font-medium text-slate-700">
                  Project ID *
                </label>
                <input
                  id="p-id"
                  required
                  disabled={Boolean(editingProject)}
                  value={projForm.projectId}
                  onChange={(e) => setProjForm({ ...projForm, projectId: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs disabled:bg-slate-100"
                />
              </div>
              <div>
                <label htmlFor="p-name" className="mb-1 block text-xs font-medium text-slate-700">
                  Project Name *
                </label>
                <input
                  id="p-name"
                  required
                  value={projForm.projectName}
                  onChange={(e) => setProjForm({ ...projForm, projectName: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="p-fcode" className="mb-1 block text-xs font-medium text-slate-700">
                  Funder Code
                </label>
                <input
                  id="p-fcode"
                  value={projForm.funderCode}
                  onChange={(e) => setProjForm({ ...projForm, funderCode: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="p-fname" className="mb-1 block text-xs font-medium text-slate-700">
                  Funder Name
                </label>
                <input
                  id="p-fname"
                  value={projForm.funderName}
                  onChange={(e) => setProjForm({ ...projForm, funderName: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="p-sof" className="mb-1 block text-xs font-medium text-slate-700">
                  SOF
                </label>
                <input
                  id="p-sof"
                  value={projForm.sof}
                  onChange={(e) => setProjForm({ ...projForm, sof: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="p-loc" className="mb-1 block text-xs font-medium text-slate-700">
                  Location
                </label>
                <input
                  id="p-loc"
                  value={projForm.location}
                  onChange={(e) => setProjForm({ ...projForm, location: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="p-dept" className="mb-1 block text-xs font-medium text-slate-700">
                  Department
                </label>
                <input
                  id="p-dept"
                  value={projForm.department}
                  onChange={(e) => setProjForm({ ...projForm, department: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="p-center" className="mb-1 block text-xs font-medium text-slate-700">
                  Center
                </label>
                <input
                  id="p-center"
                  value={projForm.center}
                  onChange={(e) => setProjForm({ ...projForm, center: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="p-target" className="mb-1 block text-xs font-medium text-slate-700">
                  Outreach / Target
                </label>
                <input
                  id="p-target"
                  type="number"
                  value={projForm.outreachTarget}
                  onChange={(e) => setProjForm({ ...projForm, outreachTarget: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="p-budget" className="mb-1 block text-xs font-medium text-slate-700">
                  Total Approved Budget
                </label>
                <input
                  id="p-budget"
                  type="number"
                  value={projForm.totalApprovedBudget}
                  onChange={(e) => setProjForm({ ...projForm, totalApprovedBudget: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="p-currency" className="mb-1 block text-xs font-medium text-slate-700">
                  Currency
                </label>
                <input
                  id="p-currency"
                  value={projForm.currency}
                  onChange={(e) => setProjForm({ ...projForm, currency: e.target.value })}
                  placeholder="INR"
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
              <div>
                <label htmlFor="p-remarks" className="mb-1 block text-xs font-medium text-slate-700">
                  Remarks
                </label>
                <input
                  id="p-remarks"
                  value={projForm.remarks}
                  onChange={(e) => setProjForm({ ...projForm, remarks: e.target.value })}
                  className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs"
                />
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2">
              <button
                type="button"
                onClick={() => setShowProjModal(false)}
                className="h-9 rounded-lg border border-slate-300 px-4 text-xs font-medium text-slate-700"
              >
                Cancel
              </button>
              <button
                type="submit"
                disabled={saving}
                className="h-9 rounded-lg bg-[#0B2E59] px-4 text-xs font-medium text-white hover:bg-[#12417A]"
              >
                {saving ? 'Saving...' : 'Save Project'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Item Details Modal ("View Details" action on Item cards & table) */}
      {detailItem && (() => {
        const summary = itemStockMap.get(detailItem.itemId);
        const qty = summary?.closingStock ?? 0;
        const totalValue = qty * (Number(detailItem.defaultRate) || 0);
        const itemVariants = variants.filter((v) => v.itemId === detailItem.itemId);
        return (
          <div
            role="dialog"
            aria-modal="true"
            aria-label={`Item Details: ${detailItem.itemName}`}
            className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          >
            <div className="max-h-[90vh] w-full max-w-2xl overflow-y-auto rounded-2xl border border-slate-200 bg-white p-6 space-y-5 shadow-xl">
              <div className="flex items-start justify-between gap-4">
                <div className="flex items-center gap-4 min-w-0">
                  <div className="flex h-20 w-24 shrink-0 items-center justify-center rounded-xl bg-[#F3F5F8] p-2">
                    <ItemVisualPreview
                      itemName={detailItem.itemName}
                      categoryName={detailItem.categoryName}
                      className="h-16 w-20"
                    />
                  </div>
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono text-xs font-semibold text-slate-500">
                        {detailItem.itemCode}
                      </span>
                      <StockLevelTag status={summary?.status || 'Out of Stock'} />
                    </div>
                    <h2 className="mt-1 text-lg font-bold text-[#0B2E59]">{detailItem.itemName}</h2>
                    <p className="text-xs text-slate-500">
                      {detailItem.categoryName} · Unit: {detailItem.unit} · Variant Tracking:{' '}
                      <strong className="text-slate-700">{detailItem.variantTracking === 'Yes' ? 'Yes' : 'No'}</strong>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setDetailItem(null)}
                  aria-label="Close item details"
                  className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-800"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>

              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <p className="text-[11px] text-slate-500">Available Stock</p>
                  <p className="mt-1 font-mono text-base font-bold tabular-nums text-slate-900">
                    {qty.toLocaleString('en-IN')} {detailItem.unit}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <p className="text-[11px] text-slate-500">Total Value</p>
                  <p className="mt-1 font-mono text-base font-bold tabular-nums text-slate-900">
                    ₹{totalValue.toLocaleString('en-IN')}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <p className="text-[11px] text-slate-500">Min / Reorder</p>
                  <p className="mt-1 font-mono text-base font-bold tabular-nums text-slate-900">
                    {detailItem.minStockLevel} / {detailItem.reorderLevel}
                  </p>
                </div>
                <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-3">
                  <p className="text-[11px] text-slate-500">Default Rate</p>
                  <p className="mt-1 font-mono text-base font-bold tabular-nums text-slate-900">
                    ₹{detailItem.defaultRate.toLocaleString('en-IN')}
                  </p>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold uppercase tracking-wider text-[#12417A]">
                    Project-wise Stock Breakdown ({detailItemLedger.length})
                  </h3>
                  <button
                    type="button"
                    onClick={() => {
                      const targetId = detailItem.itemId;
                      setDetailItem(null);
                      setVariantFilterItemId(targetId);
                      onVariantItemFilterChange?.(targetId);
                      setTab('variants');
                    }}
                    className="inline-flex items-center gap-1 text-xs font-semibold text-[#1E3A8A] hover:underline"
                  >
                    <Layers className="h-3.5 w-3.5" />
                    <span>Manage Variants ({itemVariants.length})</span>
                  </button>
                </div>
                <div className="mt-2 max-h-48 overflow-y-auto rounded-xl border border-slate-200">
                  {detailItemLedger.length === 0 ? (
                    <p className="p-4 text-center text-xs text-slate-500">
                      No project opening, inward, or outward transactions recorded for this item yet.
                    </p>
                  ) : (
                    <table className="w-full border-collapse text-left text-xs">
                      <thead className="bg-slate-50 text-slate-500">
                        <tr className="border-b border-slate-200">
                          <th className="px-3 py-2 font-medium">Project</th>
                          <th className="px-3 py-2 font-medium">Variant SKU</th>
                          <th className="px-3 py-2 text-right font-medium">Opening</th>
                          <th className="px-3 py-2 text-right font-medium">Inward</th>
                          <th className="px-3 py-2 text-right font-medium">Outward</th>
                          <th className="px-3 py-2 text-right font-medium">Balance</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {detailItemLedger.map((row) => (
                          <tr key={`${row.projectId}-${row.variantId || 'BASE'}`}>
                            <td className="px-3 py-2 font-medium text-slate-800">
                              {row.projectId && (
                                <span className="font-mono font-normal text-slate-500">
                                  {row.projectId}
                                </span>
                              )}
                              {row.projectId ? ' — ' : ''}
                              {row.projectName}
                            </td>
                            <td className="px-3 py-2 font-mono text-[11px] text-slate-600">
                              {row.variantSku || '—'}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums">{row.openingQty}</td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-emerald-700">
                              +{row.inwardQty}
                            </td>
                            <td className="px-3 py-2 text-right font-mono tabular-nums text-amber-700">
                              −{row.outwardQty}
                            </td>
                            <td className="px-3 py-2 text-right font-mono font-bold tabular-nums text-slate-900">
                              {row.closingStock} {row.unit}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setDetailItem(null)}
                  className="h-9 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Close
                </button>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => {
                      const target = detailItem;
                      setDetailItem(null);
                      openEditItemModal(target);
                    }}
                    className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0B2E59] px-4 text-xs font-semibold text-white hover:bg-[#12417A]"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Edit Item
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })()}
      {/* Location Master Modal */}
      {showLocationModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="location-modal-title"
        >
          <div className="w-full max-w-xl rounded-2xl border border-slate-200 bg-white p-5 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-200 pb-3">
              <div>
                <h2 id="location-modal-title" className="text-base font-bold text-[#0B2E59]">
                  {editingLocation ? `Edit Location (${editingLocation.locationId})` : 'Add New Location'}
                </h2>
                <p className="text-xs text-slate-500">
                  {editingLocation
                    ? 'Renaming updates the display name across linked transactions while keeping IDs intact.'
                    : 'Active locations become immediately selectable in stock transactions.'}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowLocationModal(false)}
                aria-label="Close location dialog"
                className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 hover:text-slate-800"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <form onSubmit={handleSaveLocation} className="mt-4 space-y-3.5">
              {locationError && (
                <div
                  role="alert"
                  className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800"
                >
                  <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-600" />
                  <span>{locationError}</span>
                </div>
              )}

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="sm:col-span-2">
                  <label htmlFor="loc-name" className="mb-1 block text-xs font-medium text-slate-700">
                    Location Name <span className="text-red-600">*</span>
                  </label>
                  <input
                    id="loc-name"
                    type="text"
                    required
                    maxLength={160}
                    value={locationForm.locationName}
                    onChange={(e) => {
                      const nextName = e.target.value;
                      setLocationForm((prev) => ({
                        ...prev,
                        locationName: nextName,
                        locationCode: locCodeManuallyEdited
                          ? prev.locationCode
                          : nextName.trim()
                            ? generateLocationCode(
                                nextName,
                                locations
                                  .filter((l) => l.locationId !== editingLocation?.locationId)
                                  .map((l) => l.locationCode),
                              )
                            : '',
                      }));
                    }}
                    placeholder="e.g. Mumbai Hub, Pune Store"
                    className="h-10 w-full rounded-xl border border-slate-300 px-3 text-sm text-slate-900 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                  />
                </div>

                <div>
                  <div className="mb-1 flex items-center justify-between">
                    <label htmlFor="loc-code" className="text-xs font-medium text-slate-700">
                      Location Code
                    </label>
                    <button
                      type="button"
                      onClick={() => {
                        setLocCodeManuallyEdited(false);
                        setLocationForm((prev) => ({
                          ...prev,
                          locationCode: generateLocationCode(
                            prev.locationName || 'LOC',
                            locations
                              .filter((l) => l.locationId !== editingLocation?.locationId)
                              .map((l) => l.locationCode),
                          ),
                        }));
                      }}
                      className="text-[11px] font-medium text-[#1E3A8A] hover:underline"
                    >
                      Auto-generate
                    </button>
                  </div>
                  <input
                    id="loc-code"
                    type="text"
                    maxLength={32}
                    value={locationForm.locationCode}
                    onChange={(e) => {
                      setLocCodeManuallyEdited(true);
                      setLocationForm((prev) => ({ ...prev, locationCode: e.target.value.toUpperCase() }));
                    }}
                    placeholder="Auto-generated if blank"
                    className="h-10 w-full rounded-xl border border-slate-300 px-3 font-mono text-xs text-slate-900 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                  />
                </div>

                <div>
                  <label htmlFor="loc-type" className="mb-1 block text-xs font-medium text-slate-700">
                    Location Type
                  </label>
                  <select
                    id="loc-type"
                    value={locationForm.locationType}
                    onChange={(e) => setLocationForm((prev) => ({ ...prev, locationType: e.target.value }))}
                    className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                  >
                    {LOCATION_TYPE_OPTIONS.map((opt) => (
                      <option key={opt} value={opt}>
                        {opt}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="loc-city" className="mb-1 block text-xs font-medium text-slate-700">
                    City
                  </label>
                  <input
                    id="loc-city"
                    type="text"
                    value={locationForm.city}
                    onChange={(e) => setLocationForm((prev) => ({ ...prev, city: e.target.value }))}
                    placeholder="e.g. Mumbai"
                    className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                  />
                </div>

                <div>
                  <label htmlFor="loc-state" className="mb-1 block text-xs font-medium text-slate-700">
                    State
                  </label>
                  <input
                    id="loc-state"
                    type="text"
                    value={locationForm.state}
                    onChange={(e) => setLocationForm((prev) => ({ ...prev, state: e.target.value }))}
                    placeholder="e.g. Maharashtra"
                    className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                  />
                </div>

                <div className="sm:col-span-2">
                  <label htmlFor="loc-address" className="mb-1 block text-xs font-medium text-slate-700">
                    Address
                  </label>
                  <input
                    id="loc-address"
                    type="text"
                    value={locationForm.address}
                    onChange={(e) => setLocationForm((prev) => ({ ...prev, address: e.target.value }))}
                    placeholder="Street address or landmark"
                    className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                  />
                </div>

                <div>
                  <label htmlFor="loc-status" className="mb-1 block text-xs font-medium text-slate-700">
                    Active Status
                  </label>
                  <select
                    id="loc-status"
                    value={locationForm.activeStatus}
                    onChange={(e) =>
                      setLocationForm((prev) => ({
                        ...prev,
                        activeStatus: e.target.value === 'Inactive' ? 'Inactive' : 'Active',
                      }))
                    }
                    className="h-10 w-full rounded-xl border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                  >
                    <option value="Active">Active</option>
                    <option value="Inactive">Inactive</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="loc-remarks" className="mb-1 block text-xs font-medium text-slate-700">
                    Remarks
                  </label>
                  <input
                    id="loc-remarks"
                    type="text"
                    value={locationForm.remarks}
                    onChange={(e) => setLocationForm((prev) => ({ ...prev, remarks: e.target.value }))}
                    placeholder="Optional notes"
                    className="h-10 w-full rounded-xl border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#2563EB] focus:outline-none focus:ring-2 focus:ring-[#2563EB]/20"
                  />
                </div>
              </div>

              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  onClick={() => setShowLocationModal(false)}
                  className="h-9 rounded-xl border border-slate-200 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl bg-[#0B2E59] px-4 text-xs font-semibold text-white hover:bg-[#12417A] disabled:opacity-50"
                >
                  <CheckCircle2 className="h-3.5 w-3.5" />
                  {saving ? 'Saving...' : editingLocation ? 'Save Changes' : 'Create Location'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      <QuickAddEmployeeModal
        open={showEmpModal}
        mode={editingEmployee ? 'edit' : 'create'}
        employee={editingEmployee}
        existingEmployees={db.employees}
        onClose={() => {
          setShowEmpModal(false);
          setEditingEmployee(null);
        }}
        onSaved={async (savedEmployee, syncMeta: EmployeeSyncMeta) => {
          const verb = editingEmployee ? 'Updated' : 'Added';
          if (syncMeta.sheetSynced) {
            onNotify(
              'success',
              `${verb} ${savedEmployee.employeeName} in database & ${EMPLOYEE_MASTER_SHEET_NAME} sheet.`,
            );
          } else if (syncMeta.syncError) {
            onNotify(
              'success',
              `${verb} ${savedEmployee.employeeName} in database. Sheet sync pending: ${syncMeta.syncError}`,
            );
          } else {
            onNotify('success', `${verb} ${savedEmployee.employeeName}.`);
          }
          await onRefresh();
        }}
      />

      {deletingEmployee && (
        <div
          className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-[1px]"
          role="dialog"
          aria-modal="true"
          aria-labelledby="del-emp-title"
          onClick={() => {
            if (!deletingEmpBusy) setDeletingEmployee(null);
          }}
        >
          <div
            className="w-full max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-red-100 bg-red-50 px-5 py-3.5">
              <div className="flex items-center gap-2 text-red-800">
                <AlertCircle className="h-4 w-4" />
                <h3 id="del-emp-title" className="text-sm font-semibold">
                  Delete Employee
                </h3>
              </div>
              <button
                type="button"
                disabled={deletingEmpBusy}
                onClick={() => setDeletingEmployee(null)}
                aria-label="Close delete dialog"
                className="rounded-lg p-1 text-red-700 hover:bg-red-100 disabled:opacity-50"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-3 p-5 text-xs text-slate-700">
              <p>
                Remove <strong className="text-slate-900">{deletingEmployee.employeeName}</strong>{' '}
                (<span className="font-mono">{deletingEmployee.employeeId}</span>) from the database
                and the <strong>{EMPLOYEE_MASTER_SHEET_NAME}</strong> Google Sheet?
              </p>
              {(() => {
                const count = countEmployeeOutwardReferences(
                  deletingEmployee.employeeId,
                  db.outwardsStock,
                );
                if (count === 0) return null;
                return (
                  <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-amber-900">
                    This employee is referenced in <strong>{count}</strong> outward stock record
                    {count === 1 ? '' : 's'}. Existing outward records will keep their saved
                    employee snapshot.
                  </div>
                );
              })()}
              <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
                <button
                  type="button"
                  disabled={deletingEmpBusy}
                  onClick={() => setDeletingEmployee(null)}
                  className="h-9 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={deletingEmpBusy}
                  onClick={handleConfirmDeleteEmployee}
                  className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-red-600 px-4 text-xs font-semibold text-white hover:bg-red-700 disabled:opacity-50"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                  {deletingEmpBusy ? 'Deleting...' : 'Delete Employee'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
