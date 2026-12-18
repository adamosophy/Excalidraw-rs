import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Edit3,
  Eye,
  FileCode,
  PanelLeftClose,
  PanelLeftOpen,
  PanelRightClose,
  PanelRightOpen,
  RotateCcw,
  Save,
  Search,
  X,
} from 'lucide-react';
import { useUserHeaderState } from '../hooks/useUserHeaderState';
import type { RepoDocItem } from '../types';
import { CollapsibleSectionCard } from './CollapsibleSectionCard';
import { MarkdownViewer } from './MarkdownViewer';

type DocViewMode = 'rendered' | 'raw' | 'edit';
const SPECS_LIST_WIDTH_PX_KEY = 'mc.specs.listWidthPx';
const DEFAULT_LIST_WIDTH_PX = 310;
const MIN_LIST_WIDTH_PX = 210;
const MIN_EDITOR_WIDTH_PX = 340;
const SIDE_BY_SIDE_MIN_CONTAINER_PX = 680;
const SPLITTER_WIDTH_PX = 12;

interface SpecsEditorPaneProps {
  documents: RepoDocItem[];
  selectedDocPath: string;
  readerOpen: boolean;
  onSelectDoc: (docPath: string) => void;
  onReaderOpenChange: (open: boolean) => void;
  onDocSynced?: () => void;
  userIdentityKey?: string | null;
  sessionToken?: string | null;
}

