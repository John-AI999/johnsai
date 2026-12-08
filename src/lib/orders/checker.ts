/**
 * Order checker engine. Pure functions, no I/O, fully deterministic.
 * The AI never decides pass/fail: it only explains what these rules found.
 */

export interface NormalizedOrder {
  orderRef: string;
  customerRef: string; // an id, never a name
  garment: string;
  orderDate: string | null;
  measurements: Record<string, number | null>;
}

export type Severity = "flag" | "escalate";

export type Rule =
  | { type: "range"; field: string; min?: number; max?: number; garment?: string; severity?: Severity }
  | { type: "diff"; a: string; b: string; minDiff?: number; maxDiff?: number; garment?: string; severity?: Severity }
  | { type: "required"; fields: string[]; garment?: string; severity?: Severity }
  | { type: "history"; field: string; maxChange: number; garment?: string; severity?: Severity };

export interface RuleRef {
  id: string;
  title: string;
  rule: Rule;
}

export interface Flag {
  ruleId: string;
  ruleTitle: string;
  severity: Severity;
  field: string;
  message: string;
  value?: number | null;
}

export interface CheckResult {
  orderRef: string;
  result: "pass" | "flag" | "escalate";
  flags: Flag[];
  rulesApplied: number;
}

const norm = (s: string) => s.trim().toLowerCase().replace(/[\s_-]+/g, " ");

function get(m: Record<string, number | null>, field: string): number | null | undefined {
  if (field in m) return m[field];
  const key = Object.keys(m).find((k) => norm(k) === norm(field));
  return key === undefined ? undefined : m[key];
}

function appliesTo(rule: Rule, garment: string): boolean {
  if (!rule.garment) return true;
  return norm(garment).includes(norm(rule.garment));
}

export function checkOrder(
  order: NormalizedOrder,
  rules: RuleRef[],
  previous?: NormalizedOrder | null,
  /** Display names for measurement codes, e.g. { CH: "Chest" }. */
  labels: Record<string, string> = {},
): CheckResult {
  const name = (code: string) => {
    const key = Object.keys(labels).find((k) => norm(k) === norm(code));
    return key ? labels[key] : code;
  };
  const flags: Flag[] = [];
  let applied = 0;

  for (const { id, title, rule } of rules) {
    if (!appliesTo(rule, order.garment)) continue;
    applied++;
    const severity: Severity = rule.severity ?? "flag";
    const push = (field: string, message: string, value?: number | null) =>
      flags.push({ ruleId: id, ruleTitle: title, severity, field, message, value });

    switch (rule.type) {
      case "required":
        for (const f of rule.fields) {
          const v = get(order.measurements, f);
          if (v === undefined || v === null) push(f, `${name(f)} is missing`, null);
        }
        break;
      case "range": {
        const v = get(order.measurements, rule.field);
        if (v === undefined || v === null) break; // missing values are the "required" rule's job
        if (rule.min !== undefined && v < rule.min) push(rule.field, `${name(rule.field)} ${v} is below the minimum ${rule.min}`, v);
        if (rule.max !== undefined && v > rule.max) push(rule.field, `${name(rule.field)} ${v} is above the maximum ${rule.max}`, v);
        break;
      }
      case "diff": {
        const a = get(order.measurements, rule.a);
        const b = get(order.measurements, rule.b);
        if (a == null || b == null) break;
        const d = Math.round((a - b) * 100) / 100;
        const label = `${name(rule.a)} − ${name(rule.b)}`;
        if (rule.minDiff !== undefined && d < rule.minDiff) push(rule.a, `${label} is ${d}, below ${rule.minDiff}`, d);
        if (rule.maxDiff !== undefined && d > rule.maxDiff) push(rule.a, `${label} is ${d}, above ${rule.maxDiff}`, d);
        break;
      }
      case "history": {
        if (!previous) break;
        const now = get(order.measurements, rule.field);
        const before = get(previous.measurements, rule.field);
        if (now == null || before == null) break;
        const change = Math.round(Math.abs(now - before) * 100) / 100;
        if (change > rule.maxChange)
          push(
            rule.field,
            `${name(rule.field)} changed by ${change} since order ${previous.orderRef} (${before} → ${now}); limit ${rule.maxChange}`,
            now,
          );
        break;
      }
    }
  }

  const result = flags.some((f) => f.severity === "escalate") ? "escalate" : flags.length ? "flag" : "pass";
  return { orderRef: order.orderRef, result, flags, rulesApplied: applied };
}

/** Validates a rule object coming from the database or an import file. */
export function parseRule(raw: unknown): Rule | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const num = (v: unknown) => (typeof v === "number" ? v : undefined);
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : undefined);
  const severity = r.severity === "escalate" ? "escalate" : r.severity === "flag" ? "flag" : undefined;
  const garment = str(r.garment);
  switch (r.type) {
    case "range": {
      const field = str(r.field);
      if (!field || (num(r.min) === undefined && num(r.max) === undefined)) return null;
      return { type: "range", field, min: num(r.min), max: num(r.max), garment, severity };
    }
    case "diff": {
      const a = str(r.a), b = str(r.b);
      if (!a || !b) return null;
      return { type: "diff", a, b, minDiff: num(r.minDiff), maxDiff: num(r.maxDiff), garment, severity };
    }
    case "required": {
      const fields = Array.isArray(r.fields) ? r.fields.filter((f): f is string => typeof f === "string") : [];
      return fields.length ? { type: "required", fields, garment, severity } : null;
    }
    case "history": {
      const field = str(r.field), maxChange = num(r.maxChange);
      return field && maxChange !== undefined ? { type: "history", field, maxChange, garment, severity } : null;
    }
    default:
      return null;
  }
}
