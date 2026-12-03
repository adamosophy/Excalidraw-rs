import { useState, type ReactNode } from 'react';
import Markdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Check, Copy } from 'lucide-react';

interface MarkdownViewerProps {
  content: string;
  docPath: string;
  onNavigateDoc?: (path: string) => void;
}

function resolveRelativeAssetPath(docPath: string, rawTarget: string): string {
  const clean = rawTarget.split('#')[0].split('?')[0].trim();
  if (/^https?:\/\//i.test(clean)) return clean;
  if (clean.startsWith('/')) {
    const trimmed = clean.replace(/^\/+/, '');
    if (trimmed.startsWith('docs/')) {
      return `/api/documents/asset?path=${encodeURIComponent(trimmed)}`;
    }
    return clean;
  }

  const baseParts = docPath.split('/').slice(0, -1);
  for (const seg of clean.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') {
      baseParts.pop();
    } else {
      baseParts.push(seg);
    }
  }
  const resolved = baseParts.join('/');
  if (resolved.startsWith('docs/') && /\.(png|jpe?g|webp|svg)$/i.test(resolved)) {
    return `/api/documents/asset?path=${encodeURIComponent(resolved)}`;
  }
  return resolved;
}

function resolveDocLinkTarget(docPath: string, rawHref: string): string | null {
  if (/^https?:\/\//i.test(rawHref) || rawHref.startsWith('#')) return null;
  const clean = rawHref.split('#')[0].trim();
  if (!clean.endsWith('.md')) return null;
  const baseParts = docPath.split('/').slice(0, -1);
  for (const seg of clean.split('/')) {
    if (!seg || seg === '.') continue;
    if (seg === '..') baseParts.pop();
    else baseParts.push(seg);
  }
  return baseParts.join('/');
}

function CodeBlock({ className, children }: { className?: string; children?: ReactNode }) {
  const [copied, setCopied] = useState(false);
  const langMatch = className?.match(/language-([\w-]+)/);
  const lang = langMatch?.[1] || '';
  const text = String(children ?? '').replace(/\n$/, '');

  const handleCopy = () => {
    void navigator.clipboard?.writeText(text).then(() => {
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    });
  };

  return (
    <div className="my-3.5 rounded-lg border border-slate-800 bg-slate-950 overflow-hidden">
      <div className="px-3.5 py-1.5 border-b border-slate-800/80 bg-slate-900/60 flex items-center justify-between text-[11px] text-slate-400">
        <span className="font-mono">{lang || 'text'}</span>
        <button
          type="button"
          onClick={handleCopy}
          className="inline-flex items-center gap-1 text-slate-400 hover:text-slate-200 transition-colors"
        >
          {copied ? <Check className="w-3 h-3 text-emerald-400" /> : <Copy className="w-3 h-3" />}
          <span>{copied ? 'Copied' : 'Copy'}</span>
        </button>
      </div>
      <pre className="p-3.5 text-xs font-mono text-slate-200 overflow-x-auto leading-relaxed">
        <code>{text}</code>
      </pre>
    </div>
  );
}

export function MarkdownViewer({
  content,
  docPath,
  onNavigateDoc,
}: MarkdownViewerProps) {
  return (
    <div className="space-y-1 text-sm text-slate-300 leading-relaxed">
      <Markdown
        remarkPlugins={[remarkGfm]}
        urlTransform={(url) => url}
        components={{
          h1: ({ children }) => (
            <h1 className="text-xl font-semibold text-[#e5e9f0] tracking-tight mt-2 mb-3 pb-2 border-b border-slate-800">
              {children}
            </h1>
          ),
          h2: ({ children }) => (
            <h2 className="text-base font-semibold text-[#e5e9f0] mt-6 mb-2.5 pb-1.5 border-b border-slate-800">
              {children}
            </h2>
          ),
          h3: ({ children }) => (
            <h3 className="text-sm font-semibold text-slate-100 mt-4 mb-2">{children}</h3>
          ),
          h4: ({ children }) => (
            <h4 className="text-xs font-semibold tracking-wide text-slate-300 mt-3 mb-1.5">
              {children}
            </h4>
          ),
          p: ({ node, children }) => {
            const hasImage = Boolean(
              node?.children?.some(
                (child) => child.type === 'element' && child.tagName === 'img',
              ),
            );
            if (hasImage) {
              return <div className="my-2.5 text-sm text-slate-300 leading-relaxed">{children}</div>;
            }
            return <p className="my-2.5 text-sm text-slate-300 leading-relaxed">{children}</p>;
          },
          a: ({ href = '', children }) => {
            const internalMd = resolveDocLinkTarget(docPath, href);
            if (internalMd && onNavigateDoc) {
              return (
                <button
                  type="button"
                  onClick={() => onNavigateDoc(internalMd)}
                  className="text-blue-400 hover:text-blue-300 underline underline-offset-2 text-left"
                >
                  {children}
                </button>
              );
            }
            if (/^https?:\/\//i.test(href)) {
              return (
                <a
                  href={href}
                  target="_blank"
                  rel="noreferrer"
                  className="text-blue-400 hover:text-blue-300 underline underline-offset-2"
                >
                  {children}
                </a>
              );
            }
            return <span className="text-slate-300 underline decoration-slate-600">{children}</span>;
          },
          img: ({ src = '', alt = '' }) => {
            const resolvedSrc = resolveRelativeAssetPath(docPath, src);
            return (
              <figure className="my-4 rounded-lg border border-slate-800 bg-slate-950/70 overflow-hidden">
                <img
                  src={resolvedSrc}
                  alt={alt || 'Documentation diagram'}
                  referrerPolicy="no-referrer"
                  className="w-full h-auto block"
                  loading="lazy"
                />
                {alt && (
                  <figcaption className="px-3.5 py-2 text-xs text-slate-400 border-t border-slate-800 bg-slate-900/60">
                    {alt}
                  </figcaption>
                )}
              </figure>
            );
          },
          ul: ({ children }) => (
            <ul className="my-2.5 pl-5 list-disc space-y-1.5 text-sm text-slate-300 marker:text-slate-500">
              {children}
            </ul>
          ),
          ol: ({ children }) => (
            <ol className="my-2.5 pl-5 list-decimal space-y-1.5 text-sm text-slate-300 marker:text-slate-400">
              {children}
            </ol>
          ),
          li: ({ children }) => <li className="leading-relaxed">{children}</li>,
          input: ({ checked, type }) => {
            if (type !== 'checkbox') return null;
            return (
              <input
                type="checkbox"
                checked={Boolean(checked)}
                readOnly
                aria-label={checked ? 'Completed task' : 'Pending task'}
                className="mr-2 align-middle rounded border-slate-600 bg-slate-900 accent-emerald-500"
              />
            );
          },
          blockquote: ({ children }) => (
            <blockquote className="my-3 px-4 py-2.5 rounded-lg border border-slate-800 bg-slate-950/60 text-xs text-slate-300 space-y-1">
              {children}
            </blockquote>
          ),
          hr: () => <hr className="my-5 border-slate-800" />,
          strong: ({ children }) => <strong className="font-semibold text-[#e5e9f0]">{children}</strong>,
          em: ({ children }) => <em className="italic text-slate-200">{children}</em>,
          del: ({ children }) => <del className="line-through text-slate-500">{children}</del>,
          table: ({ children }) => (
            <div className="my-4 rounded-lg border border-slate-800 overflow-x-auto bg-slate-950/50">
              <table className="w-full text-left border-collapse text-xs tabular-nums">
                {children}
              </table>
            </div>
          ),
          thead: ({ children }) => (
            <thead className="bg-slate-900/80 border-b border-slate-800 text-slate-200">
              {children}
            </thead>
          ),
          tbody: ({ children }) => <tbody className="divide-y divide-slate-800/70">{children}</tbody>,
          tr: ({ children }) => <tr className="hover:bg-slate-800/25">{children}</tr>,
          th: ({ children }) => (
            <th className="px-3.5 py-2.5 font-semibold text-slate-200 whitespace-nowrap">
              {children}
            </th>
          ),
          td: ({ children }) => <td className="px-3.5 py-2 text-slate-300 align-top">{children}</td>,
          pre: ({ children }) => <>{children}</>,
          code: ({ className, children }) => {
            const isBlock = Boolean(className?.includes('language-')) || String(children).includes('\n');
            if (isBlock) {
              return <CodeBlock className={className}>{children}</CodeBlock>;
            }
            return (
              <code className="px-1.5 py-0.5 rounded bg-slate-800/90 text-slate-200 font-mono text-[11px]">
                {children}
              </code>
            );
          },
        }}
      >
        {content}
      </Markdown>
    </div>
  );
}
