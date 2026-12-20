// Server-only Supabase REST & private Storage helper for Cloudflare Pages Functions.
// Never import this file from client-side code.

export interface Env {
  PUBLIC_SUPABASE_URL?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  ADMIN_SECRET?: string;
  CF_ACCESS_ALLOWED_EMAILS?: string;
}

export interface PagesContext {
  request: Request;
  env: Env;
}

export const BUCKET = 'tribute-media';
export const MAX_UPLOAD_BYTES = 500 * 1024; // 500 KB hard ceiling after client compression

export function supabaseConfig(env: Env): { url: string; serviceKey: string } | null {
  const url = (env.SUPABASE_URL || env.PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
  const serviceKey = (env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !serviceKey) return null;
  return { url, serviceKey };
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
  return fetch(`${cfg.url}/rest/v1/${path.replace(/^\/+/, '')}`, {
    ...init,
    headers,
  });
}

export async function createSignedUrls(
  cfg: { url: string; serviceKey: string },
  paths: string[],
  expiresIn = 3600,
): Promise<Map<string, string>> {
  const clean = [...new Set(paths.filter(Boolean))];
  const out = new Map<string, string>();
  if (!clean.length) return out;

  const res = await fetch(`${cfg.url}/storage/v1/object/sign/${BUCKET}`, {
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

export async function uploadPrivateObject(
  cfg: { url: string; serviceKey: string },
  objectPath: string,
  bytes: ArrayBuffer,
  contentType: string,
): Promise<{ ok: boolean; error?: string }> {
  const encodedPath = objectPath
    .split('/')
    .map((seg) => encodeURIComponent(seg))
    .join('/');
  const res = await fetch(`${cfg.url}/storage/v1/object/${BUCKET}/${encodedPath}`, {
    method: 'POST',
    headers: {
      apikey: cfg.serviceKey,
      Authorization: `Bearer ${cfg.serviceKey}`,
      'Content-Type': contentType,
      'x-upsert': 'false',
    },
    body: bytes,
  });
  if (!res.ok) {
    return { ok: false, error: (await res.text()).slice(0, 200) };
  }
  return { ok: true };
}

export async function getSubmissionsLive(cfg: { url: string; serviceKey: string }): Promise<boolean> {
  const res = await restFetch(cfg, 'site_settings?key=eq.submissions_live&select=value&limit=1');
  if (!res.ok) return false;
  const rows = (await res.json()) as { value?: { enabled?: boolean } }[];
  return Boolean(rows[0]?.value?.enabled);
}

// Verify real file magic bytes so renamed non-image payloads cannot enter Storage
export function detectImageMime(bytes: Uint8Array): { mime: string; ext: string } | null {
  if (bytes.length < 12) return null;
  // JPEG: FF D8 FF
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { mime: 'image/jpeg', ext: 'jpg' };
  }
  // PNG: 89 50 4E 47 0D 0A 1A 0A
  if (
    bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47 &&
    bytes[4] === 0x0d && bytes[5] === 0x0a && bytes[6] === 0x1a && bytes[7] === 0x0a
  ) {
    return { mime: 'image/png', ext: 'png' };
  }
  // WebP: RIFF....WEBP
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
