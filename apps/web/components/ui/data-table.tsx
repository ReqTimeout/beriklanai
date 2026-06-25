"use client";

import * as React from "react";
import {
  flexRender,
  getCoreRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type ColumnDef,
  type SortingState,
  type ColumnFiltersState,
  type Row,
} from "@tanstack/react-table";
import { ChevronDown, ChevronUp, ChevronsUpDown, Search } from "lucide-react";
import { cn } from "@/lib/utils";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";

/**
 * DataTable — Vercel-style sortable, filterable, paginated table.
 * Built on @tanstack/react-table.
 *
 * Use:
 *   <DataTable columns={cols} data={rows} searchKey="nama" pageSize={25} />
 */
export interface DataTableProps<TData> {
  columns: ColumnDef<TData, unknown>[];
  data: TData[];
  /** Column accessor key to enable global search input on */
  searchKey?: string;
  /** Page size (default 25) */
  pageSize?: number;
  /** Optional click handler per row */
  onRowClick?: (row: Row<TData>) => void;
  /** Hide the search input entirely */
  hideSearch?: boolean;
  /** Right-aligned toolbar slot */
  toolbarRight?: React.ReactNode;
  /** Loading state (skeleton rows) */
  loading?: boolean;
  /** Optional container className */
  className?: string;
  /** Empty state message */
  emptyMessage?: string;
}

export function DataTable<TData>({
  columns,
  data,
  searchKey,
  pageSize = 25,
  onRowClick,
  hideSearch = false,
  toolbarRight,
  loading = false,
  className,
  emptyMessage = "No data.",
}: DataTableProps<TData>) {
  const [sorting, setSorting] = React.useState<SortingState>([]);
  const [columnFilters, setColumnFilters] = React.useState<ColumnFiltersState>([]);
  const [globalFilter, setGlobalFilter] = React.useState("");

  const table = useReactTable({
    data,
    columns,
    state: { sorting, columnFilters, globalFilter },
    onSortingChange: setSorting,
    onColumnFiltersChange: setColumnFilters,
    onGlobalFilterChange: setGlobalFilter,
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    getPaginationRowModel: getPaginationRowModel(),
    initialState: { pagination: { pageSize } },
    globalFilterFn: "includesString",
  });

  const visibleRows = table.getRowModel().rows;
  const hasData = data.length > 0;
  const filteredCount = table.getFilteredRowModel().rows.length;

  return (
    <div className={cn("space-y-3", className)}>
      {/* Toolbar */}
      {(searchKey || toolbarRight) && !hideSearch && (
        <div className="flex items-center justify-between gap-3">
          {searchKey ? (
            <div className="relative max-w-sm flex-1">
              <Search className="text-muted-foreground absolute left-3 top-1/2 size-4 -translate-y-1/2" />
              <Input
                placeholder={`Search ${searchKey}…`}
                value={globalFilter}
                onChange={(e) => setGlobalFilter(e.target.value)}
                className="h-9 pl-9"
              />
            </div>
          ) : (
            <div />
          )}
          {toolbarRight}
        </div>
      )}

      {/* Table */}
      <div className="overflow-hidden rounded-lg border border-border/60">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              {table.getHeaderGroups().map((hg) => (
                <tr
                  key={hg.id}
                  className="border-b border-border/60 bg-muted/30"
                >
                  {hg.headers.map((header) => {
                    const canSort = header.column.getCanSort();
                    const sortDir = header.column.getIsSorted();
                    return (
                      <th
                        key={header.id}
                        style={{ width: header.getSize?.() ?? undefined }}
                        className="text-muted-foreground px-4 py-2.5 text-left text-xs font-medium uppercase tracking-wider"
                      >
                        {header.isPlaceholder ? null : canSort ? (
                          <button
                            type="button"
                            onClick={header.column.getToggleSortingHandler()}
                            className="inline-flex items-center gap-1 hover:text-foreground"
                          >
                            {flexRender(
                              header.column.columnDef.header,
                              header.getContext(),
                            )}
                            {sortDir === "asc" ? (
                              <ChevronUp className="size-3" />
                            ) : sortDir === "desc" ? (
                              <ChevronDown className="size-3" />
                            ) : (
                              <ChevronsUpDown className="size-3 opacity-40" />
                            )}
                          </button>
                        ) : (
                          flexRender(
                            header.column.columnDef.header,
                            header.getContext(),
                          )
                        )}
                      </th>
                    );
                  })}
                </tr>
              ))}
            </thead>
            <tbody>
              {loading ? (
                Array.from({ length: 5 }).map((_, i) => (
                  <tr key={`skel-${i}`} className="border-b border-border/40">
                    {columns.map((_, j) => (
                      <td key={j} className="px-4 py-3">
                        <div className="bg-muted/60 h-4 w-full animate-pulse rounded" />
                      </td>
                    ))}
                  </tr>
                ))
              ) : visibleRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={columns.length}
                    className="text-muted-foreground px-4 py-12 text-center text-sm"
                  >
                    {hasData ? "No results for this filter." : emptyMessage}
                  </td>
                </tr>
              ) : (
                visibleRows.map((row) => (
                  <tr
                    key={row.id}
                    onClick={onRowClick ? () => onRowClick(row) : undefined}
                    className={cn(
                      "border-b border-border/40 transition-colors last:border-0",
                      onRowClick && "hover:bg-muted/40 cursor-pointer",
                    )}
                  >
                    {row.getVisibleCells().map((cell) => (
                      <td key={cell.id} className="px-4 py-3 align-middle">
                        {flexRender(
                          cell.column.columnDef.cell,
                          cell.getContext(),
                        )}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Pagination */}
      {hasData && table.getPageCount() > 1 && (
        <div className="text-muted-foreground flex items-center justify-between text-xs">
          <div>
            {filteredCount} hasil · halaman {table.getState().pagination.pageIndex + 1}{" "}
            dari {table.getPageCount()}
          </div>
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="sm"
              onClick={() => table.previousPage()}
              disabled={!table.getCanPreviousPage()}
              className="h-8"
            >
              Sebelumnya
            </Button>
            <Button
              variant="ghost"
              size="sm"
              onClick={() => table.nextPage()}
              disabled={!table.getCanNextPage()}
              className="h-8"
            >
              Berikutnya
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}