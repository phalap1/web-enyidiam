// GET /api/family
// Returns the live admin-managed genealogy tree (`site_settings.key = 'family_tree'`)
// so every name, relationship, or marriage edited in /admin/ reflects immediately on the family map.
import {
  diagnoseConfig,
  json,
  restFetch,
  supabaseConfig,
  type PagesContext,
} from './_supabase';

export async function onRequestGet({ env }: PagesContext): Promise<Response> {
  try {
    const cfg = supabaseConfig(env);
    if (!cfg) {
      return json(
        { configured: false, live: false, reason: diagnoseConfig(env), people: [], marriages: [] },
        200,
        { 'Cache-Control': 'no-store' },
      );
    }

    const res = await restFetch(cfg, 'site_settings?key=eq.family_tree&select=value,updated_at&limit=1');
    if (!res.ok) {
      return json(
        { configured: true, live: false, error: `Supabase query failed (HTTP ${res.status})`, people: [], marriages: [] },
        502,
        { 'Cache-Control': 'no-store' },
      );
    }

    const rows = (await res.json()) as { value?: { people?: unknown[]; marriages?: unknown[] }; updated_at?: string }[];
    const val = rows[0]?.value;
    const people = Array.isArray(val?.people) ? val.people : [];
    const marriages = Array.isArray(val?.marriages) ? val.marriages : [];

    return json(
      {
        configured: true,
        live: people.length > 0,
        people,
        marriages,
        updatedAt: rows[0]?.updated_at ?? null,
      },
      200,
      { 'Cache-Control': 'no-store' },
    );
  } catch (err) {
    return json(
      { configured: false, live: false, error: err instanceof Error ? err.message : 'Unexpected server error', people: [], marriages: [] },
      500,
      { 'Cache-Control': 'no-store' },
    );
  }
}
