import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Check } from 'lucide-react';
import { cn } from '../../lib/utils';

interface CompactMarkdownInputProps {
  id?: string;
  value: string;
  onChange: (nextValue: string) => void;
  placeholder?: string;
  className?: string;
  ariaLabel?: string;
}

type ParsedLine =
  | { kind: 'checkbox'; indent: number; checked: boolean; content: string; prefix: string }
  | { kind: 'bullet'; indent: number; content: string; prefix: string }
  | { kind: 'ordered'; indent: number; num: number; content: string; prefix: string }
  | { kind: 'quote'; indent: number; content: string; prefix: string }
  | { kind: 'heading'; level: number; content: string }
  | { kind: 'text'; content: string };

export function parseCompactMarkdownLine(line: string): ParsedLine {
  const checkboxMatch = line.match(/^(\s*)([-*+])\s+\[([ xX])\]\s?(.*)$/);
  if (checkboxMatch) {
    return {
      kind: 'checkbox',
      indent: checkboxMatch[1].length,
      checked: checkboxMatch[3].toLowerCase() === 'x',
      content: checkboxMatch[4],
      prefix: `${checkboxMatch[1]}${checkboxMatch[2]} [ ] `,
    };
  }

  const bulletMatch = line.match(/^(\s*)([-*+])\s+(.*)$/);
  if (bulletMatch) {
    return {
      kind: 'bullet',
      indent: bulletMatch[1].length,
      content: bulletMatch[3],
      prefix: `${bulletMatch[1]}${bulletMatch[2]} `,
    };
  }

  const orderedMatch = line.match(/^(\s*)(\d+)\.\s+(.*)$/);
  if (orderedMatch) {
    const num = Number(orderedMatch[2]);
    return {
      kind: 'ordered',
      indent: orderedMatch[1].length,
      num: Number.isFinite(num) ? num : 1,
      content: orderedMatch[3],
      prefix: `${orderedMatch[1]}${num}. `,
    };
  }

  const quoteMatch = line.match(/^(\s*)>\s?(.*)$/);
  if (quoteMatch) {
    return {
      kind: 'quote',
      indent: quoteMatch[1].length,
      content: quoteMatch[2],
      prefix: `${quoteMatch[1]}> `,
    };
  }

  const headingMatch = line.match(/^(#{1,3})\s+(.*)$/);
  if (headingMatch) {
    return {
      kind: 'heading',
      level: headingMatch[1].length,
      content: headingMatch[2],
    };
  }

  return { kind: 'text', content: line };
}

/**
 * Pure React inline Markdown renderer (no raw HTML injection):
 * supports `code`, **bold**, *italic*, ~~strike~~, and [label](https://...).
 */
function renderInlineMarkdown(text: string): React.ReactNode {
  if (!text) return null;
  const pattern =
    /(`[^`]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\))/g;
  const nodes: React.ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={key++}
          className="px-1 py-0.5 rounded bg-slate-800 text-indigo-400 font-mono text-[11px]"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={key++} className="font-bold text-slate-100">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('~~') && token.endsWith('~~')) {
      nodes.push(
        <del key={key++} className="line-through text-slate-500">
          {token.slice(2, -2)}
        </del>
      );
    } else if (token.startsWith('*') && token.endsWith('*')) {
      nodes.push(
        <em key={key++} className="italic text-slate-200">
          {token.slice(1, -1)}
        </em>
      );
    } else if (token.startsWith('[')) {
      const linkMatch = token.match(/^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)$/);
      if (linkMatch) {
        nodes.push(
          <a
            key={key++}
            href={linkMatch[2]}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => e.stopPropagation()}
            className="ld-indigo underline underline-offset-2 hover:opacity-80"
          >
            {linkMatch[1]}
          </a>
        );
      } else {
        nodes.push(token);
      }
    }
    lastIndex = match.index + token.length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }

  return nodes.length > 0 ? nodes : text;
}