export function SpecsEditorPane({
  documents,
  selectedDocPath,
  readerOpen,
  onSelectDoc,
  onReaderOpenChange,
  onDocSynced,
  userIdentityKey = null,
  sessionToken = null,
}: SpecsEditorPaneProps) {
  const [mode, setMode] = useState<DocViewMode>('rendered');
  const [docSearch, setDocSearch] = useState('');
  const { isCollapsed, toggleCollapsed, isHelpOpen, toggleHelp } = useUserHeaderState({
    userIdentityKey,
    sessionToken,
  });
  const listCollapsed = isCollapsed('panel-specs-list', false);
  const [listWidthPx, setListWidthPx] = useState<number>(() => {
    try {
      const saved = Number(window.localStorage.getItem(SPECS_LIST_WIDTH_PX_KEY));
      if (Number.isFinite(saved) && saved >= MIN_LIST_WIDTH_PX) {
        return Math.round(saved);
      }
    } catch {
      // ignore storage restrictions
    }
    return DEFAULT_LIST_WIDTH_PX;
  });
  const [containerWidth, setContainerWidth] = useState<number>(() =>
    typeof window !== 'undefined' ? window.innerWidth : 1024,
  );
  const [resizingSplit, setResizingSplit] = useState(false);
  const splitContainerRef = useRef<HTMLDivElement | null>(null);
  const [docContent, setDocContent] = useState('');
  const [loadedDocPath, setLoadedDocPath] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [saveNotice, setSaveNotice] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pendingDocSwitch, setPendingDocSwitch] = useState<string | null>(null);
  const [pendingCloseReader, setPendingCloseReader] = useState(false);

  const toggleListCollapsed = () => {
    toggleCollapsed('panel-specs-list', false);
  };

  const filteredDocs = useMemo(() => {
    const q = docSearch.trim().toLowerCase();
    if (!q) return documents;
    return documents.filter(
      (doc) =>
        doc.title.toLowerCase().includes(q) ||
        doc.path.toLowerCase().includes(q) ||
        doc.kind.toLowerCase().includes(q),
    );
  }, [documents, docSearch]);

  useLayoutEffect(() => {
    const el = splitContainerRef.current;
    if (!el) return;
    const measure = () => {
      const next = Math.round(el.getBoundingClientRect().width);
      if (next > 0) setContainerWidth(next);
    };
    measure();
    const ro = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null;
    if (ro) ro.observe(el);
    window.addEventListener('resize', measure);
    return () => {
      ro?.disconnect();
      window.removeEventListener('resize', measure);
    };
  }, []);

  useEffect(() => {
    if (!resizingSplit) return;
    const prevCursor = document.body.style.cursor;
    document.body.style.cursor = 'col-resize';

    const handleMove = (e: PointerEvent) => {
      const container = splitContainerRef.current;
      if (!container) return;
      const rect = container.getBoundingClientRect();
      if (rect.width <= 0) return;
      const rawPx = e.clientX - rect.left - SPLITTER_WIDTH_PX / 2;
      const maxPx = Math.max(MIN_LIST_WIDTH_PX, rect.width - MIN_EDITOR_WIDTH_PX - SPLITTER_WIDTH_PX);
      const clamped = Math.round(Math.min(maxPx, Math.max(MIN_LIST_WIDTH_PX, rawPx)));
      setListWidthPx(clamped);
    };

    const handleUp = () => {
      setResizingSplit(false);
    };

    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
    return () => {
      document.body.style.cursor = prevCursor;
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
    };
  }, [resizingSplit]);

  useEffect(() => {
    if (resizingSplit) return;
    try {
      window.localStorage.setItem(SPECS_LIST_WIDTH_PX_KEY, String(Math.round(listWidthPx)));
    } catch {
      // ignore storage restrictions
    }
  }, [listWidthPx, resizingSplit]);

  const isDirty = mode === 'edit' && draftContent !== docContent;

  useEffect(() => {
    if (!selectedDocPath) return;
    let cancelled = false;
    setLoading(true);
    setSaveNotice(null);
    setSaveError(null);
    fetch(`/api/documents/file?path=${encodeURIComponent(selectedDocPath)}`)
      .then(async (r) =>
        r.ok ? ((await r.json()) as { content: string }) : { content: 'Document unavailable.' },
      )
      .then((data) => {
        if (!cancelled) {
          setLoadedDocPath(selectedDocPath);
          setDocContent(data.content);
          setDraftContent(data.content);
        }
      })
      .catch(() => {
        if (!cancelled) {
          setLoadedDocPath(selectedDocPath);
          setDocContent('Failed to read document.');
          setDraftContent('Failed to read document.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [selectedDocPath]);

  const requestCloseReader = () => {
    if (!readerOpen) return;
    if (isDirty) {
      setPendingDocSwitch(null);
      setPendingCloseReader(true);
      return;
    }
    setPendingDocSwitch(null);
    setPendingCloseReader(false);
    onReaderOpenChange(false);
  };

  const requestSelectDoc = (nextPath: string) => {
    if (nextPath === selectedDocPath) {
      if (readerOpen) {
        requestCloseReader();
      } else {
        setPendingCloseReader(false);
        onReaderOpenChange(true);
      }
      return;
    }
    if (readerOpen && isDirty) {
      setPendingCloseReader(false);
      setPendingDocSwitch(nextPath);
      return;
    }
    setPendingCloseReader(false);
    onSelectDoc(nextPath);
    onReaderOpenChange(true);
  };

  const handleSave = async (afterSaveAction?: { switchTo?: string; closeReader?: boolean }) => {
    if (!selectedDocPath) return;
    setSaving(true);
    setSaveError(null);
    setSaveNotice(null);
    try {
      const resp = await fetch('/api/documents/file', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ path: selectedDocPath, content: draftContent }),
      });
      const payload = (await resp.json()) as {
        ok?: boolean;
        synced?: boolean;
        docsIndexed?: number | null;
        error?: string;
      };
      if (!resp.ok || !payload.ok) {
        setSaveError(payload.error || 'Failed to save document');
        return;
      }
      setDocContent(draftContent);
      const syncLabel = payload.synced
        ? `Saved & synced to Architecture & Policy Memory (${payload.docsIndexed ?? documents.length} docs indexed)`
        : 'Saved to workspace; Architecture & Policy Memory watcher will sync shortly';
      setSaveNotice(syncLabel);
      onDocSynced?.();
      if (afterSaveAction?.switchTo) {
        setPendingDocSwitch(null);
        onSelectDoc(afterSaveAction.switchTo);
        onReaderOpenChange(true);
      } else if (afterSaveAction?.closeReader) {
        setPendingCloseReader(false);
        onReaderOpenChange(false);
      }
    } catch (err) {
      setSaveError(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const showReader = readerOpen && Boolean(selectedDocPath);
  const showList = !listCollapsed || !showReader;
  const isSideBySide = containerWidth >= SIDE_BY_SIDE_MIN_CONTAINER_PX;
  const splitActive = showList && showReader;
  const maxRenderListPx = Math.max(
    MIN_LIST_WIDTH_PX,
    containerWidth - MIN_EDITOR_WIDTH_PX - SPLITTER_WIDTH_PX,
  );
  const renderedListWidthPx = Math.min(maxRenderListPx, Math.max(MIN_LIST_WIDTH_PX, listWidthPx));

  return (
    <div
      ref={splitContainerRef}
      className={`flex-1 min-h-0 h-full flex ${isSideBySide && splitActive ? 'flex-row gap-0' : 'flex-col gap-3'}`}
    >
      {/* Document List */}
      {showList && (
        <div
          style={isSideBySide && splitActive ? { width: `${renderedListWidthPx}px` } : undefined}
          className={`${
            splitActive
              ? isSideBySide
                ? 'shrink-0 h-full'
                : 'w-full max-h-64'
              : 'flex-1 w-full min-h-0 h-full'
          } flex flex-col min-h-0`}
        >
          <CollapsibleSectionCard
            id="panel-specs-list"
            title="Specs, ADRs & Session Log"
            titleClassName="text-sm font-semibold text-[#e5e9f0]"
            icon={<BookOpen className="w-3.5 h-3.5 text-blue-300 shrink-0" />}
            explanation="Find every ADR, guide, spec, and archived session note in one place. Click a row to open it beside the list, and click the same row again whenever you want to close it and reclaim the space."
            collapsed={false}
            helpOpen={isHelpOpen('panel-specs-list')}
            onToggleCollapse={() => {
              if (showReader) toggleListCollapsed();
            }}
            onToggleHelp={() => toggleHelp('panel-specs-list')}
            className="h-full min-h-0"
            fillHeight
            rightMeta={
              <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {docSearch.trim() ? `${filteredDocs.length} / ${documents.length}` : documents.length}
                </span>
                {!showReader && selectedDocPath && (
                  <button
                    type="button"
                    onClick={() => onReaderOpenChange(true)}
                    title="Open document reader"
                    aria-label="Open document reader"
                    className="p-1.5 rounded-md border border-slate-800 bg-slate-950/70 text-slate-400 hover:text-[#e5e9f0] hover:border-slate-700 transition-colors cursor-pointer"
                  >
                    <PanelRightOpen className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            }
          >
            <div className="px-3 py-2.5 border-b border-slate-800/80 bg-slate-950/35 shrink-0">
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  value={docSearch}
                  onChange={(e) => setDocSearch(e.target.value)}
                  placeholder="Filter specs, ADRs, or session log..."
                  aria-label="Filter Specs, ADRs & Session Log"
                  className="w-full pl-8 pr-7 py-1.5 text-xs bg-slate-950 border border-slate-800 rounded-md text-slate-200 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                />
                {docSearch && (
                  <button
                    type="button"
                    onClick={() => setDocSearch('')}
                    title="Clear search filter"
                    aria-label="Clear search filter"
                    className="absolute right-2 top-1/2 -translate-y-1/2 p-0.5 rounded text-slate-400 hover:text-slate-200 cursor-pointer"
                  >
                    <X className="w-3 h-3" />
                  </button>
                )}
              </div>
            </div>

            <div className="divide-y divide-slate-800/80 flex-1 overflow-y-auto">
              {filteredDocs.map((doc) => {
                const isSelected = doc.path === selectedDocPath;
                const active = showReader && isSelected;
                return (
                  <button
                    key={doc.path}
                    type="button"
                    aria-pressed={active}
                    onClick={() => requestSelectDoc(doc.path)}
                    className={`w-full px-4 py-2.5 text-left transition-colors cursor-pointer ${
                      active
                        ? 'bg-slate-800 text-[#e5e9f0] border-l-2 border-l-blue-400'
                        : isSelected
                          ? 'bg-slate-900/60 hover:bg-slate-800/50 text-slate-200'
                          : 'hover:bg-slate-800/40 text-slate-300'
                    }`}
                  >
                    <div className="text-xs font-medium truncate">{doc.title}</div>
                    <div className="text-[11px] font-mono text-slate-500 truncate mt-0.5">
                      {doc.kind} · {doc.path}
                    </div>
                  </button>
                );
              })}
              {filteredDocs.length === 0 && (
                <p className="px-4 py-4 text-xs text-slate-400">
                  No documents match "{docSearch.trim()}".
                </p>
              )}
            </div>
          </CollapsibleSectionCard>
        </div>
      )}

      {/* Side-by-Side Fixed List Width Drag Splitter */}
      {splitActive && isSideBySide && (
        <div
          role="separator"
          tabIndex={0}
          aria-orientation="vertical"
          aria-label="Resize document list width"
          aria-valuemin={MIN_LIST_WIDTH_PX}
          aria-valuemax={Math.round(maxRenderListPx)}
          aria-valuenow={Math.round(renderedListWidthPx)}
          title="Drag to resize file list width"
          onPointerDown={(e) => {
            e.preventDefault();
            setResizingSplit(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'ArrowLeft') {
              e.preventDefault();
              setListWidthPx((p) => Math.max(MIN_LIST_WIDTH_PX, p - 16));
            } else if (e.key === 'ArrowRight') {
              e.preventDefault();
              setListWidthPx((p) => Math.min(maxRenderListPx, p + 16));
            }
          }}
          className={`flex group relative w-3 shrink-0 cursor-col-resize select-none touch-none items-center justify-center rounded transition-colors ${
            resizingSplit ? 'bg-blue-500/15' : 'hover:bg-blue-500/10'
          }`}
        >
          <div
            className={`w-px h-full transition-colors ${
              resizingSplit ? 'bg-blue-400' : 'bg-transparent group-hover:bg-blue-400/70'
            }`}
          />
          <div
            className={`absolute w-1 h-12 rounded-full transition-colors ${
              resizingSplit
                ? 'bg-blue-400'
                : 'bg-slate-700 group-hover:bg-blue-400'
            }`}
          />
        </div>
      )}

      {/* Document Reader / In-Place Editor */}
      {showReader && (
      <CollapsibleSectionCard
        id="panel-specs-reader"
        title={selectedDocPath || 'Document Reader'}
        titleClassName="font-mono text-xs text-slate-200"
        titleSuffix={
          isDirty ? (
            <span className="text-[11px] font-medium text-amber-400 whitespace-nowrap shrink-0">
              · Unsaved changes
            </span>
          ) : undefined
        }
        explanation="Read formatted Markdown, glance at the raw source, or edit this document right here. Saving writes straight to the repository and refreshes project memory automatically so nothing falls out of sync."
        collapsed={isCollapsed('panel-specs-reader', false)}
        helpOpen={isHelpOpen('panel-specs-reader')}
        onToggleCollapse={() => toggleCollapsed('panel-specs-reader', false)}
        onToggleHelp={() => toggleHelp('panel-specs-reader')}
        className="flex-1 min-w-0 min-h-0"
        fillHeight
        leftControls={
          <div className="flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
            <button
              type="button"
              onClick={toggleListCollapsed}
              title={
                listCollapsed
                  ? 'Show Specs, ADRs & Session Log list'
                  : 'Hide Specs, ADRs & Session Log list'
              }
              aria-label={
                listCollapsed
                  ? 'Show Specs, ADRs & Session Log list'
                  : 'Hide Specs, ADRs & Session Log list'
              }
              aria-expanded={!listCollapsed}
              className="p-1.5 rounded-md border border-slate-800 bg-slate-950/70 text-slate-400 hover:text-[#e5e9f0] hover:border-slate-700 transition-colors shrink-0 cursor-pointer"
            >
              {listCollapsed ? (
                <PanelLeftOpen className="w-3.5 h-3.5" />
              ) : (
                <PanelLeftClose className="w-3.5 h-3.5" />
              )}
            </button>
            <button
              type="button"
              onClick={requestCloseReader}
              title="Close document reader"
              aria-label="Close document reader"
              className="p-1.5 rounded-md border border-slate-800 bg-slate-950/70 text-slate-400 hover:text-[#e5e9f0] hover:border-slate-700 transition-colors shrink-0 cursor-pointer"
            >
              <PanelRightClose className="w-3.5 h-3.5" />
            </button>
          </div>
        }
        rightMeta={
          <div className="flex items-center gap-2 shrink-0" onClick={(e) => e.stopPropagation()}>
            <div className="inline-flex items-center p-0.5 rounded-md border border-slate-800 bg-slate-950">
              {(
                [
                  { id: 'rendered', label: 'Rendered', icon: Eye },
                  { id: 'raw', label: 'Raw', icon: FileCode },
                  { id: 'edit', label: 'Edit', icon: Edit3 },
                ] as const
              ).map((item) => {
                const Icon = item.icon;
                const active = mode === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => setMode(item.id)}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-[11px] font-medium rounded transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-slate-800 text-[#e5e9f0]'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Icon className="w-3 h-3" />
                    <span>{item.label}</span>
                  </button>
                );
              })}
            </div>

            {mode === 'edit' && (
              <>
                <button
                  type="button"
                  disabled={!isDirty || saving}
                  onClick={() => {
                    setDraftContent(docContent);
                    setSaveNotice(null);
                    setSaveError(null);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 text-[11px] font-medium rounded border border-slate-700 text-slate-300 hover:bg-slate-800 disabled:opacity-40 whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Discard</span>
                </button>
                <button
                  type="button"
                  disabled={!isDirty || saving}
                  onClick={() => void handleSave()}
                  className="inline-flex items-center gap-1.5 px-3 py-1 text-[11px] font-medium rounded bg-blue-600 hover:bg-blue-500 text-slate-100 disabled:opacity-40 whitespace-nowrap"
                >
                  <Save className="w-3 h-3" />
                  <span>{saving ? 'Saving & Syncing...' : 'Save & Sync Memory'}</span>
                </button>
              </>
            )}
          </div>
        }
      >
        {(pendingDocSwitch || pendingCloseReader) && (
          <div className="px-4 py-2.5 border-b border-amber-500/40 bg-amber-950/30 flex flex-wrap items-center justify-between gap-3 text-xs text-amber-200">
            <span>You have unsaved edits in {selectedDocPath}.</span>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() =>
                  void handleSave(
                    pendingDocSwitch
                      ? { switchTo: pendingDocSwitch }
                      : { closeReader: true },
                  )
                }
                className="px-2.5 py-1 rounded bg-blue-600 hover:bg-blue-500 text-slate-100 font-medium"
              >
                {pendingDocSwitch ? 'Save & Switch' : 'Save & Close'}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (pendingDocSwitch) {
                    const target = pendingDocSwitch;
                    setPendingDocSwitch(null);
                    onSelectDoc(target);
                    onReaderOpenChange(true);
                  } else {
                    setPendingCloseReader(false);
                    onReaderOpenChange(false);
                  }
                }}
                className="px-2.5 py-1 rounded border border-amber-400/50 hover:bg-amber-900/40"
              >
                {pendingDocSwitch ? 'Discard & Switch' : 'Discard & Close'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setPendingDocSwitch(null);
                  setPendingCloseReader(false);
                }}
                className="px-2 py-1 text-slate-300 hover:text-[#e5e9f0]"
              >
                Stay
              </button>
            </div>
          </div>
        )}

        {saveNotice && (
          <div className="px-4 py-2 border-b border-emerald-500/30 bg-emerald-950/25 flex items-center gap-2 text-xs text-emerald-300">
            <Check className="w-3.5 h-3.5 shrink-0" />
            <span>{saveNotice}</span>
          </div>
        )}

        {saveError && (
          <div className="px-4 py-2 border-b border-red-500/40 bg-red-950/30 text-xs text-red-200">
            {saveError}
          </div>
        )}

        <div className="p-5 flex-1 overflow-y-auto min-h-0 flex flex-col">
          {loading || (selectedDocPath && loadedDocPath !== selectedDocPath) ? (
            <p className="text-xs text-slate-400">Loading document...</p>
          ) : mode === 'edit' ? (
            <div className="space-y-2 flex-1 flex flex-col min-h-0">
              <textarea
                value={draftContent}
                onChange={(e) => {
                  setDraftContent(e.target.value);
                  setSaveNotice(null);
                }}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
                    e.preventDefault();
                    if (isDirty && !saving) void handleSave();
                  }
                }}
                spellCheck={false}
                aria-label={`Edit ${selectedDocPath}`}
                className="w-full flex-1 min-h-[24rem] p-3.5 rounded-lg border border-slate-800 bg-slate-950 text-xs font-mono text-slate-100 leading-relaxed focus:outline-none focus:border-blue-500 resize-y"
              />
              <div className="flex items-center justify-between text-[11px] text-slate-500 tabular-nums shrink-0">
                <span>Saving updates the workspace, runtime repo, and Architecture &amp; Policy Memory graph automatically.</span>
                <span>{draftContent.split('\n').length} lines · Ctrl/Cmd+S to save</span>
              </div>
            </div>
          ) : mode === 'raw' ? (
            <pre className="text-xs font-mono text-slate-200 whitespace-pre-wrap leading-relaxed">
              {docContent}
            </pre>
          ) : (
            <MarkdownViewer
              content={docContent}
              docPath={loadedDocPath || selectedDocPath}
              onNavigateDoc={(nextPath) => requestSelectDoc(nextPath)}
            />
          )}
        </div>
      </CollapsibleSectionCard>
      )}
    </div>
  );
}
