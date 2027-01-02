// Shared Post-Funeral Memorial Archive builder (used by both /admin/ and /family-archive/).
// Packages HD photos, tributes (JSON + printable Memorial Book HTML), video links,
// genealogy tree SVG, and official burial poster into a single downloadable .zip archive.
import { buildZipBlob, triggerBlobDownload, type ZipEntry } from './zip';

export interface ArchivePhotoItem {
  id?: string;
  caption: string;
  alt?: string;
  era?: string | null;
  hdUrl: string;
  file?: string;
}

export interface ArchiveTributeItem {
  id?: string;
  name: string;
  relation: string;
  location?: string | null;
  body: string;
  pullQuote?: string | null;
  imageUrl?: string | null;
  imageCaption?: string | null;
  createdAt?: string;
}

export interface ArchiveVideoItem {
  id: string;
  title: string;
  description?: string;
  when?: string;
}

export interface ArchiveBundleOptions {
  includePhotos: boolean;
  includeTributes: boolean;
  includeVideos: boolean;
  includeKeepsakes: boolean;
  photos: ArchivePhotoItem[];
  tributes: ArchiveTributeItem[];
  videos: ArchiveVideoItem[];
  familyTreeSvg?: string;
  familyTreeJson?: { people: unknown[]; marriages: unknown[] };
  onProgress?: (msg: string) => void;
}

const esc = (s: string) =>
  s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const safeSlug = (s: string, fallback: string) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48) || fallback;

function extFromMimeOrUrl(contentType: string, url: string): string {
  if (contentType.includes('webp')) return 'webp';
  if (contentType.includes('png')) return 'png';
  if (contentType.includes('jpeg') || contentType.includes('jpg')) return 'jpg';
  const m = url.split('?')[0].match(/\.(webp|jpg|jpeg|png)$/i);
  return m ? m[1].toLowerCase().replace('jpeg', 'jpg') : 'webp';
}

