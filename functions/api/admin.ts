// GET & POST /api/admin
// Single-admin full-control CMS endpoint for enyidianwosu.life/admin/
// Handles: full CRUD on tributes, photos (single & sequential batch), videos (single, batch & YouTube oEmbed),
// homepage Bento/featured flags, R2 object lifecycle (promote pending -> public, delete on remove), and cms_primary switches.
import {
  checkAdmin,
  deleteMediaObjects,
  detectImageMime,
  diagnoseConfig,
  fetchYoutubeOembed,
  getSiteSettings,
  hasR2,
  json,
  MAX_HD_BYTES,
  MAX_THUMB_BYTES,
  parseYoutubeId,
  putMediaObject,
  resolveMediaUrls,
  restFetch,
  supabaseConfig,
  type PagesContext,
  type StorageBackend,
} from './_supabase';

const cleanText = (v: unknown, max: number) =>
  typeof v === 'string' ? v.replace(/\r\n?/g, '\n').trim().slice(0, max) : '';

const UUID_RE = /^[0-9a-f-]{36}$/i;
const PERSON_ID_RE = /^P[0-9]+$/;

// When an admin approves a pending visitor tribute with an R2 image under `pending/`,
// promote the object into `tributes/` so it gets immutable CDN caching while keeping unapproved uploads private.
async function promotePendingR2Object(
  env: PagesContext['env'],
  key: string | null | undefined,
): Promise<string | null> {
  if (!key || !key.startsWith('pending/') || !hasR2(env)) return key ?? null;
  try {
    const obj = await env.MEDIA_BUCKET!.get(key);
    if (!obj) return key;
    const newKey = key.replace(/^pending\//, 'tributes/');
    const buf = await new Response(obj.body).arrayBuffer();
    await env.MEDIA_BUCKET!.put(newKey, buf, {
      httpMetadata: {
        contentType: obj.httpMetadata?.contentType || 'image/webp',
        cacheControl: 'public, max-age=31536000, immutable',
      },
    });
    await env.MEDIA_BUCKET!.delete(key).catch(() => {});
    return newKey;
  } catch {
    return key;
  }
}

export async function onRequestGet({ request, env }: PagesContext): Promise<Response> {
  const auth = checkAdmin(request, env);
  if (!auth.ok) {
    return json({ ok: false, error: 'Unauthorized' }, 401, { 'Cache-Control': 'no-store' });
  }

  // Lightweight YouTube oEmbed lookup for instant auto-fill in the Admin Videos tab
  const url = new URL(request.url);
  const oembedInput = url.searchParams.get('oembed');
  if (oembedInput) {
    const ytId = parseYoutubeId(oembedInput);
    if (!ytId) {
      return json({ ok: false, error: 'Not a valid YouTube or Shorts link.' }, 400, {
        'Cache-Control': 'no-store',
      });
    }
    const meta = await fetchYoutubeOembed(ytId);
    return json(
      {
        ok: true,
        id: ytId,
        title: meta?.title || '',
        author: meta?.author || '',
        thumbnail: meta?.thumbnail || `https://i.ytimg.com/vi/${ytId}/maxresdefault.jpg`,
      },
      200,
      { 'Cache-Control': 'no-store' },
    );
  }

  const cfg = supabaseConfig(env);
  if (!cfg) {
    return json({ ok: false, error: diagnoseConfig(env) }, 503, {
      'Cache-Control': 'no-store',
    });
  }

  try {
    const [settings, tRes, mRes, fRes] = await Promise.all([
      getSiteSettings(cfg),
      restFetch(cfg, 'tributes?select=*&order=display_order.asc,created_at.desc&limit=500'),
      restFetch(cfg, 'site_media?select=*&order=display_order.asc,created_at.desc&limit=500'),
      restFetch(cfg, 'site_settings?key=eq.family_tree&select=value,updated_at&limit=1'),
    ]);

    if (!tRes.ok || !mRes.ok) {
      return json(
        {
          ok: false,
          error: `Supabase query failed (tributes HTTP ${tRes.status}, site_media HTTP ${mRes.status}). Check PUBLIC_SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, and confirm SQL migrations 001 & 002 were run.`,
        },
        502,
        { 'Cache-Control': 'no-store' },
      );
    }

    const tributes = (await tRes.json()) as Record<string, any>[];
    const media = (await mRes.json()) as Record<string, any>[];
    const familyRows = fRes.ok ? ((await fRes.json()) as { value?: Record<string, any>; updated_at?: string }[]) : [];
    const familyVal = familyRows[0]?.value;
    const familyTree = {
      live: Array.isArray(familyVal?.people) && familyVal.people.length > 0,
      people: Array.isArray(familyVal?.people) ? familyVal.people : [],
      marriages: Array.isArray(familyVal?.marriages) ? familyVal.marriages : [],
      updatedAt: familyRows[0]?.updated_at ?? null,
    };

    const urlMap = await resolveMediaUrls(
      cfg,
      [
        ...tributes.flatMap((t) => [
          { key: t.image_path, backend: t.storage_backend },
          { key: t.thumb_path, backend: t.storage_backend },
        ]),
        ...media.flatMap((m) => [
          { key: m.hd_path || m.image_path, backend: m.storage_backend },
          { key: m.thumb_path, backend: m.storage_backend },
        ]),
      ],
      1800,
    );

    return json(
      {
        ok: true,
        actor: auth.actor,
        storageMode: hasR2(env) ? 'r2' : 'supabase',
        submissionsLive: settings.submissionsLive,
        cmsPrimary: settings.cmsPrimary,
        familyTree,
        tributes: tributes.map((t) => {
          const hdUrl = t.image_path ? urlMap.get(t.image_path) ?? null : null;
          const thumbUrl = (t.thumb_path ? urlMap.get(t.thumb_path) : null) ?? hdUrl;
          return { ...t, imageUrl: hdUrl, thumbUrl };
        }),
        media: media.map((m) => {
          const hdKey = m.hd_path || m.image_path;
          const hdUrl = hdKey ? urlMap.get(hdKey) ?? null : null;
          const thumbUrl = (m.thumb_path ? urlMap.get(m.thumb_path) : null) ?? hdUrl;
          return { ...m, imageUrl: hdUrl, hdUrl, thumbUrl };
        }),
      },
      200,
      { 'Cache-Control': 'no-store' },
    );
  } catch (err) {
    return json(
      { ok: false, error: err instanceof Error ? err.message : 'Unexpected server error.' },
      500,
      { 'Cache-Control': 'no-store' },
    );
  }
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

  // ---------- MULTIPART ACTIONS: upload_photo & create_tribute ----------
  if (ct.includes('multipart/form-data')) {
    const form = await request.formData();
    const action = cleanText(form.get('action'), 40);

    if (action === 'upload_photo') {
      const title = cleanText(form.get('title'), 160);
      const caption = cleanText(form.get('caption'), 240) || title;
      const alt = cleanText(form.get('alt'), 240) || caption;
      const whenRecorded = cleanText(form.get('when_recorded'), 80) || null;
      const mamaConfirmed = cleanText(form.get('mama_present'), 10) === 'yes';
      const showOnHome = cleanText(form.get('show_on_home'), 10) === 'yes';
      const displayOrderRaw = Number(form.get('display_order'));
      const displayOrder = Number.isFinite(displayOrderRaw) ? Math.round(displayOrderRaw) : 100;
      const file = form.get('image');

      if (!mamaConfirmed) {
        return json(
          { ok: false, error: 'Please confirm Mama Enyidia is present in this gallery photo.' },
          400,
          { 'Cache-Control': 'no-store' },
        );
      }
      if (!title || !(file instanceof File) || file.size === 0) {
        return json({ ok: false, error: 'Photo file and caption/title are required.' }, 400, {
          'Cache-Control': 'no-store',
        });
      }
      if (file.size > MAX_HD_BYTES) {
        return json({ ok: false, error: 'Compressed HD image must be 1.5 MB or smaller.' }, 413, {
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

      const uid = crypto.randomUUID();
      const hdPath = `gallery/${uid}-hd.${detected.ext}`;
      const up = await putMediaObject(env, cfg, hdPath, buf, detected.mime);
      if (!up.ok) {
        return json({ ok: false, error: up.error || 'Upload failed.' }, 502, {
          'Cache-Control': 'no-store',
        });
      }

      let thumbPath: string | null = null;
      const thumbFile = form.get('thumb');
      if (thumbFile instanceof File && thumbFile.size > 0 && thumbFile.size <= MAX_THUMB_BYTES) {
        const tBuf = await thumbFile.arrayBuffer();
        const tDet = detectImageMime(new Uint8Array(tBuf));
        if (tDet) {
          const tKey = `gallery/${uid}-thumb.${tDet.ext}`;
          const tUp = await putMediaObject(env, cfg, tKey, tBuf, tDet.mime);
          if (tUp.ok) thumbPath = tKey;
        }
      }

      const w = Number(form.get('image_width'));
      const h = Number(form.get('image_height'));
      const width = Number.isFinite(w) && w > 0 ? Math.round(w) : null;
      const height = Number.isFinite(h) && h > 0 ? Math.round(h) : null;

      const extraMeta: Record<string, unknown> = {
        uploadedBy: auth.actor,
        imageBytes: file.size,
        mamaPresent: true,
        ...(width && height ? { imageWidth: width, imageHeight: height } : {}),
      };

      const ins = await restFetch(cfg, 'site_media', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          kind: 'photo',
          title,
          caption,
          alt,
          image_path: hdPath,
          hd_path: hdPath,
          thumb_path: thumbPath,
          storage_backend: up.backend,
          when_recorded: whenRecorded,
          show_on_home: showOnHome,
          display_order: displayOrder,
          width,
          height,
          extra_meta: extraMeta,
          status: 'approved',
        }),
      });
      if (!ins.ok) {
        await deleteMediaObjects(env, cfg, [hdPath, thumbPath], up.backend);
        return json({ ok: false, error: 'Could not save gallery record.' }, 502, {
          'Cache-Control': 'no-store',
        });
      }
      return json({ ok: true, item: (await ins.json())[0] }, 201, { 'Cache-Control': 'no-store' });
    }

    if (action === 'create_tribute') {
      const name = cleanText(form.get('name'), 120);
      const relation = cleanText(form.get('relation'), 80);
      const location = cleanText(form.get('location'), 100) || null;
      const body = cleanText(form.get('body'), 6000);
      const pullQuote = cleanText(form.get('pull_quote'), 240) || null;
      const rawPersonId = cleanText(form.get('person_id'), 16);
      const personId = PERSON_ID_RE.test(rawPersonId) ? rawPersonId : null;
      const featured = cleanText(form.get('featured'), 10) === 'yes';
      const avatarMode = cleanText(form.get('avatar_mode'), 10) === 'yes';
      const displayOrderRaw = Number(form.get('display_order'));
      const displayOrder = Number.isFinite(displayOrderRaw) ? Math.round(displayOrderRaw) : 100;
      const imageCaption = cleanText(form.get('image_caption'), 220) || null;
      const imageAlt = cleanText(form.get('image_alt'), 220) || null;

      if (name.length < 2 || relation.length < 2 || body.length < 10) {
        return json(
          { ok: false, error: 'Name, relationship, and tribute text (at least 10 characters) are required.' },
          400,
          { 'Cache-Control': 'no-store' },
        );
      }

      let imagePath: string | null = null;
      let thumbPath: string | null = null;
      let storageBackend: StorageBackend = hasR2(env) ? 'r2' : 'supabase';
      const extraMeta: Record<string, unknown> = { source: 'admin', uploadedBy: auth.actor };

      const file = form.get('image');
      if (file instanceof File && file.size > 0) {
        if (file.size > MAX_HD_BYTES) {
          return json({ ok: false, error: 'Compressed image must be 1.5 MB or smaller.' }, 413, {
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
        const uid = crypto.randomUUID();
        const key = `tributes/${uid}-hd.${detected.ext}`;
        const up = await putMediaObject(env, cfg, key, buf, detected.mime);
        if (!up.ok) {
          return json({ ok: false, error: 'Could not upload tribute photo.' }, 502, {
            'Cache-Control': 'no-store',
          });
        }
        imagePath = key;
        storageBackend = up.backend;

        const thumbFile = form.get('thumb');
        if (thumbFile instanceof File && thumbFile.size > 0 && thumbFile.size <= MAX_THUMB_BYTES) {
          const tBuf = await thumbFile.arrayBuffer();
          const tDet = detectImageMime(new Uint8Array(tBuf));
          if (tDet) {
            const tKey = `tributes/${uid}-thumb.${tDet.ext}`;
            const tUp = await putMediaObject(env, cfg, tKey, tBuf, tDet.mime);
            if (tUp.ok) thumbPath = tKey;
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

      const ins = await restFetch(cfg, 'tributes', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          name,
          relation,
          location,
          body,
          pull_quote: pullQuote,
          person_id: personId,
          image_path: imagePath,
          thumb_path: thumbPath,
          storage_backend: storageBackend,
          avatar_mode: avatarMode,
          image_alt: imagePath ? imageAlt || `Photo shared with tribute by ${name}` : null,
          image_caption: imagePath ? imageCaption : null,
          extra_meta: extraMeta,
          featured,
          display_order: displayOrder,
          status: 'approved',
        }),
      });
      if (!ins.ok) {
        if (imagePath) await deleteMediaObjects(env, cfg, [imagePath, thumbPath], storageBackend);
        return json({ ok: false, error: 'Could not save tribute.' }, 502, {
          'Cache-Control': 'no-store',
        });
      }
      return json({ ok: true, tribute: (await ins.json())[0] }, 201, { 'Cache-Control': 'no-store' });
    }

    return json({ ok: false, error: 'Unknown multipart action.' }, 400, {
      'Cache-Control': 'no-store',
    });
  }

  // ---------- JSON ACTIONS ----------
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

  if (action === 'set_cms_primary') {
    const value = {
      photos: Boolean(body.photos),
      tributes: Boolean(body.tributes),
      videos: Boolean(body.videos),
      updatedBy: auth.actor,
    };
    const res = await restFetch(cfg, 'site_settings?on_conflict=key', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify({ key: 'cms_primary', value }),
    });
    if (!res.ok) {
      return json({ ok: false, error: 'Could not update CMS primary setting.' }, 502, {
        'Cache-Control': 'no-store',
      });
    }
    return json({ ok: true, cmsPrimary: value }, 200, { 'Cache-Control': 'no-store' });
  }

  if (action === 'save_family_tree') {
    const rawPeople = Array.isArray(body.people) ? body.people : null;
    const rawMarriages = Array.isArray(body.marriages) ? body.marriages : null;
    if (!rawPeople || !rawPeople.length || !rawMarriages) {
      return json({ ok: false, error: 'Family tree must include at least one person and a marriages list.' }, 400, {
        'Cache-Control': 'no-store',
      });
    }

    const seenP = new Set<string>();
    const cleanPeople: Record<string, unknown>[] = [];
    for (const item of rawPeople.slice(0, 400)) {
      if (!item || typeof item !== 'object') continue;
      const p = item as Record<string, unknown>;
      const id = cleanText(p.id, 16).toUpperCase();
      if (!/^P[0-9]+$/.test(id) || seenP.has(id)) continue;
      seenP.add(id);

      const born = cleanText(p.born, 32) || null;
      const died = cleanText(p.died, 32) || null;
      const bornYear = cleanText(p.bornYear, 12) || (born && /^\d{4}/.test(born) ? born.slice(0, 4) : null);
      const diedYear = cleanText(p.diedYear, 12) || (died && /^\d{4}/.test(died) ? died.slice(0, 4) : null);
      const otherNames = Array.isArray(p.otherNames)
        ? p.otherNames.map((x) => cleanText(x, 80)).filter(Boolean).slice(0, 8)
        : typeof p.otherNames === 'string'
          ? p.otherNames.split(/[·,;]/).map((x) => x.trim()).filter(Boolean).slice(0, 8)
          : [];
      const orderNum = p.order === null || p.order === '' || p.order === undefined ? null : Number(p.order);

      cleanPeople.push({
        id,
        name: cleanText(p.name, 120) || null,
        title: cleanText(p.title, 40) || null,
        pending: Boolean(p.pending),
        nameOnly: Boolean(p.nameOnly),
        private: Boolean(p.private),
        sex: ['Male', 'Female'].includes(String(p.sex || '')) ? String(p.sex) : null,
        father: /^P[0-9]+$/.test(cleanText(p.father, 16)) ? cleanText(p.father, 16) : null,
        mother: /^P[0-9]+$/.test(cleanText(p.mother, 16)) ? cleanText(p.mother, 16) : null,
        childOf: cleanText(p.childOf, 40) || null,
        linkedTo: /^P[0-9]+$/.test(cleanText(p.linkedTo, 16)) ? cleanText(p.linkedTo, 16) : null,
        link: cleanText(p.link, 60) || null,
        order: orderNum !== null && Number.isFinite(orderNum) ? Math.round(orderNum) : null,
        late: p.late === true ? true : p.late === false ? false : null,
        otherNames,
        born,
        bornYear,
        died,
        diedYear,
        bornWhere: cleanText(p.bornWhere, 120) || null,
        hometown: cleanText(p.hometown, 160) || null,
        work: cleanText(p.work, 140) || null,
        note: cleanText(p.note, 800) || null,
        photo: cleanText(p.photo, 120) || null,
      });
    }

    if (!seenP.has('P001')) {
      return json({ ok: false, error: 'Root person P001 (Mama Enyidia) cannot be removed.' }, 400, {
        'Cache-Control': 'no-store',
      });
    }

    const seenM = new Set<string>();
    const cleanMarriages: Record<string, unknown>[] = [];
    for (const item of rawMarriages.slice(0, 200)) {
      if (!item || typeof item !== 'object') continue;
      const m = item as Record<string, unknown>;
      const id = cleanText(m.id, 16).toUpperCase();
      const husband = cleanText(m.husband, 16).toUpperCase();
      const wife = cleanText(m.wife, 16).toUpperCase();
      if (!/^M[0-9]+$/.test(id) || seenM.has(id) || !seenP.has(husband) || !seenP.has(wife) || husband === wife) {
        continue;
      }
      seenM.add(id);
      const wifeNo = m.wifeNo === null || m.wifeNo === '' || m.wifeNo === undefined ? null : Number(m.wifeNo);
      cleanMarriages.push({
        id,
        husband,
        wife,
        wifeNo: wifeNo !== null && Number.isFinite(wifeNo) ? Math.round(wifeNo) : null,
        type: cleanText(m.type, 40) || null,
        year: cleanText(m.year, 24) || null,
        ended: cleanText(m.ended, 40) || null,
        note: cleanText(m.note, 240) || null,
      });
    }

    const value = {
      people: cleanPeople,
      marriages: cleanMarriages,
      updatedBy: auth.actor,
      updatedAt: new Date().toISOString(),
    };
    const res = await restFetch(cfg, 'site_settings?on_conflict=key', {
      method: 'POST',
      headers: { Prefer: 'resolution=merge-duplicates,return=representation' },
      body: JSON.stringify({ key: 'family_tree', value }),
    });
    if (!res.ok) {
      return json({ ok: false, error: 'Could not save family tree.' }, 502, {
        'Cache-Control': 'no-store',
      });
    }
    return json({ ok: true, count: { people: cleanPeople.length, marriages: cleanMarriages.length }, familyTree: value }, 200, {
      'Cache-Control': 'no-store',
    });
  }

  if (action === 'moderate' || action === 'update_tribute') {
    const id = cleanText(body.id, 64);
    if (!UUID_RE.test(id)) {
      return json({ ok: false, error: 'Invalid tribute id.' }, 400, { 'Cache-Control': 'no-store' });
    }

    const patch: Record<string, unknown> = {};
    if (typeof body.status === 'string') {
      if (!['pending', 'approved', 'rejected'].includes(body.status)) {
        return json({ ok: false, error: 'Invalid status.' }, 400, { 'Cache-Control': 'no-store' });
      }
      patch.status = body.status;
    }
    if (typeof body.name === 'string') {
      const v = cleanText(body.name, 120);
      if (v.length >= 2) patch.name = v;
    }
    if (typeof body.relation === 'string') {
      const v = cleanText(body.relation, 80);
      if (v.length >= 2) patch.relation = v;
    }
    if (typeof body.location === 'string') patch.location = cleanText(body.location, 100) || null;
    if (typeof body.body === 'string') {
      const v = cleanText(body.body, 6000);
      if (v.length >= 10) patch.body = v;
    }
    if (typeof body.pull_quote === 'string') patch.pull_quote = cleanText(body.pull_quote, 240) || null;
    if (typeof body.person_id === 'string') {
      const v = cleanText(body.person_id, 16);
      patch.person_id = PERSON_ID_RE.test(v) ? v : null;
    }
    if (typeof body.image_caption === 'string') {
      patch.image_caption = cleanText(body.image_caption, 220) || null;
    }
    if (typeof body.image_alt === 'string') {
      patch.image_alt = cleanText(body.image_alt, 220) || null;
    }
    if (typeof body.featured === 'boolean') patch.featured = body.featured;
    if (typeof body.avatar_mode === 'boolean') patch.avatar_mode = body.avatar_mode;
    if (typeof body.display_order === 'number' && Number.isFinite(body.display_order)) {
      patch.display_order = Math.round(body.display_order);
    }

    // Promote pending R2 images to public cacheable prefix when approved
    if (patch.status === 'approved') {
      const curRes = await restFetch(
        cfg,
        `tributes?id=eq.${encodeURIComponent(id)}&select=image_path,thumb_path,storage_backend&limit=1`,
      );
      if (curRes.ok) {
        const cur = ((await curRes.json()) as Record<string, any>[])[0];
        if (cur && cur.storage_backend !== 'supabase') {
          if (cur.image_path?.startsWith('pending/')) {
            patch.image_path = await promotePendingR2Object(env, cur.image_path);
          }
          if (cur.thumb_path?.startsWith('pending/')) {
            patch.thumb_path = await promotePendingR2Object(env, cur.thumb_path);
          }
        }
      }
    }

    const res = await restFetch(cfg, `tributes?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      return json({ ok: false, error: 'Could not update tribute.' }, 502, {
        'Cache-Control': 'no-store',
      });
    }
    return json({ ok: true, tribute: (await res.json())[0] }, 200, { 'Cache-Control': 'no-store' });
  }

  if (action === 'delete_tribute') {
    const id = cleanText(body.id, 64);
    if (!UUID_RE.test(id)) {
      return json({ ok: false, error: 'Invalid tribute id.' }, 400, { 'Cache-Control': 'no-store' });
    }
    const existingRes = await restFetch(
      cfg,
      `tributes?id=eq.${encodeURIComponent(id)}&select=image_path,thumb_path,storage_backend&limit=1`,
    );
    const existing = existingRes.ok ? ((await existingRes.json()) as Record<string, any>[])[0] : null;

    const delRes = await restFetch(cfg, `tributes?id=eq.${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!delRes.ok) {
      return json({ ok: false, error: 'Could not delete tribute.' }, 502, {
        'Cache-Control': 'no-store',
      });
    }
    if (existing) {
      const backend: StorageBackend = existing.storage_backend === 'supabase' ? 'supabase' : 'r2';
      await deleteMediaObjects(env, cfg, [existing.image_path, existing.thumb_path], backend);
    }
    return json({ ok: true, deletedId: id }, 200, { 'Cache-Control': 'no-store' });
  }

  if (action === 'add_video') {
    const link = cleanText(body.youtube_url, 300);
    const ytId = parseYoutubeId(link);
    if (!ytId) {
      return json({ ok: false, error: 'Provide a valid YouTube or Shorts link.' }, 400, {
        'Cache-Control': 'no-store',
      });
    }
    let title = cleanText(body.title, 160);
    if (!title) {
      const meta = await fetchYoutubeOembed(ytId);
      title = meta?.title || `Remembering Mama (${ytId})`;
    }
    const caption = cleanText(body.description, 240) || null;
    const whenRecorded = cleanText(body.when_recorded, 80) || null;
    const showOnHome = Boolean(body.show_on_home);
    const displayOrder =
      typeof body.display_order === 'number' && Number.isFinite(body.display_order)
        ? Math.round(body.display_order)
        : 100;

    const ins = await restFetch(cfg, 'site_media', {
      method: 'POST',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify({
        kind: 'video',
        title,
        caption,
        youtube_id: ytId,
        when_recorded: whenRecorded,
        show_on_home: showOnHome,
        display_order: displayOrder,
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

  if (action === 'batch_add_videos') {
    const rawLinks = Array.isArray(body.urls) ? body.urls : [];
    const results: { url: string; ok: boolean; title?: string; error?: string }[] = [];
    for (const raw of rawLinks.slice(0, 30)) {
      const link = cleanText(raw, 300);
      if (!link) continue;
      const ytId = parseYoutubeId(link);
      if (!ytId) {
        results.push({ url: link, ok: false, error: 'Invalid YouTube link' });
        continue;
      }
      const meta = await fetchYoutubeOembed(ytId);
      const title = meta?.title || `Remembering Mama (${ytId})`;
      const ins = await restFetch(cfg, 'site_media', {
        method: 'POST',
        headers: { Prefer: 'return=representation' },
        body: JSON.stringify({
          kind: 'video',
          title,
          youtube_id: ytId,
          extra_meta: { uploadedBy: auth.actor, author: meta?.author || null },
          status: 'approved',
        }),
      });
      if (ins.ok) {
        results.push({ url: link, ok: true, title });
      } else {
        results.push({ url: link, ok: false, error: 'Could not save video' });
      }
    }
    return json({ ok: true, results }, 200, { 'Cache-Control': 'no-store' });
  }

  if (action === 'update_media') {
    const id = cleanText(body.id, 64);
    if (!UUID_RE.test(id)) {
      return json({ ok: false, error: 'Invalid media id.' }, 400, { 'Cache-Control': 'no-store' });
    }
    const patch: Record<string, unknown> = {};
    if (typeof body.title === 'string') {
      const v = cleanText(body.title, 160);
      if (v.length >= 2) patch.title = v;
    }
    if (typeof body.caption === 'string') patch.caption = cleanText(body.caption, 240) || null;
    if (typeof body.alt === 'string') patch.alt = cleanText(body.alt, 240) || null;
    if (typeof body.when_recorded === 'string') {
      patch.when_recorded = cleanText(body.when_recorded, 80) || null;
    }
    if (typeof body.youtube_url === 'string' && body.youtube_url.trim()) {
      const ytId = parseYoutubeId(body.youtube_url);
      if (!ytId) {
        return json({ ok: false, error: 'Invalid YouTube link.' }, 400, { 'Cache-Control': 'no-store' });
      }
      patch.youtube_id = ytId;
    }
    if (typeof body.status === 'string' && ['pending', 'approved', 'rejected'].includes(body.status)) {
      patch.status = body.status;
    }
    if (typeof body.show_on_home === 'boolean') patch.show_on_home = body.show_on_home;
    if (typeof body.display_order === 'number' && Number.isFinite(body.display_order)) {
      patch.display_order = Math.round(body.display_order);
    }

    const res = await restFetch(cfg, `site_media?id=eq.${encodeURIComponent(id)}`, {
      method: 'PATCH',
      headers: { Prefer: 'return=representation' },
      body: JSON.stringify(patch),
    });
    if (!res.ok) {
      return json({ ok: false, error: 'Could not update media item.' }, 502, {
        'Cache-Control': 'no-store',
      });
    }
    return json({ ok: true, item: (await res.json())[0] }, 200, { 'Cache-Control': 'no-store' });
  }

  if (action === 'delete_media' || action === 'remove_media') {
    const id = cleanText(body.id, 64);
    if (!UUID_RE.test(id)) {
      return json({ ok: false, error: 'Invalid media id.' }, 400, { 'Cache-Control': 'no-store' });
    }
    const existingRes = await restFetch(
      cfg,
      `site_media?id=eq.${encodeURIComponent(id)}&select=image_path,hd_path,thumb_path,storage_backend&limit=1`,
    );
    const existing = existingRes.ok ? ((await existingRes.json()) as Record<string, any>[])[0] : null;

    const delRes = await restFetch(cfg, `site_media?id=eq.${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (!delRes.ok) {
      return json({ ok: false, error: 'Could not delete media item.' }, 502, {
        'Cache-Control': 'no-store',
      });
    }
    if (existing) {
      const backend: StorageBackend = existing.storage_backend === 'supabase' ? 'supabase' : 'r2';
      await deleteMediaObjects(
        env,
        cfg,
        [existing.hd_path, existing.image_path, existing.thumb_path],
        backend,
      );
    }
    return json({ ok: true, deletedId: id }, 200, { 'Cache-Control': 'no-store' });
  }

  return json({ ok: false, error: 'Unknown admin action.' }, 400, { 'Cache-Control': 'no-store' });
}