export const CompactMarkdownInput: React.FC<CompactMarkdownInputProps> = ({
  id,
  value,
  onChange,
  placeholder,
  className,
  ariaLabel,
}) => {
  const [activeLineIdx, setActiveLineIdx] = useState<number | null>(null);
  const activeTextareaRef = useRef<HTMLTextAreaElement | null>(null);
  const pendingCursorRef = useRef<number | null>(null);

  const lines = value === '' ? [''] : value.split('\n');

  useLayoutEffect(() => {
    if (activeLineIdx === null) return;
    const el = activeTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  }, [activeLineIdx, value]);

  useEffect(() => {
    if (activeLineIdx === null) return;
    const el = activeTextareaRef.current;
    if (!el) return;
    el.focus();
    if (pendingCursorRef.current !== null) {
      const pos = Math.max(0, Math.min(pendingCursorRef.current, el.value.length));
      el.setSelectionRange(pos, pos);
      pendingCursorRef.current = null;
    }
  }, [activeLineIdx]);

  useEffect(() => {
    if (activeLineIdx !== null && activeLineIdx >= lines.length) {
      setActiveLineIdx(Math.max(0, lines.length - 1));
    }
  }, [activeLineIdx, lines.length]);

  const commitLines = (nextLines: string[]) => {
    const joined = nextLines.join('\n');
    onChange(joined);
  };

  const focusLine = (idx: number, cursorOffset?: number) => {
    const clamped = Math.max(0, Math.min(idx, lines.length - 1));
    pendingCursorRef.current = cursorOffset ?? lines[clamped].length;
    setActiveLineIdx(clamped);
  };

  const toggleCheckboxAt = (idx: number) => {
    const next = [...lines];
    const line = next[idx] ?? '';
    if (/^\s*[-*+]\s+\[ \]/.test(line)) {
      next[idx] = line.replace(/^(\s*[-*+]\s+)\[ \]/, '$1[x]');
    } else if (/^\s*[-*+]\s+\[[xX]\]/.test(line)) {
      next[idx] = line.replace(/^(\s*[-*+]\s+)\[[xX]\]/, '$1[ ]');
    }
    commitLines(next);
  };

  const handleLineChange = (idx: number, raw: string) => {
    if (raw.includes('\n')) {
      const pasted = raw.replace(/\r\n/g, '\n').split('\n');
      const next = [...lines];
      next.splice(idx, 1, ...pasted);
      commitLines(next);
      pendingCursorRef.current = pasted[pasted.length - 1].length;
      setActiveLineIdx(idx + pasted.length - 1);
      return;
    }
    const next = [...lines];
    next[idx] = raw;
    commitLines(next);
  };

  const handleKeyDown = (idx: number, e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    const el = e.currentTarget;
    const line = lines[idx] ?? '';
    const start = el.selectionStart ?? line.length;
    const end = el.selectionEnd ?? line.length;

    if (e.key === 'Escape') {
      e.preventDefault();
      setActiveLineIdx(null);
      return;
    }

    if (e.key === 'Tab') {
      e.preventDefault();
      const next = [...lines];
      if (e.shiftKey) {
        if (line.startsWith('  ')) {
          next[idx] = line.slice(2);
          commitLines(next);
          pendingCursorRef.current = Math.max(0, start - 2);
          window.requestAnimationFrame(() => {
            const cur = activeTextareaRef.current;
            if (cur && pendingCursorRef.current !== null) {
              cur.setSelectionRange(pendingCursorRef.current, pendingCursorRef.current);
              pendingCursorRef.current = null;
            }
          });
        }
      } else {
        next[idx] = `  ${line}`;
        commitLines(next);
        pendingCursorRef.current = start + 2;
        window.requestAnimationFrame(() => {
          const cur = activeTextareaRef.current;
          if (cur && pendingCursorRef.current !== null) {
            cur.setSelectionRange(pendingCursorRef.current, pendingCursorRef.current);
            pendingCursorRef.current = null;
          }
        });
      }
      return;
    }

    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      const before = line.slice(0, start);
      const after = line.slice(end);
      const parsed = parseCompactMarkdownLine(before);

      // Pressing Enter on an empty list/quote marker exits the list cleanly
      const isEmptyMarker =
        (parsed.kind === 'bullet' ||
          parsed.kind === 'ordered' ||
          parsed.kind === 'checkbox' ||
          parsed.kind === 'quote') &&
        parsed.content.trim() === '' &&
        after.trim() === '';

      if (isEmptyMarker) {
        const next = [...lines];
        next[idx] = '';
        commitLines(next);
        pendingCursorRef.current = 0;
        window.requestAnimationFrame(() => {
          activeTextareaRef.current?.setSelectionRange(0, 0);
        });
        return;
      }

      let continuationPrefix = '';
      if (parsed.kind === 'bullet') {
        continuationPrefix = parsed.prefix;
      } else if (parsed.kind === 'checkbox') {
        continuationPrefix = parsed.prefix;
      } else if (parsed.kind === 'ordered') {
        const indentStr = ' '.repeat(parsed.indent);
        continuationPrefix = `${indentStr}${parsed.num + 1}. `;
      } else if (parsed.kind === 'quote') {
        continuationPrefix = parsed.prefix;
      }

      const next = [...lines];
      next[idx] = before;
      next.splice(idx + 1, 0, `${continuationPrefix}${after}`);
      commitLines(next);
      pendingCursorRef.current = continuationPrefix.length;
      setActiveLineIdx(idx + 1);
      return;
    }

    if (e.key === 'Backspace' && start === 0 && end === 0 && idx > 0) {
      e.preventDefault();
      const prevLen = lines[idx - 1].length;
      const next = [...lines];
      next[idx - 1] = `${next[idx - 1]}${line}`;
      next.splice(idx, 1);
      commitLines(next);
      pendingCursorRef.current = prevLen;
      setActiveLineIdx(idx - 1);
      return;
    }

    if (e.key === 'ArrowUp' && idx > 0 && start === 0 && end === 0) {
      e.preventDefault();
      focusLine(idx - 1, lines[idx - 1].length);
      return;
    }

    if (e.key === 'ArrowDown' && idx < lines.length - 1 && start === line.length && end === line.length) {
      e.preventDefault();
      focusLine(idx + 1, 0);
    }
  };

  const isEmpty = value.trim() === '';

  return (
    <div
      id={id}
      role="textbox"
      aria-multiline="true"
      aria-label={ariaLabel}
      tabIndex={activeLineIdx === null ? 0 : -1}
      onFocus={(e) => {
        if (e.target === e.currentTarget && activeLineIdx === null) {
          focusLine(lines.length - 1);
        }
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget) {
          focusLine(lines.length - 1);
        }
      }}
      className={cn(
        'w-full rounded-lg bg-slate-950 border border-slate-800 focus-within:border-indigo-500/60 px-2.5 py-1.5 text-xs text-slate-100 leading-relaxed custom-scrollbar overflow-y-auto transition-colors cursor-text',
        className
      )}
    >
      {isEmpty && activeLineIdx === null ? (
        <div
          onClick={() => focusLine(0, 0)}
          className="text-slate-500 select-none leading-relaxed min-h-[18px]"
        >
          {placeholder}
        </div>
      ) : (
        <div className="space-y-0.5">
          {lines.map((line, idx) => {
            if (activeLineIdx === idx) {
              return (
                <textarea
                  key={idx}
                  ref={activeTextareaRef}
                  rows={1}
                  value={line}
                  onChange={(e) => handleLineChange(idx, e.target.value)}
                  onKeyDown={(e) => handleKeyDown(idx, e)}
                  onBlur={() => {
                    window.requestAnimationFrame(() => {
                      setActiveLineIdx((cur) => (cur === idx ? null : cur));
                    });
                  }}
                  placeholder={idx === 0 && lines.length === 1 ? placeholder : undefined}
                  className="block w-full resize-none overflow-hidden bg-transparent text-xs text-slate-100 placeholder:text-slate-500 outline-none theme-caret leading-relaxed p-0 m-0"
                />
              );
            }

            const parsed = parseCompactMarkdownLine(line);
            const indentPx =
              'indent' in parsed ? Math.min(3, Math.floor(parsed.indent / 2)) * 12 : 0;

            return (
              <div
                key={idx}
                onClick={(e) => {
                  e.stopPropagation();
                  focusLine(idx);
                }}
                style={indentPx > 0 ? { paddingLeft: `${indentPx}px` } : undefined}
                className="min-h-[19px] break-words rounded hover:bg-slate-900/70 transition-colors"
              >
                {parsed.kind === 'checkbox' ? (
                  <div className="flex items-start gap-1.5">
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={(e) => {
                        e.stopPropagation();
                        toggleCheckboxAt(idx);
                      }}
                      className={cn(
                        'mt-[3px] w-3.5 h-3.5 rounded border flex items-center justify-center shrink-0 transition-colors cursor-pointer',
                        parsed.checked
                          ? 'bg-indigo-600 border-indigo-600 text-white'
                          : 'border-slate-600 bg-slate-900 hover:border-indigo-500'
                      )}
                      aria-label={parsed.checked ? 'Mark incomplete' : 'Mark complete'}
                    >
                      {parsed.checked && <Check size={9} strokeWidth={3} />}
                    </button>
                    <span
                      className={cn(
                        'min-w-0 flex-1',
                        parsed.checked ? 'line-through text-slate-500' : 'text-slate-100'
                      )}
                    >
                      {renderInlineMarkdown(parsed.content) || '\u00A0'}
                    </span>
                  </div>
                ) : parsed.kind === 'bullet' ? (
                  <div className="flex items-start gap-1.5">
                    <span className="ld-indigo font-bold select-none leading-relaxed shrink-0">
                      •
                    </span>
                    <span className="min-w-0 flex-1 text-slate-100">
                      {renderInlineMarkdown(parsed.content) || '\u00A0'}
                    </span>
                  </div>
                ) : parsed.kind === 'ordered' ? (
                  <div className="flex items-start gap-1.5">
                    <span className="ld-indigo font-semibold tabular-nums select-none shrink-0 min-w-[14px]">
                      {parsed.num}.
                    </span>
                    <span className="min-w-0 flex-1 text-slate-100">
                      {renderInlineMarkdown(parsed.content) || '\u00A0'}
                    </span>
                  </div>
                ) : parsed.kind === 'quote' ? (
                  <div className="border-l-2 border-indigo-500/60 pl-2 text-slate-400 italic">
                    {renderInlineMarkdown(parsed.content) || '\u00A0'}
                  </div>
                ) : parsed.kind === 'heading' ? (
                  <div
                    className={cn(
                      'font-bold text-slate-100',
                      parsed.level === 1 ? 'text-[13px]' : 'text-xs'
                    )}
                  >
                    {renderInlineMarkdown(parsed.content)}
                  </div>
                ) : (
                  <div className="text-slate-100">
                    {line ? renderInlineMarkdown(line) : '\u00A0'}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
