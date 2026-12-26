// The landing page at `/`, from the design canvas (docs/design.md, Management → Landing page).
// Server-rendered and script-free; admins can switch it off, and `/` then opens the app.

import { countdown, zonedToInstant } from '@daymark/core';
import { esc } from '@daymark/presentation';

import { FAQ } from './content';
import type { PageAssets } from './pages';
import { SOCIAL_CARD } from './seo';
import {
  SOURCE,
  fontPreloads,
  jsonLd,
  siteFooter,
  siteHead,
  siteHeader,
  type SiteFeatures,
} from './site';

// The landing page's own look; the shared tokens and parts are in site.ts.
const CSS = `
.hero{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(480px,100%),1fr));gap:64px;align-items:center;padding-top:56px;padding-bottom:96px}
.hero-text{display:flex;flex-direction:column;gap:28px}
h1{font-size:clamp(48px,6vw,84px)}
/* A laptop's low window: the pictures clear its foot. */
@media (min-width:1100px) and (max-height:800px){.hero{padding-top:24px}}
.closing .wrap{padding-top:120px;padding-bottom:120px}.closing .actions{justify-content:center}.closing h2{font-size:clamp(40px,5vw,64px)}
.faq{display:flex;flex-direction:column;gap:48px;padding-top:96px;padding-bottom:96px}
.lead{max-width:520px}
.show{position:relative;min-height:560px}
.screen{position:absolute;overflow:hidden;background:var(--ink)}
.screen-wide{inset:0 70px 40px 0;border-radius:20px;box-shadow:0 30px 80px rgba(46,31,36,.28)}
.screen-phone{right:0;bottom:0;width:210px;height:420px;border-radius:32px;border:6px solid var(--frame);box-shadow:0 24px 60px rgba(46,31,36,.35)}
.scene{position:absolute;inset:-4%;animation:kenburns 18s ease-in-out infinite alternate}
.pic{background-color:var(--ink);background-position:center;background-size:cover}
.scene-aurora{opacity:.55}
@keyframes kenburns{0%{transform:scale(1)}100%{transform:scale(1.1) translate(-1.5%,-1%)}}
.scrim{position:absolute;inset:0;background:linear-gradient(180deg,rgba(46,31,36,.2),rgba(46,31,36,.05) 30%,rgba(46,31,36,.85))}
.moment{position:absolute;inset:0;display:flex;flex-direction:column;justify-content:flex-end;align-items:center;text-align:center;color:var(--cream)}
/* The phone overlaps the wide screen's lower right, so its words keep to the left. */
.screen-wide .moment{padding:0 170px 44px 32px;align-items:flex-start;text-align:left}.screen-phone .moment{padding:0 16px 32px}
.moment-eyebrow{font-size:10px;letter-spacing:.34em;text-transform:uppercase;color:var(--blush);margin-bottom:12px}
.moment-title{font:italic 500 34px var(--serif);margin-bottom:22px}
.screen-phone .moment-title{font-size:20px;margin-bottom:12px}
.units{display:flex;gap:22px}
.unit{display:flex;flex-direction:column;align-items:center;gap:6px}
.unit b{font:400 54px/1 var(--serif);font-variant-numeric:lining-nums tabular-nums}
.unit span{font-size:9px;letter-spacing:.26em;text-transform:uppercase;color:var(--blush)}
.phone-count{font:400 36px/1 var(--serif)}
.phone-route{font-size:10px;letter-spacing:.24em;margin-top:12px}
.tour{display:flex;flex-direction:column;gap:40px;padding-bottom:112px}
.tour-video{margin:0}
.tour-video video{display:block;width:100%;height:auto;aspect-ratio:16/9;border-radius:18px;background:var(--ink);box-shadow:0 30px 80px rgba(46,31,36,.22)}
.tour-text{margin-top:18px;font-size:15px;line-height:1.65;color:var(--muted);max-width:760px}
.tour-text summary{cursor:pointer;color:var(--rose);font-weight:500;padding:10px 0;min-height:44px}
.tour-text summary:focus-visible{outline:2px solid var(--rose);outline-offset:3px;border-radius:6px}
.tour-text p{margin:6px 0 0}
.how{display:flex;flex-direction:column;gap:56px;padding-top:96px;padding-bottom:96px}
.how-head{display:flex;flex-direction:column;gap:14px;max-width:640px}
.steps{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:40px}
.step{display:flex;flex-direction:column;gap:14px}
.step-number{font:400 56px/1 var(--serif);color:var(--earth)}
.step p,.host p{margin:0;font-size:16px;line-height:1.65;color:var(--muted)}
.host{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(460px,100%),1fr));gap:64px;align-items:center;padding-top:96px;padding-bottom:96px}
.host-text{display:flex;flex-direction:column;gap:20px}
.host-text>p{font-size:17px}
.host ul{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:12px;font-size:16px}
.host li{display:flex;gap:12px;align-items:baseline}
.host li::before{content:'—';color:var(--rose)}
.dots{display:flex;gap:8px;margin-bottom:18px}.dots i{width:10px;height:10px;border-radius:50%;background:var(--soft)}
.moments{display:flex;flex-direction:column;gap:48px;padding-bottom:112px}
.moments-head{display:flex;flex-wrap:wrap;gap:24px 64px;align-items:flex-end;justify-content:space-between}
.moments-head>div{display:flex;flex-direction:column;gap:14px;max-width:640px}
.moments-head h2{text-wrap:balance}
.moments-head>p{margin:0;font-size:16px;line-height:1.65;color:var(--muted);max-width:380px}
.cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(320px,100%),1fr));gap:24px;margin:0;padding:0;list-style:none}
.card{position:relative;aspect-ratio:4/5;border-radius:18px;overflow:hidden;background:var(--ink);box-shadow:0 18px 44px rgba(46,31,36,.16)}
.card-pic{position:absolute;inset:0;transition:transform 1.2s ease}
.card:hover .card-pic{transform:scale(1.05)}
.card-scrim{position:absolute;inset:0;background:linear-gradient(180deg,rgba(46,31,36,0) 40%,rgba(46,31,36,.82))}
.card-text{position:absolute;left:0;right:0;bottom:0;padding:24px 26px;display:flex;align-items:flex-end;justify-content:space-between;gap:16px;color:var(--cream)}
.card-text>span{display:flex;flex-direction:column;gap:6px}
.card-kind,.card-unit{font-size:10px;letter-spacing:.3em;text-transform:uppercase;color:var(--blush)}
.card-title{font:italic 500 26px/1.1 var(--serif)}
.card-text>span.card-count{align-items:flex-end;gap:4px;flex-shrink:0}
.card-count b{font:400 44px/1 var(--serif);font-variant-numeric:lining-nums tabular-nums}
.card-unit{font-size:9px;letter-spacing:.26em}
/* See more is a details element: no script, and the browser says whether it is open. */
.more summary{display:flex;list-style:none;margin:0 auto;cursor:pointer;width:max-content}
.more summary::-webkit-details-marker{display:none}
.more summary:focus-visible{outline:2px solid var(--rose);outline-offset:3px}
.more .less,.more[open] .see{display:none}.more[open] .less{display:inline}
.more .cards{margin-top:48px}
/* What a deck can do (M40): screenshots of Daymark itself, each beside its words. */
.features{display:flex;flex-direction:column;gap:104px;padding-top:104px;padding-bottom:104px}
.feature{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(440px,100%),1fr));gap:40px 64px;align-items:center}
/* Alternate sides only side by side; stacked, every picture comes before its words. */
@media (min-width:1000px){.feature-flip .shot{order:2}}
.shot{margin:0}
.shot img{display:block;width:100%;height:auto;border-radius:16px;background:var(--ink);box-shadow:0 24px 60px rgba(46,31,36,.22)}
.shot-phones{display:flex;gap:24px;justify-content:center}
.shot-phones img{width:min(250px,46%);border-radius:30px;border:6px solid var(--frame)}
.feature-text{display:flex;flex-direction:column;gap:18px}
.feature-text>p{margin:0;font-size:17px;line-height:1.7;color:var(--muted)}
.ticks{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:12px;font-size:16px;line-height:1.55;color:var(--muted)}
.ticks li{position:relative;padding-left:28px}
.ticks li::before{content:'—';position:absolute;left:0;color:var(--rose)}
.ticks b{font-weight:500;color:var(--ink)}
.also{display:flex;flex-direction:column;gap:40px}
.also-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(260px,100%),1fr));gap:20px;margin:0;padding:0;list-style:none}
.also-grid li{display:flex;flex-direction:column;gap:8px;padding:24px 26px;border-radius:18px;background:var(--surface);border:1px solid var(--line)}
.also-grid h3{font-size:24px}
.also-grid p{margin:0;font-size:15px;line-height:1.6;color:var(--muted)}
/* On a phone there is room for one picture: the wide one, full width. */
@media (max-width:560px){.show{min-height:440px}.screen-wide{inset:0}.screen-wide .moment{padding:0 24px 32px}.screen-phone{display:none}.unit b{font-size:40px}.units{gap:16px}}
@media (prefers-reduced-motion:reduce){.scene{animation:none}.card-pic{transition:none}.card:hover .card-pic{transform:none}}`;

