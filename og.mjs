import { fileURLToPath } from 'node:url';
import { Resvg } from '@resvg/resvg-js';

export function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
}

export function renderWishSVG({ to: name, from }, illustration) {
  const displayName = name ? `${name}${/[.!?…。！？]$/u.test(name) ? '' : '.'}` : '';
  const characters = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(displayName)].map(item => item.segment);
  // Conservative widths keep wide CJK/emoji names and combining scripts inside
  // the postcard without cutting a grapheme in half.
  const width = character => /[\u2e80-\u9fff]|\p{Extended_Pictographic}/u.test(character) ? 1.15 : /^\s$/u.test(character) ? .35 : /^[MW@#%&]$/u.test(character) ? 1 : .7;
  let lines = [];
  let size = 24;
  for (const candidate of [78, 60, 48, 38, 30, 24]) {
    lines = [];
    let line = '';
    let used = 0;
    for (const character of characters) {
      const next = width(character) * candidate;
      if (used + next > 535 && line) { lines.push(line); line = ''; used = 0; }
      line += character;
      used += next;
    }
    if (line) lines.push(line);
    size = candidate;
    if (lines.length * (size + 7) <= 150) break;
  }
  const nameText = lines.map((line, index) => `<text x="84" y="${290 + size + index * (size + 7)}" font-size="${size}" fill="#ab5039">${escapeHTML(line)}</text>`).join('');
  const senderCharacters = [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(from ? `From ${from}` : '')].map(item => item.segment);
  const senderSize = Array.from(from || '').length > 60 ? 16 : 19;
  const senderLines = [];
  let senderLine = '';
  let senderWidth = 0;
  for (const character of senderCharacters) {
    const next = width(character) * senderSize;
    if (senderWidth + next > 535 && senderLine) { senderLines.push(senderLine); senderLine = ''; senderWidth = 0; }
    senderLine += character;
    senderWidth += next;
  }
  if (senderLine) senderLines.push(senderLine);
  const senderText = senderLines.map((line, index) => `<text x="84" y="${466 + index * 23}" font-size="${senderSize}" fill="#ab5039">${escapeHTML(line)}</text>`).join('');
  const art = illustration.replace(/<svg\b[^>]*>/, '<svg x="704" y="65" width="420" height="465" viewBox="0 0 480 520">');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630" viewBox="0 0 1200 630">
    <rect width="1200" height="630" fill="#173b3e"/><rect x="24" y="24" width="1152" height="582" rx="6" fill="#fcf6e9"/>
    <path d="M60 73h1080M60 559h1080" stroke="#ded5c2"/>
    <g font-family="Noto Serif" fill="#293e39">
      <text x="83" y="58" font-size="18" font-style="italic">little wishes.</text>
      <text x="83" y="124" font-size="11" letter-spacing="2">A FRESH PAGE, JUST FOR YOU</text>
      <text x="80" y="201" font-size="72">Happy</text><text x="80" y="270" font-size="72">New Year,</text>
      <g font-style="italic">${nameText || '<text x="84" y="368" font-size="78" fill="#ab5039">dear you.</text>'}</g>
      ${senderText}
      <g font-size="19" fill="#626758">
        <text x="84" y="526">Here’s to belly laughs, big hugs,</text>
        <text x="84" y="549">and little moments worth keeping.</text>
      </g>
      <text x="600" y="586" text-anchor="middle" font-size="11" letter-spacing="2" fill="#737563">SEALED WITH A LITTLE HOPE  ·  HELLO, 2027</text>
    </g>${art}</svg>`;
}

export function renderWishImage(wish, illustration) {
  return new Resvg(renderWishSVG(wish, illustration), { font: { loadSystemFonts: true, fontFiles: ['NotoSerif-Regular.ttf', 'NotoSerif-Italic.ttf'].map(name => fileURLToPath(new URL(`./fonts/${name}`, import.meta.url))), defaultFontFamily: 'Noto Serif', serifFamily: 'Noto Serif', sansSerifFamily: 'Noto Sans' } }).render().asPng();
}
