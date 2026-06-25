"use client";

import * as React from "react";
import { ChevronDown, ChevronUp, ChevronsUpDown, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { Input } from "@/components/ui/input";
import { Button } from "@/components/ui/button";

export interface BulkAction {
  label: string;
  onClick: (selectedIndices: number[]) => void;
  variant?: "default" | "outline" | "destructive";
  icon?: React.ReactNode;
}

export interface AdminTableProps {
  headers: string[];
  rows: React.ReactNode[][];
  searchKeys?: number[];
  pageSize?: number;
  emptyTitle?: string;
  emptyDescription?: React.ReactNode;
  emptyIcon?: React.ReactNode;
  toolbarRight?: React.ReactNode;
  className?: string;
  rowKey?: (rowIndex: number) => string;
  bulkActions?: BulkAction[];
  selectable?: boolean;
}

export function AdminTable({
  headers,
  rows,
  searchKeys,
  pageSize = 25,
  emptyTitle = "No data.",
  emptyDescription,
  emptyIcon,
  toolbarRight,
  className,
  rowKey,
  bulkActions,
  selectable = false,
}: AdminTableProps) {
  const [query, setQuery] = React.useState("");
  const [sortCol, setSortCol] = React.useState<number | null>(null);
  const [sortDir, setSortDir] = React.useState<"asc" | "desc">("asc");
  const [page, setPage] = React.useState(0);
  const [selected, setSelected] = React.useState<Set<number>>(new Set());

  const stringRows = React.useMemo(
    () => rows.map((cells) => cells.map((c) => extractText(c))),
    [rows],
  );

  const filtered = React.useMemo(() => {
    let idx: number[] = rows.map((_, i) => i);
    if (query) {
      const q = query.toLowerCase();
      const keys = searchKeys ?? headers.map((_, i) => i);
      idx = idx.filter((i) =>
        keys.some((k) => (stringRows[i][k] ?? "").toLowerCase().includes(q)),
      );
    }
    if (sortCol != null) {
      idx = [...idx].sort((a, b) => {
        const av = stringRows[a][sortCol] ?? "";
        const bv = stringRows[b][sortCol] ?? "";
        const an = Number(av);
        const bn = Number(bv);
        if (!isNaN(an) && !isNaN(bn) && av !== "" && bv !== "") {
          return sortDir === "asc" ? an - bn : bn - an;
        }
        const cmp = av.localeCompare(bv, "id-ID", { numeric: true });
        return sortDir === "asc" ? cmp : -cmp;
      });
    }
    return idx;
  }, [rows, stringRows, query, sortCol, sortDir, searchKeys, headers]);

  const pageCount = Math.max(1, Math.ceil(filtered.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  const start = safePage * pageSize;
  const visibleIdx = filtered.slice(start, start + pageSize);

  function toggleSort(idx: number) {
    if (sortCol === idx) {
      setSortDir(sortDir === "asc" ? "desc" : "asc");
    } else {
      setSortCol(idx);
      setSortDir("asc");
    }
  }

  function toggleRow(origIdx: number) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(origIdx)) next.delete(origIdx); else next.add(origIdx);
      return next;
    });
  }

  function toggleAll() {
    if (selected.size === visibleIdx.length && visibleIdx.length > 0) {
      setSelected(new Set());
    } else {
      setSelected(new Set(visibleIdx));
    }
  }

  const allSelected = visibleIdx.length > 0 && visibleIdx.every((i) => selected.has(i));
  const colSpan = headers.length + (selectable ? 1 : 0);

  React.useEffect(() => {
    if (!selectable) return;
    const handler = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement)?.tagName;
      if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return;

      if (e.key === "Escape") {
        setSelected(new Set());
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === "a") {
        e.preventDefault();
        setSelected(new Set(visibleIdx));
        return;
      }
    };
    window.addEventListener("keydown", handler);
    return () => window.removeEventListener("keydown", handler);
  }, [selectable, visibleIdx]);

  return (
    <div className={cn("space-y-3", className)}>
      <div className="flex items-center justify-between gap-3">
        <div className="relative max-w-sm flex-1">
          <Search className="text-muted-foreground absolute left-3 top-1/2 size-4 -translate-y-1/2" />
          <Input
            placeholder="Search..."
            value={query}
            onChange={(e) => { setQuery(e.target.value); setPage(0); }}
            className="h-9 pl-9"
          />
        </div>
        {toolbarRight}
      </div>

      {bulkActions && selectable && selected.size > 0 && (
        <div className="flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-2">
          <span className="text-xs font-semibold text-primary">{selected.size} selected</span>
          {bulkActions.map((ba, i) => (
            <Button key={i} size="sm" variant={ba.variant || "default"} onClick={() => ba.onClick([...selected])} className="h-7 gap-1 text-xs">
              {ba.icon}
              {ba.label}
            </Button>
          ))}
          <Button size="sm" variant="ghost" onClick={() => setSelected(new Set())} className="h-7 text-xs">Cancel</Button>
        </div>
      )}

      <div className="overflow-hidden rounded-lg border border-border/60">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border/60 bg-muted/30 text-xs uppercase tracking-wider text-muted-foreground">
                {selectable && (
                  <th className="w-10 px-3 py-2.5">
                    <input type="checkbox" checked={allSelected} onChange={toggleAll} className="rounded border-border" />
                  </th>
                )}
                {headers.map((h, i) => {
                  const isSorted = sortCol === i;
                  return (
                    <th key={i} onClick={() => toggleSort(i)} className="hover:text-foreground cursor-pointer px-4 py-2.5 text-left font-medium">
                      <span className="inline-flex items-center gap-1">
                        {h}
                        {isSorted ? (sortDir === "asc" ? <ChevronUp className="size-3" /> : <ChevronDown className="size-3" />) : <ChevronsUpDown className="size-3 opacity-30" />}
                      </span>
                    </th>
                  );
                })}
              </tr>
            </thead>
            <tbody>
              {visibleIdx.length === 0 ? (
                <tr>
                  <td colSpan={colSpan} className="text-muted-foreground px-4 py-12 text-center text-sm">
                    {emptyIcon && <div className="mb-2 flex justify-center">{emptyIcon}</div>}
                    <p className="font-medium">{query ? "No results for this filter." : emptyTitle}</p>
                    {emptyDescription && !query && <p className="mt-1 text-xs">{emptyDescription}</p>}
                  </td>
                </tr>
              ) : (
                visibleIdx.map((origIdx) => (
                  <tr
                    key={rowKey ? rowKey(origIdx) : String(origIdx)}
                    className={cn(
                      "border-b border-border/40 transition-colors last:border-0 hover:bg-muted/30",
                      selected.has(origIdx) && "bg-primary/5",
                    )}
                  >
                    {selectable && (
                      <td className="px-3 py-3">
                        <input type="checkbox" checked={selected.has(origIdx)} onChange={() => toggleRow(origIdx)} className="rounded border-border" />
                      </td>
                    )}
                    {rows[origIdx].map((cell, j) => (
                      <td key={j} className="px-4 py-3 align-middle">{cell}</td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {pageCount > 1 && (
        <div className="text-muted-foreground flex items-center justify-between text-xs">
          <div>{filtered.length} hasil · halaman {safePage + 1} dari {pageCount}</div>
          <div className="flex items-center gap-1">
            <button type="button" onClick={() => setPage(Math.max(0, safePage - 1))} disabled={safePage === 0} className="hover:bg-muted rounded-md px-2.5 py-1 disabled:opacity-30">Sebelumnya</button>
            <button type="button" onClick={() => setPage(Math.min(pageCount - 1, safePage + 1))} disabled={safePage >= pageCount - 1} className="hover:bg-muted rounded-md px-2.5 py-1 disabled:opacity-30">Berikutnya</button>
          </div>
        </div>
      )}
    </div>
  );
}

function extractText(node: React.ReactNode): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(extractText).join(" ");
  if (React.isValidElement(node)) {
    const props = node.props as { children?: React.ReactNode };
    return extractText(props.children);
  }
  return "";
}
