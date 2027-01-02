// Deterministic, idempotent migration of ALL hardcoded repo media & tributes
// (25 HD gallery photos, 15 tributes + author portraits, and existing YouTube videos)
// into Cloudflare R2 (`enyidia-memorial-media`) + Supabase Postgres (`tributes`, `site_media`).
//
// Zero extra npm packages required: uses `sharp` (already installed) + Node `node:crypto` AWS SigV4.
//
// Usage:
//   npm run migrate:cms -- --dry-run            audit every photo, tribute & video without uploading
//   npm run migrate:cms                         upload HD + thumb WebP to R2 & upsert rows into Supabase
//   npm run migrate:cms -- --storage=supabase   use Supabase private bucket instead of R2
//   npm run migrate:cms -- --activate           also flip `cms_primary` = true for photos/tributes/videos
import { createHash, createHmac } from 'node:crypto';
import dns from 'node:dns';
import https from 'node:https';
import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

// Prefer IPv4 on IPv4-only ISP / mobile hotspot networks (avoids Node ENETUNREACH on AAAA records)
dns.setDefaultResultOrder('ipv4first');

function httpsRequest(urlStr, { method = 'GET', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(urlStr);
    const req = https.request(
      {
        protocol: u.protocol,
        hostname: u.hostname,
        port: u.port || 443,
        path: `${u.pathname}${u.search}`,
        method,
        headers,
        family: 4,
      },
      (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          const buf = Buffer.concat(chunks);
          const status = res.statusCode || 0;
          resolve({
            ok: status >= 200 && status < 300,
            status,
            text: async () => buf.toString('utf8'),
          });
        });
      },
    );
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const dryRun = args.includes('--dry-run');
const activate = args.includes('--activate');
const syncFamily = args.includes('--sync-family');
const storageArg = args.find((a) => a.startsWith('--storage='))?.split('=')[1] || 'r2';

async function loadEnvFile(filePath) {
  try {
    const raw = await readFile(filePath, 'utf8');
    for (const line of raw.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
      if (!m || process.env[m[1]]) continue;
      process.env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
    }
  } catch {
    // optional
  }
}
await loadEnvFile(path.join(root, '.env'));

const supabaseUrl = (process.env.SUPABASE_URL || process.env.PUBLIC_SUPABASE_URL || '').replace(/\/+$/, '');
const serviceKey = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
const r2AccountId = (process.env.CLOUDFLARE_ACCOUNT_ID || process.env.R2_ACCOUNT_ID || '').trim();
const r2AccessKey = (process.env.R2_ACCESS_KEY_ID || '').trim();
const r2SecretKey = (process.env.R2_SECRET_ACCESS_KEY || '').trim();
const r2Bucket = (process.env.R2_BUCKET_NAME || 'enyidia-memorial-media').trim();

if (!dryRun) {
  if (!supabaseUrl || !serviceKey) {
    console.error('Missing PUBLIC_SUPABASE_URL (or SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY in .env');
    process.exit(1);
  }
  if (storageArg === 'r2' && (!r2AccountId || !r2AccessKey || !r2SecretKey)) {
    console.error(
      'Missing Cloudflare R2 S3 credentials (CLOUDFLARE_ACCOUNT_ID, R2_ACCESS_KEY_ID, R2_SECRET_ACCESS_KEY) in .env.\n' +
      'Create an R2 API Token (Object Read & Write) in Cloudflare Dashboard -> R2 -> Manage R2 API Tokens,\n' +
      'or run with `--storage=supabase` to upload into the fallback Supabase bucket.',
    );
    process.exit(1);
  }
}

// ---------- 1. Parse all existing hardcoded gallery photos (gallery.ts + details.json) ----------
const gallerySource = await readFile(path.join(root, 'src/data/gallery.ts'), 'utf8');
const detailsJson = JSON.parse(await readFile(path.join(root, 'src/data/details.json'), 'utf8'));

const importMap = new Map();
for (const m of gallerySource.matchAll(/^import\s+(\w+)\s+from\s+'([^']+)';/gm)) {
  importMap.set(m[1], path.resolve(root, 'src/data', m[2]));
}

