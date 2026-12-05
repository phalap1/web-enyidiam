// Print-ready downloadable vector family tree built straight from src/data/family.json.
import type { APIRoute } from 'astro';
import {
  layout, fullName, years, NODE_W, NODE_H, ROOT, people, marriages,
} from '../lib/family';
import { person, maker } from '../data/site';

const esc = (s: string) =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

function wrapName(text: string, maxChars = 22): string[] {
  const words = text.split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    if (cur && (cur + ' ' + w).length > maxChars) {
      lines.push(cur);
      cur = w;
    } else {
      cur = cur ? `${cur} ${w}` : w;
    }
  }
  if (cur) lines.push(cur);
  return lines.slice(0, 3);
}

export const GET: APIRoute = () => {
  const tree = layout();
  const HEADER_H = 150;
  const FOOTER_H = 74;
  const W = Math.ceil(tree.width);
  const H = Math.ceil(tree.height + HEADER_H + FOOTER_H);

  const bandsSvg = tree.bands
    .map(
      (b) => `
    <g transform="translate(0, ${HEADER_H + b.y})">
      <line x1="36" y1="-26" x2="${W - 36}" y2="-26" stroke="#d8c8ad" stroke-width="1" stroke-dasharray="4 6" />
      <text x="40" y="-34" font-family="Georgia, serif" font-size="13" letter-spacing="1.6" fill="#7b4a2b" font-weight="600">${esc(b.label.toUpperCase())}</text>
    </g>`,
    )
    .join('');

  const pathsSvg = tree.paths
    .map((p) => {
      const attrs =
        p.kind === 'marriage'
          ? 'stroke="#234b8a" stroke-width="2.5"'
          : p.kind === 'adopted'
            ? 'stroke="#7b4a2b" stroke-width="1.6" stroke-dasharray="6 4"'
            : p.kind === 'link'
              ? 'stroke="#9a8266" stroke-width="1.4" stroke-dasharray="3 5"'
              : 'stroke="#7b4a2b" stroke-width="1.6"';
      return `<path d="${p.d}" fill="none" stroke-linecap="round" stroke-linejoin="round" ${attrs} />`;
    })
    .join('\n    ');

  const labelsSvg = tree.labels
    .map(
      (l) =>
        `<text x="${l.x.toFixed(1)}" y="${(l.y - 4).toFixed(1)}" text-anchor="middle" font-family="Georgia, serif" font-size="11" font-style="italic" fill="#6b5642">${esc(l.text)}</text>`,
    )
    .join('\n    ');

  const nodesSvg = tree.nodes
    .map(({ p, x, y }) => {
      const isRoot = p.id === ROOT;
      const bg = isRoot ? '#18315c' : p.late ? '#f5ede0' : '#ffffff';
      const stroke = isRoot ? '#c9a75f' : p.pending ? '#c5b49b' : '#b89460';
      const sw = isRoot ? 2.5 : 1.25;
      const fg = isRoot ? '#ffffff' : '#1d2740';
      const subFg = isRoot ? '#e8d7ae' : '#6c5a49';
      const lines = wrapName(fullName(p), 21);
      const yr = years(p);
      const startY = y + (lines.length === 1 ? 40 : lines.length === 2 ? 32 : 25);
      const textEls = lines
        .map(
          (ln, i) =>
            `<text x="${(x + NODE_W / 2).toFixed(1)}" y="${(startY + i * 16).toFixed(1)}" text-anchor="middle" font-family="Georgia, serif" font-size="13" font-weight="${isRoot ? '700' : '600'}" fill="${fg}">${esc(ln)}</text>`,
        )
        .join('');
      const metaY = startY + lines.length * 16 + 4;
      const metaEl = yr
        ? `<text x="${(x + NODE_W / 2).toFixed(1)}" y="${Math.min(y + NODE_H - 10, metaY).toFixed(1)}" text-anchor="middle" font-family="Georgia, serif" font-size="11" fill="${subFg}">${esc(yr)}</text>`
        : '';
      return `
    <g>
      <rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${NODE_W}" height="${NODE_H}" rx="8" fill="${bg}" stroke="${stroke}" stroke-width="${sw}" ${p.pending ? 'stroke-dasharray="4 3"' : ''} />
      ${textEls}
      ${metaEl}
    </g>`;
    })
    .join('');

  const svg = `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${W} ${H}" width="${W}" height="${H}" role="img" aria-label="Family tree of ${esc(person.fullName)}">
  <rect width="${W}" height="${H}" fill="#fbf7f0" />
  <rect x="16" y="16" width="${W - 32}" height="${H - 32}" rx="12" fill="none" stroke="#c9a75f" stroke-width="1.5" />

  <g text-anchor="middle" font-family="Georgia, serif">
    <text x="${W / 2}" y="58" font-size="13" letter-spacing="2.5" fill="#7b4a2b">FAMILY TREE OF</text>
    <text x="${W / 2}" y="94" font-size="30" font-weight="700" fill="#18315c">${esc(person.fullName)} (${esc(person.praiseName)})</text>
    <text x="${W / 2}" y="122" font-size="15" fill="#4a5268">${esc(person.bornDate)} – ${esc(person.diedDate)} · ${esc(person.hometown)} · ${people.length} family members, ${marriages.length} marriages</text>
    <line x1="${W / 2 - 140}" y1="138" x2="${W / 2 + 140}" y2="138" stroke="#c9a75f" stroke-width="1.5" />
  </g>

  ${bandsSvg}

  <g transform="translate(0, ${HEADER_H})">
    ${pathsSvg}
    ${labelsSvg}
    ${nodesSvg}
  </g>

  <g transform="translate(40, ${H - 38})" font-family="Georgia, serif" font-size="12" fill="#4a5268">
    <line x1="0" y1="-4" x2="26" y2="-4" stroke="#234b8a" stroke-width="2.5" />
    <text x="34" y="0">Marriage</text>
    <line x1="115" y1="-4" x2="141" y2="-4" stroke="#7b4a2b" stroke-width="1.6" />
    <text x="149" y="0">Parent &amp; child</text>
    <line x1="265" y1="-4" x2="291" y2="-4" stroke="#7b4a2b" stroke-width="1.6" stroke-dasharray="6 4" />
    <text x="299" y="0">Raised / adopted</text>
    <line x1="425" y1="-4" x2="451" y2="-4" stroke="#9a8266" stroke-width="1.4" stroke-dasharray="3 5" />
    <text x="459" y="0">Extended relation</text>
  </g>

  <text x="${W - 40}" y="${H - 36}" text-anchor="end" font-family="Georgia, serif" font-size="11" letter-spacing="1.2" fill="#7b4a2b">${esc(maker.lead)} ${esc(maker.name.toUpperCase())}${esc(maker.mark)}</text>
</svg>
`;

  return new Response(svg, {
    headers: {
      'Content-Type': 'image/svg+xml; charset=utf-8',
      'X-Robots-Tag': 'noindex, nofollow',
    },
  });
};