export type LandingOptions = {
  /** Whether a visitor may make an account: `setup` is the very first one. */
  signUp: 'setup' | 'open' | 'approval' | 'closed';
  now: number;
  assets: PageAssets;
  /** The public origin, for the canonical address and the social card. */
  baseUrl: URL;
  /** Whether search engines may index the page (the instance setting). */
  indexed: boolean;
  /** What this instance offers; nothing switched off is promised. */
  features: SiteFeatures;
};

const PICTURES = '/assets/landing';
const ZONE = 'Europe/Copenhagen';

/** The countdown in the picture: to the coming Christmas Eve in Aalborg, so it is always running. */
function christmasUnits(now: number): [string, string][] {
  const eve = (year: number) => zonedToInstant(`${String(year)}-12-24T18:00`, ZONE);
  const year = new Date(now).getUTCFullYear();
  const target = eve(year) > now ? eve(year) : eve(year + 1);
  const left = countdown(target, now);
  const two = (n: number) => String(n).padStart(2, '0');
  return [
    [String(left.days), 'Days'],
    [two(left.hours), 'Hours'],
    [two(left.minutes), 'Min'],
    [two(left.seconds), 'Sec'],
  ];
}

type Moment = { picture: string; kind: string; title: string; days: number };

/** Examples of what people count down to, each on a picture from the image library. */
const MOMENTS: Moment[] = [
  { picture: 'plane-window', kind: 'Travel', title: 'A first trip together', days: 42 },
  { picture: 'birthday-cake', kind: 'Birthday', title: 'Ida turns thirty', days: 18 },
  { picture: 'wedding-rings', kind: 'Wedding', title: 'The two of us, at last', days: 112 },
  { picture: 'japan-fuji', kind: 'Holiday', title: 'Cherry blossom season', days: 96 },
  { picture: 'graduation-caps', kind: 'Milestone', title: 'Graduation day', days: 64 },
  { picture: 'camping-stars', kind: 'Summer', title: 'A week under the stars', days: 201 },
];
const MORE_MOMENTS: Moment[] = [
  { picture: 'lepak-baozi', kind: 'Family', title: 'Dim sum with grandma', days: 12 },
  { picture: 'raya-ketupat', kind: 'Hari Raya', title: 'Balik kampung for Raya', days: 57 },
  { picture: 'deepavali-rangoli', kind: 'Deepavali', title: 'Lamps at home', days: 143 },
  { picture: 'cny-lanterns', kind: 'Lunar New Year', title: 'New Year in Penang', days: 74 },
  { picture: 'denmark-harbour', kind: 'City break', title: 'A weekend in Copenhagen', days: 27 },
  { picture: 'lepak-sleepy-cat', kind: 'New pet', title: 'Bringing Mochi home', days: 9 },
  { picture: 'hot-air-balloons', kind: 'Anniversary', title: 'Up, up and away', days: 33 },
  { picture: 'thailand-temple', kind: 'Journey', title: 'Temples at sunrise', days: 160 },
  { picture: 'kopitiam-pagi', kind: 'Weekend', title: 'Kopi with old friends', days: 5 },
];

