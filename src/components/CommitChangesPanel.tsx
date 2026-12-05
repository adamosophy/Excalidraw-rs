import { Fragment, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  ChevronDown,
  ChevronRight,
  FileCode2,
  Loader2,
  Search,
  X,
} from 'lucide-react';
import type { PendingChangeFile, PendingChangeStatus } from '../types';

type SortColumn = 'status' | 'path' | 'changes';
type SortDirection = 'asc' | 'desc';

interface CommitChangesPanelProps {
  files: PendingChangeFile[];
  loading: boolean;
  error: string | null;
  totalAdditions: number;
  totalDeletions: number;
}

const STATUS_META: Record<
  PendingChangeStatus,
  { label: string; rank: number; textClass: string; borderClass: string }
> = {
  added: {
    label: 'Added',
    rank: 0,
    textClass: 'text-emerald-300',
    borderClass: 'border-emerald-700/60 bg-emerald-950/50',
  },
  untracked: {
    label: 'New',
    rank: 1,
    textClass: 'text-emerald-300',
    borderClass: 'border-emerald-700/60 bg-emerald-950/50',
  },
  modified: {
    label: 'Modified',
    rank: 2,
    textClass: 'text-amber-300',
    borderClass: 'border-amber-700/60 bg-amber-950/40',
  },
  renamed: {
    label: 'Renamed',
    rank: 3,
    textClass: 'text-blue-300',
    borderClass: 'border-blue-700/60 bg-blue-950/40',
  },
  deleted: {
    label: 'Deleted',
    rank: 4,
    textClass: 'text-rose-300',
    borderClass: 'border-rose-700/60 bg-rose-950/40',
  },
};

function countDiffMatches(file: PendingChangeFile, query: string): number {
  if (!query) return 0;
  let matches = 0;
  for (const row of file.rows) {
    if (row.leftText && row.leftText.toLowerCase().includes(query)) matches += 1;
    if (row.rightText && row.rightText.toLowerCase().includes(query)) matches += 1;
  }
  return matches;
}

