/**
 * Exact spreadsheet maths done in code, never by the model.
 * The model describes what it wants (filter, group, aggregate); this module
 * computes it, so totals and averages are always correct.
 */

export type Row = Record<string, unknown>;

export type FilterOp = "eq" | "neq" | "gt" | "gte" | "lt" | "lte" | "contains";
export interface Filter {
  column: string;
  op: FilterOp;
  value: string | number;
}
export type Agg = "sum" | "avg" | "min" | "max" | "count" | "count_distinct";

export interface SheetQuery {
  filters?: Filter[];
  groupBy?: string[];
  aggregations?: { column: string; fn: Agg; as?: string }[];
  sortBy?: { column: string; direction: "asc" | "desc" };
  limit?: number;
  columns?: string[];
}

export function toNumber(v: unknown): number | null {
  if (typeof v === "number") return Number.isFinite(v) ? v : null;
  if (typeof v === "string") {
    const cleaned = v.replace(/[,\s₹$€£]/g, "");
    if (cleaned === "") return null;
    const n = Number(cleaned);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

/** Case-insensitive column lookup so "Total" and "total" both work. */
function resolveColumn(row: Row, column: string): unknown {
  if (column in row) return row[column];
  const key = Object.keys(row).find((k) => k.trim().toLowerCase() === column.trim().toLowerCase());
  return key ? row[key] : undefined;
}

function matches(row: Row, f: Filter): boolean {
  const raw = resolveColumn(row, f.column);
  const a = toNumber(raw);
  const b = toNumber(f.value);
  const sa = String(raw ?? "").toLowerCase();
  const sb = String(f.value).toLowerCase();
  switch (f.op) {
    case "eq":
      return a !== null && b !== null ? a === b : sa === sb;
    case "neq":
      return a !== null && b !== null ? a !== b : sa !== sb;
    case "contains":
      return sa.includes(sb);
    case "gt":
      return a !== null && b !== null && a > b;
    case "gte":
      return a !== null && b !== null && a >= b;
    case "lt":
      return a !== null && b !== null && a < b;
    case "lte":
      return a !== null && b !== null && a <= b;
  }
}

function aggregate(rows: Row[], column: string, fn: Agg): number {
  if (fn === "count") return rows.length;
  if (fn === "count_distinct") return new Set(rows.map((r) => String(resolveColumn(r, column) ?? ""))).size;
  const nums = rows.map((r) => toNumber(resolveColumn(r, column))).filter((n): n is number => n !== null);
  if (nums.length === 0) return 0;
  switch (fn) {
    case "sum":
      return round(nums.reduce((s, n) => s + n, 0));
    case "avg":
      return round(nums.reduce((s, n) => s + n, 0) / nums.length);
    case "min":
      return Math.min(...nums);
    case "max":
      return Math.max(...nums);
  }
}

function round(n: number): number {
  return Math.round(n * 10000) / 10000;
}

export function runSheetQuery(rows: Row[], q: SheetQuery) {
  let data = rows;
  for (const f of q.filters ?? []) data = data.filter((r) => matches(r, f));
  const matchedRows = data.length;

  let result: Row[];
  if (q.aggregations && q.aggregations.length > 0) {
    const groups = new Map<string, Row[]>();
    const keys = q.groupBy ?? [];
    for (const r of data) {
      const k = JSON.stringify(keys.map((c) => resolveColumn(r, c) ?? null));
      const g = groups.get(k);
      if (g) g.push(r);
      else groups.set(k, [r]);
    }
    if (groups.size === 0 && keys.length === 0) groups.set("[]", []);
    result = [...groups.entries()].map(([k, g]) => {
      const out: Row = {};
      const vals = JSON.parse(k) as unknown[];
      keys.forEach((c, i) => (out[c] = vals[i]));
      for (const a of q.aggregations!) out[a.as ?? `${a.fn}_${a.column}`] = aggregate(g, a.column, a.fn);
      return out;
    });
  } else {
    result = q.columns?.length
      ? data.map((r) => Object.fromEntries(q.columns!.map((c) => [c, resolveColumn(r, c)])))
      : data;
  }

  if (q.sortBy) {
    const { column, direction } = q.sortBy;
    const dir = direction === "desc" ? -1 : 1;
    result = [...result].sort((x, y) => {
      const a = resolveColumn(x, column);
      const b = resolveColumn(y, column);
      const na = toNumber(a);
      const nb = toNumber(b);
      if (na !== null && nb !== null) return (na - nb) * dir;
      return String(a ?? "").localeCompare(String(b ?? "")) * dir;
    });
  }

  const limit = Math.min(q.limit ?? 50, 200);
  return { matchedRows, totalRows: rows.length, returnedRows: Math.min(result.length, limit), rows: result.slice(0, limit) };
}

/** Column names and a few sample rows, so the model can plan a query. */
export function describeSheet(rows: Row[]) {
  const columns = Array.from(new Set(rows.slice(0, 50).flatMap((r) => Object.keys(r))));
  return { rowCount: rows.length, columns, sample: rows.slice(0, 5) };
}
