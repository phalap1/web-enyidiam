# Enyidia'm

Memorial site for Madam Enyidia Margaret Nwosu (Nne Omereoha, née Kanu), 4 July 1948 – 12 March 2026.

Built with Astro as a static site. Most visitors will be on slow mobile data,
so it ships very little JavaScript, serves AVIF/WebP images and keeps working
offline through a service worker.

## Running it

```bash
npm install
npm run dev      # localhost:4321
npm run build    # output in dist/
npm run preview
```

Node 22.12 or newer.

## Family records

`records/family-records.xlsx` holds the family tree, the tributes, story notes
and open questions for the elders. Open it in Excel, LibreOffice or Google
Sheets (download as .xlsx when done). The "Start here" sheet explains every
column. Photos for people and tribute writers go in `records/photos/`.

```bash
npm run records             # reads the sheet, writes src/data/family.json and the tributes
npm run records -- --check  # only lists problems
```

Only tributes marked "Yes" under permission are published. Once the first real
tribute is imported, the sample tributes (`placeholder: true`) are removed.
"Lives now", the source columns and private notes are never written out.

The family map is built from `src/data/family.json` (`src/lib/family.ts`
works out the layout, `src/components/FamilyMap.astro` draws it). It is on the
story page (opened from `FamilyPreview`) and the funeral page (opened from
`FamilyPit`, under "Left to mourn her are"); it is not in the menu. Any link to
`#family` or `#family-P004` on those pages opens it, and leaving it goes back
to the exact spot on that page. To add it to another page, place
`<FamilyMap home="id-of-the-opening-card" />` and mark the photo the map should
open out of with `data-family-origin`.

The "Made by Innova Byte™" line lives in `maker` in `src/data/site.ts`. Keep
™ until the trade mark is registered; only then switch it to ®.

`notes/biography-official.md` holds the official family biography (`Madam_Margaret_Enyidiya_Nwosu_Biography.docx`), which is the authoritative source for `src/content/chapters/` and `src/data/site.ts`. `notes/story-original.md` keeps the earlier transcript for reference.

## Content

- `src/data/site.ts`: names, dates, funeral programme, contact details
- `src/content/chapters/`: her life story, one markdown file per chapter
- `src/content/tributes/`: one markdown file per tribute (optional photo in `src/assets/tributes/`);
  the ones in `records/` are written by `npm run records`, so edit the sheet, not those files
- `src/data/gallery.ts`: gallery photos (in `src/assets/photos/`, each cropped 4:5 with Mama in the middle so the grid stays even)
- `src/data/videos.ts`: unlisted YouTube video ids

Example tribute:

```markdown
---
name: Ada Okafor
relation: Granddaughter
location: Enugu
photo: ../../assets/tributes/ada.jpg
featured: true
order: 10
---

Tribute text here.
```

`featured: true` puts it in the rotating quotes around the site.

## Website details

`records/website-details.xlsx` collects everything else the site still needs:
a "Still needed" checklist, the contact details and website address
(Details), videos (YouTube links) and photographs. Photo files go in
`records/photos/`. Then run:

```sh
npm run details           # check and update the site
npm run details -- --check
```

It writes `src/data/details.json` and puts the photos, cropped to the same
upright shape with camera data removed, in `src/assets/photos/records/`.
Blank answers are left off the site; until the Videos sheet has links, the
videos page keeps its empty slots.

The download button in the poster view serves `/burial-poster.jpg`, the
poster with a thin credit strip added underneath
(`src/assets/posters/credit-strip.png`).

Still to replace: the video ids (the videos page borrows gallery photos as covers
until then), and the WhatsApp/email in `site.ts`.

## Deploying

**Cloudflare Pages (primary host — `https://enyidianwosu.life`):**
Build command `npm run build`, output `dist`, and Cloudflare automatically
deploys `functions/api/*` alongside the static site in the same project.
Set environment variables in Cloudflare Pages (`SITE_URL`,
`PUBLIC_SUPABASE_URL`, `PUBLIC_SUPABASE_ANON_KEY`, server-only
`SUPABASE_SERVICE_ROLE_KEY`, plus `CF_ACCESS_ALLOWED_EMAILS` / `ADMIN_SECRET`).
`public/_headers` sets CSP and cache headers.

**Live tributes, private storage & backups:**
- Run `supabase/migrations/001_tributes.sql` once in Supabase SQL Editor to
  create `tributes`, `site_media`, `site_settings`, RLS policies, and the
  private `tribute-media` bucket (500 KB max per compressed image).
- On `/tributes/`, public submissions stay paused until enabled in the Family
  Admin Console (`/tributes/#admin`). New submissions default to `pending` and
  only appear publicly once approved.
- `npm run sync:tributes` exports `records/tributes-export.json` and downloads
  private media locally to `backups/tribute-media/`.
- `./scripts/backup-to-gdrive.sh` mirrors the JSON snapshot and media to Google
  Drive via `rclone`. `.github/workflows/supabase-backup.yml` automates this
  every 5 days (which also keeps Supabase Free from auto-pausing).

**Vercel (redirect only):**
`vercel.json` permanently redirects (`308`) all traffic from
`https://web-enyidiam.vercel.app/` to `https://enyidianwosu.life/` so there is no
split hosting.

**Approved Family Archive (`/family-archive/` & `/family-tree.svg`):**
- Both paths are excluded from search indexing and service-worker precaching.
- To gate them for approved family members at zero cost on Cloudflare Pages:
  in Cloudflare Dashboard -> **Zero Trust -> Access -> Applications -> Add
  Self-hosted**, protect paths `/family-archive*` and `/family-tree.svg` with an
  **Email OTP** policy listing approved family emails (free up to 50 users;
  visitors receive a 6-digit email code, no passwords needed).
- For the full 89-photo HD album, paste a Restricted Google Drive folder link
  into `records/website-details.xlsx` (`Details -> archive_drive_url`) and run
  `npm run details`.


**GitHub Pages:** pushing to `main` runs `.github/workflows/deploy.yml`. In the
repo go to Settings → Pages and choose "GitHub Actions" as the source.

## Notes

- Images are resized and converted at build time. Every `<img>` has a width and
  height, and everything below the first screen is lazy loaded.
- YouTube videos show a poster image and only load the player when tapped.
- The service worker (`src/sw/sw.template.js`) caches pages and any photos
  people have viewed. On the gallery page there is a button to save all photos
  for offline viewing.
- `/funeral.ics` adds the funeral programme to a phone calendar.
