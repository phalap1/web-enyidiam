// Server-only Supabase REST, Cloudflare R2 primary storage (10 GB free, $0 egress),
// and private Supabase Storage fallback helper for Cloudflare Pages Functions.
// Never import this file from client-side code.

export interface R2ObjectBody {
  body: ReadableStream;
  httpEtag?: string;
  size: number;
  httpMetadata?: {
    contentType?: string;
    cacheControl?: string;
  };
  writeHttpMetadata?(headers: Headers): void;
}

export interface R2BucketBinding {
  get(key: string): Promise<R2ObjectBody | null>;
  put(
    key: string,
    value: ArrayBuffer | Uint8Array | ReadableStream | string,
    options?: {
      httpMetadata?: { contentType?: string; cacheControl?: string };
      customMetadata?: Record<string, string>;
    },
  ): Promise<unknown>;
  delete(keys: string | string[]): Promise<void>;
}

export interface Env {
  PUBLIC_SUPABASE_URL?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  ADMIN_SECRET?: string;
  CF_ACCESS_ALLOWED_EMAILS?: string;
  MEDIA_BUCKET?: R2BucketBinding;
}

export interface PagesContext {
  request: Request;
  env: Env;
  params?: Record<string, string | string[]>;
}

export type StorageBackend = 'r2' | 'supabase';

export interface CmsPrimaryFlags {
  photos: boolean;
  tributes: boolean;
  videos: boolean;
}

export const SUPABASE_BUCKET = 'tribute-media';
export const MAX_HD_BYTES = 1500 * 1024; // 1.5 MB ceiling for crisp 1920px WebP HD photos
export const MAX_THUMB_BYTES = 220 * 1024; // 220 KB ceiling for 640px grid thumbnails
export const MAX_UPLOAD_BYTES = MAX_HD_BYTES;

export function hasR2(env: Env): boolean {
  return Boolean(env.MEDIA_BUCKET && typeof env.MEDIA_BUCKET.put === 'function');
}

export function supabaseConfig(env: Env): { url: string; serviceKey: string } | null {
  const rawUrl = (env.SUPABASE_URL || env.PUBLIC_SUPABASE_URL || '').trim().replace(/^['"]|['"]$/g, '').replace(/\/+$/, '');
  const serviceKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim().replace(/^['"]|['"]$/g, '');
  if (!rawUrl || !serviceKey) return null;
  const normalizedUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  try {
    const parsed = new URL(normalizedUrl);
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    // Reject keys with embedded newlines/control chars that cause Worker 1101 header errors
    if (/[\r\n\x00-\x1f]/.test(serviceKey)) return null;
    return { url: `${parsed.protocol}//${parsed.host}`, serviceKey };
  } catch {
    return null;
  }
}

export function diagnoseConfig(env: Env): string {
  const rawUrl = (env.SUPABASE_URL || env.PUBLIC_SUPABASE_URL || '').trim();
  const rawKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!rawUrl) return 'PUBLIC_SUPABASE_URL secret is missing in Cloudflare Pages.';
  if (!rawKey) return 'SUPABASE_SERVICE_ROLE_KEY secret is missing in Cloudflare Pages.';
  if (/[\r\n]/.test(rawKey)) return 'SUPABASE_SERVICE_ROLE_KEY contains a newline character; re-save it cleanly.';
  const normalized = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
  try {
    const u = new URL(normalized);
    if (!u.hostname.includes('.')) return 'PUBLIC_SUPABASE_URL is not a valid https://xxxx.supabase.co URL.';
  } catch {
    return 'PUBLIC_SUPABASE_URL is not a valid URL (did it get swapped with an API key?).';
  }
  return 'Supabase configuration looks valid.';
}

export function json(
  data: unknown,
  status = 200,
  extraHeaders: Record<string, string> = {},
): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'X-Content-Type-Options': 'nosniff',
      ...extraHeaders,
    },
  });
}

