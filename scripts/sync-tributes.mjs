// Exports approved Supabase tributes & site_media into a structured JSON snapshot
// (records/tributes-export.json), printable HTML Memorial Book & Videos index,
// and downloads HD media objects (from Cloudflare R2 proxy or Supabase private Storage)
// into backups/tribute-media/ for local retention and Google Drive mirroring.
//
// Usage:
//   npm run sync:tributes                  export JSON + HTML keepsakes + download HD images
//   npm run sync:tributes -- --json-only   export JSON + HTML keepsakes only
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const jsonOnly = args.includes('--json-only');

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
const siteUrl = (process.env.SITE_URL || 'https://enyidianwosu.life').replace(/\/+$/, '');

if (!supabaseUrl || !serviceKey) {
  console.error('Missing PUBLIC_SUPABASE_URL (or SUPABASE_URL) and SUPABASE_SERVICE_ROLE_KEY.');
  process.exit(1);
}

const headers = {
  apikey: serviceKey,
  Authorization: `Bearer ${serviceKey}`,
};

async function fetchJson(endpoint) {
  const res = await fetch(`${supabaseUrl}/rest/v1/${endpoint}`, { headers });
  if (!res.ok) throw new Error(`Supabase GET ${endpoint} failed (${res.status}): ${await res.text()}`);
  return res.json();
}

const [tributes, media, settings] = await Promise.all([
  fetchJson('tributes?status=eq.approved&order=display_order.asc,created_at.desc&limit=500'),
  fetchJson('site_media?status=eq.approved&order=display_order.asc,created_at.desc&limit=500'),
  fetchJson('site_settings?select=key,value,updated_at'),
]);

const photos = media.filter((m) => m.kind === 'photo');
const videos = media.filter((m) => m.kind === 'video');

const snapshot = {
  exportedAt: new Date().toISOString(),
  source: supabaseUrl,
  counts: { tributes: tributes.length, photos: photos.length, videos: videos.length },
  settings: Object.fromEntries(settings.map((s) => [s.key, s.value])),
  tributes,
  media,
};

const outJson = path.join(root, 'records/tributes-export.json');
await mkdir(path.dirname(outJson), { recursive: true });
await writeFile(outJson, JSON.stringify(snapshot, null, 2) + '\n');

const esc = (s) =>
  String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const bookHtml = `<!doctype html>
<html lang="en"><head><meta charset="utf-8" />
<title>Book of Tributes — Madam Enyidia Margaret Nwosu (1948 – 2026)</title>
<style>body{font-family:Georgia,serif;max-width:780px;margin:2rem auto;padding:0 1.25rem;color:#1d2536;line-height:1.65;background:#fbf9f4}header{text-align:center;border-bottom:2px solid #c9a75f;padding-bottom:1.25rem;margin-bottom:2rem}h1{color:#172c57;margin:0 0 .3rem}article{background:#fff;border:1px solid #e2dac9;border-radius:8px;padding:1.2rem 1.4rem;margin-bottom:1.1rem;page-break-inside:avoid}h2{margin:0 0 .2rem;color:#172c57}.meta{margin:0 0 .7rem;color:#7a4c32;font-size:.9rem}</style>
</head><body><header><h1>Madam Enyidia Margaret Nwosu (Nne Omereoha)</h1><p>4 July 1948 – 12 March 2026 · ${tributes.length} Approved Tributes</p></header>
${tributes.map((t) => `<article><h2>${esc(t.name)}</h2><p class="meta">${esc([t.relation, t.location].filter(Boolean).join(' · '))}</p>${t.body.split(/\n{2,}/).map((p) => `<p>${esc(p.trim()).replace(/\n/g, '<br>')}</p>`).join('')}</article>`).join('\n')}
</body></html>`;

const backupDir = path.join(root, 'backups/tribute-media');
await mkdir(backupDir, { recursive: true });
await writeFile(path.join(backupDir, 'Memorial-Tributes-Book.html'), bookHtml);
await writeFile(
  path.join(backupDir, 'videos.json'),
  JSON.stringify(
    videos.map((v) => ({
      title: v.title,
      caption: v.caption,
      when: v.when_recorded,
      youtubeId: v.youtube_id,
      watchUrl: `https://www.youtube.com/watch?v=${v.youtube_id}`,
    })),
    null,
    2,
  ) + '\n',
);
console.log(`Wrote ${path.relative(root, outJson)} + HTML keepsakes (${tributes.length} tributes, ${photos.length} photos, ${videos.length} videos).`);

if (!jsonOnly) {
  const objects = [
    ...tributes.map((t) => ({ key: t.image_path, backend: t.storage_backend })),
    ...photos.map((m) => ({ key: m.hd_path || m.image_path, backend: m.storage_backend })),
  ].filter((o) => Boolean(o.key));

  const seen = new Set();
  let downloaded = 0;
  let skipped = 0;
  for (const obj of objects) {
    if (seen.has(obj.key)) continue;
    seen.add(obj.key);
    const dest = path.join(backupDir, obj.key);
    const already = await access(dest).then(() => true, () => false);
    if (already) { skipped++; continue; }
    const encoded = obj.key.split('/').map(encodeURIComponent).join('/');
    const res =
      obj.backend === 'supabase'
        ? await fetch(`${supabaseUrl}/storage/v1/object/tribute-media/${encoded}`, { headers })
        : await fetch(`${siteUrl}/api/media-file/${encoded}`);
    if (!res.ok) {
      console.warn(`  skip ${obj.key} (${obj.backend || 'r2'}): HTTP ${res.status}`);
      continue;
    }
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, Buffer.from(await res.arrayBuffer()));
    downloaded++;
  }
  console.log(`HD media backup: ${downloaded} downloaded, ${skipped} already local (${path.relative(root, backupDir)}).`);
}
