import { useEffect, useMemo, useRef, useState } from 'react';
import Chart from 'chart.js/auto';
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Box,
  Calendar,
  CheckCircle2,
  ChevronRight,
  ClipboardList,
  Clock,
  FileCheck2,
  ListChecks,
  MapPin,
  Package,
  PackagePlus,
  RotateCcw,
  Search,
  Settings,
  SlidersHorizontal,
  Truck,
  Users,
  Warehouse,
  XCircle,
} from 'lucide-react';
import stockWarehouseHero from '../assets/images/stock_warehouse_hero_1797857982829.jpg';
import type { InterProjectTransferEntry, OperatorIdentity, StockDatabase } from '../types/inventory';
import { getTransferHistoricalState, normalizeTransferStatus } from '../utils/interProjectTransfer';
import {
  canUserAccessReportType,
  hasAnyGranularPermission,
  hasGranularPermission,
} from '../utils/userPermissions';
import {
  UNSPECIFIED_LOCATION_FILTER,
  UNSPECIFIED_LOCATION_LABEL,
  buildLocationIndex,
  formatLocationLabel,
  matchesLocationFilter,
} from '../utils/locationHelpers';
import type { ReportKey } from '../utils/reportBuilders';
import {
  buildCategoryStockSummary,
  buildItemStockSummary,
  buildProjectItemStockLedger,
  formatProjectLabel,
  getEffectiveInwardAcceptedQty,
} from '../utils/stockEngine';
import { SearchableSelect } from './SearchableSelect';
import { TransferDetailModal } from './TransferDetailModal';

export type DashboardSubTab = 'overview' | 'insights';
type StockItemStatusFilter = 'all' | 'healthy' | 'low' | 'out';

interface DashboardViewProps {
  db: StockDatabase;
  currentUser?: OperatorIdentity;
  onNavigate: (tab: string) => void;
  activeTab?: DashboardSubTab;
  onTabChange?: (tab: DashboardSubTab) => void;
  projectFilter?: string;
  onProjectFilterChange?: (projectId: string) => void;
  searchQuery?: string;
  onSearchQueryChange?: (q: string) => void;
  onOpenTransferTab?: (transferNumber: string) => void;
  onOpenOutwardIssue?: (issueNumber: string) => void;
  onOpenReport?: (reportKey: ReportKey) => void;
}

function formatInrCurrency(value: number): string {
  const safe = Math.max(0, Math.round(value));
  return `₹ ${safe.toLocaleString('en-IN')}`;
}

function formatQty(value: number | undefined): string {
  const safe = Number(value) || 0;
  return safe.toLocaleString('en-IN', { maximumFractionDigits: 4 });
}

