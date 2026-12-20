// GET /api/tributes
// Returns approved live tributes with server-generated signed URLs (1h TTL)
// and whether the public submission form is currently live.
import {
  createSignedUrls,
  getSubmissionsLive,
  json,
  restFetch,
  supabaseConfig,
  type PagesContext,
} from './_supabase';

interface TributeRow {
  id: string;
  name: string;
  relation: string;
  location: string | null;
  body: string;
  pull_quote: string | null;
  person_id: string | null;
  image_path: string | null;
  image_alt: string | null;
  image_caption: string | null;
  extra_meta: Record<string, unknown> | null;
  featured: boolean;
  display_order: number;
  created_at: string;
}

export async function onRequestGet({ env }: PagesContext): Promise<Response> {
  const cfg = supabaseConfig(env);
  if (!cfg) {
    return json(
      { configured: false, submissionsLive: false, tributes: [] },
      200,
      { 'Cache-Control': 'public, max-age=60' },
    );
  }

  const [submissionsLive, res] = await Promise.all([
    getSubmissionsLive(cfg),
    restFetch(
      cfg,
      'tributes?status=eq.approved&select=id,name,relation,location,body,pull_quote,person_id,image_path,image_alt,image_caption,extra_meta,featured,display_order,created_at&order=display_order.asc,created_at.desc&limit=200',
    ),
  ]);

  if (!res.ok) {
    return json(
      { configured: true, submissionsLive, tributes: [], error: 'upstream_unavailable' },
      502,
      { 'Cache-Control': 'no-store' },
    );
  }

  const rows = (await res.json()) as TributeRow[];
  const signed = await createSignedUrls(
    cfg,
    rows.map((r) => r.image_path || '').filter(Boolean),
    3600,
  );

  const tributes = rows.map((r) => ({
    id: r.id,
    name: r.name,
    relation: r.relation,
    location: r.location,
    body: r.body,
    pullQuote: r.pull_quote,
    personId: r.person_id,
    imageUrl: r.image_path ? signed.get(r.image_path) ?? null : null,
    imageAlt: r.image_alt,
    imageCaption: r.image_caption,
    extraMeta: r.extra_meta ?? {},
    featured: r.featured,
    displayOrder: r.display_order,
    createdAt: r.created_at,
  }));

  return json(
    { configured: true, submissionsLive, tributes },
    200,
    {
      // Edge cache for 5 minutes; signed URLs remain valid for 60 minutes
      'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600',
    },
  );
}