const pic = (name: string) => `background-image:url(${PICTURES}/${name}.webp)`;

function cards(moments: Moment[]): string {
  const items = moments
    .map(
      (m) =>
        `<li class="card"><div class="card-pic pic" style="${pic(m.picture)}" role="img" aria-label="${esc(m.title)}"></div><div class="card-scrim"></div><div class="card-text"><span><span class="card-kind">${esc(m.kind)}</span><span class="card-title">${esc(m.title)}</span></span><span class="card-count"><b>${String(m.days)}</b><span class="card-unit">${m.days === 1 ? 'day' : 'days'}</span></span></div></li>`,
    )
    .join('');
  return `<ul class="cards">${items}</ul>`;
}

const SCREENS = `${PICTURES}/screens`;
/** The 30-second tour, drawn and scored in code with the video skill (docs/brief.md). */
const TOUR = {
  video: `${PICTURES}/video/intro.mp4`,
  poster: `${PICTURES}/video/intro-poster.webp`,
  description:
    'A countdown over a sunset, moments landing as cards, a deck on a desktop and a phone, the editor and a QR code. Music, no speech.',
};

const PROVIDER_NAMES: Record<string, string> = {
  google: 'Google',
  facebook: 'Facebook',
  github: 'GitHub',
};

/** A screenshot of Daymark itself, sized so the page doesn't shift, loaded only near view. */
const shot = (name: string, width: number, height: number, alt: string) =>
  `<img src="${SCREENS}/${name}.webp" width="${String(width)}" height="${String(height)}" alt="${esc(alt)}" loading="lazy" decoding="async">`;

