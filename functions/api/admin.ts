// GET & POST /api/admin
// Authenticated family moderation & media publishing endpoint.
// Auth: Cloudflare Zero Trust Access (Cf-Access-Authenticated-User-Email) OR Bearer ADMIN_SECRET.
import {
  checkAdmin,
  createSignedUrls,
  detectImageMime,
  getSubmissionsLive,
  json,
  MAX_UPLOAD_BYTES,
  parseYoutubeId,
  restFetch,
  supabaseConfig,
  uploadPrivateObject,
  type PagesContext,
} from './_supabase';

const cleanText = (v: unknown, max: number) =>
  typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max) : '';

export async function onRequestGet({ request, env }: PagesContext): Promise<Response> {
  const auth = checkAdmin(request, env);
  if (!auth.ok) {
    return json({ ok: false, error: 'Unauthorized' }, 401, { 'Cache-Control': 'no-store' });
  }
  const cfg = supabaseConfig(env);
  if (!cfg) {
    return json({ ok: false, error: 'Supabase is not configured.' }, 503, {
      'Cache-Control': 'no-store',
    });
  }

  const [submissionsLive, tRes, mRes] = await Promise.all([
    getSubmissionsLive(cfg),
    restFetch(
      cfg,
      'tributes?select=id,name,relation,location,body,image_path,image_alt,image_caption,extra_meta,status,featured,display_order,created_at&order=created_at.desc&limit=200',
    ),
    restFetch(
      cfg,
      'site_media?select=id,kind,title,caption,alt,image_path,youtube_id,when_recorded,status,display_order,created_at&order=created_at.desc&limit=200',
    ),
  ]);

  if (!tRes.ok || !mRes.ok) {
    return json({ ok: false, error: 'Could not load moderation queue.' }, 502, {
      'Cache-Control': 'no-store',
    });
  }

  const tributes = (await tRes.json()) as Record<string, any>[];
  const media = (await mRes.json()) as Record<string, any>[];
  const allPaths = [
    ...tributes.map((t) => t.image_path),
    ...media.map((m) => m.image_path),
  ].filter(Boolean);
  const signed = await createSignedUrls(cfg, allPaths, 900);

  return json(
    {
      ok: true,
      actor: auth.actor,
      submissionsLive,
      tributes: tributes.map((t) => ({
        ...t,
        imageUrl: t.image_path ? signed.get(t.image_path) ?? null : null,
      })),
      media: media.map((m) => ({
        ...m,
        imageUrl: m.image_path ? signed.get(m.image_path) ?? null : null,
      })),
    },
    200,
    { 'Cache-Control': 'no-store' },
  );
}

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const auth = checkAdmin(request, env);
  if (!auth.ok) {
    return json({ ok: false, error: 'Unauthorized' }, 401, { 'Cache-Control': 'no-store' });
  }
  const cfg = supabaseConfig(env);
  if (!cfg) {
    return json({ ok: false, error: 'Supabase is not configured.' }, 503, {
      'Cache-Control': 'no-store',
    });
  }

  const ct = request.headers.get('Content-Type') || '';

  // Multipart path: admin uploading a new compressed gallery photo (Mama Enyidia present)
  if (ct.includes('multipart/form-data')) {
    const form = await request.formData();
    const action = cleanText(form.get('action'), 40);
    if (action !== 'upload_photo') {
      return json({ ok: false, error: 'Unknown multipart action.' }, 400, {
        'Cache-Control': 'no-store',
      });
    }

    const title = cleanText(form.get('title'), 160);
    const caption = cleanText(form.get('caption'), 240) || title;
    const alt = cleanText(form.get('alt'), 240) || caption;
    const whenRecorded = cleanText(form.get('when_recorded'), 80) || null;
    const mamaConfirmed = cleanText(form.get('mama_present'), 10) === 'yes';
    const file = form.get('image');

    if (!mamaConfirmed) {
      return json(
        { ok: false, error: 'Please confirm Mama Enyidia is present in this gallery photo.' },
        400,
        { 'Cache-Control': 'no-store' },
      );
    }
    if (!title || !(file instanceof File) || file.size === 0) {
      return json({ ok: false, error: 'Photo file and title/caption are required.' }, 400, {
        'Cache-Control': 'no-store',
      });
    }
    if (file.size > MAX_UPLOAD_BYTES) {
      return json({ ok: false, error: 'Compressed image must be 500 KB or smaller.' }, 413, {
        'Cache-Control': 'no-store',
      });
    }

    const buf = await file.arrayBuffer();
    const detected = detectImageMime(new Uint8Array(buf));
    if (!detected) {
      return json({ ok: false, error: 'Unsupported image format.' }, 415, {
        'Cache-Control': 'no-store',
      });
    }

    const objectPath = `gallery/${crypto.randomUUID()}.${detected.ext}`;
    const up = await uploadPrivateObject(cfg, objectPath, buf, detected.mime);
    if (!up.ok) {
      return json({ ok: false, error: 'Upload failed.' }, 502, { 'Cache-Control': 'no-store' });
    }

    const extraMeta: Record<string, unknown> = {
      uploadedBy: auth.actor,
      imageBytes: file.size,
      mamaPresent: true,
    };
    const w = Number(form.get('image_width'));
    const h = Number(form.get('image_height'));
    if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
      extraMeta.imageWidth = Math.round(w);
      extraMeta.imageHeight = Math.round(h);
    }

    const ins = await restFetch(cfg, 'site_media', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        kind: 'photo',
        title,
        caption,
        alt,
        image_path: objectPath,
        when_recorded: whenRecorded,
        extra_meta: extraMeta,
        status: 'approved',
      }),
    });
    if (!ins.ok) {
      return json({ ok: false, error: 'Could not save gallery record.' }, 502, {
        'Cache-Control': 'no-store',
      });
    }
    return json({ ok: true, item: (await ins.json())[0] }, 201, { 'Cache-Control': 'no-store' });
  }

  // JSON path: toggle live submissions, moderate a tribute, or add an unlisted YouTube video
  let body: Record<string, unknown>;
  try {
    body = (await request.json()) as Record<string, unknown>;
  } catch {
    return json({ ok: false, error: 'Invalid JSON body.' }, 400, { 'Cache-Control': 'no-store' });
  }

  const action = cleanText(body.action, 40);

  if (action === 'toggle_submissions') {
    const enabled = Boolean(body.enabled);
    const res = await restFetch(cfg, 'site_settings?on_conflict=key', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify({
        key: 'submissions_live',
        value: { enabled, updatedBy: auth.actor },
      }),
    });
    if (!res.ok) {
      return json({ ok: false, error: 'Could not update submissions setting.' }, 502, {
        'Cache-Control': 'no-store',
      });
    }
    return json({ ok: true, submissionsLive: enabled }, 200, { 'Cache-Control': 'no-store' });
  }

  if (action === 'moderate') {
    const id = cleanText(body.id, 64);
    const status = cleanText(body.status, 16);
    if (!/^[0-9a-f-]{36}$/i.test(id) || !['pending', 'approved', 'rejected'].includes(status)) {
      return json({ ok: false, error: 'Invalid tribute id or status.' }, 400, {
        'Cache-Control': 'no-store',
      });
    }
    const patch: Record<string, unknown> = { status };
    if (typeof body.featured === 'boolean') patch.featured = body.featured;
    if (typeof body.display_order === 'number' && Number.isFinite(body.display_order)) {
      patch.display_order = Math.round(body.display_order);
    }

    const res = await restFetch(cfg, `tributes?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      return json({ ok: false, error: 'Could not update tribute status.' }, 502, {
        'Cache-Control': 'no-store',
      });
    }
    return json({ ok: true, tribute: (await res.json())[0] }, 200, {
      'Cache-Control': 'no-store',
    });
  }

  if (action === 'add_video') {
    const title = cleanText(body.title, 160);
    const link = cleanText(body.youtube_url, 300);
    const caption = cleanText(body.description, 240) || null;
    const whenRecorded = cleanText(body.when_recorded, 80) || null;
    const ytId = parseYoutubeId(link);
    if (!title || !ytId) {
      return json(
        { ok: false, error: 'Provide a valid YouTube (or Shorts) link and a short title.' },
        400,
        { 'Cache-Control': 'no-store' },
      );
    }

    const ins = await restFetch(cfg, 'site_media', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        kind: 'video',
        title,
        caption,
        youtube_id: ytId,
        when_recorded: whenRecorded,
        extra_meta: { uploadedBy: auth.actor },
        status: 'approved',
      }),
    });
    if (!ins.ok) {
      return json({ ok: false, error: 'Could not save video link.' }, 502, {
        'Cache-Control': 'no-store',
      });
    }
    return json({ ok: true, item: (await ins.json())[0] }, 201, { 'Cache-Control': 'no-store' });
  }

  if (action === 'delete_media') {
    const id = cleanText(body.id, 64);
    if (!/^[0-9a-f-]{36}$/i.test(id)) {
      return json({ ok: false, error: 'Invalid media id.' }, 400, { 'Cache-Control': 'no-store' });
    }
    const res = await restFetch(cfg, `site_media?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      body: JSON.stringify({ status: 'rejected' }),
    });
    if (!res.ok) {
      return json({ ok: false, error: 'Could not hide media item.' }, 502, {
        'Cache-Control': 'no-store',
      });
    }
    return json({ ok: true }, 200, { 'Cache-Control': 'no-store' });
  }

  return json({ ok: false, error: 'Unsupported action.' }, 400, { 'Cache-Control': 'no-store' });
}
