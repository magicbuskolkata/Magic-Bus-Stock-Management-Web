import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronDown, Plus, Search, X } from 'lucide-react';
import {
  filterAndRankSelectOptions,
  getMatchHighlightParts,
  type SmartSelectOption,
} from '../utils/smartSelectFilter';

export interface SelectOption extends SmartSelectOption {}

interface SearchableSelectProps {
  id?: string;
  label?: string;
  ariaLabel?: string;
  placeholder?: string;
  searchPlaceholder?: string;
  noResultsText?: string;
  options: SelectOption[];
  value: string;
  onChange: (value: string) => void;
  emptyValue?: string;
  clearable?: boolean;
  disabled?: boolean;
  required?: boolean;
  error?: string;
  size?: 'default' | 'compact' | 'xs';
  className?: string;
  buttonClassName?: string;
  menuAlign?: 'left' | 'right';
  onCreateOption?: (query: string) => void;
  createOptionLabel?: string;
  onAlternateAction?: () => void;
  alternateActionLabel?: string;
}

function HighlightedText({ text, query }: { text: string; query: string }) {
  const parts = getMatchHighlightParts(text, query);
  return (
    <>
      {parts.map((part, idx) =>
        part.match ? (
          <mark
            key={idx}
            className="rounded-[2px] bg-[#FEF08A]/80 px-0.5 font-semibold text-[#082B50]"
          >
            {part.text}
          </mark>
        ) : (
          <span key={idx}>{part.text}</span>
        ),
      )}
    </>
  );
}

