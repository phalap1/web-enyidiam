// Exports approved Supabase tributes & site_media into a structured JSON snapshot
// (records/tributes-export.json) and downloads private tribute-media images into
// backups/tribute-media/ for local retention and Google Drive mirroring.
//
// Usage:
//   npm run sync:tributes                  export JSON + download private images
//   npm run sync:tributes -- --json-only   export JSON snapshot only (no image download)
//   npm run sync:tributes -- --write-md    also write approved tributes into src/content/tributes/live/
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const jsonOnly = args.includes('--json-only');
const writeMd = args.includes('--write-md');

// Load .env locally if present without requiring dotenv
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

const snapshot = {
  exportedAt: new Date().toISOString(),
  source: supabaseUrl,
  counts: {
    tributes: tributes.length,
    photos: media.filter((m) => m.kind === 'photo').length,
    videos: media.filter((m) => m.kind === 'video').length,
  },
  settings: Object.fromEntries(settings.map((s) => [s.key, s.value])),
  tributes,
  media,
};

const outJson = path.join(root, 'records/tributes-export.json');
await mkdir(path.dirname(outJson), { recursive: true });
await writeFile(outJson, JSON.stringify(snapshot, null, 2) + '\n');
console.log(`Wrote ${path.relative(root, outJson)} (${tributes.length} tributes, ${media.length} media items).`);

// Download private bucket objects for backup retention outside Supabase
if (!jsonOnly) {
  const backupDir = path.join(root, 'backups/tribute-media');
  await mkdir(backupDir, { recursive: true });
  const objectPaths = [...new Set([
    ...tributes.map((t) => t.image_path),
    ...media.map((m) => m.image_path),
  ].filter(Boolean))];

  let downloaded = 0;
  let skipped = 0;
  for (const objPath of objectPaths) {
    const dest = path.join(backupDir, objPath);
    const already = await access(dest).then(() => true, () => false);
    if (already) { skipped++; continue; }
    const encoded = objPath.split('/').map(encodeURIComponent).join('/');
    const res = await fetch(`${supabaseUrl}/storage/v1/object/tribute-media/${encoded}`, { headers });
    if (!res.ok) {
      console.warn(`  skip ${objPath}: HTTP ${res.status}`);
      continue;
    }
    await mkdir(path.dirname(dest), { recursive: true });
    await writeFile(dest, Buffer.from(await res.arrayBuffer()));
    downloaded++;
  }
  console.log(`Private media backup: ${downloaded} downloaded, ${skipped} already local (${path.relative(root, backupDir)}).`);
}

// Optional: materialize approved live tributes into static Astro content markdown
if (writeMd) {
  const liveDir = path.join(root, 'src/content/tributes/live');
  await mkdir(liveDir, { recursive: true });
  const mdEscape = (s) =>
    s.replace(/([\\`*_[\]<>#|])/g, '\\$1').replace(/^(\s*)(\d+)\./gm, '$1$2\\.').replace(/^(\s*)([-+])\s/gm, '$1\\$2 ');
  const slug = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'tribute';

  for (const t of tributes) {
    const file = `${t.id.slice(0, 8)}-${slug(t.name)}.md`;
    const fm = [
      '---',
      `name: ${JSON.stringify(t.name)}`,
      `relation: ${JSON.stringify(t.relation)}`,
      t.location ? `location: ${JSON.stringify(t.location)}` : null,
      t.pull_quote ? `pullQuote: ${JSON.stringify(t.pull_quote)}` : null,
      t.person_id ? `personId: ${JSON.stringify(t.person_id)}` : null,
      `featured: ${Boolean(t.featured)}`,
      `order: ${Number(t.display_order) || 100}`,
      '---',
      '',
      mdEscape(t.body),
      '',
    ].filter((line) => line !== null);
    await writeFile(path.join(liveDir, file), fm.join('\n'));
  }
  console.log(`Synced ${tributes.length} static tribute markdown file(s) to src/content/tributes/live/.`);
}
