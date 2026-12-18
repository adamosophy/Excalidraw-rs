import type { ReactNode } from 'react';
import { ArrowDown, ArrowUp, Search, X } from 'lucide-react';
import { CollapsibleSectionCard } from './CollapsibleSectionCard';

export type DateSortDirection = 'desc' | 'asc';

interface GitActivitySectionHeaderProps {
  id: string;
  icon: ReactNode;
  title: string;
  explanation: ReactNode;
  totalCount: number;
  filteredCount?: number;
  statusHint?: ReactNode;
  expanded: boolean;
  onToggleExpanded: () => void;
  helpOpen: boolean;
  onToggleHelp: () => void;
  filterValue: string;
  onFilterChange: (value: string) => void;
  filterPlaceholder?: string;
  filterAriaLabel?: string;
  sortDirection: DateSortDirection;
  onToggleSortDirection: () => void;
  actions?: ReactNode;
  compactControls?: boolean;
  className?: string;
  children?: ReactNode;
}

export function GitActivitySectionHeader({
  id,
  icon,
  title,
  explanation,
  totalCount,
  filteredCount,
  statusHint,
  expanded,
  onToggleExpanded,
  helpOpen,
  onToggleHelp,
  filterValue,
  onFilterChange,
  filterPlaceholder = 'Filter...',
  filterAriaLabel,
  sortDirection,
  onToggleSortDirection,
  actions,
  compactControls = false,
  className = '',
  children,
}: GitActivitySectionHeaderProps) {
  const isFiltered = filterValue.trim().length > 0 && filteredCount !== undefined;
  const countText = isFiltered ? `(${filteredCount}/${totalCount})` : `(${totalCount})`;
  const sortLabel = sortDirection === 'desc' ? 'Newest' : 'Oldest';

  return (
    <CollapsibleSectionCard
      id={id}
      icon={<span className="text-slate-400 flex items-center">{icon}</span>}
      title={title}
      titleClassName="text-sm font-semibold text-[#e5e9f0]"
      titleSuffix={
        <>
          <span className="text-[11px] font-mono text-slate-400 tabular-nums shrink-0">
            {countText}
          </span>
          {statusHint}
        </>
      }
      explanation={explanation}
      collapsed={!expanded}
      helpOpen={helpOpen}
      onToggleCollapse={onToggleExpanded}
      onToggleHelp={onToggleHelp}
      className={className}
      rightMeta={
        <div
          className="flex flex-wrap lg:flex-nowrap items-center gap-2 shrink-0"
          onClick={(e) => e.stopPropagation()}
        >
          <div
            className={`relative ${compactControls ? 'w-32 sm:w-40' : 'w-36 sm:w-44 xl:w-52'}`}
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
      }
    >
      {children}
    </CollapsibleSectionCard>
  );
}