export function buildMemorialBookHtml(tributes: ArchiveTributeItem[]): string {
  const cards = tributes
    .map((t) => {
      const paras = t.body
        .split(/\n{2,}/)
        .map((p) => `<p>${esc(p.trim()).replace(/\n/g, '<br>')}</p>`)
        .join('');
      const meta = [t.relation, t.location].filter(Boolean).join(' · ');
      return `<article class="card">
  <h2>${esc(t.name)}</h2>
  <p class="meta">${esc(meta)}</p>
  <div class="body">${paras}</div>
</article>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Book of Tributes — Madam Enyidia Margaret Nwosu (1948 – 2026)</title>
<style>
  body { font-family: Georgia, 'Times New Roman', serif; max-width: 780px; margin: 2rem auto; padding: 0 1.25rem; color: #1d2536; line-height: 1.65; background: #fbf9f4; }
  header { text-align: center; padding-bottom: 1.5rem; margin-bottom: 2rem; border-bottom: 2px solid #c9a75f; }
  h1 { color: #172c57; margin: 0 0 0.35rem; font-size: 1.9rem; }
  .sub { color: #6b4b3e; margin: 0; font-style: italic; }
  .card { background: #fff; border: 1px solid #e2dac9; border-radius: 8px; padding: 1.25rem 1.5rem; margin-bottom: 1.25rem; page-break-inside: avoid; }
  .card h2 { margin: 0 0 0.2rem; color: #172c57; font-size: 1.25rem; }
  .meta { margin: 0 0 0.8rem; color: #7a4c32; font-size: 0.92rem; }
  .body p { margin: 0 0 0.75rem; }
  .body p:last-child { margin-bottom: 0; }
  @media print { body { background: #fff; margin: 0; } .card { border-color: #ccc; } }
</style>
</head>
<body>
<header>
  <h1>In Loving Memory of Madam Enyidia Margaret Nwosu</h1>
  <p class="sub">Nne Omereoha · 4 July 1948 – 12 March 2026 · ${tributes.length} Tributes</p>
</header>
${cards}
</body>
</html>`;
}

export function buildVideosHtml(videos: ArchiveVideoItem[]): string {
  const rows = videos
    .map((v) => {
      const watch = `https://www.youtube.com/watch?v=${encodeURIComponent(v.id)}`;
      return `<li>
  <strong><a href="${watch}" target="_blank" rel="noopener">${esc(v.title)}</a></strong>
  ${v.description ? `<p>${esc(v.description)}</p>` : ''}
  <p class="url">${watch}</p>
</li>`;
    })
    .join('\n');

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>Memorial Videos — Madam Enyidia Margaret Nwosu (1948 – 2026)</title>
<style>
  body { font-family: Georgia, serif; max-width: 720px; margin: 2rem auto; padding: 0 1.25rem; color: #1d2536; line-height: 1.6; background: #fbf9f4; }
  h1 { color: #172c57; border-bottom: 2px solid #c9a75f; padding-bottom: 0.6rem; }
  ul { padding-left: 1.25rem; }
  li { margin-bottom: 1.25rem; }
  a { color: #172c57; }
  .url { font-family: monospace; font-size: 0.88rem; color: #5b6578; margin: 0.25rem 0 0; }
</style>
</head>
<body>
<h1>Memorial Video Links — Madam Enyidia Margaret Nwosu</h1>
<p>All memorial videos are preserved on YouTube:</p>
<ul>
${rows}
</ul>
</body>
</html>`;
}

export async function downloadArchiveZip(opts: ArchiveBundleOptions): Promise<{
  files: number;
  failed: number;
  filename: string;
}> {
  const entries: ZipEntry[] = [];
  const report = opts.onProgress || (() => {});
  const stamp = new Date().toISOString().slice(0, 10);
  let failed = 0;

  entries.push({
    name: 'README.txt',
    data: [
      'Post-Funeral Memorial Archive — Madam Enyidia Margaret Nwosu (Nne Omereoha)',
      '4 July 1948 – 12 March 2026 · https://enyidianwosu.life',
      `Exported: ${new Date().toISOString()}`,
      '',
      'Contents included in this archive:',
      opts.includeTributes ? `- tributes/ (${opts.tributes.length} tributes as JSON + printable HTML book)` : null,
      opts.includeVideos ? `- videos/ (${opts.videos.length} video links as JSON + HTML index)` : null,
      opts.includePhotos ? `- photos/ (${opts.photos.length} HD photographs + gallery.json)` : null,
      opts.includeKeepsakes ? '- keepsakes/ (printable family-tree.svg + official burial-poster.jpg)' : null,
    ]
      .filter(Boolean)
      .join('\n'),
  });

  if (opts.includeTributes) {
    report('Packing tributes JSON and printable Memorial Book…');
    entries.push({
      name: 'tributes/tributes.json',
      data: JSON.stringify(
        { exportedAt: new Date().toISOString(), count: opts.tributes.length, tributes: opts.tributes },
        null,
        2,
      ),
    });
    entries.push({
      name: 'tributes/Memorial-Tributes-Book.html',
      data: buildMemorialBookHtml(opts.tributes),
    });

    // Also include any attached tribute photos
    const withImg = opts.tributes.filter((t) => t.imageUrl);
    for (let i = 0; i < withImg.length; i++) {
      const t = withImg[i];
      report(`Fetching tribute photo ${i + 1} of ${withImg.length}…`);
      try {
        const res = await fetch(t.imageUrl!);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const bytes = new Uint8Array(await res.arrayBuffer());
        const ext = extFromMimeOrUrl(res.headers.get('content-type') || '', t.imageUrl!);
        entries.push({
          name: `tributes/photos/${String(i + 1).padStart(2, '0')}-${safeSlug(t.name, 'tribute')}.${ext}`,
          data: bytes,
        });
      } catch {
        failed++;
      }
    }
  }

  if (opts.includeVideos) {
    report('Packing video links archive…');
    entries.push({
      name: 'videos/videos.json',
      data: JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          count: opts.videos.length,
          videos: opts.videos.map((v) => ({
            ...v,
            watchUrl: `https://www.youtube.com/watch?v=${v.id}`,
            thumbnailUrl: `https://i.ytimg.com/vi/${v.id}/maxresdefault.jpg`,
          })),
        },
        null,
        2,
      ),
    });
    entries.push({
      name: 'videos/Videos-Index.html',
      data: buildVideosHtml(opts.videos),
    });
  }

  if (opts.includePhotos) {
    entries.push({
      name: 'photos/gallery.json',
      data: JSON.stringify(
        {
          exportedAt: new Date().toISOString(),
          count: opts.photos.length,
          photos: opts.photos.map((p, i) => ({
            order: i + 1,
            caption: p.caption,
            alt: p.alt || p.caption,
            era: p.era || null,
          })),
        },
        null,
        2,
      ),
    });

    for (let i = 0; i < opts.photos.length; i++) {
      const p = opts.photos[i];
      report(`Fetching HD photo ${i + 1} of ${opts.photos.length}…`);
      try {
        const res = await fetch(p.hdUrl);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const bytes = new Uint8Array(await res.arrayBuffer());
        const ext = extFromMimeOrUrl(res.headers.get('content-type') || '', p.hdUrl);
        const slug = safeSlug(p.caption || p.file || `photo-${i + 1}`, `photo-${i + 1}`);
        entries.push({
          name: `photos/${String(i + 1).padStart(2, '0')}-${slug}.${ext}`,
          data: bytes,
        });
      } catch {
        failed++;
      }
    }
  }

  if (opts.includeKeepsakes) {
    if (opts.familyTreeSvg) {
      report('Packing live printable genealogy tree (SVG)…');
      entries.push({ name: 'keepsakes/Nne-Omereoha-family-tree.svg', data: opts.familyTreeSvg });
    }
    if (opts.familyTreeJson) {
      entries.push({
        name: 'keepsakes/family-tree.json',
        data: JSON.stringify({ exportedAt: new Date().toISOString(), ...opts.familyTreeJson }, null, 2),
      });
    }
    for (const asset of [
      { url: '/burial-poster.jpg', out: 'keepsakes/Nne-Omereoha-burial-poster.jpg' },
      { url: '/funeral.ics', out: 'keepsakes/funeral.ics' },
    ]) {
      report(`Fetching ${asset.out.split('/').pop()}…`);
      try {
        const res = await fetch(asset.url);
        if (res.ok) {
          entries.push({ name: asset.out, data: new Uint8Array(await res.arrayBuffer()) });
        }
      } catch {
        failed++;
      }
    }
  }

  report('Building ZIP archive…');
  const blob = buildZipBlob(entries);
  const filename = `Enyidia-Nwosu-Memorial-Archive-${stamp}.zip`;
  triggerBlobDownload(blob, filename);
  return { files: entries.length, failed, filename };
}
