// POST /api/submit-tribute
// Accepts a live tribute + optional client-compressed image (HD + thumb),
// stores private pending image in Cloudflare R2 (or Supabase fallback), inserts status='pending'.
import {
  detectImageMime,
  getSubmissionsLive,
  json,
  MAX_HD_BYTES,
  MAX_THUMB_BYTES,
  putMediaObject,
  restFetch,
  supabaseConfig,
  type PagesContext,
  type StorageBackend,
} from './_supabase';

const cleanText = (v: FormDataEntryValue | null, max: number) =>
  typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max) : '';

export async function onRequestPost({ request, env }: PagesContext): Promise<Response> {
  const cfg = supabaseConfig(env);
  if (!cfg) {
    return json({ ok: false, error: 'Live submissions are not configured yet.' }, 503, {
      'Cache-Control': 'no-store',
    });
  }

  const live = await getSubmissionsLive(cfg);
  if (!live) {
    return json(
      {
        ok: false,
        error: 'Online submissions are currently closed until enabled by the family admin. Please use WhatsApp or email.',
      },
      403,
      { 'Cache-Control': 'no-store' },
    );
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ ok: false, error: 'Invalid form submission.' }, 400, { 'Cache-Control': 'no-store' });
  }

  // Honeypot spam trap
  if (cleanText(form.get('website'), 120)) {
    return json({ ok: true, status: 'pending' }, 201, { 'Cache-Control': 'no-store' });
  }

  const name = cleanText(form.get('name'), 120);
  const relation = cleanText(form.get('relation'), 80);
  const location = cleanText(form.get('location'), 100) || null;
  const body = cleanText(form.get('body'), 6000);
  const imageCaption = cleanText(form.get('image_caption'), 220) || null;
  const imageAlt = cleanText(form.get('image_alt'), 220) || null;

  if (name.length < 2) {
    return json({ ok: false, error: 'Please enter your name.' }, 400, { 'Cache-Control': 'no-store' });
  }
  if (relation.length < 2) {
    return json({ ok: false, error: 'Please state your relationship to Mama.' }, 400, {
      'Cache-Control': 'no-store',
    });
  }
  if (body.length < 10) {
    return json({ ok: false, error: 'Please write a short tribute (at least 10 characters).' }, 400, {
      'Cache-Control': 'no-store',
    });
  }

  const extraMeta: Record<string, unknown> = { source: 'web-form' };
  let imagePath: string | null = null;
  let thumbPath: string | null = null;
  let storageBackend: StorageBackend = 'r2';

  const file = form.get('image');
  if (file instanceof File && file.size > 0) {
    if (file.size > MAX_HD_BYTES) {
      return json(
        {
          ok: false,
          error: `Image is too large (${Math.round(file.size / 1024)} KB). Maximum allowed after compression is 1.5 MB.`,
        },
        413,
        { 'Cache-Control': 'no-store' },
      );
    }

    const buf = await file.arrayBuffer();
    const detected = detectImageMime(new Uint8Array(buf));
    if (!detected) {
      return json(
        { ok: false, error: 'Unsupported image format. Please upload a WebP, JPEG, or PNG image.' },
        415,
        { 'Cache-Control': 'no-store' },
      );
    }

    const uid = crypto.randomUUID();
    const objectPath = `pending/${uid}.${detected.ext}`;
    const up = await putMediaObject(env, cfg, objectPath, buf, detected.mime);
    if (!up.ok) {
      return json({ ok: false, error: 'Could not store image. Please try again.' }, 502, {
        'Cache-Control': 'no-store',
      });
    }
    imagePath = objectPath;
    storageBackend = up.backend;

    const thumbFile = form.get('thumb');
    if (thumbFile instanceof File && thumbFile.size > 0 && thumbFile.size <= MAX_THUMB_BYTES) {
      const tBuf = await thumbFile.arrayBuffer();
      const tDet = detectImageMime(new Uint8Array(tBuf));
      if (tDet) {
        const tPath = `pending/${uid}-thumb.${tDet.ext}`;
        const tUp = await putMediaObject(env, cfg, tPath, tBuf, tDet.mime);
        if (tUp.ok) thumbPath = tPath;
      }
    }

    const w = Number(form.get('image_width'));
    const h = Number(form.get('image_height'));
    if (Number.isFinite(w) && w > 0 && Number.isFinite(h) && h > 0) {
      extraMeta.imageWidth = Math.round(w);
      extraMeta.imageHeight = Math.round(h);
    }
    extraMeta.imageBytes = file.size;
  }

  const insertRes = await restFetch(cfg, 'tributes', {
    method: 'POST',
    headers: { Prefer: 'return=representation' },
    body: JSON.stringify({
      name,
      relation,
      location,
      body,
      image_path: imagePath,
      thumb_path: thumbPath,
      storage_backend: storageBackend,
      image_alt: imagePath ? imageAlt || `Photo shared by ${name}` : null,
      image_caption: imagePath ? imageCaption : null,
      extra_meta: extraMeta,
      status: 'pending',
    }),
  });

  if (!insertRes.ok) {
    return json({ ok: false, error: 'Could not save tribute right now. Please try WhatsApp or email.' }, 502, {
      'Cache-Control': 'no-store',
    });
  }

  const created = (await insertRes.json()) as { id: string; status: string }[];
  return json(
    {
      ok: true,
      id: created[0]?.id ?? null,
      status: 'pending',
      message: 'Thank you. Your tribute has been received and will appear once approved by the family.',
    },
    201,
    { 'Cache-Control': 'no-store' },
  );
}