const ticks = (items: (string | false)[]) =>
  `<ul class="ticks">${items
    .filter((i): i is string => !!i)
    .map((i) => `<li>${i}</li>`)
    .join('')}</ul>`;

const and = (words: string[]) =>
  words.length < 2 ? (words[0] ?? '') : `${words.slice(0, -1).join(', ')} or ${words.at(-1) ?? ''}`;

const capital = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

/** The line over the gallery of moments, from the image sources an admin left on. */
function momentsLine(images: SiteFeatures['images']): string {
  const ways = [
    images.uploads && 'upload your own photographs',
    images.urls && `link to ${images.uploads ? 'one' : 'a photograph'} online`,
    images.library && 'pick from the image library',
  ].filter((w): w is string => !!w);
  const kinds = 'travel, holidays, milestones, places and more.';
  return capital(ways.length ? `${and(ways)}: ${kinds}` : kinds);
}

/** The screenshots and what each shows; lines for what this instance has switched off are left out. */
function features(f: SiteFeatures): string {
  const remindBy = [f.reminders && 'a notification', f.mail && 'an email'].filter(
    (w): w is string => !!w,
  );
  const guests = f.guestBooks
    ? `<b>A guest book</b> on each moment, for greetings and reactions${f.guestPhotos ? ', and photographs from the guests themselves' : ''}`
    : false;
  const pictures = [
    f.images.uploads && 'upload photographs',
    f.images.library && 'pick from the image library',
    f.images.urls && 'link to a photograph online',
  ].filter((w): w is string => !!w);
  const providers = f.providers.map((p) => PROVIDER_NAMES[p] ?? p);
  const also = [
    [
      'Sign in safely',
      `Passkeys and a second step from an authenticator app${providers.length ? `, or sign in with ${and(providers)}` : ''}. Admins choose who must use a second step.`,
    ],
    [
      'An API of its own',
      `A versioned API with access tokens, and webhooks when a moment arrives${f.mcp ? '. AI assistants can read and edit decks through its MCP endpoint' : ''}.`,
    ],
    [
      'Bring it all in',
      'Start from a template or a guided first deck, or import events from a calendar file, birthdays from a list or your contacts, and whole decks from another Daymark.',
    ],
    [
      'Run it for others',
      'Invite people, keep registration open, by approval or by invitation, set quotas, and act on reports. Owners see how often their decks are opened.',
    ],
  ];
  return `<section class="wrap features" aria-labelledby="features-title">
<div class="how-head"><p class="eyebrow">What a deck can do</p><h2 id="features-title">More than a number of days.</h2></div>
<article class="feature">
<figure class="shot">${shot('deck-desktop', 1200, 750, 'A deck on a desktop: “A week of sun in Lisbon” over a drawn sunset, 72 days to go, with the flight from Aalborg to Lisbon')}</figure>
<div class="feature-text"><h3>Full screen, wherever it opens</h3>
<p>Each moment fills the screen with its photographs, its words and a countdown to the minute, in its own time zone.</p>
${ticks([
  'On a phone it swipes like an app, can go on the home screen, and keeps counting offline once opened',
  `Birthdays and anniversaries come back every year, with the new age filled in`,
  `Five countdown layouts, six themes and fonts to choose from${f.video ? ', and a looping video or Live Photo behind a moment' : ''}`,
])}</div>
</article>
<article class="feature feature-flip">
<figure class="shot shot-phones">${shot('day-phone', 780, 1688, 'A wedding on its day, on a phone: the programme with the ceremony marked now and dinner next')}${shot('reveal-phone', 780, 1688, 'A covered moment on a phone: door 17, revealed on 17 December, with the days until then')}</figure>
<div class="feature-text"><h3>Surprises, and the day itself</h3>
<p>Some things are better kept until their day, and some days need a plan.</p>
${ticks([
  '<b>Keep it a surprise:</b> cover a moment until a time you choose, one door a day for an advent calendar',
  '<b>The day itself:</b> a programme in the countdown’s place, with what is happening now and what is next',
  '<b>After the day:</b> a note and an album of photographs, an archive, and a year in review',
])}</div>
</article>
<article class="feature">
<figure class="shot">${shot('share-desktop', 1200, 750, 'Share and access: who can open the deck, its link, a preview card and a QR code')}</figure>
<div class="feature-text"><h3>Shared with the people waiting with you</h3>
<p>A new deck is private. Open it to anyone with the link, ask for a password, or share a single moment with its own preview card.</p>
${ticks([
  'Others can edit or view it with you, each with their own role',
  remindBy.length > 0 && `Visitors can ask to be reminded by ${and(remindBy)}`,
  'Add a moment to a calendar, or subscribe to the whole deck',
  guests,
  'Print a poster, place cards or an advent calendar’s doors, with a QR code to the deck',
])}</div>
</article>
<article class="feature feature-flip">
<figure class="shot">${shot('editor-desktop', 1200, 750, 'The editor: the moments on the left, a moment’s details in the middle and a live preview on a phone')}</figure>
<div class="feature-text"><h3>Made in minutes, made yours</h3>
<p>Write a moment on the left and see it on the right, as visitors will. Everything saves as you type.</p>
${ticks([
  pictures.length > 0 && `${and(pictures).replace(/^./, (c) => c.toUpperCase())}`,
  'Choose the words to show when the moment arrives, and give a flight its route',
  'Put the moments in date order or your own',
])}</div>
</article>
<article class="feature">
<figure class="shot">${shot('tv', 1200, 675, 'A deck on a TV: “Chasing the aurora” over a drawn northern sky, 102 days to go')}</figure>
<div class="feature-text"><h3>On a TV, a wall or your own site</h3>
<p>Kiosk mode shows a deck on a TV or a picture frame with no controls, moving on from moment to moment by itself.</p>
${ticks([
  'Embed one countdown on your own website with a single line',
  'The link and its QR code open straight to the next moment',
])}</div>
</article>
<div class="also"><p class="eyebrow">And besides</p>
<ul class="also-grid">${also.map(([h, p]) => `<li><h3>${esc(h ?? '')}</h3><p>${esc(p ?? '')}</p></li>`).join('')}</ul></div>
</section>`;
}