export async function restFetch(
  cfg: { url: string; serviceKey: string },
  path: string,
  init: RequestInit = {},
): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('apikey', cfg.serviceKey);
  headers.set('Authorization', `Bearer ${cfg.serviceKey}`);
  if (init.body && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  try {
    return await fetch(`${cfg.url}/rest/v1/${path.replace(/^\/+/, '')}`, {
      ...init,
      headers,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Network error';
    return new Response(JSON.stringify({ error: `Upstream fetch failed: ${msg}` }), {
      status: 502,
      headers: { 'Content-Type': 'application/json' },
    });
  }
}

export async function createSignedUrls(
  cfg: { url: string; serviceKey: string },
  paths: string[],
  expiresIn = 3600,
): Promise<Map<string, string>> {
  const clean = [...new Set(paths.filter(Boolean))];
  const out = new Map<string, string>();
  if (!clean.length) return out;

  const res = await fetch(`${cfg.url}/storage/v1/object/sign/${SUPABASE_BUCKET}`, {
    method: 'POST',
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ expiresIn, paths: clean }),
  });

  if (!res.ok) return out;
  const rows = (await res.json()) as { path?: string; signedURL?: string; error?: string }[];
  for (const row of rows) {
    if (row.path && row.signedURL && !row.error) {
      const full = row.signedURL.startsWith('http')
        ? row.signedURL
        : `${cfg.url}/storage/v1${row.signedURL.startsWith('/') ? '' : '/'}${row.signedURL}`;
      out.set(row.path, full);
    }
  }
  return out;
}

export function r2PublicProxyUrl(key: string): string {
  const encoded = key
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  return `/api/media-file/${encoded}`;
}

export async function putMediaObject(
  env: Env,
  cfg: { url: string; serviceKey: string },
  objectPath: string,
  bytes: ArrayBuffer,
  contentType: string,
): Promise<{ ok: boolean; backend: StorageBackend; error?: string }> {
  if (hasR2(env)) {
    try {
      await env.MEDIA_BUCKET!.put(objectPath, bytes, {
        httpMetadata: {
          contentType,
          cacheControl: objectPath.startsWith('pending/')
            ? 'private, no-store'
            : 'public, max-age=31536000, immutable',
        },
      });
      return { ok: true, backend: 'r2' };
    } catch (err) {
      return {
        ok: false,
        backend: 'r2',
        error: err instanceof Error ? err.message.slice(0, 180) : 'R2 upload failed',
      };
    }
  }

  const encodedPath = objectPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const res = await fetch(`${cfg.url}/storage/v1/object/${SUPABASE_BUCKET}/${encodedPath}`, {
    method: 'POST',
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      'Content-Type': contentType,
      'x-upsert': 'true',
    },
    body: bytes,
  });
  if (!res.ok) {
    return { ok: false, backend: 'supabase', error: (await res.text()).slice(0, 200) };
  }
  return { ok: true, backend: 'supabase' };
}

export async function deleteMediaObjects(
  env: Env,
  cfg: { url: string; serviceKey: string },
  keys: (string | null | undefined)[],
  backend: StorageBackend = 'r2',
): Promise<void> {
  const unique = [...new Set(keys.filter((k): k is string => Boolean(k && !k.includes('..'))))];
  if (!unique.length) return;

  if (backend === 'r2' && hasR2(env)) {
    try {
      await env.MEDIA_BUCKET!.delete(unique);
    } catch {
      // Best-effort cleanup
    }
    return;
  }

  // Supabase Storage batch delete
  await fetch(`${cfg.url}/storage/v1/object/${SUPABASE_BUCKET}`, {
    method: 'DELETE',
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ prefixes: unique }),
  }).catch(() => {});
}

// Resolve a mix of R2 and legacy Supabase object keys into fetchable URLs
export async function resolveMediaUrls(
  cfg: { url: string; serviceKey: string },
  items: { key?: string | null; backend?: string | null }[],
  expiresIn = 3600,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const supabaseKeys: string[] = [];

  for (const item of items) {
    if (!item.key) continue;
    if (item.backend === 'supabase') {
      supabaseKeys.push(item.key);
    } else {
      out.set(item.key, r2PublicProxyUrl(item.key));
    }
  }

  if (supabaseKeys.length) {
    const signed = await createSignedUrls(cfg, supabaseKeys, expiresIn);
    for (const [k, v] of signed) out.set(k, v);
  }
  return out;
}

