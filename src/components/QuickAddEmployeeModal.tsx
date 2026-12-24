import React, { useEffect, useState } from 'react';
import { AlertCircle, CheckCircle2, UserPlus, X } from 'lucide-react';
import type { EmployeeMaster, SheetSyncStatus } from '../types/inventory';
import { apiRequest } from '../utils/apiClient';
import {
  EMPLOYEE_MASTER_SHEET_NAME,
  validateEmployeeCandidate,
} from '../utils/employeeMaster';

export interface EmployeeSyncMeta {
  sheetSynced?: boolean;
  syncStatus?: SheetSyncStatus;
  syncError?: string;
}

interface QuickAddEmployeeModalProps {
  open: boolean;
  mode: 'create' | 'edit';
  initialEmployeeName?: string;
  employee?: EmployeeMaster | null;
  existingEmployees: EmployeeMaster[];
  onClose: () => void;
  onSaved: (employee: EmployeeMaster, syncMeta: EmployeeSyncMeta) => void | Promise<void>;
}

function suggestNextEmployeeId(existing: EmployeeMaster[]): string {
  let maxNum = 0;
  for (const emp of existing) {
    const m = String(emp.employeeId || '').match(/^MB-EMP-(\d+)$/i);
    if (m) {
      const n = Number(m[1]);
      if (Number.isFinite(n) && n > maxNum) maxNum = n;
    }
  }
  const next = maxNum > 0 ? maxNum + 1 : 101;
  return `MB-EMP-${next}`;
}

