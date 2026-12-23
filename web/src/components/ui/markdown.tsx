import type { ReactNode } from 'react';
import { cn } from '../../lib/utils';

function renderInline(text: string): ReactNode[] {
  const nodes: ReactNode[] = [];
  const pattern = /(`[^`]+`|\*\*[^*]+\*\*|__[^_]+__|\*[^*]+\*|_[^_]+_|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  let key = 0;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(text))) {
    if (match.index > last) nodes.push(text.slice(last, match.index));
    const token = match[0];
    if (token.startsWith('`')) {
      nodes.push(
        <code key={key++} className="rounded bg-muted px-1 py-0.5 font-mono text-[0.85em]">
          {token.slice(1, -1)}
        </code>,
      );
    } else if (token.startsWith('**') || token.startsWith('__')) {
      nodes.push(<strong key={key++} className="font-semibold">{token.slice(2, -2)}</strong>);
    } else if (token.startsWith('*') || token.startsWith('_')) {
      nodes.push(<em key={key++}>{token.slice(1, -1)}</em>);
    } else {
      const link = token.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
      const label = link?.[1] ?? token;
      const target = link?.[2]?.trim() ?? '';
      const safe = /^(https?:\/\/|mailto:|\/)/i.test(target) ? target : undefined;
      nodes.push(safe ? (
        <a key={key++} href={safe} target="_blank" rel="noopener noreferrer" className="text-primary underline underline-offset-2">
          {label}
        </a>
      ) : label);
    }
    last = match.index + token.length;
  }
  if (last < text.length) nodes.push(text.slice(last));
  return nodes;
}

function splitTableRow(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());
}

function isTableSeparator(line: string): boolean {
  const cells = splitTableRow(line);
  return cells.length > 0 && cells.every(cell => /^:?-{3,}:?$/.test(cell));
}