export function DashboardView({
  db,
  currentUser,
  onNavigate,
  activeTab,
  onTabChange,
  projectFilter: controlledProjectFilter,
  onProjectFilterChange,
  searchQuery: controlledSearchQuery,
  onSearchQueryChange,
  onOpenTransferTab,
  onOpenOutwardIssue,
  onOpenReport,
}: DashboardViewProps) {
  const [internalTab, setInternalTab] = useState<DashboardSubTab>('overview');
  const [internalProjectFilter, setInternalProjectFilter] = useState('');
  const [locationFilter, setLocationFilter] = useState('');
  const [internalSearchQuery, setInternalSearchQuery] = useState('');
  const [stockFilter, setStockFilter] = useState<StockItemStatusFilter>('all');
  const [showAllItems, setShowAllItems] = useState(false);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [showDateFilters, setShowDateFilters] = useState(false);
  const [selectedTransfer, setSelectedTransfer] = useState<InterProjectTransferEntry | null>(null);

  const currentTab = activeTab ?? internalTab;
  const setCurrentTab = onTabChange ?? setInternalTab;
  const projectFilter = controlledProjectFilter ?? internalProjectFilter;
  const setProjectFilter = onProjectFilterChange ?? setInternalProjectFilter;
  const searchQuery = controlledSearchQuery ?? internalSearchQuery;
  const setSearchQuery = onSearchQueryChange ?? setInternalSearchQuery;

  const trendLineChartRef = useRef<HTMLCanvasElement>(null);
  const groupedFlowChartRef = useRef<HTMLCanvasElement>(null);
  const catChartRef = useRef<HTMLCanvasElement>(null);
  const projChartRef = useRef<HTMLCanvasElement>(null);
  const topItemsChartRef = useRef<HTMLCanvasElement>(null);

  const locationIndex = useMemo(() => buildLocationIndex(db.locations), [db.locations]);
  const filter = useMemo(
    () => ({
      projectId: projectFilter || undefined,
      locationId: locationFilter || undefined,
      dateFrom: dateFrom || undefined,
      dateTo: dateTo || undefined,
    }),
    [projectFilter, locationFilter, dateFrom, dateTo],
  );

  const projectMap = useMemo(
    () => new Map(db.projects.map((p) => [p.projectId, p.projectName])),
    [db.projects],
  );
  const itemById = useMemo(
    () => new Map(db.items.map((it) => [it.itemId, it])),
    [db.items],
  );

  const projectLedger = useMemo(() => buildProjectItemStockLedger(db, filter), [db, filter]);
  const itemSummary = useMemo(() => buildItemStockSummary(db, filter), [db, filter]);
  const categorySummary = useMemo(() => buildCategoryStockSummary(db, filter), [db, filter]);

  const metrics = useMemo(() => {
    const activeItems = db.items.filter((i) => i.activeStatus === 'Active').length;
    const totalCategories = db.categories.filter((c) => c.activeStatus === 'Active').length;
    const totalProjects = db.projects.filter((p) => p.activeStatus === 'Active').length;
    const activeVariants = (db.variants || []).filter((v) => v.activeStatus === 'Active').length;

    const totalOpeningQty = projectLedger.reduce((sum, r) => sum + r.openingQty, 0);
    const totalStockQty = projectLedger.reduce((sum, r) => sum + r.closingStock, 0);
    const totalInwardQty = projectLedger.reduce((sum, r) => sum + r.inwardQty, 0);
    const totalOutwardQty = projectLedger.reduce((sum, r) => sum + r.outwardQty, 0);
    const totalTransferInQty = projectLedger.reduce((sum, r) => sum + (r.transferInQty || 0), 0);
    const totalTransferOutQty = projectLedger.reduce((sum, r) => sum + (r.transferOutQty || 0), 0);
    const totalInTransitOutQty = projectLedger.reduce((sum, r) => sum + (r.inTransitOutQty || 0), 0);
    const totalInTransitInQty = projectLedger.reduce((sum, r) => sum + (r.inTransitInQty || 0), 0);
    const totalConsolidatedQty = Number(
      (totalStockQty + (projectFilter || locationFilter ? 0 : totalInTransitOutQty)).toFixed(4),
    );

    const scopedInwards = db.inwardsStock.filter(
      (g) =>
        (!projectFilter || g.projectId === projectFilter) &&
        (!locationFilter || matchesLocationFilter(g, locationFilter, locationIndex)) &&
        (!dateFrom || g.grnDate >= dateFrom) &&
        (!dateTo || g.grnDate <= dateTo),
    );
    const confirmedInwards = scopedInwards.filter((g) => g.postingStatus === 'Confirmed');
    const draftInwards = scopedInwards.filter((g) => g.postingStatus === 'Draft');
    const totalInwardSpend = confirmedInwards.reduce((sum, g) => sum + (g.lineAmount || 0), 0);

    // Use all confirmed inwards (org-wide through dateTo) for unit-rate valuation fallback
    // so projects holding stock received exclusively via inter-project transfer remain valued.
    const inwardAggByItem = new Map<string, { qty: number; amount: number }>();
    for (const g of db.inwardsStock) {
      if (g.postingStatus !== 'Confirmed') continue;
      if (dateTo && g.grnDate > dateTo) continue;
      const qty = getEffectiveInwardAcceptedQty(g);
      if (qty <= 0) continue;
      const cur = inwardAggByItem.get(g.itemId) || { qty: 0, amount: 0 };
      cur.qty += qty;
      cur.amount += g.lineAmount || qty * (g.unitRate || 0);
      inwardAggByItem.set(g.itemId, cur);
    }

    const totalStockValue = itemSummary.reduce((sum, s) => {
      const masterRate = itemById.get(s.itemId)?.defaultRate || 0;
      const inwAgg = inwardAggByItem.get(s.itemId);
      const effectiveRate =
        masterRate > 0 ? masterRate : inwAgg && inwAgg.qty > 0 ? inwAgg.amount / inwAgg.qty : 0;
      return sum + Math.max(0, s.closingStock) * effectiveRate;
    }, 0);

    const scopedOutwards = db.outwardsStock.filter((o) => {
      const d = o.dispatchDate || o.requisitionDate;
      return (
        (!projectFilter || o.projectId === projectFilter) &&
        (!locationFilter || matchesLocationFilter(o, locationFilter, locationIndex)) &&
        (!dateFrom || d >= dateFrom) &&
        (!dateTo || d <= dateTo)
      );
    });
    const pendingRequisitions = scopedOutwards.filter(
      (o) =>
        o.dispatchStatus !== 'Cancelled' &&
        o.approvalStatus !== 'Rejected' &&
        (o.approvalStatus === 'Pending' || o.dispatchStatus === 'Draft'),
    );
    const dispatchedOutwards = scopedOutwards.filter((o) => o.dispatchStatus === 'Dispatched');

    let pendingTransfersCount = 0;
    let inTransitTransfersCount = 0;
    let scopedTransfersCount = 0;
    for (const t of db.interProjectTransfers || []) {
      if (
        projectFilter &&
        t.sourceProjectId !== projectFilter &&
        t.destinationProjectId !== projectFilter
      ) {
        continue;
      }
      if (
        locationFilter &&
        !matchesLocationFilter(
          { locationId: t.sourceLocationId, locationName: t.sourceLocationName },
          locationFilter,
          locationIndex,
        ) &&
        !matchesLocationFilter(
          { locationId: t.destinationLocationId, locationName: t.destinationLocationName },
          locationFilter,
          locationIndex,
        )
      ) {
        continue;
      }
      const hist = getTransferHistoricalState(t, dateTo || undefined);
      const norm = normalizeTransferStatus(t.status);
      if (hist === 'in-transit') {
        const dDate = String(t.dispatchDate || t.transferDate || '').slice(0, 10);
        if ((!dateFrom || !dDate || dDate >= dateFrom) && (!dateTo || !dDate || dDate <= dateTo)) {
          inTransitTransfersCount += 1;
          scopedTransfersCount += 1;
        }
      } else if (hist === 'received') {
        const rDate = String(t.receivedDate || t.dispatchDate || t.transferDate || '').slice(0, 10);
        if ((!dateFrom || !rDate || rDate >= dateFrom) && (!dateTo || !rDate || rDate <= dateTo)) {
          scopedTransfersCount += 1;
        }
      } else {
        const tDate = String(t.transferDate || '').slice(0, 10);
        if ((!dateFrom || !tDate || tDate >= dateFrom) && (!dateTo || !tDate || tDate <= dateTo)) {
          scopedTransfersCount += 1;
          if (norm !== 'Rejected' && norm !== 'Cancelled') {
            pendingTransfersCount += 1;
          }
        }
      }
    }

    const healthyItems = itemSummary.filter((i) => i.status === 'Healthy');
    const lowStockOnly = itemSummary.filter((i) => i.status === 'Low Stock');
    const outOfStockOnly = itemSummary.filter((i) => i.status === 'Out of Stock');
    const lowStockItems = itemSummary.filter(
      (i) => i.status === 'Low Stock' || i.status === 'Out of Stock',
    );
    const lowStockVariants = projectLedger.filter((r) => r.variantId && r.status !== 'Healthy');

    return {
      activeItems,
      totalCategories,
      totalProjects,
      activeVariants,
      scopedInwardsCount: scopedInwards.length,
      confirmedGrnsCount: confirmedInwards.length,
      draftGrnsCount: draftInwards.length,
      totalInwardSpend,
      scopedOutwardsCount: scopedOutwards.length,
      pendingRequisitionsCount: pendingRequisitions.length,
      dispatchedCount: dispatchedOutwards.length,
      pendingTransfersCount,
      inTransitTransfersCount,
      scopedTransfersCount,
      totalOpeningQty,
      totalStockQty,
      totalStockValue,
      totalInwardQty,
      totalOutwardQty,
      totalTransferInQty,
      totalTransferOutQty,
      totalInTransitOutQty,
      totalInTransitInQty,
      totalConsolidatedQty,
      healthyItems,
      lowStockOnly,
      outOfStockOnly,
      lowStockItems,
      lowStockVariants,
    };
  }, [db, projectLedger, itemSummary, itemById, projectFilter, locationFilter, locationIndex, dateFrom, dateTo]);

  const filteredStockRows = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const byStatus = itemSummary.filter((row) => {
      if (stockFilter === 'healthy') return row.status === 'Healthy';
      if (stockFilter === 'low') return row.status === 'Low Stock';
      if (stockFilter === 'out') return row.status === 'Out of Stock';
      return true;
    });
    const sorted = [...byStatus].sort((a, b) =>
      String(a.itemName || '').localeCompare(String(b.itemName || '')),
    );
    if (!q) return sorted;
    return sorted.filter(
      (r) =>
        String(r.itemName || '').toLowerCase().includes(q) ||
        String(r.itemCode || '').toLowerCase().includes(q) ||
        String(r.categoryName || '').toLowerCase().includes(q),
    );
  }, [itemSummary, stockFilter, searchQuery]);

  const visibleStockRows = showAllItems ? filteredStockRows : filteredStockRows.slice(0, 12);

  // Grouped monthly movement chart data (fallback to top categories if monthly flow is empty yet)
  const groupedMovementData = useMemo(() => {
    const months = new Map<
      string,
      {
        opening: number;
        inward: number;
        transferIn: number;
        closing: number;
        outward: number;
        transferOut: number;
      }
    >();
    const emptyBucket = () => ({
      opening: 0,
      inward: 0,
      transferIn: 0,
      closing: 0,
      outward: 0,
      transferOut: 0,
    });
    const totalOpeningBaseline = projectLedger.reduce((s, r) => s + r.openingQty, 0);

    for (const op of db.openingStock || []) {
      const opDate = String(op.openingDate || '');
      if (projectFilter && op.projectId !== projectFilter) continue;
      if (locationFilter && !matchesLocationFilter(op, locationFilter, locationIndex)) continue;
      if (dateFrom && opDate < dateFrom) continue;
      if (dateTo && opDate > dateTo) continue;
      const m = opDate.slice(0, 7) || 'Unknown';
      const cur = months.get(m) || emptyBucket();
      cur.opening += Number(op.itemQuantity) || 0;
      months.set(m, cur);
    }

    for (const inw of db.inwardsStock || []) {
      if (inw.postingStatus !== 'Confirmed') continue;
      const gDate = String(inw.grnDate || '');
      if (projectFilter && inw.projectId !== projectFilter) continue;
      if (locationFilter && !matchesLocationFilter(inw, locationFilter, locationIndex)) continue;
      if (dateFrom && gDate < dateFrom) continue;
      if (dateTo && gDate > dateTo) continue;
      const m = gDate.slice(0, 7) || 'Unknown';
      const cur = months.get(m) || emptyBucket();
      cur.inward += getEffectiveInwardAcceptedQty(inw);
      months.set(m, cur);
    }

    for (const out of db.outwardsStock || []) {
      if (out.dispatchStatus !== 'Dispatched') continue;
      if (projectFilter && out.projectId !== projectFilter) continue;
      if (locationFilter && !matchesLocationFilter(out, locationFilter, locationIndex)) continue;
      const d = String(out.dispatchDate || out.requisitionDate || '');
      if (dateFrom && d < dateFrom) continue;
      if (dateTo && d > dateTo) continue;
      const m = d.slice(0, 7) || 'Unknown';
      const cur = months.get(m) || emptyBucket();
      cur.outward += Number(out.issuedQuantity) || 0;
      months.set(m, cur);
    }

    for (const tr of db.interProjectTransfers || []) {
      const hist = getTransferHistoricalState(tr, dateTo || undefined);
      if (hist === 'none') continue;
      const qty = Number(tr.transferQuantity) || 0;
      if (qty <= 0) continue;
      const dDate = String(tr.dispatchDate || tr.transferDate || '').slice(0, 10);
      const srcLocOk =
        !locationFilter ||
        matchesLocationFilter(
          { locationId: tr.sourceLocationId, locationName: tr.sourceLocationName },
          locationFilter,
          locationIndex,
        );
      const dstLocOk =
        !locationFilter ||
        matchesLocationFilter(
          { locationId: tr.destinationLocationId, locationName: tr.destinationLocationName },
          locationFilter,
          locationIndex,
        );
      if (
        dDate &&
        srcLocOk &&
        (!projectFilter || tr.sourceProjectId === projectFilter) &&
        (!dateFrom || dDate >= dateFrom) &&
        (!dateTo || dDate <= dateTo)
      ) {
        const m = dDate.slice(0, 7);
        const cur = months.get(m) || emptyBucket();
        cur.transferOut += qty;
        months.set(m, cur);
      }
      if (hist === 'received') {
        const rDate = String(tr.receivedDate || dDate).slice(0, 10);
        if (
          rDate &&
          dstLocOk &&
          (!projectFilter || tr.destinationProjectId === projectFilter) &&
          (!dateFrom || rDate >= dateFrom) &&
          (!dateTo || rDate <= dateTo)
        ) {
          const m = rDate.slice(0, 7);
          const cur = months.get(m) || emptyBucket();
          cur.transferIn += qty;
          months.set(m, cur);
        }
      }
    }

    if (months.size > 0) {
      let runningClosing = 0;
      const sorted = Array.from(months.entries()).sort(([a], [b]) => a.localeCompare(b));
      return {
        mode: 'monthly' as const,
        rows: sorted.map(([month, vals]) => {
          runningClosing = Math.max(
            0,
            runningClosing +
              vals.opening +
              vals.inward +
              vals.transferIn -
              vals.outward -
              vals.transferOut,
          );
          return {
            label: month,
            opening: vals.opening || (runningClosing === 0 ? totalOpeningBaseline : 0),
            inward: vals.inward,
            transferIn: Number(vals.transferIn.toFixed(4)),
            closing: Number(runningClosing.toFixed(4)),
            outward: vals.outward,
            transferOut: Number(vals.transferOut.toFixed(4)),
          };
        }),
      };
    }

    const catRows = categorySummary
      .filter(
        (c) =>
          c.openingQty > 0 ||
          c.inwardQty > 0 ||
          (c.transferInQty || 0) > 0 ||
          c.outwardQty > 0 ||
          (c.transferOutQty || 0) > 0 ||
          c.closingStock > 0,
      )
      .slice(0, 8)
      .map((c) => {
        const cName = String(c.categoryName || 'Uncategorized');
        return {
          label: cName.length > 14 ? `${cName.slice(0, 12)}..` : cName,
        opening: c.openingQty,
        inward: c.inwardQty,
        transferIn: c.transferInQty || 0,
        closing: c.closingStock,
        outward: c.outwardQty,
          transferOut: c.transferOutQty || 0,
        };
      });

    return {
      mode: 'category' as const,
      rows: catRows,
    };
  }, [
    db.openingStock,
    db.inwardsStock,
    db.outwardsStock,
    db.interProjectTransfers,
    projectLedger,
    categorySummary,
    projectFilter,
    locationFilter,
    locationIndex,
    dateFrom,
    dateTo,
  ]);

  const projectStockChartData = useMemo(() => {
    const map = new Map<string, { name: string; qty: number }>();
    for (const row of projectLedger) {
      const key = row.projectId || row.projectName;
      const cur = map.get(key) || {
        name: formatProjectLabel(row.projectId, row.projectName),
        qty: 0,
      };
      cur.qty += row.closingStock;
      map.set(key, cur);
    }
    return Array.from(map.values())
      .sort((a, b) => b.qty - a.qty)
      .slice(0, 8);
  }, [projectLedger]);

  const topIssuedItems = useMemo(() => {
    return [...itemSummary]
      .filter((i) => i.outwardQty > 0)
      .sort((a, b) => b.outwardQty - a.outwardQty)
      .slice(0, 6);
  }, [itemSummary]);

  const hasGroupedData = groupedMovementData.rows.length > 0;
  const hasCategoryData = useMemo(
    () => categorySummary.some((c) => c.closingStock > 0),
    [categorySummary],
  );
  const hasProjectData = useMemo(
    () => projectStockChartData.some((p) => p.qty > 0),
    [projectStockChartData],
  );
  const hasTopIssuedData = topIssuedItems.length > 0;

  const incomingPreviewQueue = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const items: Array<{
      id: string;
      code: string;
      type:
        | 'Material Issue'
        | 'Transfer In Transit'
        | 'Pending Transfer'
        | 'GRN Receipt'
        | 'Low Stock';
      detail: string;
      targetTab: string;
      transfer?: InterProjectTransferEntry;
      reportKey?: ReportKey;
    }> = [];

    for (const out of [...db.outwardsStock].reverse()) {
      if (projectFilter && out.projectId !== projectFilter) continue;
      if (locationFilter && !matchesLocationFilter(out, locationFilter, locationIndex)) continue;
      if (out.dispatchStatus === 'Cancelled' || out.approvalStatus === 'Rejected') continue;
      if (out.approvalStatus === 'Pending' || out.dispatchStatus === 'Draft') {
        items.push({
          id: `out-${out.issueNumber}`,
          code: out.issueNumber,
          type: 'Material Issue',
          detail: `${out.itemName} · ${out.issuedQuantity} ${out.unit}`,
          targetTab: 'outwards',
        });
      }
    }
    for (const tr of [...(db.interProjectTransfers || [])].reverse()) {
      if (
        projectFilter &&
        tr.sourceProjectId !== projectFilter &&
        tr.destinationProjectId !== projectFilter
      ) {
        continue;
      }
      if (
        locationFilter &&
        !matchesLocationFilter(
          { locationId: tr.sourceLocationId, locationName: tr.sourceLocationName },
          locationFilter,
          locationIndex,
        ) &&
        !matchesLocationFilter(
          { locationId: tr.destinationLocationId, locationName: tr.destinationLocationName },
          locationFilter,
          locationIndex,
        )
      ) {
        continue;
      }
      const hist = getTransferHistoricalState(tr, dateTo || undefined);
      const norm = normalizeTransferStatus(tr.status);
      if (hist === 'in-transit') {
        items.push({
          id: `trf-${tr.transferNumber}`,
          code: tr.transferNumber,
          type: 'Transfer In Transit',
          detail: `${tr.sourceProjectId} → ${tr.destinationProjectId} · ${tr.itemName} (${formatQty(tr.transferQuantity)} ${tr.unit})`,
          targetTab: 'outwards',
          transfer: tr,
        });
      } else if (
        hist === 'none' &&
        norm !== 'Rejected' &&
        norm !== 'Cancelled' &&
        (!dateTo || !tr.transferDate || String(tr.transferDate).slice(0, 10) <= dateTo)
      ) {
        items.push({
          id: `trf-${tr.transferNumber}`,
          code: tr.transferNumber,
          type: 'Pending Transfer',
          detail: `${tr.sourceProjectId} → ${tr.destinationProjectId} · ${tr.itemName} (${formatQty(tr.transferQuantity)} ${tr.unit})`,
          targetTab: 'outwards',
          transfer: tr,
        });
      }
    }
    for (const inw of [...db.inwardsStock].reverse()) {
      if (projectFilter && inw.projectId !== projectFilter) continue;
      if (locationFilter && !matchesLocationFilter(inw, locationFilter, locationIndex)) continue;
      if (inw.postingStatus === 'Draft') {
        items.push({
          id: `inw-${inw.inwardEntryId}`,
          code: inw.grnNo,
          type: 'GRN Receipt',
          detail: `${inw.itemName} · ${inw.receivedQuantity} ${inw.unit}`,
          targetTab: 'inwards',
        });
      }
    }
    for (const low of metrics.lowStockItems) {
      items.push({
        id: `low-${low.itemId}`,
        code: low.itemCode,
        type: 'Low Stock',
        detail: `${low.itemName} (${low.closingStock}/${low.reorderLevel} ${low.unit})`,
        targetTab: 'reports',
        reportKey: low.status === 'Out of Stock' ? 'out-of-stock' : 'low-stock',
      });
    }

    const filtered = q
      ? items.filter(
          (r) =>
            String(r.code || '').toLowerCase().includes(q) ||
            String(r.type || '').toLowerCase().includes(q) ||
            String(r.detail || '').toLowerCase().includes(q),
        )
      : items;
    return filtered.slice(0, 6);
  }, [
    db.outwardsStock,
    db.interProjectTransfers,
    db.inwardsStock,
    metrics.lowStockItems,
    projectFilter,
    locationFilter,
    locationIndex,
    dateTo,
    searchQuery,
  ]);

  // Smooth Stock Trend Line Chart rendered on the Overview dashboard (matches 9-screen mockup)
  useEffect(() => {
    if (currentTab !== 'overview') return;
    if (!trendLineChartRef.current || !hasGroupedData) return;
    const chart = new Chart(trendLineChartRef.current, {
      type: 'line',
      data: {
        labels: groupedMovementData.rows.map((r) => r.label),
        datasets: [
          {
            label: 'Closing Balance',
            data: groupedMovementData.rows.map((r) => r.closing),
            borderColor: '#1D4ED8',
            backgroundColor: 'rgba(29, 78, 216, 0.1)',
            pointBackgroundColor: '#1D4ED8',
            pointBorderColor: '#FFFFFF',
            pointBorderWidth: 2,
            pointRadius: 4,
            borderWidth: 2.5,
            tension: 0.35,
            fill: true,
          },
          {
            label: 'Outward / Dispatched',
            data: groupedMovementData.rows.map((r) => r.outward + r.transferOut),
            borderColor: '#F5B800',
            backgroundColor: 'rgba(245, 184, 0, 0.08)',
            pointBackgroundColor: '#F5B800',
            pointBorderColor: '#FFFFFF',
            pointBorderWidth: 2,
            pointRadius: 4,
            borderWidth: 2.5,
            tension: 0.35,
            fill: false,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: {
          legend: {
            position: 'top',
            align: 'end',
            labels: { boxWidth: 10, usePointStyle: true, font: { size: 11 } },
          },
        },
        scales: {
          x: {
            grid: { display: false },
            ticks: { font: { size: 11 }, color: '#5A6F87' },
          },
          y: {
            beginAtZero: true,
            grid: { color: '#E9EFF6' },
            ticks: { font: { size: 11 }, color: '#5A6F87' },
          },
        },
      },
    });
    return () => chart.destroy();
  }, [currentTab, groupedMovementData, hasGroupedData]);

  useEffect(() => {
    if (currentTab !== 'insights') return;

    const instances: Chart[] = [];

    if (groupedFlowChartRef.current && hasGroupedData) {
      const flowDatasets = [
        {
          label: 'Opening',
          data: groupedMovementData.rows.map((r) => r.opening),
          backgroundColor: '#5A6F87',
          borderRadius: 4,
          maxBarThickness: 14,
        },
        {
          label: 'Confirmed Inward',
          data: groupedMovementData.rows.map((r) => r.inward),
          backgroundColor: '#12417A',
          borderRadius: 4,
          maxBarThickness: 14,
        },
      ];
      if (groupedMovementData.rows.some((r) => r.transferIn > 0)) {
        flowDatasets.push({
          label: 'Transfer In',
          data: groupedMovementData.rows.map((r) => r.transferIn),
          backgroundColor: '#0D9488',
          borderRadius: 4,
          maxBarThickness: 14,
        });
      }
      flowDatasets.push(
        {
          label: 'Closing Balance',
          data: groupedMovementData.rows.map((r) => r.closing),
          backgroundColor: '#15803D',
          borderRadius: 4,
          maxBarThickness: 14,
        },
        {
          label: 'Dispatched Outward',
          data: groupedMovementData.rows.map((r) => r.outward),
          backgroundColor: '#F5B800',
          borderRadius: 4,
          maxBarThickness: 14,
        },
      );
      if (groupedMovementData.rows.some((r) => r.transferOut > 0)) {
        flowDatasets.push({
          label: 'Transfer Out',
          data: groupedMovementData.rows.map((r) => r.transferOut),
          backgroundColor: '#6366F1',
          borderRadius: 4,
          maxBarThickness: 14,
        });
      }
      instances.push(
        new Chart(groupedFlowChartRef.current, {
          type: 'bar',
          data: {
            labels: groupedMovementData.rows.map((r) => r.label),
            datasets: flowDatasets,
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: {
              legend: {
                position: 'bottom',
                labels: { boxWidth: 10, usePointStyle: true, font: { size: 11 } },
              },
            },
            scales: {
              x: { grid: { display: false }, ticks: { font: { size: 10 } } },
              y: {
                beginAtZero: true,
                grid: { color: '#F1F5F9' },
                ticks: { font: { size: 10 } },
              },
            },
          },
        }),
      );
    }

    if (catChartRef.current && hasCategoryData) {
      instances.push(
        new Chart(catChartRef.current, {
          type: 'doughnut',
          data: {
            labels: categorySummary.map((c) => c.categoryName),
            datasets: [
              {
                data: categorySummary.map((c) => Math.max(0, c.closingStock)),
                backgroundColor: ['#0B2E59', '#12417A', '#15803D', '#F5B800', '#0284C7', '#5A6F87'],
                borderWidth: 2,
                borderColor: '#ffffff',
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '66%',
            plugins: {
              legend: {
                position: 'bottom',
                labels: { boxWidth: 10, usePointStyle: true, font: { size: 11 } },
              },
            },
          },
        }),
      );
    }

    if (projChartRef.current && hasProjectData) {
      instances.push(
        new Chart(projChartRef.current, {
          type: 'bar',
          data: {
            labels: projectStockChartData.map((p) =>
              p.name.length > 22 ? `${p.name.slice(0, 20)}...` : p.name,
            ),
            datasets: [
              {
                label: 'Closing Stock Qty',
                data: projectStockChartData.map((p) => p.qty),
                backgroundColor: projectStockChartData.map((_, i) =>
                  i === 0 ? '#0B2E59' : '#94A3B8',
                ),
                hoverBackgroundColor: '#12417A',
                borderRadius: 6,
                maxBarThickness: 28,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
              x: { grid: { display: false }, ticks: { font: { size: 11 } } },
              y: {
                beginAtZero: true,
                grid: { color: '#F1F5F9' },
                ticks: { font: { size: 11 } },
              },
            },
          },
        }),
      );
    }

    if (topItemsChartRef.current && hasTopIssuedData) {
      instances.push(
        new Chart(topItemsChartRef.current, {
          type: 'bar',
          data: {
            labels: topIssuedItems.map((i) =>
              i.itemName.length > 20 ? `${i.itemName.slice(0, 18)}...` : i.itemName,
            ),
            datasets: [
              {
                label: 'Issued Qty',
                data: topIssuedItems.map((i) => i.outwardQty),
                backgroundColor: '#12417A',
                hoverBackgroundColor: '#0B2E59',
                borderRadius: 6,
                maxBarThickness: 22,
              },
            ],
          },
          options: {
            indexAxis: 'y',
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { display: false } },
            scales: {
              x: {
                beginAtZero: true,
                grid: { color: '#F1F5F9' },
                ticks: { font: { size: 11 } },
              },
              y: { grid: { display: false }, ticks: { font: { size: 11 } } },
            },
          },
        }),
      );
    }

    return () => {
      instances.forEach((c) => c.destroy());
    };
  }, [
    currentTab,
    groupedMovementData,
    categorySummary,
    projectStockChartData,
    topIssuedItems,
    hasGroupedData,
    hasCategoryData,
    hasProjectData,
    hasTopIssuedData,
  ]);

  const hasActiveFilters = Boolean(
    projectFilter || locationFilter || dateFrom || dateTo || searchQuery.trim(),
  );
  const grnTotalDenominator = Math.max(1, metrics.scopedInwardsCount);
  const outTotalDenominator = Math.max(1, metrics.scopedOutwardsCount);
  const itemTotalDenominator = Math.max(1, metrics.activeItems);
  const transferTotalDenominator = Math.max(1, metrics.scopedTransfersCount);

  const statusBreakdownCards: Array<{
    label: string;
    count: number;
    pctText: string;
    borderClass: string;
    iconClass: string;
    icon: typeof Clock;
    onClick: () => void;
  }> = [
    {
      label: 'Draft GRN',
      count: metrics.draftGrnsCount,
      pctText: `${((metrics.draftGrnsCount / grnTotalDenominator) * 100).toFixed(1)}% of GRNs`,
      borderClass: 'border-[#D97706]/50 hover:bg-[#FFFBEB]',
      iconClass: 'text-[#D97706]',
      icon: Clock,
      onClick: () => onNavigate('inwards'),
    },
    {
      label: 'Confirmed GRN',
      count: metrics.confirmedGrnsCount,
      pctText: `${((metrics.confirmedGrnsCount / grnTotalDenominator) * 100).toFixed(1)}% of GRNs`,
      borderClass: 'border-[#15803D]/50 hover:bg-[#E7F5EC]/60',
      iconClass: 'text-[#15803D]',
      icon: CheckCircle2,
      onClick: () => onNavigate('inwards'),
    },
    {
      label: 'Pending Issue',
      count: metrics.pendingRequisitionsCount,
      pctText: `${((metrics.pendingRequisitionsCount / outTotalDenominator) * 100).toFixed(1)}% of Issues`,
      borderClass: 'border-[#12417A]/40 hover:bg-[#E8F1FC]',
      iconClass: 'text-[#12417A]',
      icon: ClipboardList,
      onClick: () => onNavigate('outwards'),
    },
    {
      label: 'Dispatched',
      count: metrics.dispatchedCount,
      pctText: `${((metrics.dispatchedCount / outTotalDenominator) * 100).toFixed(1)}% of Issues`,
      borderClass: 'border-[#0B2E59]/40 hover:bg-[#F4F7FB]',
      iconClass: 'text-[#0B2E59]',
      icon: Truck,
      onClick: () => onNavigate('outwards'),
    },
    {
      label: 'Pending Transfer',
      count: metrics.pendingTransfersCount,
      pctText: `${((metrics.pendingTransfersCount / transferTotalDenominator) * 100).toFixed(1)}% of Transfers`,
      borderClass: 'border-[#B45309]/40 hover:bg-[#FFFBEB]',
      iconClass: 'text-[#B45309]',
      icon: Clock,
      onClick: () => (onOpenTransferTab ? onOpenTransferTab('') : onNavigate('outwards')),
    },
    {
      label: 'In-Transit',
      count: metrics.inTransitTransfersCount,
      pctText: projectFilter
        ? `${formatQty(metrics.totalInTransitOutQty)} out · ${formatQty(metrics.totalInTransitInQty)} in`
        : `${formatQty(metrics.totalInTransitOutQty)} units moving`,
      borderClass: 'border-[#4338CA]/40 hover:bg-[#EEF2FF]',
      iconClass: 'text-[#4338CA]',
      icon: ArrowLeftRight,
      onClick: () => (onOpenReport ? onOpenReport('in-transit-stock') : onNavigate('reports')),
    },
    {
      label: 'Low Stock',
      count: metrics.lowStockOnly.length,
      pctText: `${((metrics.lowStockOnly.length / itemTotalDenominator) * 100).toFixed(1)}% of Items`,
      borderClass: 'border-[#D97706]/50 hover:bg-[#FFFBEB]',
      iconClass: 'text-[#D97706]',
      icon: AlertTriangle,
      onClick: () => (onOpenReport ? onOpenReport('low-stock') : onNavigate('reports')),
    },
    {
      label: 'Out of Stock',
      count: metrics.outOfStockOnly.length,
      pctText: `${((metrics.outOfStockOnly.length / itemTotalDenominator) * 100).toFixed(1)}% of Items`,
      borderClass: 'border-[#DC2626]/50 hover:bg-[#FDECEC]',
      iconClass: 'text-[#DC2626]',
      icon: XCircle,
      onClick: () => (onOpenReport ? onOpenReport('out-of-stock') : onNavigate('reports')),
    },
  ];

  const moduleCards: Array<{
    id: string;
    title: string;
    subtitle: string;
    circleClass: string;
    icon: typeof Box;
    visible: boolean;
    onClick: () => void;
  }> = [
    {
      id: 'stock-register',
      title: 'Stock Register',
      subtitle: 'View Stock Details',
      circleClass: 'bg-[#1D4ED8]',
      icon: Box,
      visible: !currentUser || hasGranularPermission(currentUser, 'stockRegister.view'),
      onClick: () => onNavigate('stock-register'),
    },
    {
      id: 'add-stock',
      title: 'Add Stock',
      subtitle: 'Record New Stock',
      circleClass: 'bg-[#16A34A]',
      icon: PackagePlus,
      visible: !currentUser || hasAnyGranularPermission(currentUser, ['inwards.view', 'inwards.add']),
      onClick: () => onNavigate('inwards'),
    },
    {
      id: 'issue-material',
      title: 'Issue Material',
      subtitle: 'Record Material Issue',
      circleClass: 'bg-[#F5B800]',
      icon: ClipboardList,
      visible: !currentUser || hasAnyGranularPermission(currentUser, ['outwards.view', 'outwards.add']),
      onClick: () => onNavigate('outwards'),
    },
    {
      id: 'reports',
      title: 'Reports',
      subtitle: 'View & Download Reports',
      circleClass: 'bg-[#7C3AED]',
      icon: BarChart3,
      visible:
        !currentUser ||
        hasAnyGranularPermission(currentUser, [
          'reports.view',
          'stockSummary.view',
          'stockRegister.view',
          'history.view',
          'lowStock.view',
          'zeroStock.view',
          'projectStock.view',
          'itemStock.view',
          'locationStock.view',
        ]),
      onClick: () => onNavigate('reports'),
    },
    {
      id: 'stock-transfer',
      title: 'Stock Transfer',
      subtitle: 'Transfer Stock Between Projects',
      circleClass: 'bg-[#0F766E]',
      icon: ArrowLeftRight,
      visible: !currentUser || hasAnyGranularPermission(currentUser, ['transfers.view', 'transfers.add']),
      onClick: () => (onOpenTransferTab ? onOpenTransferTab('') : onNavigate('outwards')),
    },
    {
      id: 'settings',
      title: 'Settings',
      subtitle: 'Manage Master Data',
      circleClass: 'bg-[#0B2E59]',
      icon: Settings,
      visible:
        !currentUser ||
        hasAnyGranularPermission(currentUser, [
          'settings.manage',
          'backups.manage',
          'userPermissions.manage',
          'audit.view',
        ]),
      onClick: () => onNavigate('settings'),
    },
  ].filter((c) => c.visible);

  const quickReportLinks: Array<{
    key: ReportKey;
    label: string;
    icon: typeof BarChart3;
    iconClass: string;
  }> = [
    { key: 'stock-summary', label: 'Stock Summary Report', icon: BarChart3, iconClass: 'text-[#0B2E59]' },
    { key: 'project-stock', label: 'Project Wise Stock Report', icon: Users, iconClass: 'text-[#0B2E59]' },
    { key: 'item-stock', label: 'Item Wise Stock Report', icon: Package, iconClass: 'text-[#0B2E59]' },
    { key: 'location-stock', label: 'Location Wise Stock Report', icon: MapPin, iconClass: 'text-[#0B2E59]' },
    { key: 'low-stock', label: 'Low Stock Report', icon: AlertTriangle, iconClass: 'text-[#DC2626]' },
  ].filter((r) => !currentUser || canUserAccessReportType(currentUser, r.key));

  return (
    <div className="space-y-5">
      {/* Magic Bus Stock Management Hero Banner (matches attached mockup) */}
      <section className="relative overflow-hidden rounded-2xl border border-[#D8E2EE] bg-gradient-to-r from-[#EFF5FC] via-[#F2F7FD] to-white shadow-sm">
        {/* Warehouse cardboard boxes photo smoothly filling the right side */}
        <img
          src={stockWarehouseHero}
          alt="Organized warehouse stock boxes"
          className="pointer-events-none absolute inset-0 h-full w-full object-cover object-right opacity-95"
        />
        {/* Gentle left readability scrim */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-gradient-to-r from-[#EEF4FB] via-[#EEF4FB]/92 via-[46%] to-transparent"
        />
        {/* Signature Magic Bus Navy & Gold bottom curved swoosh */}
        <svg
          aria-hidden="true"
          viewBox="0 0 1200 110"
          preserveAspectRatio="none"
          className="pointer-events-none absolute inset-x-0 bottom-0 h-10 w-full sm:h-12"
        >
          <path d="M510,110 C670,28 890,22 1085,78 C1135,92 1175,78 1200,52 L1200,110 Z" fill="#0B2E59" />
          <path d="M620,110 C750,48 925,46 1095,94 L1120,110 Z" fill="#F5B800" />
        </svg>

        <div className="relative z-10 flex flex-col justify-between gap-4 px-6 py-7 sm:px-8 sm:py-9 lg:min-h-[192px] lg:flex-row lg:items-end">
          <div className="max-w-xl">
            <h1 className="text-2xl font-extrabold tracking-tight text-[#0B2E59] sm:text-3xl lg:text-[2.15rem] leading-[1.15]">
              Magic Bus
              <span className="block">Stock Management System</span>
            </h1>
            <p className="mt-2.5 text-sm italic font-medium text-[#0F2942]/85 sm:text-base">
              Efficient Stock Management for a Greater Impact
            </p>
            <div className="mt-3.5 h-1.5 w-16 rounded-full bg-[#F5B800]" aria-hidden="true" />
          </div>
        </div>
      </section>

      {/* Compact Live Workspace Filter Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[#D8E2EE] bg-white px-3.5 py-2.5 shadow-2xs">
        <div className="flex flex-wrap items-center gap-2 flex-1 min-w-0">
          <div className="relative min-w-[170px] flex-1 max-w-xs">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-[#5A6F87]" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search items, GRN, issue..."
              aria-label="Search stock items"
              className="h-8.5 w-full rounded-lg border border-[#D8E2EE] bg-[#F8FAFD] pl-8 pr-3 text-xs text-[#0F2942] placeholder:text-[#5A6F87]/80 focus:border-[#0B2E59] focus:bg-white focus:outline-none"
            />
          </div>

          <SearchableSelect
            ariaLabel="Filter by project"
            size="xs"
            className="w-full sm:w-[205px]"
            placeholder={`All Projects (${db.projects.length})`}
            searchPlaceholder="Search project ID or name..."
            value={projectFilter}
            onChange={setProjectFilter}
            options={[
              { value: '', label: `All Projects (${db.projects.length})` },
              ...db.projects.map((p) => ({
                value: p.projectId,
                label: `${p.projectId} — ${p.projectName}`,
                keywords: `${p.projectId} ${p.projectName}`,
              })),
            ]}
          />

          <SearchableSelect
            id="dash-location"
            ariaLabel="Filter by location"
            size="xs"
            menuAlign="right"
            className="w-full sm:w-[190px]"
            placeholder="All Locations"
            searchPlaceholder="Search location..."
            value={locationFilter}
            onChange={setLocationFilter}
            options={[
              { value: '', label: 'All Locations' },
              ...(db.locations || []).map((loc) => ({
                value: loc.locationId,
                label: `${formatLocationLabel(loc)}${loc.activeStatus === 'Inactive' ? ' (Inactive)' : ''}`,
                keywords: `${loc.locationId} ${loc.locationCode || ''} ${loc.locationName}`,
              })),
              { value: UNSPECIFIED_LOCATION_FILTER, label: UNSPECIFIED_LOCATION_LABEL },
            ]}
          />

          <button
            type="button"
            onClick={() => setShowDateFilters((v) => !v)}
            className={`inline-flex h-8.5 items-center gap-1.5 rounded-lg border px-2.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
              showDateFilters || dateFrom || dateTo
                ? 'border-[#0B2E59] bg-[#E8F1FC] text-[#0B2E59]'
                : 'border-[#D8E2EE] bg-white text-[#0F2942] hover:bg-[#F8FAFD]'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>{dateFrom || dateTo ? `${dateFrom || '...'} → ${dateTo || '...'}` : 'Date Filter'}</span>
          </button>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={() => {
                setProjectFilter('');
                setLocationFilter('');
                setSearchQuery('');
                setDateFrom('');
                setDateTo('');
                setShowDateFilters(false);
                setStockFilter('all');
              }}
              className="inline-flex h-8.5 items-center gap-1 rounded-lg border border-[#D8E2EE] bg-white px-2.5 text-xs font-medium text-[#0F2942] hover:bg-[#F8FAFD] whitespace-nowrap shrink-0"
            >
              <RotateCcw className="h-3 w-3" />
              <span>Reset</span>
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={() => setCurrentTab(currentTab === 'overview' ? 'insights' : 'overview')}
          className="inline-flex h-8.5 items-center gap-1.5 rounded-lg bg-[#0B2E59] px-3 text-xs font-semibold text-white hover:bg-[#12417A] whitespace-nowrap shrink-0"
        >
          <span>{currentTab === 'overview' ? 'View Detailed Insights' : 'Back to Dashboard Hub'}</span>
          <ArrowRight className="h-3.5 w-3.5 text-[#F5B800]" />
        </button>
      </div>

      {/* Expandable Date Range Bar */}
      {(showDateFilters || dateFrom || dateTo) && (
        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-[#D8E2EE] bg-white px-4 py-3">
          <div>
            <label htmlFor="dash-from" className="mb-1 block text-[11px] font-medium text-[#5A6F87]">
              From Date
            </label>
            <input
              id="dash-from"
              type="date"
              value={dateFrom}
              onChange={(e) => setDateFrom(e.target.value)}
              className="h-8 rounded-lg border border-[#D8E2EE] bg-[#F8FAFD] px-2.5 text-xs text-[#0F2942] focus:border-[#0B2E59] focus:outline-none"
            />
          </div>
          <div>
            <label htmlFor="dash-to" className="mb-1 block text-[11px] font-medium text-[#5A6F87]">
              To Date
            </label>
            <input
              id="dash-to"
              type="date"
              value={dateTo}
              onChange={(e) => setDateTo(e.target.value)}
              className="h-8 rounded-lg border border-[#D8E2EE] bg-[#F8FAFD] px-2.5 text-xs text-[#0F2942] focus:border-[#0B2E59] focus:outline-none"
            />
          </div>
        </div>
      )}

      {/* 4 Pastel Tinted KPI Cards (exact palette from attached mockups) */}
      <section aria-label="Overview Metrics" className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {/* Card 1: Total Items (Blue tint) */}
        <button
          type="button"
          onClick={() => onNavigate('item-master')}
          className="flex items-center gap-4 rounded-xl border border-[#C6DCF7] bg-[#E8F1FC] px-5 py-4 text-left transition-all hover:border-[#1D4ED8]/50 hover:shadow-xs"
        >
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-[#0D47A1]">
            <Box className="h-9 w-9" strokeWidth={2} />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#0F2942]/80">Total Items</p>
            <p className="mt-0.5 font-mono text-2xl font-extrabold tabular-nums tracking-tight text-[#0B2E59] sm:text-[1.7rem]">
              {metrics.activeItems.toLocaleString('en-IN')}
            </p>
          </div>
        </button>

        {/* Card 2: Total Stock Value (Green tint) */}
        <button
          type="button"
          onClick={() => onNavigate('stock-register')}
          className="flex items-center gap-4 rounded-xl border border-[#C3E6CE] bg-[#E7F5EC] px-5 py-4 text-left transition-all hover:border-[#15803D]/50 hover:shadow-xs"
        >
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-[#15803D]">
            <Warehouse className="h-9 w-9" strokeWidth={2} />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#0F2942]/80">Total Stock Value</p>
            <p className="mt-0.5 truncate font-mono text-2xl font-extrabold tabular-nums tracking-tight text-[#0B2E59] sm:text-[1.55rem]">
              {formatInrCurrency(metrics.totalStockValue)}
            </p>
          </div>
        </button>

        {/* Card 3: In Stock Items (Yellow tint) */}
        <button
          type="button"
          onClick={() => {
            setCurrentTab('overview');
            setStockFilter('healthy');
          }}
          className="flex items-center gap-4 rounded-xl border border-[#F6DF9A] bg-[#FEF6E0] px-5 py-4 text-left transition-all hover:border-[#D97706]/50 hover:shadow-xs"
        >
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[#15803D] text-white shadow-2xs">
            <CheckCircle2 className="h-7 w-7" strokeWidth={2.5} />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#0F2942]/80">In Stock Items</p>
            <p className="mt-0.5 font-mono text-2xl font-extrabold tabular-nums tracking-tight text-[#0B2E59] sm:text-[1.7rem]">
              {metrics.healthyItems.length.toLocaleString('en-IN')}
            </p>
          </div>
        </button>

        {/* Card 4: Low Stock Items (Red tint) */}
        <button
          type="button"
          onClick={() => (onOpenReport ? onOpenReport('low-stock') : onNavigate('reports'))}
          className="flex items-center gap-4 rounded-xl border border-[#F4C7C7] bg-[#FDECEC] px-5 py-4 text-left transition-all hover:border-[#DC2626]/50 hover:shadow-xs"
        >
          <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl text-[#DC2626]">
            <AlertTriangle className="h-9 w-9" strokeWidth={2.2} />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-semibold text-[#0F2942]/80">Low Stock Items</p>
            <p className="mt-0.5 font-mono text-2xl font-extrabold tabular-nums tracking-tight text-[#0B2E59] sm:text-[1.7rem]">
              {metrics.lowStockItems.length.toLocaleString('en-IN')}
            </p>
          </div>
        </button>
      </section>

      {currentTab === 'overview' ? (
        <>
          {/* 2-Column Core Hub Row: Stock Management Modules (3x2) + Quick Reports */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Stock Management Modules Card */}
            <section className="overflow-hidden rounded-xl border border-[#D8E2EE] bg-white shadow-2xs lg:col-span-8">
              <div className="flex items-center gap-2.5 bg-[#0B2E59] px-5 py-3 text-white">
                <BarChart3 className="h-5 w-5 text-[#F5B800]" />
                <h2 className="text-sm font-bold tracking-tight">Stock Management Modules</h2>
              </div>
              <div className="grid grid-cols-1 gap-3.5 p-4 sm:grid-cols-2 xl:grid-cols-3">
                {moduleCards.map((mod) => {
                  const Icon = mod.icon;
                  return (
                    <button
                      key={mod.id}
                      type="button"
                      onClick={mod.onClick}
                      className="group flex items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-white px-4 py-4 text-left transition-all hover:border-[#0B2E59]/45 hover:bg-[#F8FAFD] hover:shadow-xs"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <span
                          className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-white shadow-xs ${mod.circleClass}`}
                        >
                          <Icon className="h-5 w-5" />
                        </span>
                        <div className="min-w-0">
                          <p className="truncate text-sm font-bold text-[#0B2E59]">{mod.title}</p>
                          <p className="mt-0.5 text-[11px] leading-snug text-[#5A6F87]">
                            {mod.subtitle}
                          </p>
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-[#0B2E59]/60 transition-transform group-hover:translate-x-0.5 group-hover:text-[#0B2E59]" />
                    </button>
                  );
                })}
              </div>
            </section>

            {/* Quick Reports Card */}
            <section className="overflow-hidden rounded-xl border border-[#D8E2EE] bg-white shadow-2xs lg:col-span-4">
              <div className="flex items-center gap-2.5 bg-[#0B2E59] px-5 py-3 text-white">
                <ListChecks className="h-5 w-5 text-[#F5B800]" />
                <h2 className="text-sm font-bold tracking-tight">Quick Reports</h2>
              </div>
              <div className="divide-y divide-[#E6EDF5]">
                {quickReportLinks.map((rep) => {
                  const Icon = rep.icon;
                  return (
                    <button
                      key={rep.key}
                      type="button"
                      onClick={() => (onOpenReport ? onOpenReport(rep.key) : onNavigate('reports'))}
                      className="group flex w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors hover:bg-[#F4F7FB]"
                    >
                      <span className="flex min-w-0 items-center gap-3">
                        <Icon className={`h-4.5 w-4.5 shrink-0 ${rep.iconClass}`} />
                        <span className="truncate text-xs font-semibold text-[#0F2942] group-hover:text-[#0B2E59]">
                          {rep.label}
                        </span>
                      </span>
                      <ChevronRight className="h-4 w-4 shrink-0 text-[#0B2E59]/55 transition-transform group-hover:translate-x-0.5 group-hover:text-[#0B2E59]" />
                    </button>
                  );
                })}
              </div>
            </section>
          </div>

          {/* 2-Column Row from 9-Screen Mockup: Stock Trend Line Chart + Quick Actions */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <section className="rounded-xl border border-[#D8E2EE] bg-white p-5 shadow-2xs lg:col-span-8">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-bold text-[#0B2E59]">Stock Trend</h2>
                  <p className="text-xs text-[#5A6F87]">
                    {groupedMovementData.mode === 'monthly'
                      ? 'Monthly closing balance and outward dispatch movement'
                      : 'Category-wise stock balance and outward movement'}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs text-[#5A6F87]">
                  <Calendar className="h-3.5 w-3.5 text-[#0B2E59]" />
                  {dateFrom || dateTo ? 'Filtered' : 'Live Ledger'}
                </span>
              </div>
              <div className="relative mt-4 h-56">
                <canvas
                  ref={trendLineChartRef}
                  data-testid="chart-stock-trend"
                  className={hasGroupedData ? '' : 'opacity-0 pointer-events-none'}
                />
                {!hasGroupedData && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center rounded-xl border border-dashed border-[#D8E2EE] bg-[#F8FAFD] p-4 text-center">
                    <p className="text-xs font-semibold text-[#0B2E59]">
                      No stock movement recorded yet
                    </p>
                    <p className="mt-1 max-w-sm text-[11px] text-[#5A6F87]">
                      Record Opening Stock or confirm an Inward GRN to plot the Stock Trend chart.
                    </p>
                  </div>
                )}
              </div>
            </section>

            <section className="rounded-xl border border-[#D8E2EE] bg-white p-5 shadow-2xs lg:col-span-4">
              <h2 className="text-sm font-bold text-[#0B2E59]">Quick Actions</h2>
              <p className="mt-0.5 text-xs text-[#5A6F87]">Jump directly to daily stock tasks</p>
              <div className="mt-4 space-y-2.5">
                {[
                  {
                    label: 'Add Stock',
                    circleClass: 'bg-[#16A34A]',
                    icon: PackagePlus,
                    onClick: () => onNavigate('inwards'),
                  },
                  {
                    label: 'Issue Material',
                    circleClass: 'bg-[#F5B800]',
                    icon: ClipboardList,
                    onClick: () => onNavigate('outwards'),
                  },
                  {
                    label: 'Stock Transfer',
                    circleClass: 'bg-[#1D4ED8]',
                    icon: ArrowLeftRight,
                    onClick: () => (onOpenTransferTab ? onOpenTransferTab('') : onNavigate('outwards')),
                  },
                  {
                    label: 'View Reports',
                    circleClass: 'bg-[#7C3AED]',
                    icon: BarChart3,
                    onClick: () => onNavigate('reports'),
                  },
                ].map((act) => {
                  const Icon = act.icon;
                  return (
                    <button
                      key={act.label}
                      type="button"
                      onClick={act.onClick}
                      className="group flex w-full items-center justify-between gap-3 rounded-xl border border-[#E2E8F0] bg-[#FAFBFD] px-3.5 py-2.5 text-left transition-all hover:border-[#0B2E59]/40 hover:bg-[#E8F1FC]/45"
                    >
                      <span className="flex items-center gap-3">
                        <span
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-full text-white ${act.circleClass}`}
                        >
                          <Icon className="h-4 w-4" />
                        </span>
                        <span className="text-xs font-bold text-[#0B2E59]">{act.label}</span>
                      </span>
                      <ChevronRight className="h-4 w-4 text-[#5A6F87] transition-transform group-hover:translate-x-0.5 group-hover:text-[#0B2E59]" />
                    </button>
                  );
                })}
              </div>
            </section>
          </div>

          {/* Centerpiece Full-Width Stock Items Card */}
          <section className="overflow-hidden rounded-xl border border-[#D8E2EE] bg-white shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2 px-5 pt-4 pb-2">
              <h2 className="text-sm font-semibold text-[#0B2E59]">Stock items</h2>
              <div className="flex items-center gap-3">
                <div className="relative md:hidden">
                  <Search className="pointer-events-none absolute left-2.5 top-2 h-3.5 w-3.5 text-[#94A3B8]" />
                  <input
                    type="text"
                    value={searchQuery}
                    onChange={(e) => setSearchQuery(e.target.value)}
                    placeholder="Filter items..."
                    aria-label="Filter stock items"
                    className="h-7.5 w-36 rounded-lg border border-[#D8E2EE] bg-[#F8FAFC] pl-7 pr-2 text-xs text-[#0F2942]"
                  />
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('stock-register')}
                  className="inline-flex items-center gap-1 text-xs font-semibold text-[#12417A] hover:underline whitespace-nowrap"
                >
                  <span>View all</span>
                  <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>

            {/* Underline Status Filter Bar */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EFF3F8] px-5">
              <div role="tablist" aria-label="Stock item status filter" className="flex items-center gap-5 overflow-x-auto">
                {[
                  { id: 'all' as const, label: 'All', count: itemSummary.length },
                  { id: 'healthy' as const, label: 'In stock', count: metrics.healthyItems.length },
                  { id: 'low' as const, label: 'Low', count: metrics.lowStockOnly.length },
                  { id: 'out' as const, label: 'Out', count: metrics.outOfStockOnly.length },
                ].map((tab) => {
                  const isActive = stockFilter === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={isActive}
                      onClick={() => setStockFilter(tab.id)}
                      className={`inline-flex items-center gap-1.5 border-b-2 py-2.5 text-xs transition-colors whitespace-nowrap shrink-0 ${
                        isActive
                          ? 'border-[#0B2E59] font-semibold text-[#0B2E59]'
                          : 'border-transparent font-medium text-[#5A6F87] hover:text-[#0B2E59]'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span className="font-mono text-[11px] tabular-nums text-[#94A3B8]">
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <span className="hidden text-[11px] text-[#5A6F87] sm:inline">
                Showing {visibleStockRows.length} of {filteredStockRows.length} item(s)
              </span>
            </div>

            {/* Clean Compact Stock Item Rows */}
            <div className="divide-y divide-[#EFF3F8]">
              {visibleStockRows.length === 0 ? (
                <div className="flex flex-col items-center justify-center px-5 py-10 text-center">
                  <p className="text-xs font-semibold text-[#0B2E59]">
                    No matching stock items found
                  </p>
                  <p className="mt-1 text-xs text-[#5A6F87]">
                    Adjust your status tab, project selection, or search query to inspect inventory balances.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setStockFilter('all');
                      setSearchQuery('');
                      setProjectFilter('');
                      setLocationFilter('');
                    }}
                    className="mt-3 h-8 rounded-lg border border-[#D8E2EE] bg-white px-3 text-xs font-medium text-[#0B2E59] hover:bg-[#F8FAFC]"
                  >
                    Show All Items
                  </button>
                </div>
              ) : (
                visibleStockRows.map((row) => {
                  const statusColor =
                    row.status === 'Healthy'
                      ? 'text-[#15803D]'
                      : row.status === 'Low Stock'
                        ? 'text-[#D97706]'
                        : 'text-[#DC2626]';

                  return (
                    <button
                      key={row.itemId}
                      type="button"
                      onClick={() => onNavigate('stock-register')}
                      className="flex w-full items-center justify-between gap-4 px-5 py-3 text-left transition-colors hover:bg-[#F8FAFC]"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <Box className="h-3.5 w-3.5 shrink-0 text-[#94A3B8]" />
                        <span className="truncate text-xs font-medium text-[#0F2942]">
                          {row.itemName}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-[#5A6F87]">
                          {row.itemCode}
                        </span>
                        <span className="hidden truncate text-[11px] text-[#94A3B8] sm:inline">
                          {row.categoryName}
                        </span>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <span className={`font-mono text-xs font-semibold tabular-nums ${statusColor}`}>
                          {formatQty(row.closingStock)} {row.unit}
                        </span>
                        {!projectFilter && (row.inTransitOutQty || 0) > 0 && (
                          <span className="hidden font-mono text-[11px] tabular-nums text-[#4338CA] sm:inline">
                            · {formatQty(row.inTransitOutQty)} in transit
                          </span>
                        )}
                        {projectFilter &&
                          ((row.inTransitOutQty || 0) > 0 || (row.inTransitInQty || 0) > 0) && (
                            <span className="hidden font-mono text-[11px] tabular-nums text-[#4338CA] sm:inline">
                              · {formatQty(row.inTransitOutQty)} out / {formatQty(row.inTransitInQty)}{' '}
                              in transit
                            </span>
                          )}
                        {row.status !== 'Healthy' && (
                          <span className={`hidden text-[11px] font-medium sm:inline ${statusColor}`}>
                            · {row.status}
                          </span>
                        )}
                      </div>
                    </button>
                  );
                })
              )}
            </div>

            {filteredStockRows.length > 12 && (
              <div className="flex items-center justify-between border-t border-[#EFF3F8] bg-[#FAFBFD] px-5 py-2.5 text-xs">
                <span className="text-[#5A6F87]">
                  Displaying {visibleStockRows.length} of {filteredStockRows.length} items
                </span>
                <button
                  type="button"
                  onClick={() => setShowAllItems((v) => !v)}
                  className="font-semibold text-[#12417A] hover:underline"
                >
                  {showAllItems ? 'Show top 12' : `Show all ${filteredStockRows.length} items`}
                </button>
              </div>
            )}
          </section>

          {/* Operational Review & Summary Strip below main Stock Items list */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            <section className="rounded-xl border border-[#D8E2EE] bg-white p-5 lg:col-span-7">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#0B2E59]">
                    Transactions Ready for Review
                  </h2>
                  <p className="text-xs text-[#5A6F87]">
                    Pending material issues, transfers, draft GRNs, and low-stock items
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('outwards')}
                  className="text-xs font-semibold text-[#12417A] hover:underline whitespace-nowrap"
                >
                  Open Outwards
                </button>
              </div>

              <div className="mt-3 overflow-x-auto">
                <table className="w-full border-collapse text-left text-xs">
                  <thead>
                    <tr className="border-b border-[#D8E2EE] text-[#5A6F87]">
                      <th className="py-2 pr-2 font-medium">No</th>
                      <th className="py-2 pr-2 font-medium">Reference</th>
                      <th className="py-2 pr-2 font-medium">Type</th>
                      <th className="py-2 text-right font-medium">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-[#EFF3F8]">
                    {incomingPreviewQueue.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="py-6 text-center text-[#5A6F87]">
                          All requisitions and GRNs are processed cleanly.
                        </td>
                      </tr>
                    ) : (
                      incomingPreviewQueue.map((row, idx) => (
                        <tr key={row.id} className="hover:bg-[#F8FAFC]">
                          <td className="py-2.5 pr-2 font-mono tabular-nums text-[#5A6F87]">
                            {idx + 1}
                          </td>
                          <td className="py-2.5 pr-2">
                            {row.transfer ? (
                              <button
                                type="button"
                                onClick={() => setSelectedTransfer(row.transfer!)}
                                className="font-mono font-semibold text-[#12417A] underline decoration-[#12417A]/35 underline-offset-2 hover:text-[#0B2E59] hover:decoration-[#0B2E59]"
                              >
                                {row.code}
                              </button>
                            ) : (
                              <p className="font-mono font-semibold text-[#0B2E59]">{row.code}</p>
                            )}
                            <p className="max-w-[240px] truncate text-[11px] text-[#5A6F87]">
                              {row.detail}
                            </p>
                          </td>
                          <td className="py-2.5 pr-2 text-[#475569]">{row.type}</td>
                          <td className="py-2.5 text-right">
                            <button
                              type="button"
                              onClick={() => {
                                if (row.transfer && onOpenTransferTab) {
                                  onOpenTransferTab(row.transfer.transferNumber);
                                } else if (row.reportKey && onOpenReport) {
                                  onOpenReport(row.reportKey);
                                } else {
                                  onNavigate(row.targetTab);
                                }
                              }}
                              className="inline-flex h-7 items-center gap-1 rounded-md border border-[#D8E2EE] bg-white px-2.5 text-[11px] font-semibold text-[#0B2E59] hover:border-[#12417A] hover:bg-[#E8F1FC] whitespace-nowrap shrink-0"
                            >
                              <FileCheck2 className="h-3 w-3 text-[#12417A]" />
                              <span>Review</span>
                            </button>
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </section>

            <section className="flex flex-col justify-between rounded-xl border border-[#D8E2EE] bg-white p-5 lg:col-span-5">
              <div>
                <div className="flex items-center justify-between gap-2">
                  <h2 className="text-sm font-semibold text-[#0B2E59]">Inventory Movement Summary</h2>
                  <button
                    type="button"
                    onClick={() => setCurrentTab('insights')}
                    className="text-xs font-semibold text-[#12417A] hover:underline whitespace-nowrap"
                  >
                    Open Insights
                  </button>
                </div>
                <p className="mt-0.5 text-xs text-[#5A6F87]">
                  Ledger totals across active projects and categories
                </p>

                <dl className="mt-4 divide-y divide-[#EFF3F8] text-xs">
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-[#5A6F87]">Opening Stock Baseline</dt>
                    <dd className="font-mono font-semibold tabular-nums text-[#0B2E59]">
                      {formatQty(metrics.totalOpeningQty)} units
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-[#5A6F87]">Total Confirmed Inward</dt>
                    <dd className="font-mono font-semibold tabular-nums text-[#15803D]">
                      +{formatQty(metrics.totalInwardQty)} units
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-[#5A6F87]">Transfer In (Received)</dt>
                    <dd className="font-mono font-semibold tabular-nums text-[#0D9488]">
                      +{formatQty(metrics.totalTransferInQty)} units
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-[#5A6F87]">Total Dispatched Outward</dt>
                    <dd className="font-mono font-semibold tabular-nums text-[#12417A]">
                      −{formatQty(metrics.totalOutwardQty)} units
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-[#5A6F87]">Transfer Out (Dispatched)</dt>
                    <dd className="font-mono font-semibold tabular-nums text-[#4338CA]">
                      −{formatQty(metrics.totalTransferOutQty)} units
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-[#5A6F87]">In-Transit Stock</dt>
                    <dd className="font-mono font-semibold tabular-nums text-[#4338CA]">
                      {projectFilter
                        ? `${formatQty(metrics.totalInTransitOutQty)} out · ${formatQty(metrics.totalInTransitInQty)} in`
                        : `${formatQty(metrics.totalInTransitOutQty)} units`}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-[#5A6F87]">
                      {projectFilter
                        ? 'Available On-Hand (Excl. Transit)'
                        : 'Consolidated (On-Hand + Transit)'}
                    </dt>
                    <dd className="font-mono font-semibold tabular-nums text-[#0B2E59]">
                      {formatQty(metrics.totalConsolidatedQty)} units
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-[#5A6F87]">Confirmed GRN Spend</dt>
                    <dd className="font-mono font-semibold tabular-nums text-[#0B2E59]">
                      {formatInrCurrency(metrics.totalInwardSpend)}
                    </dd>
                  </div>
                  <div className="flex items-center justify-between py-2">
                    <dt className="text-[#5A6F87]">Active Categories / Variants</dt>
                    <dd className="font-mono font-semibold tabular-nums text-[#0B2E59]">
                      {metrics.totalCategories} cat · {metrics.activeVariants} var
                    </dd>
                  </div>
                </dl>
              </div>
            </section>
          </div>
        </>
      ) : (
        /* Insights & Analytics Sub-View */
        <div className="space-y-5">
          {/* Status Breakdown Strip */}
          <section className="rounded-xl border border-[#D8E2EE] bg-white p-5">
            <h2 className="mb-3 text-sm font-semibold text-[#0B2E59]">Operational Status Breakdown</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
              {statusBreakdownCards.map((card) => {
                const Icon = card.icon;
                return (
                  <button
                    key={card.label}
                    type="button"
                    onClick={card.onClick}
                    className={`flex flex-col items-center justify-between rounded-xl border bg-white px-3 py-3 text-center transition-colors ${card.borderClass}`}
                  >
                    <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#0F2942]">
                      <Icon className={`h-3.5 w-3.5 shrink-0 ${card.iconClass}`} />
                      <span className="truncate">{card.label}</span>
                    </span>
                    <span className="mt-2 font-mono text-xl font-bold tabular-nums text-[#0B2E59]">
                      {card.count}
                    </span>
                    <span className="mt-1 text-[10px] text-[#5A6F87]">{card.pctText}</span>
                  </button>
                );
              })}
            </div>
          </section>

          {/* 4 Charts Grid */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            <section className="rounded-xl border border-[#D8E2EE] bg-white p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#0B2E59]">
                    Opening, Inward, Transfer &amp; Outward Flow
                  </h2>
                  <p className="text-xs text-[#5A6F87]">
                    {groupedMovementData.mode === 'monthly'
                      ? 'Monthly movement trends including inter-project transfers'
                      : 'Category-wise inventory position breakdown'}
                  </p>
                </div>
                <span className="inline-flex items-center gap-1 text-xs text-[#5A6F87]">
                  <Calendar className="h-3.5 w-3.5 text-[#12417A]" />
                  {dateFrom || dateTo ? 'Filtered Period' : 'All Periods'}
                </span>
              </div>
              <div className="relative mt-4 h-60">
                <canvas
                  ref={groupedFlowChartRef}
                  data-testid="chart-monthly"
                  className={hasGroupedData ? '' : 'opacity-0 pointer-events-none'}
                />
                {!hasGroupedData && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center rounded-xl border border-dashed border-[#D8E2EE] bg-[#F8FAFC] p-4 text-center">
                    <p className="text-xs font-semibold text-[#0B2E59]">No inventory movement recorded yet</p>
                    <p className="mt-1 max-w-sm text-[11px] text-[#5A6F87]">
                      Add Opening Stock or confirm an Inward GRN to plot stock movements here.
                    </p>
                  </div>
                )}
              </div>
            </section>

            <section className="rounded-xl border border-[#D8E2EE] bg-white p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#0B2E59]">Category Stock Split</h2>
                  <p className="text-xs text-[#5A6F87]">{metrics.activeItems} Active Catalog Items</p>
                </div>
                <button
                  type="button"
                  onClick={() => onNavigate('category-master')}
                  className="text-xs font-semibold text-[#12417A] hover:underline whitespace-nowrap"
                >
                  Categories
                </button>
              </div>
              <div className="relative mt-4 h-60">
                <canvas
                  ref={catChartRef}
                  data-testid="chart-category"
                  className={hasCategoryData ? '' : 'opacity-0 pointer-events-none'}
                />
                {!hasCategoryData && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center rounded-xl border border-dashed border-[#D8E2EE] bg-[#F8FAFC] p-4 text-center">
                    <p className="text-xs font-semibold text-[#0B2E59]">No category balances yet</p>
                    <p className="mt-1 text-[11px] text-[#5A6F87]">
                      Add Opening Stock or confirm a GRN to populate category distribution.
                    </p>
                  </div>
                )}
              </div>
            </section>

            <section className="rounded-xl border border-[#D8E2EE] bg-white p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#0B2E59]">Project-wise Stock in Hand</h2>
                  <p className="text-xs text-[#5A6F87]">Segregated balance per program site</p>
                </div>
                <span className="font-mono text-xs font-semibold tabular-nums text-[#12417A]">
                  {metrics.totalProjects} projects
                </span>
              </div>
              <div className="relative mt-4 h-60">
                <canvas
                  ref={projChartRef}
                  data-testid="chart-project"
                  className={hasProjectData ? '' : 'opacity-0 pointer-events-none'}
                />
                {!hasProjectData && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center rounded-xl border border-dashed border-[#D8E2EE] bg-[#F8FAFC] p-4 text-center">
                    <p className="text-xs font-semibold text-[#0B2E59]">No project stock balances yet</p>
                    <p className="mt-1 max-w-xs text-[11px] text-[#5A6F87]">
                      Project balances remain isolated once opening entries or GRNs are posted.
                    </p>
                  </div>
                )}
              </div>
            </section>

            <section className="rounded-xl border border-[#D8E2EE] bg-white p-5">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <h2 className="text-sm font-semibold text-[#0B2E59]">Top Issued Items</h2>
                  <p className="text-xs text-[#5A6F87]">Highest dispatched material quantities</p>
                </div>
                <span className="font-mono text-xs font-semibold tabular-nums text-[#12417A]">
                  {metrics.totalOutwardQty.toLocaleString('en-IN')} issued
                </span>
              </div>
              <div className="relative mt-4 h-60">
                <canvas
                  ref={topItemsChartRef}
                  data-testid="chart-top-issued"
                  className={hasTopIssuedData ? '' : 'opacity-0 pointer-events-none'}
                />
                {!hasTopIssuedData && (
                  <div className="absolute inset-0 flex flex-col items-center justify-center rounded-xl border border-dashed border-[#D8E2EE] bg-[#F8FAFC] p-4 text-center">
                    <p className="text-xs font-semibold text-[#0B2E59]">No dispatched items recorded yet</p>
                    <p className="mt-1 max-w-xs text-[11px] text-[#5A6F87]">
                      Dispatched material requisitions will rank top-issued equipment here.
                    </p>
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* Low Stock & Reorder Alerts Table */}
          <section className="rounded-xl border border-[#D8E2EE] bg-white p-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-sm font-semibold text-[#0B2E59]">Low Stock &amp; Reorder Alerts</h2>
                <p className="text-xs text-[#5A6F87]">
                  Items at or below Minimum / Reorder Stock Level
                  {metrics.lowStockVariants.length > 0
                    ? ` · ${metrics.lowStockVariants.length} variant balance(s) flagged`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => (onOpenReport ? onOpenReport('low-stock') : onNavigate('reports'))}
                className="text-xs font-semibold text-[#12417A] hover:underline whitespace-nowrap"
              >
                Open Low Stock Report
              </button>
            </div>

            <div className="mt-4 overflow-x-auto">
              <table className="w-full border-collapse text-left text-xs">
                <thead>
                  <tr className="border-b border-[#D8E2EE] text-[#5A6F87]">
                    <th className="py-2.5 pr-4 font-medium">Item Code</th>
                    <th className="py-2.5 pr-4 font-medium">Item Name</th>
                    <th className="py-2.5 pr-4 font-medium">Category</th>
                    <th className="py-2.5 pr-4 text-right font-medium">In-Transit</th>
                    <th className="py-2.5 pr-4 text-right font-medium">Stock in Hand</th>
                    <th className="py-2.5 pr-4 text-right font-medium">Min Level</th>
                    <th className="py-2.5 pr-4 text-right font-medium">Reorder Level</th>
                    <th className="py-2.5 font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#EFF3F8]">
                  {metrics.lowStockItems.length === 0 ? (
                    <tr>
                      <td colSpan={8} className="py-6 text-center text-[#5A6F87]">
                        All active items are above reorder thresholds.
                      </td>
                    </tr>
                  ) : (
                    metrics.lowStockItems.map((item) => (
                      <tr key={item.itemId} className="hover:bg-[#F8FAFC]">
                        <td className="py-2.5 pr-4 font-mono text-[#5A6F87]">{item.itemCode}</td>
                        <td className="py-2.5 pr-4 font-medium text-[#0B2E59]">{item.itemName}</td>
                        <td className="py-2.5 pr-4 text-[#475569]">{item.categoryName}</td>
                        <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-[#4338CA]">
                          {projectFilter
                            ? `${formatQty(item.inTransitOutQty)} out / ${formatQty(item.inTransitInQty)} in`
                            : (item.inTransitOutQty || 0) > 0
                              ? `${formatQty(item.inTransitOutQty)} ${item.unit}`
                              : '0'}
                        </td>
                        <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-[#0B2E59]">
                          {formatQty(item.closingStock)} {item.unit}
                        </td>
                        <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-[#5A6F87]">
                          {item.minStockLevel}
                        </td>
                        <td className="py-2.5 pr-4 text-right font-mono tabular-nums text-[#5A6F87]">
                          {item.reorderLevel}
                        </td>
                        <td className="py-2.5">
                          <span
                            className={`inline-flex items-center gap-1 font-medium ${
                              item.status === 'Out of Stock' ? 'text-[#DC2626]' : 'text-[#D97706]'
                            }`}
                          >
                            <AlertTriangle className="h-3.5 w-3.5" />
                            {item.status}
                          </span>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </section>
        </div>
      )}

      <TransferDetailModal
        transfer={selectedTransfer}
        onClose={() => setSelectedTransfer(null)}
        projectNameById={projectMap}
        auditLogs={db.auditLogs}
        onOpenTransferTab={onOpenTransferTab}
        onOpenOutwardIssue={onOpenOutwardIssue}
      />
    </div>
  );
}
