import type { ReactNode } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';

export interface CollapsibleSectionCardProps {
  id: string;
  title: string;
  titleClassName?: string;
  titleSuffix?: ReactNode;
  icon?: ReactNode;
  leftControls?: ReactNode;
  rightMeta?: ReactNode;
  flowRightMeta?: boolean;
  explanation: ReactNode;
  collapsed: boolean;
  helpOpen: boolean;
  onToggleCollapse: () => void;
  onToggleHelp: () => void;
  className?: string;
  expandedClassName?: string;
  fillHeight?: boolean;
  children: ReactNode;
}

export function CollapsibleSectionCard({
  id,
  title,
  titleClassName = '',
  titleSuffix,
  icon,
  leftControls,
  rightMeta,
  flowRightMeta = false,
  explanation,
  collapsed,
  helpOpen,
  onToggleCollapse,
  onToggleHelp,
  className = '',
  expandedClassName = '',
  fillHeight = false,
  children,
}: CollapsibleSectionCardProps) {
  const showDivider = helpOpen || !collapsed;
  const containerSizingClass = collapsed
    ? fillHeight
      ? 'lg:self-start'
      : ''
    : fillHeight
      ? `flex flex-col lg:h-full ${expandedClassName}`
      : expandedClassName;
  const bodySizingClass = fillHeight ? 'min-w-0 flex-1 min-h-0 flex flex-col' : 'min-w-0';

  return (
    <section
      className={`rounded-lg border border-slate-800 bg-slate-950/50 overflow-hidden ${containerSizingClass} ${className}`}
    >
      <div
        className={`relative px-4 py-2.5 flex flex-wrap lg:flex-nowrap items-center gap-x-4 gap-y-1.5 bg-slate-900/35 hover:bg-slate-900/65 transition-colors shrink-0 ${
          showDivider ? 'border-b border-slate-800' : ''
        }`}
      >
        <div className="flex items-center gap-2 min-w-0 max-w-full mr-auto">
          {leftControls && (
            <div className="relative z-10 flex items-center gap-1.5 shrink-0">{leftControls}</div>
          )}
          <span className="text-slate-400 shrink-0 pointer-events-none" aria-hidden="true">
            <ChevronRight
              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                collapsed ? '' : 'rotate-90'
              }`}
            />
          </span>
          {icon && <span className="shrink-0 pointer-events-none">{icon}</span>}
          <h3 className="min-w-0 flex items-center">
            <button
              type="button"
              onClick={onToggleCollapse}
              aria-expanded={!collapsed}
              aria-controls={`${id}-body`}
              className={`text-left text-xs font-semibold text-[#e5e9f0] truncate cursor-pointer focus:outline-none focus-visible:underline after:content-[''] after:absolute after:inset-0 ${titleClassName}`}
            >
              {title}
            </button>
          </h3>
          {titleSuffix && (
            <span className="inline-flex items-center gap-1.5 min-w-0 shrink-0 pointer-events-none">
              {titleSuffix}
            </span>
          )}
          <button
            type="button"
            onClick={onToggleHelp}
            aria-expanded={helpOpen}
            aria-controls={`${id}-help`}
            aria-label={
              helpOpen ? `Hide description for ${title}` : `Show description for ${title}`
            }
            title={helpOpen ? 'Hide description' : 'About this section'}
            className="relative z-10 inline-flex items-center justify-center w-5 h-5 rounded border border-transparent hover:border-slate-700 hover:bg-slate-800/80 text-slate-400 hover:text-blue-300 transition-colors shrink-0"
          >
            <ChevronDown
              className={`w-3.5 h-3.5 transition-transform duration-150 ${
                helpOpen ? 'rotate-180 text-blue-300' : ''
              }`}
            />
          </button>
        </div>
        {rightMeta &&
          (flowRightMeta ? (
            rightMeta
          ) : (
            <div className="relative z-10 min-w-0 max-w-full">{rightMeta}</div>
          ))}
      </div>

      {helpOpen && (
        <div
          id={`${id}-help`}
          role="region"
          aria-label={`${title} description`}
          className={`px-4 py-2.5 bg-slate-900/55 text-xs leading-relaxed text-slate-300 shrink-0 ${
            !collapsed ? 'border-b border-slate-800' : ''
          }`}
        >
          {explanation}
        </div>
      )}

      {!collapsed && (
        <div id={`${id}-body`} className={bodySizingClass}>
          {children}
        </div>
      )}
    </section>
  );
}