const TITLE = 'Daymark · Self-hosted countdowns with photographs';
const DESCRIPTION =
  'Gather the trips, birthdays and reunions you are waiting for into full-screen photo countdowns to share by link or QR code. Free and self-hosted.';

/** What every instance offers, for search engines; nothing an admin can switch off. */
const FEATURE_LIST = [
  'Full-screen photo countdowns in their own time zone',
  'Birthdays and anniversaries that repeat every year',
  'Moments kept hidden until a chosen day, for advent calendars',
  'A programme for the day itself',
  'Sharing by link, password or QR code',
  'Kiosk mode for a TV or a wall',
  'Printable posters, place cards and advent sheets',
  'Import from a calendar file, a birthday list or contacts',
  'Passkeys and two-step sign-in',
  'An API, webhooks and deck export',
];

/** Structured data for search engines: what Daymark is, the site, and the questions below. */
function structuredData(url: string, image: string): string {
  return jsonLd([
    {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: 'Daymark',
      description: DESCRIPTION,
      url,
      image,
      applicationCategory: 'LifestyleApplication',
      operatingSystem: 'Docker, Cloudflare Workers',
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      featureList: FEATURE_LIST,
      sameAs: SOURCE,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'VideoObject',
      name: 'Daymark in 30 seconds',
      description: TOUR.description,
      thumbnailUrl: new URL(TOUR.poster, url).href,
      contentUrl: new URL(TOUR.video, url).href,
      uploadDate: '2026-12-06',
      duration: 'PT30S',
    },
    { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Daymark', url },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      mainEntity: FAQ.map((f) => ({
        '@type': 'Question',
        name: f.q,
        acceptedAnswer: { '@type': 'Answer', text: f.a },
      })),
    },
  ]);
}

