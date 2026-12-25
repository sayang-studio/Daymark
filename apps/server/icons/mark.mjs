// Daymark's mark: a photograph of a sunrise on a white card, on dusk purple. The one drawing every
// icon is made from: draw.mjs here for the web, apps/mobile/assets/draw.mjs for the Android app.
export const DUSK = '#5d3f80';

const HILLS = [
  ['#7a3f63', 'M114 299Q256 259 398 299V360H114Z'],
  ['#4a2a48', 'M114 331Q226 295 398 323V360H114Z'],
];
const WINDOW = '<rect x="124" y="112" width="264" height="236" rx="20"/>';

/** The card alone, on a 512-unit canvas; its corners stay inside a circle 460 across. */
export const card = `<defs>
    <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1"><stop stop-color="#6b4a8e"/><stop offset=".55" stop-color="#d9708a"/><stop offset="1" stop-color="#ffc07a"/></linearGradient>
    <clipPath id="photo">${WINDOW}</clipPath>
  </defs>
  <g transform="rotate(-7 256 256)">
    <rect x="100" y="88" width="312" height="336" rx="38" fill="#fffaf5"/>
    <g clip-path="url(#photo)">
      <rect x="124" y="112" width="264" height="236" fill="url(#sky)"/>
      <circle cx="256" cy="277" r="84" fill="#ffe08a"/>
      ${HILLS.map(([fill, d]) => `<path d="${d}" fill="${fill}"/>`).join('')}
    </g>
  </g>`;

/** The card's shape in one colour, for Android's themed icons, which tint it. */
export const oneColour = `<defs>
    <mask id="cut"><rect width="512" height="512" fill="#fff"/><g fill="#000">${WINDOW}</g></mask>
    <clipPath id="photo"><rect x="140" y="128" width="232" height="204" rx="8"/></clipPath>
    <clipPath id="sky"><path d="M0 0H512V287Q256 235 0 287Z"/></clipPath>
  </defs>
  <g transform="rotate(-7 256 256)">
    <rect x="100" y="88" width="312" height="336" rx="38" mask="url(#cut)"/>
    <g clip-path="url(#photo)">
      <circle cx="256" cy="262" r="76" clip-path="url(#sky)"/>
      <path d="M114 303Q256 263 398 303V360H114Z"/>
    </g>
  </g>`;

/** `inside` drawn `scale` times its size in the middle of a 512-unit square, over `ground`. */
export const icon = (inside, { scale = 1, ground = '' } = {}) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">${ground}<g transform="translate(${256 * (1 - scale)} ${256 * (1 - scale)}) scale(${scale})">${inside}</g></svg>\n`;

/** Full bleed, for launchers and stores that cut the corners themselves. */
export const square = `<rect width="512" height="512" fill="${DUSK}"/>`;
/** With its own round corners, for where nothing cuts it: the browser tab and the page header. */
export const rounded = `<rect width="512" height="512" rx="116" fill="${DUSK}"/>`;