export function QuickAddEmployeeModal({
  open,
  mode,
  initialEmployeeName = '',
  employee = null,
  existingEmployees,
  onClose,
  onSaved,
}: QuickAddEmployeeModalProps) {
  const isEdit = mode === 'edit' && Boolean(employee);
  const [employeeId, setEmployeeId] = useState('');
  const [employeeName, setEmployeeName] = useState('');
  const [designation, setDesignation] = useState('');
  const [department, setDepartment] = useState('');
  const [location, setLocation] = useState('');
  const [contact, setContact] = useState('');
  const [activeStatus, setActiveStatus] = useState<'Active' | 'Inactive'>('Active');
  const [remarks, setRemarks] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setSaving(false);
    if (isEdit && employee) {
      setEmployeeId(employee.employeeId);
      setEmployeeName(employee.employeeName);
      setDesignation(employee.designation || '');
      setDepartment(employee.department || '');
      setLocation(employee.location || '');
      setContact(employee.contact || '');
      setActiveStatus(employee.activeStatus === 'Inactive' ? 'Inactive' : 'Active');
      setRemarks(employee.remarks || '');
    } else {
      setEmployeeId(suggestNextEmployeeId(existingEmployees));
      setEmployeeName(initialEmployeeName.trim());
      setDesignation('');
      setDepartment('');
      setLocation('');
      setContact('');
      setActiveStatus('Active');
      setRemarks('');
    }
  }, [open, isEdit, employee, initialEmployeeName, existingEmployees]);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const candidate: Partial<EmployeeMaster> = {
      employeeId: isEdit && employee ? employee.employeeId : employeeId,
      employeeName,
      designation,
      department,
      location,
      contact,
      activeStatus,
      remarks,
    };

    const check = validateEmployeeCandidate({
      candidate,
      existingEmployees,
      excludeEmployeeId: isEdit && employee ? employee.employeeId : undefined,
    });

    if (!check.valid) {
      setError(check.reason || 'Please check employee details.');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        employeeId: String(candidate.employeeId || '').trim(),
        employeeName: String(candidate.employeeName || '').trim(),
        designation: String(candidate.designation || '').trim(),
        department: String(candidate.department || '').trim(),
        location: String(candidate.location || '').trim(),
        contact: String(candidate.contact || '').trim(),
        activeStatus,
        remarks: String(candidate.remarks || '').trim(),
      };

      const res = await apiRequest<EmployeeMaster & EmployeeSyncMeta>(
        isEdit && employee
          ? `/api/masters/employees/${encodeURIComponent(employee.employeeId)}`
          : '/api/masters/employees',
        {
          method: isEdit ? 'PUT' : 'POST',
          body: JSON.stringify(payload),
        },
      );

      const savedEmployee: EmployeeMaster = {
        employeeId: res.employeeId,
        employeeName: res.employeeName,
        designation: res.designation || '',
        department: res.department || '',
        location: res.location || '',
        contact: res.contact || '',
        activeStatus: res.activeStatus === 'Inactive' ? 'Inactive' : 'Active',
        remarks: res.remarks || '',
      };

      await onSaved(savedEmployee, {
        sheetSynced: res.sheetSynced,
        syncStatus: res.syncStatus,
        syncError: res.syncError,
      });
      onClose();
    } catch (err) {
      setError((err as Error).message || 'Failed to save employee.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[120] flex items-center justify-center bg-slate-900/55 p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="quick-emp-modal-title"
      onClick={() => {
        if (!saving) onClose();
      }}
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[#082B50]/10 bg-[#082B50] px-5 py-3.5 text-white">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#F5B800] text-[#082B50]">
              <UserPlus className="h-4 w-4" />
            </span>
            <div>
              <h3 id="quick-emp-modal-title" className="text-sm font-semibold leading-tight">
                {isEdit ? 'Edit Employee' : 'Add New Employee'}
              </h3>
              <p className="text-[11px] text-slate-200">
                Saves to database &amp; updates {EMPLOYEE_MASTER_SHEET_NAME} sheet
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Close employee modal"
            className="rounded-lg p-1.5 text-slate-200 transition hover:bg-white/10 hover:text-white disabled:opacity-50"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700"
            >
              <AlertCircle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="qemp-id" className="mb-1 block text-xs font-medium text-slate-700">
                Employee ID <span className="text-red-600">*</span>
              </label>
              <input
                id="qemp-id"
                required
                disabled={isEdit || saving}
                value={employeeId}
                onChange={(e) => setEmployeeId(e.target.value)}
                placeholder="MB-EMP-105"
                className="h-9 w-full rounded-lg border border-slate-300 px-3 font-mono text-xs text-slate-900 focus:border-[#082B50] focus:outline-none focus:ring-2 focus:ring-[#082B50]/15 disabled:bg-slate-100 disabled:text-slate-500"
              />
            </div>

            <div>
              <label htmlFor="qemp-status" className="mb-1 block text-xs font-medium text-slate-700">
                Active Status
              </label>
              <select
                id="qemp-status"
                disabled={saving}
                value={activeStatus}
                onChange={(e) => setActiveStatus(e.target.value === 'Inactive' ? 'Inactive' : 'Active')}
                className="h-9 w-full rounded-lg border border-slate-300 bg-white px-3 text-xs text-slate-900 focus:border-[#082B50] focus:outline-none focus:ring-2 focus:ring-[#082B50]/15"
              >
                <option value="Active">Active</option>
                <option value="Inactive">Inactive</option>
              </select>
            </div>
          </div>

          <div>
            <label htmlFor="qemp-name" className="mb-1 block text-xs font-medium text-slate-700">
              Employee Name <span className="text-red-600">*</span>
            </label>
            <input
              id="qemp-name"
              required
              autoFocus
              disabled={saving}
              value={employeeName}
              onChange={(e) => setEmployeeName(e.target.value)}
              placeholder="Full name"
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#082B50] focus:outline-none focus:ring-2 focus:ring-[#082B50]/15"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="qemp-desig" className="mb-1 block text-xs font-medium text-slate-700">
                Designation
              </label>
              <input
                id="qemp-desig"
                disabled={saving}
                value={designation}
                onChange={(e) => setDesignation(e.target.value)}
                placeholder="e.g. Coordinator"
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#082B50] focus:outline-none focus:ring-2 focus:ring-[#082B50]/15"
              />
            </div>

            <div>
              <label htmlFor="qemp-dept" className="mb-1 block text-xs font-medium text-slate-700">
                Department
              </label>
              <input
                id="qemp-dept"
                disabled={saving}
                value={department}
                onChange={(e) => setDepartment(e.target.value)}
                placeholder="e.g. Operations"
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#082B50] focus:outline-none focus:ring-2 focus:ring-[#082B50]/15"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor="qemp-loc" className="mb-1 block text-xs font-medium text-slate-700">
                Location
              </label>
              <input
                id="qemp-loc"
                disabled={saving}
                value={location}
                onChange={(e) => setLocation(e.target.value)}
                placeholder="e.g. Kolkata"
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#082B50] focus:outline-none focus:ring-2 focus:ring-[#082B50]/15"
              />
            </div>

            <div>
              <label htmlFor="qemp-contact" className="mb-1 block text-xs font-medium text-slate-700">
                Mobile / Email
              </label>
              <input
                id="qemp-contact"
                disabled={saving}
                value={contact}
                onChange={(e) => setContact(e.target.value)}
                placeholder="Phone or email"
                className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#082B50] focus:outline-none focus:ring-2 focus:ring-[#082B50]/15"
              />
            </div>
          </div>

          <div>
            <label htmlFor="qemp-remarks" className="mb-1 block text-xs font-medium text-slate-700">
              Remarks
            </label>
            <input
              id="qemp-remarks"
              disabled={saving}
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              placeholder="Optional notes"
              className="h-9 w-full rounded-lg border border-slate-300 px-3 text-xs text-slate-900 focus:border-[#082B50] focus:outline-none focus:ring-2 focus:ring-[#082B50]/15"
            />
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-slate-200 pt-3">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="h-9 rounded-lg border border-slate-300 bg-white px-4 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={saving}
              className="inline-flex h-9 items-center gap-1.5 rounded-lg bg-[#082B50] px-4 text-xs font-semibold text-white hover:bg-[#0E3F73] disabled:opacity-50"
            >
              <CheckCircle2 className="h-3.5 w-3.5" />
              {saving ? 'Saving...' : isEdit ? 'Save Changes' : 'Add Employee'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
