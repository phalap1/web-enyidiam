// GET /api/media-file/<key>
// Streams crisp HD & thumbnail photos directly from Cloudflare R2 (`MEDIA_BUCKET`)
// with $0 egress, immutable edge caching for approved media, and admin gating for pending uploads.
import { checkAdmin, hasR2, type PagesContext } from '../_supabase';

const ALLOWED_PREFIXES = ['gallery/', 'tributes/', 'pending/', 'archive/'];

export async function onRequestGet({ request, env, params }: PagesContext): Promise<Response> {
  if (!hasR2(env)) {
    return new Response('Media bucket is not bound.', { status: 503 });
  }

  const rawParam = params?.path;
  const segments = Array.isArray(rawParam) ? rawParam : rawParam ? [rawParam] : [];
  const key = segments
    .map((s) => {
      try {
        return decodeURIComponent(s);
      } catch {
        return '';
      }
    })
    .filter(Boolean)
    .join('/');

  if (
    !key ||
    key.includes('..') ||
    key.includes('\\') ||
    !ALLOWED_PREFIXES.some((prefix) => key.startsWith(prefix))
  ) {
    return new Response('Not found', { status: 404 });
  }

  // Unapproved visitor uploads stay private to authenticated admins
  if (key.startsWith('pending/')) {
    const auth = checkAdmin(request, env);
    if (!auth.ok) {
      return new Response('Unauthorized', {
        status: 401,
        headers: { 'Cache-Control': 'no-store' },
      });
    }
  }

  const object = await env.MEDIA_BUCKET!.get(key);
  if (!object) {
    return new Response('Not found', { status: 404, headers: { 'Cache-Control': 'no-store' } });
  }

  const headers = new Headers();
  if (typeof object.writeHttpMetadata === 'function') {
    object.writeHttpMetadata(headers);
  }
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', object.httpMetadata?.contentType || 'image/webp');
  }
  headers.set('X-Content-Type-Options', 'nosniff');
  if (object.httpEtag) {
    headers.set('ETag', object.httpEtag);
    const inm = request.headers.get('If-None-Match');
    if (inm && inm === object.httpEtag) {
      return new Response(null, { status: 304, headers });
    }
  }

  headers.set(
    'Cache-Control',
    key.startsWith('pending/')
      ? 'private, no-store'
      : 'public, max-age=31536000, s-maxage=31536000, immutable',
  );

  const url = new URL(request.url);
  if (url.searchParams.get('download') === '1') {
    const auth = checkAdmin(request, env);
    if (!auth.ok) {
      return new Response('Unauthorized', { status: 401, headers: { 'Cache-Control': 'no-store' } });
    }
    const base = key.split('/').pop() || 'photo.webp';
    const safeName = base.replace(/[^a-zA-Z0-9._-]/g, '-');
    headers.set('Content-Disposition', `attachment; filename="${safeName}"`);
    headers.set('Cache-Control', 'private, no-store');
  }

  return new Response(object.body, { status: 200, headers });
}