export async function getSiteSettings(cfg: { url: string; serviceKey: string }): Promise<{
  submissionsLive: boolean;
  cmsPrimary: CmsPrimaryFlags;
}> {
  const res = await restFetch(cfg, 'site_settings?select=key,value&limit=20');
  const defaults: CmsPrimaryFlags = { photos: false, tributes: false, videos: false };
  if (!res.ok) return { submissionsLive: false, cmsPrimary: defaults };

  const rows = (await res.json()) as { key: string; value?: Record<string, unknown> }[];
  let submissionsLive = false;
  const cmsPrimary: CmsPrimaryFlags = { ...defaults };

  for (const row of rows) {
    if (row.key === 'submissions_live') {
      submissionsLive = Boolean(row.value?.enabled);
    } else if (row.key === 'cms_primary' && row.value) {
      cmsPrimary.photos = Boolean(row.value.photos);
      cmsPrimary.tributes = Boolean(row.value.tributes);
      cmsPrimary.videos = Boolean(row.value.videos);
    }
  }
  return { submissionsLive, cmsPrimary };
}

export async function getSubmissionsLive(cfg: { url: string; serviceKey: string }): Promise<boolean> {
  const { submissionsLive } = await getSiteSettings(cfg);
  return submissionsLive;
}

// Verify real file magic bytes so renamed non-image payloads cannot enter Storage
export function detectImageMime(bytes: Uint8Array): { mime: string; ext: string } | null {
  if (bytes.length < 12) return null;
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' };
  }
  if (
    bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[2] === 0x46 && bytes[3] === 0x46 &&
    bytes[8] === 0x57 && bytes[9] === 0x45 && bytes[10] === 0x42 && bytes[11] === 0x50
  ) {
    return { mime: 'image/webp', ext: 'webp' };
  }
  return null;
}

export function parseYoutubeId(input: string): string {
  const raw = input.trim();
  if (/^[A-Za-z0-9_-]{11}$/.test(raw)) return raw;
  try {
    const u = new URL(raw);
    if (u.hostname.endsWith('youtu.be')) {
      const id = u.pathname.replace(/^\/+/, '').slice(0, 11);
      return /^[A-Za-z0-9_-]{11}$/.test(id) ? id : '';
    }
    const v = u.searchParams.get('v');
    if (v && /^[A-Za-z0-9_-]{11}$/.test(v.slice(0, 11))) return v.slice(0, 11);
    const m = u.pathname.match(/\/(?:shorts|live|embed)\/([A-Za-z0-9_-]{11})/);
    return m ? m[1] : '';
  } catch {
    return '';
  }
}

export async function fetchYoutubeOembed(videoId: string): Promise<{
  title: string;
  author: string;
  thumbnail: string;
} | null> {
  try {
    const watchUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(videoId)}`;
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`,
    );
    if (!res.ok) return null;
    const data = (await res.json()) as { title?: string; author_name?: string; thumbnail_url?: string };
    return {
      title: (data.title || '').trim().slice(0, 160),
      author: (data.author_name || '').trim().slice(0, 120),
      thumbnail: `https://i.ytimg.com/vi/${encodeURIComponent(videoId)}/maxresdefault.jpg`,
    };
  } catch {
    return null;
  }
}

function timingSafeEqual(a: string, b: string): boolean {
  const ea = new TextEncoder().encode(a);
  const eb = new TextEncoder().encode(b);
  if (ea.length !== eb.length) return false;
  let diff = 0;
  for (let i = 0; i < ea.length; i++) diff |= ea[i] ^ eb[i];
  return diff === 0;
}

export function checkAdmin(request: Request, env: Env): { ok: boolean; actor: string } {
  const cfEmail = request.headers.get('Cf-Access-Authenticated-User-Email')?.trim().toLowerCase();
  const allowed = (env.CF_ACCESS_ALLOWED_EMAILS || '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  if (cfEmail && allowed.includes(cfEmail)) {
    return { ok: true, actor: cfEmail };
  }

  const secret = (env.ADMIN_SECRET || '').trim();
  const auth = request.headers.get('Authorization') || '';
  if (secret && auth.startsWith('Bearer ')) {
    const token = auth.slice(7).trim();
    if (timingSafeEqual(token, secret)) {
      return { ok: true, actor: 'admin-token' };
    }
  }

  return { ok: false, actor: '' };
}