function startsBlock(line: string, next?: string): boolean {
  return /^\s*```/.test(line) || /^#{1,6}\s+/.test(line) || /^\s*>\s?/.test(line) ||
    /^\s*([-*+]|\d+\.)\s+/.test(line) || /^\s*([-*_])(\s*\1){2,}\s*$/.test(line) ||
    (line.includes('|') && next !== undefined && isTableSeparator(next));
}

function renderBlocks(content: string): ReactNode[] {
  const lines = content.replace(/\r\n?/g, '\n').split('\n');
  const blocks: ReactNode[] = [];
  let i = 0;
  let key = 0;
  while (i < lines.length) {
    const line = lines[i]!;
    if (!line.trim()) {
      i += 1;
      continue;
    }
    const fence = line.match(/^\s*```(.*)$/);
    if (fence) {
      const code: string[] = [];
      i += 1;
      while (i < lines.length && !/^\s*```/.test(lines[i]!)) {
        code.push(lines[i]!);
        i += 1;
      }
      if (i < lines.length) i += 1;
      blocks.push(
        <pre key={key++} className="overflow-x-auto rounded-lg border border-border bg-muted/60 p-3 text-xs leading-5">
          <code className="font-mono">{code.join('\n')}</code>
        </pre>,
      );
      continue;
    }
    const heading = line.match(/^(#{1,6})\s+(.*)$/);
    if (heading) {
      const level = heading[1]!.length;
      const text = renderInline(heading[2]!.trim());
      const className = level === 1
        ? 'border-b border-border pb-2 text-xl font-semibold tracking-tight'
        : level === 2
          ? 'pt-1 text-base font-semibold'
          : 'pt-1 text-sm font-semibold';
      if (level === 1) blocks.push(<h1 key={key++} className={className}>{text}</h1>);
      else if (level === 2) blocks.push(<h2 key={key++} className={className}>{text}</h2>);
      else if (level === 3) blocks.push(<h3 key={key++} className={className}>{text}</h3>);
      else if (level === 4) blocks.push(<h4 key={key++} className={className}>{text}</h4>);
      else if (level === 5) blocks.push(<h5 key={key++} className={className}>{text}</h5>);
      else blocks.push(<h6 key={key++} className={className}>{text}</h6>);
      i += 1;
      continue;
    }
    if (/^\s*([-*_])(\s*\1){2,}\s*$/.test(line)) {
      blocks.push(<hr key={key++} className="border-border" />);
      i += 1;
      continue;
    }
    if (line.includes('|') && i + 1 < lines.length && isTableSeparator(lines[i + 1]!)) {
      const headers = splitTableRow(line);
      const aligns = splitTableRow(lines[i + 1]!).map(cell =>
        cell.startsWith(':') && cell.endsWith(':') ? 'text-center'
          : cell.endsWith(':') ? 'text-right' : 'text-left');
      i += 2;
      const rows: string[][] = [];
      while (i < lines.length && lines[i]!.includes('|') && lines[i]!.trim()) {
        rows.push(splitTableRow(lines[i]!));
        i += 1;
      }
      blocks.push(
        <div key={key++} className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full border-collapse text-left text-xs">
            <thead className="bg-muted/70">
              <tr>
                {headers.map((header, index) => (
                  <th key={index} className={cn('border-b border-border px-2.5 py-2 font-medium', aligns[index])}>
                    {renderInline(header)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row, rowIndex) => (
                <tr key={rowIndex} className="border-b border-border last:border-0">
                  {headers.map((_, index) => (
                    <td key={index} className={cn('px-2.5 py-2 align-top', aligns[index])}>
                      {renderInline(row[index] ?? '')}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>,
      );
      continue;
    }
    if (/^\s*>\s?/.test(line)) {
      const quote: string[] = [];
      while (i < lines.length && /^\s*>\s?/.test(lines[i]!)) {
        quote.push(lines[i]!.replace(/^\s*>\s?/, ''));
        i += 1;
      }
      blocks.push(
        <blockquote key={key++} className="border-l-2 border-primary/50 bg-muted/40 px-3 py-2 text-muted-foreground">
          {renderBlocks(quote.join('\n'))}
        </blockquote>,
      );
      continue;
    }
    const unordered = line.match(/^\s*[-*+]\s+(.*)$/);
    if (unordered) {
      const items: string[] = [];
      while (i < lines.length) {
        const item = lines[i]!.match(/^\s*[-*+]\s+(.*)$/);
        if (!item) break;
        items.push(item[1]!);
        i += 1;
      }
      blocks.push(
        <ul key={key++} className="list-disc space-y-1 pl-5">
          {items.map((item, index) => <li key={index}>{renderInline(item)}</li>)}
        </ul>,
      );
      continue;
    }
    const ordered = line.match(/^\s*\d+[.)]\s+(.*)$/);
    if (ordered) {
      const items: string[] = [];
      while (i < lines.length) {
        const item = lines[i]!.match(/^\s*\d+[.)]\s+(.*)$/);
        if (!item) break;
        items.push(item[1]!);
        i += 1;
      }
      blocks.push(
        <ol key={key++} className="list-decimal space-y-1 pl-5">
          {items.map((item, index) => <li key={index}>{renderInline(item)}</li>)}
        </ol>,
      );
      continue;
    }
    const paragraph: string[] = [];
    while (i < lines.length && lines[i]!.trim()) {
      if (paragraph.length > 0 && startsBlock(lines[i]!, lines[i + 1])) break;
      paragraph.push(lines[i]!.trim());
      i += 1;
    }
    blocks.push(<p key={key++}>{renderInline(paragraph.join(' '))}</p>);
  }
  return blocks;
}

export function MarkdownContent({ content, className }: { content: string; className?: string }) {
  return (
    <div className={cn('space-y-3 text-sm leading-6 text-foreground [overflow-wrap:anywhere]', className)}>
      {renderBlocks(content)}
    </div>
  );
}
