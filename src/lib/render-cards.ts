// Shared safe DOM builders for CMS-driven photos, videos, and tributes.
// Uses textContent exclusively (never innerHTML for user/admin text) so uploaded content
// never breaks layout, aspect ratios, or web components.

export interface CmsPhoto {
  id: string;
  caption: string;
  alt: string;
  url: string;
  hdUrl?: string;
  thumbUrl?: string;
  era?: string | null;
  width: number;
  height: number;
  showOnHome?: boolean;
}

export interface CmsVideo {
  id: string;
  recordId?: string;
  title: string;
  description?: string;
  showOnHome?: boolean;
}

export interface CmsTribute {
  id: string;
  name: string;
  relation: string;
  location?: string | null;
  body: string;
  pullQuote?: string | null;
  personId?: string | null;
  imageUrl?: string | null;
  thumbUrl?: string | null;
  avatarMode?: boolean;
  imageAlt?: string | null;
  imageCaption?: string | null;
  extraMeta?: { imageWidth?: number; imageHeight?: number };
  featured?: boolean;
}

export function createPhotoTile(p: CmsPhoto): HTMLLIElement {
  const hd = p.hdUrl || p.url;
  const thumb = p.thumbUrl || hd;
  const li = document.createElement('li');
  li.dataset.livePhoto = p.id;
  li.className = p.width > p.height * 1.15 ? 'gallery__item gallery__item--wide' : 'gallery__item';

  const fig = document.createElement('figure');
  const a = document.createElement('a');
  a.className = 'gallery__link';
  a.href = hd;
  a.dataset.hd = hd;
  a.dataset.caption = p.caption || p.alt;

  const img = document.createElement('img');
  img.className = 'gallery__img';
  img.src = thumb;
  img.alt = p.alt || p.caption;
  img.width = p.width || 1200;
  img.height = p.height || 900;
  img.loading = 'lazy';
  img.decoding = 'async';

  a.appendChild(img);
  fig.appendChild(a);

  if (p.caption || p.era) {
    const cap = document.createElement('figcaption');
    if (p.caption) cap.append(p.caption);
    if (p.era) {
      const era = document.createElement('span');
      era.className = 'gallery__era';
      era.textContent = p.era;
      cap.append(' ', era);
    }
    fig.appendChild(cap);
  }

  li.appendChild(fig);
  return li;
}

export function createVideoFigure(v: CmsVideo): HTMLElement {
  const fig = document.createElement('figure');
  fig.className = 'yt';
  fig.dataset.videoId = v.id;

  const facade = document.createElement('yt-facade');
  facade.dataset.id = v.id;
  facade.dataset.title = v.title;

  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'yt__link';
  trigger.setAttribute('aria-label', `Play video: ${v.title}`);

  const img = document.createElement('img');
  img.className = 'yt__poster';
  img.src = `https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/maxresdefault.jpg`;
  img.dataset.ytThumb = v.id;
  img.alt = '';
  img.width = 1280;
  img.height = 720;
  img.loading = 'lazy';
  img.decoding = 'async';
  img.draggable = false;

  const play = document.createElement('span');
  play.className = 'yt__play';
  play.setAttribute('aria-hidden', 'true');
  play.innerHTML =
    '<svg viewBox="0 0 68 48" width="68" height="48"><path d="M66.5 7.7a8.5 8.5 0 0 0-6-6C55.2.3 34 .3 34 .3s-21.2 0-26.5 1.4a8.5 8.5 0 0 0-6 6C.1 13 .1 24 .1 24s0 11 1.4 16.3a8.5 8.5 0 0 0 6 6C12.8 47.7 34 47.7 34 47.7s21.2 0 26.5-1.4a8.5 8.5 0 0 0 6-6C67.9 35 67.9 24 67.9 24s0-11-1.4-16.3Z" fill="#7a1e28" fill-opacity=".92"/><path d="M45 24 27 14v20" fill="#fff"/></svg>';

  const label = document.createElement('span');
  label.className = 'yt__label';
  const sr = document.createElement('span');
  sr.className = 'visually-hidden';
  sr.textContent = 'Play video: ';
  label.append(sr, document.createTextNode(v.title));

  trigger.append(img, play, label);
  facade.appendChild(trigger);
  fig.appendChild(facade);

  if (v.description) {
    const cap = document.createElement('figcaption');
    cap.className = 'yt__caption';
    cap.textContent = v.description;
    fig.appendChild(cap);
  }

  return fig;
}

