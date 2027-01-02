// GET /api/media
// Returns admin-approved gallery photos (crisp 1920px HD + 640px thumb URLs) and YouTube videos,
// including homepage Bento flags and `cmsPrimary` cutover status.
import {
  diagnoseConfig,
  getSiteSettings,
  json,
  resolveMediaUrls,
  restFetch,
  supabaseConfig,
  type PagesContext,
} from './_supabase';

interface MediaRow {
  id: string;
  slug?: string | null;
  kind: 'photo' | 'video';
  title: string;
  caption: string | null;
  alt: string | null;
  image_path: string | null;
  hd_path?: string | null;
  thumb_path?: string | null;
  storage_backend?: string | null;
  youtube_id: string | null;
  when_recorded: string | null;
  show_on_home?: boolean | null;
  width?: number | null;
  height?: number | null;
  extra_meta: Record<string, unknown> | null;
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
          cmsPrimary: { photos: false, tributes: false, videos: false },
          photos: [],
          homePhotos: [],
          videos: [],
        },
        200,
        { 'Cache-Control': 'no-store' },
      );
    }

    const [settings, res] = await Promise.all([
      getSiteSettings(cfg),
      restFetch(
        cfg,
        'site_media?status=eq.approved&select=*&order=display_order.asc,created_at.desc&limit=500',
      ),
    ]);

    if (!res.ok) {
      return json(
        {
          configured: true,
          cmsPrimary: settings.cmsPrimary,
          photos: [],
          homePhotos: [],
          videos: [],
          error: `Supabase query failed (HTTP ${res.status})`,
        },
        502,
        { 'Cache-Control': 'no-store' },
      );
    }

    const rows = (await res.json()) as MediaRow[];
    const urlMap = await resolveMediaUrls(
      cfg,
      rows.flatMap((r) => [
        { key: r.hd_path || r.image_path, backend: r.storage_backend },
        { key: r.thumb_path, backend: r.storage_backend },
      ]),
      3600,
    );

    const photos = rows
      .filter((r) => r.kind === 'photo' && (r.hd_path || r.image_path))
      .map((r) => {
        const hdKey = (r.hd_path || r.image_path)!;
        const hdUrl = urlMap.get(hdKey);
        if (!hdUrl) return null;
        const thumbUrl = (r.thumb_path ? urlMap.get(r.thumb_path) : null) ?? hdUrl;
        const width = Number(r.width) || Number(r.extra_meta?.imageWidth) || 1600;
        const height = Number(r.height) || Number(r.extra_meta?.imageHeight) || 1200;
        return {
          id: r.id,
          slug: r.slug ?? null,
          title: r.title,
          caption: r.caption || r.title,
          alt: r.alt || r.title,
          url: hdUrl,
          hdUrl,
          thumbUrl,
          era: r.when_recorded,
          showOnHome: Boolean(r.show_on_home),
          displayOrder: Number(r.display_order) || 100,
          width,
          height,
        };
      })
      .filter((p): p is NonNullable<typeof p> => Boolean(p));

    const homePhotos = photos.filter((p) => p.showOnHome).slice(0, 8);
    const effectiveHomePhotos = homePhotos.length ? homePhotos : photos.slice(0, 5);

    const videos = rows
      .filter((r) => r.kind === 'video' && r.youtube_id)
      .map((r) => ({
        id: r.youtube_id!,
        recordId: r.id,
        slug: r.slug ?? null,
        title: r.title,
        description: [r.caption, r.when_recorded].filter(Boolean).join(' · ') || undefined,
        caption: r.caption || '',
        when: r.when_recorded || '',
        showOnHome: Boolean(r.show_on_home),
        displayOrder: Number(r.display_order) || 100,
      }));

    return json(
      {
        configured: true,
        cmsPrimary: settings.cmsPrimary,
        photos,
        homePhotos: effectiveHomePhotos,
        videos,
      },
      200,
      { 'Cache-Control': 'no-store' },
    );
  } catch (err) {
    return json(
      {
        configured: false,
        error: err instanceof Error ? err.message : 'Unexpected server error',
        photos: [],
        homePhotos: [],
        videos: [],
      },
      500,
      { 'Cache-Control': 'no-store' },
    );
  }
}
