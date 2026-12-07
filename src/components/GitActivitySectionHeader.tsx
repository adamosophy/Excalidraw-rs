import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronDown, ChevronRight, Search, X } from 'lucide-react';

export type DateSortDirection = 'desc' | 'asc';

interface GitActivitySectionHeaderProps {
  icon: ReactNode;
  title: string;
  totalCount: number;
  filteredCount?: number;
  statusHint?: ReactNode;
  expanded: boolean;
  onToggleExpanded: () => void;
  filterValue: string;
  onFilterChange: (value: string) => void;
  filterPlaceholder?: string;
  filterAriaLabel?: string;
  sortDirection: DateSortDirection;
  onToggleSortDirection: () => void;
  actions?: ReactNode;
  compactControls?: boolean;
}

export function GitActivitySectionHeader({
  icon,
  title,
  totalCount,
  filteredCount,
  statusHint,
  expanded,
  onToggleExpanded,
  filterValue,
  onFilterChange,
  filterPlaceholder = 'Filter...',
  filterAriaLabel,
  sortDirection,
  onToggleSortDirection,
  actions,
  compactControls = false,
}: GitActivitySectionHeaderProps) {
  const isFiltered = filterValue.trim().length > 0 && filteredCount !== undefined;
  const countText = isFiltered ? `(${filteredCount}/${totalCount})` : `(${totalCount})`;
  const sortLabel = sortDirection === 'desc' ? 'Newest' : 'Oldest';

  return (
    <div
      className={`px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5 ${
        expanded ? 'border-b border-slate-800' : ''
      }`}
    >
      <button
        type="button"
        onClick={onToggleExpanded}
        aria-expanded={expanded}
        className="flex-1 min-w-[160px] flex items-center gap-2 overflow-hidden text-left hover:text-slate-100 transition-colors cursor-pointer"
      >
        {expanded ? (
          <ChevronDown className="w-4 h-4 text-slate-400 shrink-0" />
        ) : (
          <ChevronRight className="w-4 h-4 text-slate-400 shrink-0" />
        )}
        <span className="text-slate-400 shrink-0 flex items-center">{icon}</span>
        <h3 className="text-sm font-semibold text-[#e5e9f0] truncate">{title}</h3>
        <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
          {countText}
        </span>
        {statusHint}
      </button>

      <div className="flex flex-wrap items-center gap-2 shrink-0">
        <div
          className={`relative ${compactControls ? 'w-36 sm:w-44' : 'w-44 sm:w-56'}`}
        >
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={filterValue}
            onChange={(e) => onFilterChange(e.target.value)}
            placeholder={filterPlaceholder}
            aria-label={filterAriaLabel || `Filter ${title}`}
            className="w-full pl-7 pr-6 py-1 rounded border border-slate-700/80 bg-slate-950/80 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
          />
          {filterValue && (
            <button
              type="button"
              onClick={() => onFilterChange('')}
              aria-label={`Clear ${title} filter`}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>

        <button
          type="button"
          onClick={onToggleSortDirection}
          title={
            sortDirection === 'desc'
              ? 'Sorted newest first by date — click for oldest first'
              : 'Sorted oldest first by date — click for newest first'
          }
          aria-label={`Sort ${title} by date (${sortDirection === 'desc' ? 'newest first' : 'oldest first'})`}
          className="inline-flex items-center gap-1 px-2 py-1 text-[11px] font-medium rounded border border-slate-700/80 text-slate-300 hover:bg-slate-800 hover:text-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {sortDirection === 'desc' ? (
            <ArrowDown className="w-3 h-3 text-blue-300 shrink-0" />
          ) : (
            <ArrowUp className="w-3 h-3 text-blue-300 shrink-0" />
          )}
          <span>{sortLabel}</span>
        </button>

        {actions}
      </div>
    </div>
  );
}