const basePhotos = [];
const baseBlock = gallerySource.match(/const base: Photo\[\] = \[([\s\S]*?)\];/);
if (baseBlock) {
  for (const m of baseBlock[1].matchAll(
    /\{\s*src:\s*(\w+),\s*alt:\s*'((?:\\'|[^'])*)',\s*caption:\s*'((?:\\'|[^'])*)'\s*\}/g,
  )) {
    const filePath = importMap.get(m[1]);
    if (!filePath) continue;
    const alt = m[2].replace(/\\'/g, "'");
    const caption = m[3].replace(/\\'/g, "'");
    const slug = `photo:${path.basename(filePath, path.extname(filePath)).toLowerCase()}`;
    basePhotos.push({
      slug,
      filePath,
      title: caption,
      caption,
      alt,
      era: null,
      showOnHome: basePhotos.length < 4,
      displayOrder: (basePhotos.length + 1) * 10,
    });
  }
}

const recordPhotos = (detailsJson.photos || []).map((p, idx) => {
  const filePath = path.join(root, 'src/assets/photos/records', p.file);
  const slug = `photo:record-${path.basename(p.file, path.extname(p.file)).toLowerCase()}`;
  return {
    slug,
    filePath,
    title: p.caption || p.alt,
    caption: p.caption || p.alt,
    alt: p.alt || p.caption,
    era: p.era || null,
    showOnHome: Boolean(p.home),
    displayOrder: (basePhotos.length + idx + 1) * 10,
  };
});

const allPhotos = [...basePhotos, ...recordPhotos];

// ---------- 2. Parse all existing hardcoded tributes (src/content/tributes/records/*.md) ----------
function parseFrontmatter(raw) {
  const m = raw.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/);
  if (!m) return { data: {}, body: raw.trim() };
  const data = {};
  for (const line of m[1].split(/\r?\n/)) {
    const kv = line.match(/^([A-Za-z0-9_]+):\s*(.*)$/);
    if (!kv) continue;
    const key = kv[1];
    const rawVal = kv[2].trim();
    if (rawVal === 'true') data[key] = true;
    else if (rawVal === 'false') data[key] = false;
    else if (/^-?\d+$/.test(rawVal)) data[key] = Number(rawVal);
    else {
      try {
        data[key] = JSON.parse(rawVal);
      } catch {
        data[key] = rawVal.replace(/^['"]|['"]$/g, '');
      }
    }
  }
  // Unescape markdown backslashes added by scripts/records.mjs
  const body = m[2].trim().replace(/\\([\\`*_[\]<>#|.-])/g, '$1');
  return { data, body };
}

const tributesDir = path.join(root, 'src/content/tributes/records');
const tributeFiles = (await readdir(tributesDir)).filter((f) => f.endsWith('.md')).sort();
const allTributes = [];

for (let i = 0; i < tributeFiles.length; i++) {
  const file = tributeFiles[i];
  const fullPath = path.join(tributesDir, file);
  const { data, body } = parseFrontmatter(await readFile(fullPath, 'utf8'));
  const slug = `tribute:${file.replace(/\.md$/, '').toLowerCase()}`;
  const photoPath = data.photo ? path.resolve(tributesDir, data.photo) : null;
  const cleanOneLine = (v) => String(v || '').replace(/\s+/g, ' ').trim();
  allTributes.push({
    slug,
    name: cleanOneLine(data.name),
    relation: cleanOneLine(data.relation || 'Well-wisher'),
    location: data.location ? cleanOneLine(data.location) : null,
    pullQuote: data.pullQuote ? cleanOneLine(data.pullQuote) : null,
    personId: data.personId ? cleanOneLine(data.personId) : null,
    featured: Boolean(data.featured),
    // Assign clean sequential order (10, 20, 30...) when Excel defaulted every row to 100
    displayOrder: Number.isFinite(data.order) && data.order !== 100 ? data.order : (i + 1) * 10,
    photoPath,
    photoAlt: data.photoAlt ? String(data.photoAlt).trim() : null,
    body,
  });
}

// ---------- 3. Parse all existing hardcoded videos (src/data/details.json) ----------
const allVideos = (detailsJson.videos || []).map((v, i) => ({
  slug: `video:${v.id}`,
  youtubeId: v.id,
  title: v.title,
  caption: v.description || null,
  whenRecorded: v.when || null,
  showOnHome: i === 0,
  displayOrder: (i + 1) * 10,
}));

// ---------- 4. Crisp HD + Thumbnail WebP encoder ----------
async function encodeDualWebp(filePath, maxHdEdge = 1920, maxThumbEdge = 640) {
  const src = await readFile(filePath);
  const hdOut = await sharp(src)
    .rotate()
    .resize({ width: maxHdEdge, height: maxHdEdge, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 88, effort: 5 })
    .toBuffer({ resolveWithObject: true });

  const thumbOut = await sharp(src)
    .rotate()
    .resize({ width: maxThumbEdge, height: maxThumbEdge, fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 80, effort: 4 })
    .toBuffer({ resolveWithObject: true });

  return {
    hdBytes: hdOut.data,
    thumbBytes: thumbOut.data,
    width: hdOut.info.width,
    height: hdOut.info.height,
  };
}

// ---------- 5. Pure-Node AWS SigV4 R2 S3 PUT uploader ----------
const sha256Hex = (data) => createHash('sha256').update(data).digest('hex');
const hmac = (key, msg) => createHmac('sha256', key).update(msg).digest();

async function putToR2(objectKey, bytes, contentType = 'image/webp') {
  const host = `${r2AccountId}.r2.cloudflarestorage.com`;
  const encodedKey = objectKey.split('/').map(encodeURIComponent).join('/');
  const canonicalUri = `/${encodeURIComponent(r2Bucket)}/${encodedKey}`;
  const now = new Date();
  const amzDate = now.toISOString().replace(/[:-]|\.\d{3}/g, '');
  const dateStamp = amzDate.slice(0, 8);
  const payloadHash = sha256Hex(bytes);

  const canonicalHeaders =
    `content-type:${contentType}\n` +
    `host:${host}\n` +
    `x-amz-content-sha256:${payloadHash}\n` +
    `x-amz-date:${amzDate}\n`;
  const signedHeaders = 'content-type;host;x-amz-content-sha256;x-amz-date';

  const canonicalRequest = [
    'PUT',
    canonicalUri,
    '',
    canonicalHeaders,
    signedHeaders,
    payloadHash,
  ].join('\n');

  const credentialScope = `${dateStamp}/auto/s3/aws4_request`;
  const stringToSign = [
    'AWS4-HMAC-SHA256',
    amzDate,
    credentialScope,
    sha256Hex(canonicalRequest),
  ].join('\n');

  const kDate = hmac(`AWS4${r2SecretKey}`, dateStamp);
  const kRegion = hmac(kDate, 'auto');
  const kService = hmac(kRegion, 's3');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = createHmac('sha256', kSigning).update(stringToSign).digest('hex');

  const authHeader =
    `AWS4-HMAC-SHA256 Credential=${r2AccessKey}/${credentialScope}, ` +
    `SignedHeaders=${signedHeaders}, Signature=${signature}`;

  const res = await httpsRequest(`https://${host}${canonicalUri}`, {
    method: 'PUT',
    headers: {
      'Content-Type': contentType,
      'Content-Length': String(bytes.length),
      'Cache-Control': 'public, max-age=31536000, immutable',
      'x-amz-content-sha256': payloadHash,
      'x-amz-date': amzDate,
      Authorization: authHeader,
    },
    body: bytes,
  });
  if (!res.ok) {
    throw new Error(`R2 PUT ${objectKey} failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  }
}

async function putToSupabaseStorage(objectKey, bytes, contentType = 'image/webp') {
  const encodedKey = objectKey.split('/').map(encodeURIComponent).join('/');
  const res = await httpsRequest(`${supabaseUrl}/storage/v1/object/tribute-media/${encodedKey}`, {
    method: 'POST',
    headers: {
      apikey: serviceKey,
      Authorization: `Bearer ${serviceKey}`,
      'Content-Type': contentType,
      'Content-Length': String(bytes.length),
      'x-upsert': 'true',
    },
    body: bytes,
  });
  if (!res.ok) {
    throw new Error(`Supabase Storage PUT ${objectKey} failed (${res.status}): ${(await res.text()).slice(0, 200)}`);
  }
}

async function uploadBytes(objectKey, bytes) {
  if (storageArg === 'r2') await putToR2(objectKey, bytes);
  else await putToSupabaseStorage(objectKey, bytes);
}

async function upsertRow(table, row, conflictCol = 'slug') {
  const payload = Buffer.from(JSON.stringify(row), 'utf8');
  const authHeaders = {
    apikey: serviceKey,
    Authorization: `Bearer ${serviceKey}`,
  };

  // Primary-key tables (e.g. site_settings.key) support PostgREST ON CONFLICT directly;
  // partial unique indexes (slug WHERE slug IS NOT NULL) use deterministic check -> PATCH or POST.
  if (conflictCol === 'key') {
    const res = await httpsRequest(`${supabaseUrl}/rest/v1/${table}?on_conflict=${conflictCol}`, {
      method: 'POST',
      headers: {
        ...authHeaders,
        'Content-Type': 'application/json',
        'Content-Length': String(payload.length),
        Prefer: 'resolution=merge-duplicates,return=minimal',
      },
      body: payload,
    });
    if (!res.ok) {
      throw new Error(`Supabase upsert ${table} (${row[conflictCol]}) failed (${res.status}): ${await res.text()}`);
    }
    return;
  }

  const val = encodeURIComponent(String(row[conflictCol]));
  const check = await httpsRequest(
    `${supabaseUrl}/rest/v1/${table}?${conflictCol}=eq.${val}&select=id&limit=1`,
    { method: 'GET', headers: authHeaders },
  );
  if (!check.ok) {
    throw new Error(`Supabase lookup ${table} (${row[conflictCol]}) failed (${check.status}): ${await check.text()}`);
  }
  const existing = JSON.parse(await check.text());

  const res = existing.length
    ? await httpsRequest(`${supabaseUrl}/rest/v1/${table}?${conflictCol}=eq.${val}`, {
        method: 'PATCH',
        headers: {
          ...authHeaders,
          'Content-Type': 'application/json',
          'Content-Length': String(payload.length),
          Prefer: 'return=minimal',
        },
        body: payload,
      })
    : await httpsRequest(`${supabaseUrl}/rest/v1/${table}`, {
        method: 'POST',
        headers: {
          ...authHeaders,
          'Content-Type': 'application/json',
          'Content-Length': String(payload.length),
          Prefer: 'return=minimal',
        },
        body: payload,
      });

  if (!res.ok) {
    throw new Error(`Supabase upsert ${table} (${row[conflictCol]}) failed (${res.status}): ${await res.text()}`);
  }
}

// ---------- 6. Run audit / migration ----------
console.log(
  `${dryRun ? '[DRY RUN] ' : ''}Migrating ${allPhotos.length} photos, ${allTributes.length} tributes, ${allVideos.length} video(s) -> storage=${storageArg}\n`,
);

let totalHdBytes = 0;
let totalThumbBytes = 0;

for (const p of allPhotos) {
  const { hdBytes, thumbBytes, width, height } = await encodeDualWebp(p.filePath, 1920, 640);
  totalHdBytes += hdBytes.length;
  totalThumbBytes += thumbBytes.length;
  const keyBase = p.slug.replace(/^photo:/, '');
  const hdKey = `gallery/${keyBase}-hd.webp`;
  const thumbKey = `gallery/${keyBase}-thumb.webp`;

  console.log(
    `  photo  ${p.slug.padEnd(48)} ${String(width).padStart(4)}×${String(height).padEnd(4)}  HD ${(hdBytes.length / 1024).toFixed(0).padStart(4)} KB  thumb ${(thumbBytes.length / 1024).toFixed(0).padStart(3)} KB${p.showOnHome ? '  [HOME]' : ''}`,
  );

  if (!dryRun) {
    await uploadBytes(hdKey, hdBytes);
    await uploadBytes(thumbKey, thumbBytes);
    await upsertRow('site_media', {
      slug: p.slug,
      kind: 'photo',
      title: p.title,
      caption: p.caption,
      alt: p.alt,
      image_path: hdKey,
      hd_path: hdKey,
      thumb_path: thumbKey,
      storage_backend: storageArg === 'r2' ? 'r2' : 'supabase',
      when_recorded: p.era,
      show_on_home: p.showOnHome,
      display_order: p.displayOrder,
      width,
      height,
      extra_meta: {
        migratedFromRepo: true,
        mamaPresent: true,
        imageWidth: width,
        imageHeight: height,
        imageBytes: hdBytes.length,
      },
      status: 'approved',
    });
  }
}

console.log('');
for (const t of allTributes) {
  let imagePath = null;
  let thumbPath = null;
  let extraMeta = { migratedFromRepo: true };

  if (t.photoPath) {
    const { hdBytes, thumbBytes, width, height } = await encodeDualWebp(t.photoPath, 900, 320);
    totalHdBytes += hdBytes.length;
    totalThumbBytes += thumbBytes.length;
    const keyBase = t.slug.replace(/^tribute:/, '');
    imagePath = `tributes/${keyBase}-hd.webp`;
    thumbPath = `tributes/${keyBase}-thumb.webp`;
    extraMeta = { ...extraMeta, imageWidth: width, imageHeight: height, imageBytes: hdBytes.length };
    if (!dryRun) {
      await uploadBytes(imagePath, hdBytes);
      await uploadBytes(thumbPath, thumbBytes);
    }
  }

  console.log(
    `  tribute ${t.slug.padEnd(47)} ${t.name.slice(0, 34).padEnd(36)} ${t.personId || '----'}${imagePath ? '  [AVATAR]' : ''}`,
  );

  if (!dryRun) {
    await upsertRow('tributes', {
      slug: t.slug,
      name: t.name,
      relation: t.relation,
      location: t.location,
      body: t.body,
      pull_quote: t.pullQuote,
      person_id: t.personId,
      image_path: imagePath,
      thumb_path: thumbPath,
      storage_backend: storageArg === 'r2' ? 'r2' : 'supabase',
      avatar_mode: Boolean(imagePath),
      image_alt: t.photoAlt,
      extra_meta: extraMeta,
      featured: t.featured,
      display_order: t.displayOrder,
      status: 'approved',
    });
  }
}

console.log('');
for (const v of allVideos) {
  console.log(`  video   ${v.slug.padEnd(47)} ${v.title}${v.showOnHome ? '  [HOME]' : ''}`);
  if (!dryRun) {
    await upsertRow('site_media', {
      slug: v.slug,
      kind: 'video',
      title: v.title,
      caption: v.caption,
      youtube_id: v.youtubeId,
      when_recorded: v.whenRecorded,
      show_on_home: v.showOnHome,
      display_order: v.displayOrder,
      extra_meta: { migratedFromRepo: true },
      status: 'approved',
    });
  }
}

const familyJson = JSON.parse(await readFile(path.join(root, 'src/data/family.json'), 'utf8'));

if (!dryRun) {
  // Seed family_tree into site_settings if not already present (or when --sync-family is passed)
  const fCheck = await httpsRequest(`${supabaseUrl}/rest/v1/site_settings?key=eq.family_tree&select=key&limit=1`, {
    method: 'GET',
    headers: { apikey: serviceKey, Authorization: `Bearer ${serviceKey}` },
  });
  const hasFamily = fCheck.ok && JSON.parse(await fCheck.text()).length > 0;
  if (!hasFamily || syncFamily) {
    await upsertRow(
      'site_settings',
      {
        key: 'family_tree',
        value: {
          people: familyJson.people || [],
          marriages: familyJson.marriages || [],
          seededAt: new Date().toISOString(),
        },
      },
      'key',
    );
    console.log(
      `\nSeeded site_settings.family_tree (${(familyJson.people || []).length} people, ${(familyJson.marriages || []).length} marriages).`,
    );
  }
}

if (!dryRun && activate) {
  await upsertRow(
    'site_settings',
    {
      key: 'cms_primary',
      value: { photos: true, tributes: true, videos: true, activatedAt: new Date().toISOString() },
    },
    'key',
  );
  console.log('\nFlipped site_settings.cms_primary -> { photos: true, tributes: true, videos: true }.');
}

console.log(
  `\nSummary: ${allPhotos.length} photos (${(totalHdBytes / (1024 * 1024)).toFixed(2)} MB HD + ${(totalThumbBytes / (1024 * 1024)).toFixed(2)} MB thumbs), ` +
  `${allTributes.length} tributes, ${allVideos.length} video(s).`,
);
if (dryRun) {
  console.log('Dry run complete — no remote writes were performed.');
}
