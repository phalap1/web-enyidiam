// GET /api/tributes
// Returns approved tributes with crisp HD & thumbnail URLs (R2 edge-cached or Supabase signed),
// plus `submissionsLive` and `cmsPrimary` flags.
import {
  diagnoseConfig,
  getSiteSettings,
  json,
  resolveMediaUrls,
  restFetch,
  supabaseConfig,
  type PagesContext,
} from './_supabase';

interface TributeRow {
  id: string;
  slug?: string | null;
  name: string;
  relation: string;
  location: string | null;
  body: string;
  pull_quote: string | null;
  person_id: string | null;
  image_path: string | null;
  thumb_path?: string | null;
  storage_backend?: string | null;
  avatar_mode?: boolean | null;
  image_alt: string | null;
  image_caption: string | null;
  extra_meta: Record<string, unknown> | null;
  featured: boolean;
  display_order: number;
  created_at: string;
}

export async function onRequestGet({ env }: PagesContext): Promise<Response> {
  try {
    const cfg = supabaseConfig(env);
    if (!cfg) {
      return json(
        {
          configured: false,
          reason: diagnoseConfig(env),
          submissionsLive: false,
          cmsPrimary: { photos: false, tributes: false, videos: false },
          tributes: [],
        },
        200,
        { 'Cache-Control': 'no-store' },
      );
    }

    const [settings, res] = await Promise.all([
      getSiteSettings(cfg),
      restFetch(
        cfg,
        'tributes?status=eq.approved&select=*&order=display_order.asc,created_at.desc&limit=500',
      ),
    ]);

    if (!res.ok) {
      return json(
        {
          configured: true,
          submissionsLive: settings.submissionsLive,
          cmsPrimary: settings.cmsPrimary,
          tributes: [],
          error: `Supabase query failed (HTTP ${res.status})`,
        },
        502,
        { 'Cache-Control': 'no-store' },
      );
    }

    const rows = (await res.json()) as TributeRow[];
    const urlMap = await resolveMediaUrls(
      cfg,
      rows.flatMap((r) => [
        { key: r.image_path, backend: r.storage_backend },
        { key: r.thumb_path, backend: r.storage_backend },
      ]),
      3600,
    );

    const tributes = rows.map((r) => {
      const hdUrl = r.image_path ? urlMap.get(r.image_path) ?? null : null;
      const thumbUrl = (r.thumb_path ? urlMap.get(r.thumb_path) : null) ?? hdUrl;
      return {
        id: r.id,
        slug: r.slug ?? null,
        name: r.name,
        relation: r.relation,
        location: r.location,
        body: r.body,
        pullQuote: r.pull_quote,
        personId: r.person_id,
        imageUrl: hdUrl,
        thumbUrl,
        avatarMode: Boolean(r.avatar_mode),
        imageAlt: r.image_alt,
        imageCaption: r.image_caption,
        extraMeta: r.extra_meta ?? {},
        featured: Boolean(r.featured),
        displayOrder: Number(r.display_order) || 100,
        createdAt: r.created_at,
      };
    });

    return json(
      {
        configured: true,
        submissionsLive: settings.submissionsLive,
        cmsPrimary: settings.cmsPrimary,
        tributes,
      },
      200,
      { 'Cache-Control': 'no-store' },
    );
  } catch (err) {
    return json(
      {
        configured: false,
        error: err instanceof Error ? err.message : 'Unexpected server error',
        tributes: [],
      },
      500,
      { 'Cache-Control': 'no-store' },
    );
  }
}
