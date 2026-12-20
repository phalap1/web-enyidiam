// GET /api/media
// Returns admin-approved live gallery photos (signed URLs) and YouTube video links.
import {
  createSignedUrls,
  json,
  restFetch,
  supabaseConfig,
  type PagesContext,
} from './_supabase';

interface MediaRow {
  id: string;
  kind: 'photo' | 'video';
  title: string;
  caption: string | null;
  alt: string | null;
  image_path: string | null;
  youtube_id: string | null;
  when_recorded: string | null;
  extra_meta: Record<string, unknown> | null;
  display_order: number;
  created_at: string;
}

export async function onRequestGet({ env }: PagesContext): Promise<Response> {
  const cfg = supabaseConfig(env);
  if (!cfg) {
    return json({ configured: false, photos: [], videos: [] }, 200, {
      'Cache-Control': 'public, max-age=60',
    });
  }

  const res = await restFetch(
    cfg,
    'site_media?status=eq.approved&select=id,kind,title,caption,alt,image_path,youtube_id,when_recorded,extra_meta,display_order,created_at&order=display_order.asc,created_at.desc&limit=200',
  );
  if (!res.ok) {
    return json({ configured: true, photos: [], videos: [], error: 'upstream_unavailable' }, 502, {
      'Cache-Control': 'no-store',
    });
  }

  const rows = (await res.json()) as MediaRow[];
  const signed = await createSignedUrls(
    cfg,
    rows.map((r) => r.image_path || '').filter(Boolean),
    3600,
  );

  const photos = rows
    .filter((r) => r.kind === 'photo' && r.image_path && signed.has(r.image_path))
    .map((r) => ({
      id: r.id,
      title: r.title,
      caption: r.caption || r.title,
      alt: r.alt || r.title,
      url: signed.get(r.image_path!)!,
      era: r.when_recorded,
      width: Number(r.extra_meta?.imageWidth) || 1200,
      height: Number(r.extra_meta?.imageHeight) || 900,
    }));

  const videos = rows
    .filter((r) => r.kind === 'video' && r.youtube_id)
    .map((r) => ({
      id: r.youtube_id!,
      recordId: r.id,
      title: r.title,
      description: [r.caption, r.when_recorded].filter(Boolean).join(' · ') || undefined,
    }));

  return json(
    { configured: true, photos, videos },
    200,
    { 'Cache-Control': 'public, max-age=60, s-maxage=300, stale-while-revalidate=600' },
  );
}
