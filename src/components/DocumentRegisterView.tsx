import { useMemo, useState } from 'react';
import { ExternalLink, FolderTree, Search } from 'lucide-react';
import type { OperatorIdentity, StockDatabase } from '../types/inventory';
import { getSafeDocumentHref } from '../utils/outwardSheetSync';
import { hasGranularPermission } from '../utils/userPermissions';
import { SearchableSelect } from './SearchableSelect';

interface DocumentRegisterViewProps {
  db: StockDatabase;
  currentUser?: OperatorIdentity;
}

const DRIVE_FOLDERS = [
  'Stock Management/Database/Stock Register',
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

export function DocumentRegisterView({ db, currentUser }: DocumentRegisterViewProps) {
  const [search, setSearch] = useState('');
  const [docType, setDocType] = useState('');
  const canViewDocuments = !currentUser || hasGranularPermission(currentUser, 'documents.view');

  const projectMap = useMemo(
    () => new Map(db.projects.map((p) => [p.projectId, p.projectName])),
    [db.projects],
  );

  const filtered = useMemo(() => {
    if (!canViewDocuments) return [];
    const q = search.trim().toLowerCase();
    return db.documents.filter((d) => {
      if (docType && d.documentType !== docType) return false;
      if (!q) return true;
      const liveProjectName = (d.projectId && projectMap.get(d.projectId)) || d.projectName;
      return `${d.documentId} ${d.documentNumber} ${liveProjectName} ${d.originalFileName}`
        .toLowerCase()
        .includes(q);
    });
  }, [canViewDocuments, db.documents, search, docType, projectMap]);

  if (!canViewDocuments) {
    return (
      <div className="rounded-2xl border border-amber-200 bg-amber-50 p-6 text-sm text-amber-900">
        <p className="font-bold">Access Restricted</p>
        <p className="mt-1 text-xs text-amber-800">
          You do not have <span className="font-semibold">Document Register View</span> permission. Contact an administrator if you need access.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 rounded-2xl border border-slate-200/90 bg-white p-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <h1 className="text-xl font-bold text-[#0B2E59]">Document Register &amp; Drive Archive</h1>
          <p className="text-xs text-slate-500">
            Indexed Purchase Orders, GRNs, Requisitions &amp; Dispatch PDFs with extraction and review status
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <SearchableSelect
            ariaLabel="Filter by Document Type"
            size="compact"
            className="w-52"
            placeholder="All Document Types"
            searchPlaceholder="Search document type..."
            value={docType}
            onChange={setDocType}
            options={[
              { value: '', label: 'All Document Types' },
              { value: 'Purchase Order', label: 'Purchase Order' },
              { value: 'GRN', label: 'GRN' },
              { value: 'Requisition', label: 'Requisition' },
              { value: 'Materials Dispatch', label: 'Materials Dispatch' },
              { value: 'Inter-Project Transfer', label: 'Inter-Project Transfer' },
            ]}
          />
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-2.5 h-3.5 w-3.5 text-slate-400" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search document #, project..."
              aria-label="Search Document Register"
              className="h-9 w-56 rounded-lg border border-slate-300 pl-8 pr-3 text-xs"
            />
          </div>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-12">
        <aside className="rounded-2xl border border-slate-200/90 bg-white p-5 lg:col-span-4">
          <div className="flex items-center gap-2 text-sm font-semibold text-[#0B2E59]">
            <FolderTree className="h-4 w-4 text-[#0B2E59]" />
            <span>Drive Folder Hierarchy</span>
          </div>
          <ul className="mt-3 space-y-1.5 font-mono text-[11px] text-slate-600">
            {DRIVE_FOLDERS.map((folder) => (
              <li key={folder} className="rounded bg-slate-50 px-2.5 py-1.5">
                {folder}
              </li>
            ))}
          </ul>
        </aside>

        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 lg:col-span-8">
          <h2 className="text-sm font-semibold text-[#0B2E59]">Registered Documents</h2>
          <div className="mt-4 overflow-x-auto">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-slate-200 text-slate-500">
                  <th className="py-2 pr-3 font-medium">Doc ID</th>
                  <th className="py-2 pr-3 font-medium">Type &amp; No</th>
                  <th className="py-2 pr-3 font-medium">Project</th>
                  <th className="py-2 pr-3 font-medium">Stored File Name</th>
                  <th className="py-2 pr-3 font-medium">Extraction</th>
                  <th className="py-2 pr-3 font-medium">Review</th>
                  <th className="py-2 text-right font-medium">File</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {filtered.map((doc) => (
                  <tr key={doc.documentId} className="hover:bg-slate-50">
                    <td className="py-2.5 pr-3 font-mono text-slate-600">{doc.documentId}</td>
                    <td className="py-2.5 pr-3">
                      <span className="font-medium text-slate-900">{doc.documentType}</span>
                      <span className="block font-mono text-[11px] text-slate-500">
                        {doc.documentNumber} · {doc.documentDate}
                      </span>
                    </td>
                    <td className="py-2.5 pr-3 text-slate-700">
                      {doc.projectId && (
                        <span className="font-mono text-slate-500">{doc.projectId}</span>
                      )}
                      {doc.projectId && ((projectMap.get(doc.projectId) || doc.projectName)) ? ' — ' : ''}
                      {(doc.projectId && projectMap.get(doc.projectId)) ||
                        doc.projectName ||
                        (doc.projectId ? '' : 'Unmatched')}
                    </td>
                    <td className="py-2.5 pr-3 font-mono text-[11px] text-slate-600">
                      {doc.originalFileName}
                    </td>
                    <td className="py-2.5 pr-3 text-slate-700">{doc.extractionStatus}</td>
                    <td className="py-2.5 pr-3 text-slate-700">{doc.reviewStatus}</td>
                    <td className="py-2.5 text-right">
                      {(() => {
                        const safeHref = getSafeDocumentHref(doc.driveUrl);
                        if (safeHref) {
                          return (
                            <a
                              href={safeHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 font-medium text-[#12417A] hover:text-[#0B2E59] hover:underline"
                            >
                              <span>View</span>
                              <ExternalLink className="h-3 w-3" />
                            </a>
                          );
                        }
                        return <span className="text-slate-400">Seed</span>;
                      })()}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      </div>
    </div>
  );
}
