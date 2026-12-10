import "server-only";

/** Airtable over REST with a personal access token (AIRTABLE_TOKEN). */

const API = "https://api.airtable.com/v0";

function token() {
  const t = process.env.AIRTABLE_TOKEN;
  if (!t) throw new Error("Airtable is not set up: add AIRTABLE_TOKEN to .env.local");
  return t;
}

/** Optional allow-list of base ids (AIRTABLE_BASES=app1,app2). Empty = every base the token can see. */
function allowed(baseId: string) {
  const list = (process.env.AIRTABLE_BASES ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  if (list.length && !list.includes(baseId)) throw new Error(`Base ${baseId} is not in AIRTABLE_BASES`);
}

async function at<T = Record<string, unknown>>(path: string, init: RequestInit = {}): Promise<T> {
  const r = await fetch(`${API}${path}`, {
    ...init,
    headers: { authorization: `Bearer ${token()}`, "content-type": "application/json", ...(init.headers ?? {}) },
  });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const e = (j as { error?: { message?: string; type?: string } | string }).error;
    throw new Error(`Airtable error ${r.status}: ${typeof e === "string" ? e : (e?.message ?? e?.type ?? "")}`);
  }
  return j as T;
}

export const airtableConfigured = () => Boolean(process.env.AIRTABLE_TOKEN);

export async function listBases() {
  const r = await at<{ bases: { id: string; name: string }[] }>("/meta/bases");
  const list = (process.env.AIRTABLE_BASES ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return r.bases.filter((b) => !list.length || list.includes(b.id));
}

export async function baseSchema(baseId: string) {
  allowed(baseId);
  const r = await at<{ tables: { id: string; name: string; primaryFieldId: string; fields: { name: string; type: string }[] }[] }>(
    `/meta/bases/${baseId}/tables`,
  );
  return r.tables.map((t) => ({ table: t.name, id: t.id, fields: t.fields.map((f) => `${f.name} (${f.type})`) }));
}

export async function queryRecords(
  baseId: string,
  table: string,
  opts: { filterByFormula?: string; maxRecords?: number; fields?: string[]; sortField?: string; sortDirection?: "asc" | "desc" } = {},
) {
  allowed(baseId);
  const p = new URLSearchParams({ maxRecords: String(Math.min(opts.maxRecords ?? 20, 100)) });
  if (opts.filterByFormula) p.set("filterByFormula", opts.filterByFormula);
  opts.fields?.forEach((f) => p.append("fields[]", f));
  if (opts.sortField) {
    p.set("sort[0][field]", opts.sortField);
    p.set("sort[0][direction]", opts.sortDirection ?? "asc");
  }
  const r = await at<{ records: { id: string; createdTime: string; fields: Record<string, unknown> }[] }>(
    `/${baseId}/${encodeURIComponent(table)}?${p}`,
  );
  return r.records.map((x) => ({ id: x.id, ...x.fields }));
}

export async function getRecord(baseId: string, table: string, recordId: string) {
  allowed(baseId);
  const r = await at<{ id: string; fields: Record<string, unknown> }>(`/${baseId}/${encodeURIComponent(table)}/${recordId}`);
  return { id: r.id, ...r.fields };
}

export async function createRecord(baseId: string, table: string, fields: Record<string, unknown>) {
  allowed(baseId);
  const r = await at<{ id: string; fields: Record<string, unknown> }>(`/${baseId}/${encodeURIComponent(table)}`, {
    method: "POST",
    body: JSON.stringify({ fields, typecast: true }),
  });
  return { id: r.id, ...r.fields };
}

export async function updateRecord(baseId: string, table: string, recordId: string, fields: Record<string, unknown>) {
  allowed(baseId);
  const r = await at<{ id: string; fields: Record<string, unknown> }>(`/${baseId}/${encodeURIComponent(table)}/${recordId}`, {
    method: "PATCH",
    body: JSON.stringify({ fields, typecast: true }),
  });
  return { id: r.id, ...r.fields };
}