export function SearchableSelect({
  id,
  label,
  ariaLabel,
  placeholder = 'Search and select...',
  searchPlaceholder = 'Type to search...',
  noResultsText = 'No matching options',
  options,
  value,
  onChange,
  emptyValue = '',
  clearable = true,
  disabled = false,
  required = false,
  error,
  size = 'default',
  className = '',
  buttonClassName = '',
  menuAlign = 'left',
  onCreateOption,
  createOptionLabel = 'Add New',
  onAlternateAction,
  alternateActionLabel,
}: SearchableSelectProps) {
  const [open, setOpen] = useState(false);
  const [openUpward, setOpenUpward] = useState(false);
  const [resolvedAlign, setResolvedAlign] = useState<'left' | 'right'>(menuAlign);
  const [query, setQuery] = useState('');
  const [activeIndex, setActiveIndex] = useState<number>(0);

  const containerRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const optionRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const selected = useMemo(
    () => options.find((opt) => opt.value === value) || null,
    [options, value],
  );

  const filtered = useMemo(
    () => filterAndRankSelectOptions(options, query),
    [options, query],
  );

  const hasActiveFilter = query.trim().length > 0;
  const hasGroups = useMemo(() => options.some((opt) => Boolean(opt.group)), [options]);
  const hasLongLabels = useMemo(
    () => options.some((opt) => opt.label.length > 34),
    [options],
  );
  const canClear =
    clearable &&
    !disabled &&
    !required &&
    selected !== null &&
    selected.value !== emptyValue &&
    options.some((o) => o.value === emptyValue);

  const computeMenuPosition = () => {
    const rect = triggerRef.current?.getBoundingClientRect();
    if (!rect) return;
    const spaceBelow = window.innerHeight - rect.bottom;
    const spaceAbove = rect.top;
    setOpenUpward(spaceBelow < 270 && spaceAbove > spaceBelow);

    if (menuAlign === 'right') {
      setResolvedAlign('right');
    } else {
      const targetWidth = hasLongLabels ? 340 : 260;
      const spaceRight = window.innerWidth - rect.left;
      setResolvedAlign(spaceRight < targetWidth && rect.right > targetWidth ? 'right' : 'left');
    }
  };

  const openMenu = (initialQuery = '') => {
    if (disabled) return;
    computeMenuPosition();
    setQuery(initialQuery);
    setOpen(true);
    const selIdx = options.findIndex((opt) => opt.value === value);
    setActiveIndex(initialQuery ? 0 : selIdx >= 0 ? selIdx : 0);
  };

  const closeMenu = (restoreFocus = false) => {
    setOpen(false);
    setQuery('');
    if (restoreFocus) {
      window.setTimeout(() => triggerRef.current?.focus(), 0);
    }
  };

  useEffect(() => {
    if (!open) return;
    const onDocClick = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
        setQuery('');
      }
    };
    const onResize = () => computeMenuPosition();
    document.addEventListener('mousedown', onDocClick);
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onResize, true);
    return () => {
      document.removeEventListener('mousedown', onDocClick);
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onResize, true);
    };
  }, [open, menuAlign]);

  useEffect(() => {
    if (!open) return;
    window.setTimeout(() => {
      searchInputRef.current?.focus();
    }, 0);
  }, [open]);

  useEffect(() => {
    if (filtered.length === 0) {
      setActiveIndex(-1);
    } else if (hasActiveFilter) {
      setActiveIndex(0);
    } else {
      const selIdx = filtered.findIndex((opt) => opt.value === value);
      setActiveIndex(selIdx >= 0 ? selIdx : 0);
    }
  }, [query, filtered.length, hasActiveFilter]);

  useEffect(() => {
    if (!open || activeIndex < 0) return;
    optionRefs.current[activeIndex]?.scrollIntoView({ block: 'nearest' });
  }, [activeIndex, open]);

  const selectOption = (opt: SelectOption) => {
    if (opt.disabled) return;
    onChange(opt.value);
    closeMenu(true);
  };

  const moveActive = (delta: number) => {
    if (filtered.length === 0) return;
    let next = activeIndex;
    for (let step = 0; step < filtered.length; step += 1) {
      next = (next + delta + filtered.length) % filtered.length;
      if (!filtered[next]?.disabled) {
        setActiveIndex(next);
        return;
      }
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (disabled) return;
    if (!open) {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp' || e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openMenu('');
      } else if (
        e.key.length === 1 &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey
      ) {
        // Type-to-search directly on a closed dropdown!
        e.preventDefault();
        openMenu(e.key);
      }
      return;
    }

    if (e.key === 'Escape') {
      e.preventDefault();
      e.stopPropagation();
      closeMenu(true);
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      moveActive(1);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      moveActive(-1);
    } else if (e.key === 'Home') {
      e.preventDefault();
      setActiveIndex(0);
    } else if (e.key === 'End') {
      e.preventDefault();
      setActiveIndex(Math.max(0, filtered.length - 1));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const target = filtered[activeIndex] || filtered.find((o) => !o.disabled);
      if (target) selectOption(target);
    } else if (e.key === 'Tab') {
      closeMenu(false);
    }
  };

  const triggerSizing =
    size === 'xs'
      ? 'h-8 rounded-lg px-2.5 text-xs'
      : size === 'compact'
        ? 'h-9 rounded-lg px-2.5 text-xs'
        : 'h-10 rounded-xl px-3 text-sm';

  const isFilterActive = Boolean(
    selected && selected.value !== emptyValue && size !== 'default',
  );

  // Build rows with optional group headers when unfiltered (and clean sub-tags when filtered)
  const renderItems: Array<
    | { kind: 'group'; label: string }
    | { kind: 'option'; opt: SelectOption; idx: number }
  > = useMemo(() => {
    const list: Array<
      | { kind: 'group'; label: string }
      | { kind: 'option'; opt: SelectOption; idx: number }
    > = [];
    if (hasGroups && !hasActiveFilter) {
      let lastGroup = '';
      filtered.forEach((opt, idx) => {
        const g = opt.group || '';
        if (g && g !== lastGroup) {
          list.push({ kind: 'group', label: g });
          lastGroup = g;
        }
        list.push({ kind: 'option', opt, idx });
      });
    } else {
      filtered.forEach((opt, idx) => list.push({ kind: 'option', opt, idx }));
    }
    return list;
  }, [filtered, hasGroups, hasActiveFilter]);

  return (
    <div ref={containerRef} className={`relative w-full min-w-0 ${className}`}>
      {label && (
        <label
          htmlFor={id}
          className={
            size === 'default'
              ? 'mb-1.5 block text-xs font-medium text-slate-700'
              : 'mb-1 block text-xs font-medium text-[#475569]'
          }
        >
          {label}
          {required && <span className="ml-0.5 text-red-600">*</span>}
        </label>
      )}
      <button
        ref={triggerRef}
        id={id}
        type="button"
        disabled={disabled}
        aria-label={ariaLabel || label || undefined}
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-required={required || undefined}
        aria-invalid={Boolean(error) || undefined}
        onKeyDown={handleKeyDown}
        onClick={() => {
          if (disabled) return;
          if (open) {
            closeMenu(false);
          } else {
            openMenu('');
          }
        }}
        className={`flex w-full items-center justify-between gap-1.5 border bg-white text-left transition-colors focus:outline-none focus:ring-2 disabled:cursor-not-allowed disabled:bg-slate-100 disabled:text-slate-500 ${triggerSizing} ${
          error
            ? 'border-red-500 hover:border-red-600 focus:border-red-500 focus:ring-red-200'
            : open
              ? 'border-[#082B50] ring-2 ring-[#082B50]/15 text-[#082B50]'
              : isFilterActive
                ? 'border-[#0B2E59]/60 bg-[#F0F6FC] font-medium text-[#082B50] hover:border-[#082B50]'
                : 'border-[#CBD5E1] text-[#0F2942] hover:border-[#94A3B8] focus:border-[#082B50] focus:ring-[#082B50]/15'
        } ${buttonClassName}`}
      >
        <span
          className={`truncate ${
            selected ? (size === 'default' ? 'text-slate-900' : 'text-inherit') : 'text-slate-400'
          }`}
          title={selected ? selected.label : placeholder}
        >
          {selected ? selected.label : placeholder}
        </span>
        <span className="flex shrink-0 items-center gap-0.5">
          {canClear && (
            <span
              role="button"
              tabIndex={-1}
              aria-label={`Clear ${ariaLabel || label || 'selection'}`}
              title="Clear filter"
              onClick={(e) => {
                e.stopPropagation();
                onChange(emptyValue);
                if (open) closeMenu(true);
              }}
              className="rounded p-0.5 text-slate-400 transition hover:bg-[#082B50]/10 hover:text-[#082B50]"
            >
              <X className="h-3 w-3" />
            </span>
          )}
          <ChevronDown
            className={`h-3.5 w-3.5 shrink-0 text-slate-400 transition-transform ${
              open ? 'rotate-180 text-[#082B50]' : ''
            }`}
          />
        </span>
      </button>
      {error && (
        <p role="alert" className="mt-1 text-[11px] font-medium text-red-600">
          {error}
        </p>
      )}

      {open && (
        <div
          onKeyDown={handleKeyDown}
          className={`absolute z-[80] min-w-full ${
            hasLongLabels
              ? 'sm:min-w-[320px] max-w-[min(460px,calc(100vw-2rem))]'
              : 'sm:min-w-[220px] max-w-[min(360px,calc(100vw-2rem))]'
          } overflow-hidden rounded-lg border border-[#CBD5E1] bg-white shadow-xl ${
            openUpward ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
          } ${resolvedAlign === 'right' ? 'right-0' : 'left-0'}`}
        >
          <div className="flex items-center gap-1.5 border-b border-[#E2E8F0] bg-[#F8FAFC] px-2.5 py-2">
            <Search className="h-3.5 w-3.5 shrink-0 text-[#64748B]" />
            <input
              ref={searchInputRef}
              type="text"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={searchPlaceholder}
              aria-label={`Search ${ariaLabel || label || 'options'}`}
              className="w-full min-w-0 bg-transparent text-xs text-[#0F2942] placeholder:text-[#94A3B8] focus:outline-none"
            />
            {hasActiveFilter && (
              <>
                <span className="shrink-0 rounded bg-[#E2E8F0] px-1.5 py-0.5 font-mono text-[10px] font-semibold text-[#334155]">
                  {filtered.length}/{options.length}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    setQuery('');
                    searchInputRef.current?.focus();
                  }}
                  aria-label="Clear search query"
                  className="shrink-0 rounded p-0.5 text-[#64748B] hover:bg-slate-200 hover:text-[#082B50]"
                >
                  <X className="h-3 w-3" />
                </button>
              </>
            )}
          </div>
          <ul role="listbox" className="max-h-60 overflow-y-auto py-1">
            {filtered.length === 0 ? (
              <li className="px-3 py-3 text-center text-xs text-[#64748B]">
                <div>
                  {noResultsText}
                  {hasActiveFilter && (
                    <button
                      type="button"
                      onClick={() => {
                        setQuery('');
                        searchInputRef.current?.focus();
                      }}
                      className="ml-1.5 font-semibold text-[#082B50] underline hover:text-[#0E3F73]"
                    >
                      Clear search
                    </button>
                  )}
                </div>
                {onCreateOption && (
                  <button
                    type="button"
                    onClick={() => {
                      const trimmed = query.trim();
                      closeMenu(false);
                      onCreateOption(trimmed);
                    }}
                    className="mt-2 inline-flex items-center gap-1 rounded-md border border-[#082B50]/20 bg-[#F0F6FC] px-2.5 py-1.5 text-xs font-semibold text-[#082B50] transition hover:bg-[#082B50] hover:text-white"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    {query.trim() ? `Add "${query.trim()}"` : createOptionLabel}
                  </button>
                )}
                {onAlternateAction && alternateActionLabel && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuery('');
                      onAlternateAction();
                      window.setTimeout(() => searchInputRef.current?.focus(), 0);
                    }}
                    className="mt-2 inline-flex w-full items-center justify-center gap-1 rounded-md border border-[#1E3A8A]/30 bg-[#EEF4FF] px-2.5 py-1.5 text-xs font-semibold text-[#0B2E59] transition hover:bg-[#0B2E59] hover:text-white"
                  >
                    {alternateActionLabel}
                  </button>
                )}
              </li>
            ) : (
              renderItems.map((entry, rowIdx) => {
                if (entry.kind === 'group') {
                  return (
                    <li
                      key={`grp-${entry.label}-${rowIdx}`}
                      role="presentation"
                      className="sticky top-0 z-10 border-y border-[#EFF3F8] bg-[#F1F5F9] px-3 py-1 text-[10px] font-bold uppercase tracking-wider text-[#475569] first:border-t-0"
                    >
                      {entry.label}
                    </li>
                  );
                }
                const { opt, idx } = entry;
                const isSelected = opt.value === value;
                const isHighlighted = idx === activeIndex;
                return (
                  <li key={`${opt.value}__${idx}`}>
                    <button
                      ref={(el) => {
                        optionRefs.current[idx] = el;
                      }}
                      type="button"
                      role="option"
                      aria-selected={isSelected}
                      disabled={opt.disabled}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => selectOption(opt)}
                      className={`flex w-full items-start justify-between gap-2 px-3 py-2 text-left text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-50 ${
                        isSelected
                          ? 'bg-[#E8F1FC] font-semibold text-[#082B50]'
                          : isHighlighted
                            ? 'bg-[#F4F7FB] text-[#082B50]'
                            : 'text-[#1E293B] hover:bg-[#F4F7FB]'
                      }`}
                    >
                      <span className="min-w-0 flex-1">
                        <span className="block break-words leading-snug">
                          <HighlightedText text={opt.label} query={query} />
                        </span>
                        {(opt.sublabel || (hasActiveFilter && opt.group)) && (
                          <span className="mt-0.5 block truncate text-[10px] font-normal text-[#64748B]">
                            {opt.sublabel ? (
                              <HighlightedText text={opt.sublabel} query={query} />
                            ) : null}
                            {opt.sublabel && hasActiveFilter && opt.group ? ' · ' : ''}
                            {hasActiveFilter && opt.group ? (
                              <HighlightedText text={opt.group} query={query} />
                            ) : null}
                          </span>
                        )}
                      </span>
                      {isSelected && (
                        <Check className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#082B50]" />
                      )}
                    </button>
                  </li>
                );
              })
            )}
          </ul>
          {onCreateOption && filtered.length > 0 && (
            <div className="border-t border-[#E2E8F0] bg-[#F8FAFC] p-1.5">
              <button
                type="button"
                onClick={() => {
                  const trimmed = query.trim();
                  closeMenu(false);
                  onCreateOption(trimmed);
                }}
                className="flex w-full items-center gap-1.5 rounded-md px-2.5 py-1.5 text-left text-xs font-semibold text-[#082B50] transition hover:bg-[#E8F1FC]"
              >
                <Plus className="h-3.5 w-3.5 text-[#082B50]" />
                <span className="truncate">
                  {query.trim() ? `Add "${query.trim()}"` : createOptionLabel}
                </span>
              </button>
            </div>
          )}
          {onAlternateAction && alternateActionLabel && filtered.length > 0 && (
            <div className="border-t border-[#E2E8F0] bg-[#F8FAFC] p-1.5">
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  onAlternateAction();
                  window.setTimeout(() => searchInputRef.current?.focus(), 0);
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-md border border-[#1E3A8A]/25 bg-[#EEF4FF] px-2.5 py-1.5 text-xs font-semibold text-[#0B2E59] transition hover:bg-[#0B2E59] hover:text-white"
              >
                {alternateActionLabel}
              </button>
            </div>
          )}
          {!onCreateOption && !onAlternateAction && options.length > 6 && !hasActiveFilter && (
            <div className="border-t border-[#EFF3F8] bg-[#F8FAFC] px-2.5 py-1 text-[10px] text-[#64748B]">
              {options.length} options · Use ↑↓ &amp; Enter, or type to search
            </div>
          )}
        </div>
      )}
    </div>
  );
}