export function landingPage({
  signUp,
  now,
  assets,
  baseUrl,
  indexed,
  features: offered,
}: LandingOptions): string {
  const url = new URL('/', baseUrl).href;
  const image = new URL(SOCIAL_CARD.path, baseUrl).href;
  const canJoin = signUp !== 'closed';
  const cta = canJoin
    ? `<a class="btn btn-primary" href="/app">Create your first deck</a>`
    : `<a class="btn btn-primary" href="/app">Sign in</a>`;
  const getApp = (look: string) =>
    offered.androidApp
      ? `<a class="btn ${look}" href="${esc(offered.androidApp)}">Get it on Google Play</a>`
      : '';
  const units = christmasUnits(now)
    .map(([n, label]) => `<div class="unit"><b>${esc(n)}</b><span>${esc(label)}</span></div>`)
    .join('');
  const faq = FAQ.map((f) => `<div><dt>${esc(f.q)}</dt><dd>${esc(f.a)}</dd></div>`).join('');
  return `${siteHead({
    path: '/',
    title: TITLE,
    ogTitle: 'Daymark · For the things worth looking forward to',
    description: DESCRIPTION,
    baseUrl,
    indexed,
    assets,
    css: CSS,
    head: `${fontPreloads(assets, ['cormorant-garamond-latin-400-normal'])}\n${structuredData(url, image)}`,
  })}
<body>
${siteHeader(canJoin, { how: '#how', selfHost: '#self-host' })}
<main>
<section class="wrap hero">
<div class="hero-text">
<h1><span class="eyebrow">Self-hosted photo countdowns</span> For the things worth <em>looking forward to</em>.</h1>
<p class="lead">Gather the trips, birthdays and reunions you are waiting for into a deck. Each one gets its own full-screen photograph, its own words and a live countdown, ready to share with a link or a QR code.</p>
<div class="actions">${cta}${getApp('btn-quiet')}<a class="btn btn-quiet" href="#how">How it works</a></div>
</div>
<div class="show" aria-hidden="true">
<div class="screen screen-wide"><div class="scene pic" style="${pic('christmas-cabin')}"></div><div class="scrim"></div>
<div class="moment"><span class="moment-eyebrow">Aalborg · Christmas Eve</span><span class="moment-title">Home for the holidays</span><div class="units">${units}</div></div></div>
<div class="screen screen-phone"><div class="scene pic" style="${pic('ocean-sunset')}"></div><div class="scrim"></div>
<div class="moment"><span class="moment-title">A week of sun</span><span class="phone-count">72 · 10 · 47</span><span class="phone-route">AAL — LIS</span></div></div>
</div>
</section>
<section id="tour" class="wrap tour" aria-labelledby="tour-title">
<div class="how-head"><p class="eyebrow">See it in 30 seconds</p><h2 id="tour-title">From the first moment to sharing it.</h2></div>
<figure class="tour-video">
<video controls preload="none" playsinline width="1280" height="720" poster="${TOUR.poster}" aria-describedby="tour-text"><source src="${TOUR.video}" type="video/mp4"></video>
<figcaption><details class="tour-text"><summary>What the video shows</summary><p id="tour-text">${esc(TOUR.description)}</p></details></figcaption>
</figure>
</section>
<section class="wrap moments" aria-labelledby="moments-title">
<div class="moments-head"><div><p class="eyebrow">For every kind of moment</p><h2 id="moments-title">Whatever you are waiting for, give it a picture.</h2></div>
<p>${momentsLine(offered.images)}</p></div>
${cards(MOMENTS)}
<details class="more"><summary class="btn btn-quiet"><span class="see">See more moments</span><span class="less">Show fewer</span></summary>
${cards(MORE_MOMENTS)}
</details>
</section>
<section id="how" class="band"><div class="wrap how">
<div class="how-head"><p class="eyebrow">How it works</p><h2>Three steps, then the waiting gets better.</h2></div>
<div class="steps">
<div class="step"><span class="step-number" aria-hidden="true">01</span><h3>Start a deck</h3><p>A deck is a collection: a winter of reunions, a wedding weekend, a year of birthdays. Name it and pick how it should look.</p></div>
<div class="step"><span class="step-number" aria-hidden="true">02</span><h3>Add the moments</h3><p>Set a date, time and timezone, write a headline, choose photographs and the words to show when the day arrives. Flights can carry a route.</p></div>
<div class="step"><span class="step-number" aria-hidden="true">03</span><h3>Share it</h3><p>Send a short link or a QR code, with an optional password. It opens straight to the next moment on any screen.</p></div>
</div>
</div></section>
${features(offered)}
<section id="self-host" class="wrap host">
<div class="host-text">
<p class="eyebrow">Self-hosted from day one</p>
<h2>Your photographs stay on your server.</h2>
<p>Daymark runs as one container next to S3-compatible storage. No outside service is required. <a href="/self-hosting">How to run your own</a>.</p>
<ul>
<li>Single-owner or multi-user, with registration open, by approval or closed</li>
<li>Uploads, a curated image library or external URLs: you choose which</li>
<li>Export any deck, with its settings, and import it elsewhere</li>
<li>Runs offline in Docker, or on Cloudflare Workers if you prefer</li>
<li><span>Next moment, days left and a calendar in <a href="https://github.com/sayang-studio/daymark-home-assistant">Home Assistant</a></span></li>
</ul>
</div>
<div class="terminal"><div class="dots" aria-hidden="true"><i></i><i></i><i></i></div>
<pre><code><span class="c"># fetch Daymark and start it</span>
git clone ${SOURCE}.git
cd Daymark/docker
docker compose up -d

<span class="c"># then open</span>
<span class="u">http://localhost:3000</span></code></pre></div>
</section>
<section class="band"><div class="wrap faq" id="faq">
<div class="how-head"><p class="eyebrow">Questions</p><h2>Asked often, answered plainly.</h2></div>
<dl class="qa">${faq}</dl>
</div></section>
<section class="closing"><div class="scene scene-aurora pic" style="${pic('aurora-lake')}" aria-hidden="true"></div><div class="wrap">
<h2>Less a countdown app, more a collection of things to look forward to.</h2>
<div class="actions"><a class="btn btn-light" href="/app">${canJoin ? 'Create your first deck' : 'Sign in'}</a>${getApp('btn-light')}</div>
</div></section>
</main>
${siteFooter()}
</body>
</html>`;
}