export function CommitChangesPanel({
  files,
  loading,
  error,
  totalAdditions,
  totalDeletions,
}: CommitChangesPanelProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [sortColumn, setSortColumn] = useState<SortColumn>('path');
  const [sortDirection, setSortDirection] = useState<SortDirection>('asc');
  const [expandedPaths, setExpandedPaths] = useState<Set<string>>(() => new Set());

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const filteredAndSorted = useMemo(() => {
    const matched = files
      .map((file) => {
        const diffMatches = countDiffMatches(file, normalizedQuery);
        const metaMatched =
          !normalizedQuery ||
          file.path.toLowerCase().includes(normalizedQuery) ||
          (file.previousPath && file.previousPath.toLowerCase().includes(normalizedQuery)) ||
          STATUS_META[file.status].label.toLowerCase().includes(normalizedQuery) ||
          file.status.toLowerCase().includes(normalizedQuery);
        return { file, diffMatches, visible: metaMatched || diffMatches > 0 };
      })
      .filter((item) => item.visible);

    matched.sort((a, b) => {
      let cmp = 0;
      if (sortColumn === 'status') {
        cmp =
          STATUS_META[a.file.status].rank - STATUS_META[b.file.status].rank ||
          a.file.path.localeCompare(b.file.path);
      } else if (sortColumn === 'changes') {
        const totalA = a.file.additions + a.file.deletions;
        const totalB = b.file.additions + b.file.deletions;
        cmp = totalA - totalB || a.file.path.localeCompare(b.file.path);
      } else {
        cmp = a.file.path.localeCompare(b.file.path);
      }
      return sortDirection === 'asc' ? cmp : -cmp;
    });

    return matched;
  }, [files, normalizedQuery, sortColumn, sortDirection]);

  const handleSort = (col: SortColumn) => {
    if (sortColumn === col) {
      setSortDirection((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortColumn(col);
      setSortDirection(col === 'changes' ? 'desc' : 'asc');
    }
  };

  const toggleRow = (filePath: string) => {
    setExpandedPaths((prev) => {
      const next = new Set(prev);
      if (next.has(filePath)) next.delete(filePath);
      else next.add(filePath);
      return next;
    });
  };

  const renderSortIcon = (col: SortColumn) => {
    if (sortColumn !== col) {
      return <ArrowUpDown className="w-3 h-3 text-slate-500 shrink-0" />;
    }
    return sortDirection === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-blue-300 shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-blue-300 shrink-0" />
    );
  };

  return (
    <div className="rounded-md border border-slate-800 bg-slate-900/60 overflow-hidden">
      {/* Search + Summary Bar */}
      <div className="px-3 py-2 border-b border-slate-800 bg-slate-900/90 flex flex-wrap items-center justify-between gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="Filter changed files by path, status, or diff text..."
            aria-label="Filter changed files"
            className="w-full pl-8 pr-7 py-1.5 rounded border border-slate-700/80 bg-slate-950/80 text-xs text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => setSearchQuery('')}
              aria-label="Clear search"
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
        <div className="flex items-center gap-3 text-[11px] font-mono tabular-nums text-slate-400 shrink-0">
          <span>
            {filteredAndSorted.length}/{files.length} files
          </span>
          <span className="text-emerald-400">+{totalAdditions}</span>
          <span className="text-rose-400">-{totalDeletions}</span>
        </div>
      </div>

      {loading && files.length === 0 ? (
        <div className="px-4 py-6 flex items-center justify-center gap-2 text-xs text-slate-400">
          <Loader2 className="w-3.5 h-3.5 animate-spin text-blue-400" />
          <span>Inspecting pending workspace changes...</span>
        </div>
      ) : error ? (
        <div className="px-4 py-3 text-xs text-rose-300 bg-rose-950/20">{error}</div>
      ) : files.length === 0 ? (
        <div className="px-4 py-4 text-xs text-slate-400">
          Working tree is clean — no modified or untracked files pending commit.
        </div>
      ) : filteredAndSorted.length === 0 ? (
        <div className="px-4 py-4 text-xs text-slate-400">
          No changed files match &ldquo;{searchQuery.trim()}&rdquo;.
        </div>
      ) : (
        <div className="max-h-[420px] overflow-y-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead className="sticky top-0 z-10 bg-slate-900 border-b border-slate-800 text-[11px] text-slate-400">
              <tr>
                <th className="w-28 px-3 py-2 font-medium">
                  <button
                    type="button"
                    onClick={() => handleSort('status')}
                    className="inline-flex items-center gap-1.5 hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    <span>Status</span>
                    {renderSortIcon('status')}
                  </button>
                </th>
                <th className="px-3 py-2 font-medium">
                  <button
                    type="button"
                    onClick={() => handleSort('path')}
                    className="inline-flex items-center gap-1.5 hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    <span>File</span>
                    {renderSortIcon('path')}
                  </button>
                </th>
                <th className="w-32 px-3 py-2 font-medium text-right">
                  <button
                    type="button"
                    onClick={() => handleSort('changes')}
                    className="inline-flex items-center justify-end gap-1.5 ml-auto hover:text-slate-200 transition-colors cursor-pointer"
                  >
                    <span>Diff</span>
                    {renderSortIcon('changes')}
                  </button>
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {filteredAndSorted.map(({ file, diffMatches }) => {
                const isExpanded = expandedPaths.has(file.path);
                const meta = STATUS_META[file.status];
                return (
                  <Fragment key={file.path}>
                    <tr
                      onClick={() => toggleRow(file.path)}
                      aria-expanded={isExpanded}
                      className={`cursor-pointer transition-colors ${
                        isExpanded
                          ? 'bg-slate-800/55 hover:bg-slate-800/70'
                          : 'hover:bg-slate-800/35'
                      }`}
                    >
                      <td className="px-3 py-2 whitespace-nowrap align-middle">
                        <span
                          className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded border text-[10px] font-mono ${meta.textClass} ${meta.borderClass}`}
                        >
                          {meta.label}
                        </span>
                      </td>
                      <td className="px-3 py-2 font-mono text-[11px] text-slate-200 align-middle">
                        <div className="flex items-center gap-2 min-w-0">
                          {isExpanded ? (
                            <ChevronDown className="w-3.5 h-3.5 text-blue-300 shrink-0" />
                          ) : (
                            <ChevronRight className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          )}
                          <FileCode2 className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                          <span className="truncate" title={file.path}>
                            {file.previousPath ? `${file.previousPath} -> ${file.path}` : file.path}
                          </span>
                          {normalizedQuery && diffMatches > 0 && (
                            <span className="ml-auto shrink-0 text-[10px] text-blue-300 bg-blue-950/60 border border-blue-800/60 rounded px-1.5 py-0.5 tabular-nums">
                              {diffMatches} line{diffMatches === 1 ? '' : 's'} matched
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2 text-right font-mono text-[11px] tabular-nums whitespace-nowrap align-middle">
                        {file.binary ? (
                          <span className="text-slate-500">binary</span>
                        ) : (
                          <span className="inline-flex items-center gap-2">
                            <span className="text-emerald-400">+{file.additions}</span>
                            <span className="text-rose-400">-{file.deletions}</span>
                          </span>
                        )}
                      </td>
                    </tr>

                    {isExpanded && (
                      <tr className="bg-slate-950/90">
                        <td colSpan={3} className="p-0 border-t border-slate-800">
                          {file.binary ? (
                            <div className="px-4 py-3 text-[11px] font-mono text-slate-400">
                              Binary file modified — text diff preview unavailable.
                            </div>
                          ) : file.rows.length === 0 ? (
                            <div className="px-4 py-3 text-[11px] font-mono text-slate-400">
                              No line-level text changes detected.
                            </div>
                          ) : (
                            <div className="max-h-72 overflow-auto border-b border-slate-800/80">
                              <table className="w-full table-fixed border-collapse font-mono text-[11px] leading-5">
                                <thead className="sticky top-0 z-10 bg-slate-900/95 border-b border-slate-800 text-[10px] text-slate-400">
                                  <tr>
                                    <th className="w-10 px-2 py-1 text-right font-normal border-r border-slate-800">
                                      Old
                                    </th>
                                    <th className="w-1/2 px-2.5 py-1 text-left font-medium border-r border-slate-700/80">
                                      {file.status === 'untracked' || file.status === 'added'
                                        ? 'Previous (Not in HEAD)'
                                        : 'Previous (HEAD)'}
                                    </th>
                                    <th className="w-10 px-2 py-1 text-right font-normal border-r border-slate-800">
                                      New
                                    </th>
                                    <th className="w-1/2 px-2.5 py-1 text-left font-medium">
                                      {file.status === 'deleted'
                                        ? 'Pending (Removed)'
                                        : 'Pending (Working Tree)'}
                                    </th>
                                  </tr>
                                </thead>
                                <tbody>
                                  {file.rows.map((row, rIdx) => {
                                    if (row.type === 'hunk' || row.type === 'truncated') {
                                      return (
                                        <tr
                                          key={`${file.path}-h-${rIdx}`}
                                          className="bg-slate-900/80 text-slate-400 border-y border-slate-800/70"
                                        >
                                          <td
                                            colSpan={4}
                                            className="px-3 py-1 text-[10px] text-blue-300/90 truncate"
                                          >
                                            {row.hunkHeader}
                                          </td>
                                        </tr>
                                      );
                                    }

                                    const leftCellBg =
                                      row.leftKind === 'remove'
                                        ? 'bg-rose-950/45 text-rose-100'
                                        : row.leftKind === 'empty'
                                          ? 'bg-slate-900/40 text-slate-600'
                                          : 'text-slate-300';
                                    const leftNumBg =
                                      row.leftKind === 'remove'
                                        ? 'bg-rose-950/60 text-rose-300/80'
                                        : row.leftKind === 'empty'
                                          ? 'bg-slate-900/40 text-slate-600'
                                          : 'text-slate-500';
                                    const rightCellBg =
                                      row.rightKind === 'add'
                                        ? 'bg-emerald-950/45 text-emerald-100'
                                        : row.rightKind === 'empty'
                                          ? 'bg-slate-900/40 text-slate-600'
                                          : 'text-slate-300';
                                    const rightNumBg =
                                      row.rightKind === 'add'
                                        ? 'bg-emerald-950/60 text-emerald-300/80'
                                        : row.rightKind === 'empty'
                                          ? 'bg-slate-900/40 text-slate-600'
                                          : 'text-slate-500';

                                    const leftQueryHit =
                                      Boolean(normalizedQuery) &&
                                      Boolean(row.leftText?.toLowerCase().includes(normalizedQuery));
                                    const rightQueryHit =
                                      Boolean(normalizedQuery) &&
                                      Boolean(row.rightText?.toLowerCase().includes(normalizedQuery));

                                    return (
                                      <tr
                                        key={`${file.path}-r-${rIdx}`}
                                        className="border-b border-slate-900/80 align-top"
                                      >
                                        <td
                                          className={`px-2 py-0.5 text-right select-none tabular-nums border-r border-slate-800/80 ${leftNumBg}`}
                                        >
                                          {row.leftLine ?? ''}
                                        </td>
                                        <td
                                          className={`px-2.5 py-0.5 whitespace-pre-wrap break-all border-r border-slate-700/80 ${leftCellBg} ${
                                            leftQueryHit ? 'ring-1 ring-inset ring-amber-400/50' : ''
                                          }`}
                                        >
                                          {row.leftKind === 'remove' ? `- ${row.leftText ?? ''}` : row.leftText ?? ''}
                                        </td>
                                        <td
                                          className={`px-2 py-0.5 text-right select-none tabular-nums border-r border-slate-800/80 ${rightNumBg}`}
                                        >
                                          {row.rightLine ?? ''}
                                        </td>
                                        <td
                                          className={`px-2.5 py-0.5 whitespace-pre-wrap break-all ${rightCellBg} ${
                                            rightQueryHit ? 'ring-1 ring-inset ring-amber-400/50' : ''
                                          }`}
                                        >
                                          {row.rightKind === 'add' ? `+ ${row.rightText ?? ''}` : row.rightText ?? ''}
                                        </td>
                                      </tr>
                                    );
                                  })}
                                </tbody>
                              </table>
                            </div>
                          )}
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