export function createTributeArticle(t: CmsTribute, basePath = '/'): HTMLElement {
  const domId = `tribute-${t.id.slice(0, 8)}`;
  const stripped = t.name
    .replace(/^(Rev\.?|Fr\.?|Mrs?\.?|Ms\.?|Dr\.?|Chief\.?|Mazi\.?|Lolo\.?|Master\.?|Pst\.?|Pastor\.?|Deacon\.?|Comr\.?)\s+/gi, '')
    .trim();
  const initials = stripped.split(/\s+/).map((w) => w[0] || '').slice(0, 2).join('') || 'M';
  const shortName = stripped.split(/\s+/)[0] || t.name;

  const article = document.createElement('article');
  article.className = 'tribute';
  article.id = domId;
  article.dataset.tribute = '';
  article.dataset.liveTribute = t.id;
  article.setAttribute('aria-labelledby', `${domId}-name`);

  const header = document.createElement('header');
  header.className = 'tribute__head';

  if (t.avatarMode && (t.thumbUrl || t.imageUrl)) {
    const avatar = document.createElement('img');
    avatar.className = 'tribute__photo';
    avatar.src = t.thumbUrl || t.imageUrl!;
    avatar.alt = t.imageAlt || t.name;
    avatar.width = 72;
    avatar.height = 72;
    avatar.loading = 'lazy';
    avatar.decoding = 'async';
    header.appendChild(avatar);
  } else {
    const mono = document.createElement('span');
    mono.className = 'tribute__monogram';
    mono.setAttribute('aria-hidden', 'true');
    mono.textContent = initials;
    header.appendChild(mono);
  }

  const metaWrap = document.createElement('div');
  const h3 = document.createElement('h3');
  h3.className = 'tribute__name';
  h3.id = `${domId}-name`;
  h3.textContent = t.name;

  const rel = document.createElement('p');
  rel.className = 'tribute__relation';
  rel.textContent = t.location ? `${t.relation} · ${t.location}` : t.relation;
  metaWrap.append(h3, rel);
  header.appendChild(metaWrap);

  const body = document.createElement('div');
  body.className = 'tribute__body prose';
  body.id = `${domId}-body`;
  body.dataset.tributeBody = '';
  for (const para of t.body.split(/\n{2,}/)) {
    const cleaned = para.trim();
    if (!cleaned) continue;
    const p = document.createElement('p');
    p.textContent = cleaned;
    body.appendChild(p);
  }

  if (t.imageUrl && !t.avatarMode) {
    const fig = document.createElement('figure');
    fig.className = 'tribute__moment';
    const img = document.createElement('img');
    img.src = t.thumbUrl || t.imageUrl;
    img.alt = t.imageAlt || `Photograph shared by ${t.name}`;
    img.loading = 'lazy';
    img.decoding = 'async';
    const w = Number(t.extraMeta?.imageWidth);
    const h = Number(t.extraMeta?.imageHeight);
    if (w > 0 && h > 0) {
      img.width = w;
      img.height = h;
      img.style.setProperty('--moment-ratio', `${w} / ${h}`);
    }
    fig.appendChild(img);
    if (t.imageCaption) {
      const cap = document.createElement('figcaption');
      cap.textContent = t.imageCaption;
      fig.appendChild(cap);
    }
    body.appendChild(fig);
  }

  const foot = document.createElement('div');
  foot.className = 'tribute__foot';
  const toggle = document.createElement('button');
  toggle.type = 'button';
  toggle.className = 'tribute__toggle';
  toggle.dataset.tributeToggle = '';
  toggle.setAttribute('aria-expanded', 'false');
  toggle.setAttribute('aria-controls', `${domId}-body`);
  toggle.hidden = true;
  toggle.textContent = 'Read more';
  foot.appendChild(toggle);

  if (t.personId) {
    const mapP = document.createElement('p');
    mapP.className = 'tribute__map';
    const mapA = document.createElement('a');
    mapA.href = `${basePath}her-story/?from=tributes#family-${t.personId}`;
    mapA.textContent = `Find ${shortName} on the family map`;
    mapP.appendChild(mapA);
    foot.appendChild(mapP);
  }

  article.append(header, body, foot);
  return article;
}
