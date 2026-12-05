// The landing page at `/`, from the design canvas (docs/design.md, Management → Landing page).
// Server-rendered and script-free; admins can switch it off, and `/` then opens the app.

import { countdown, zonedToInstant } from '@daymark/core';
import { esc } from '@daymark/presentation';

import type { PageAssets } from './pages';
import { ICON_LINKS, SOCIAL_CARD } from './seo';

const SOURCE = 'https://github.com/KristofferK/Daymark';

// The management look, as on the canvas; the admin app defines the same tokens in its own CSS.
const CSS = `
:root{--paper:#f7f1ec;--surface:#fffcf9;--line:#e6d9d2;--line-strong:#d9cbc3;--wash:#efe6e0;--ink:#2e1f24;--muted:#4f3f45;--soft:#6b5960;--rose:#9e4f68;--rose-deep:#7d3a50;--brass:#c48a35;--earth:#8a5a3a;--cream:#fbf3ef;--blush:#f6d9d8;--gold-soft:#f0c896;--code:#f6e9e4;--code-muted:#b9a3a9;--white:#fff;--frame:#1c1216;--serif:'Cormorant Garamond',Georgia,serif;--sans:'Jost',system-ui,sans-serif}
*{box-sizing:border-box}
body{margin:0;background:var(--paper);color:var(--ink);font-family:var(--sans);-webkit-font-smoothing:antialiased;font-variant-numeric:lining-nums}
a{color:var(--rose)}a:hover{color:var(--rose-deep)}
a:focus-visible{outline:2px solid var(--rose);outline-offset:3px;border-radius:6px}
.wrap{max-width:1240px;margin:0 auto;padding-left:32px;padding-right:32px}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:10px;min-height:48px;padding:0 24px;border-radius:999px;font:500 15px var(--sans);text-decoration:none;white-space:nowrap}
.btn-primary{background:var(--rose);color:var(--white)}.btn-primary:hover{background:var(--rose-deep);color:var(--white)}
.btn-quiet{background:transparent;color:var(--ink);border:1px solid var(--line-strong)}.btn-quiet:hover{background:var(--wash);color:var(--ink)}
.btn-light{background:var(--cream);color:var(--ink)}.btn-light:hover{background:var(--white);color:var(--ink)}
.top{display:flex;flex-wrap:wrap;gap:20px;align-items:center;justify-content:space-between;padding-top:28px;padding-bottom:28px}
.mark{display:flex;align-items:center;gap:10px;text-decoration:none;color:var(--ink)}
.mark span{font:italic 500 28px var(--serif)}
.top nav{display:flex;flex-wrap:wrap;gap:8px 28px;align-items:center}
.navlink{color:var(--muted);text-decoration:none;font-size:15px;min-height:44px;display:inline-flex;align-items:center}.navlink:hover{color:var(--ink)}
.eyebrow{margin:0;font-size:12px;letter-spacing:.32em;text-transform:uppercase;color:var(--earth)}
.hero{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(480px,100%),1fr));gap:64px;align-items:center;padding-top:56px;padding-bottom:96px}
.hero-text{display:flex;flex-direction:column;gap:28px}
/* The eyebrow is part of the h1, so the heading says what Daymark is; it keeps the eyebrow's look. */
h1 .eyebrow{display:block;margin-bottom:28px;font:400 12px/normal var(--sans)}
h1{margin:0;font:500 clamp(48px,6vw,84px)/1 var(--serif);letter-spacing:-.01em;text-wrap:balance}
h1 em{color:var(--rose)}
.lead{margin:0;font-size:19px;line-height:1.6;color:var(--muted);max-width:520px;text-wrap:pretty}
.actions{display:flex;flex-wrap:wrap;gap:12px}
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
.band{background:var(--surface);border-top:1px solid var(--line);border-bottom:1px solid var(--line)}
.how{display:flex;flex-direction:column;gap:56px;padding-top:96px;padding-bottom:96px}
.how-head{display:flex;flex-direction:column;gap:14px;max-width:640px}
h2{margin:0;font:500 52px/1.05 var(--serif)}
.steps{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:40px}
.step{display:flex;flex-direction:column;gap:14px}
.step-number{font:400 56px/1 var(--serif);color:var(--brass)}
h3{margin:0;font-size:21px;font-weight:500}
.step p,.host p{margin:0;font-size:16px;line-height:1.65;color:var(--muted)}
.host{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(460px,100%),1fr));gap:64px;align-items:center;padding-top:96px;padding-bottom:96px}
.host-text{display:flex;flex-direction:column;gap:20px}
.host-text>p{font-size:17px}
.host ul{margin:0;padding:0;list-style:none;display:flex;flex-direction:column;gap:12px;font-size:16px}
.host li{display:flex;gap:12px;align-items:baseline}
.host li::before{content:'—';color:var(--rose)}
.terminal{background:var(--ink);color:var(--code);border-radius:18px;padding:28px 32px;font-size:14px;line-height:1.9;overflow-x:auto}
.dots{display:flex;gap:8px;margin-bottom:18px}.dots i{width:10px;height:10px;border-radius:50%;background:var(--soft)}
.terminal pre{margin:0;white-space:pre}
.terminal code{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.terminal .c{color:var(--code-muted)}.terminal .u{color:var(--gold-soft)}
.closing{position:relative;overflow:hidden;background:var(--ink);color:var(--cream)}
.closing .wrap{position:relative;padding-top:120px;padding-bottom:120px;display:flex;flex-direction:column;align-items:center;text-align:center;gap:28px}
.closing h2{font:italic 500 clamp(40px,5vw,64px)/1.05 var(--serif);text-wrap:balance}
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
footer{display:flex;flex-wrap:wrap;gap:20px;justify-content:space-between;align-items:center;padding-top:36px;padding-bottom:36px;font-size:14px;color:var(--soft)}
footer nav{display:flex;gap:24px;flex-wrap:wrap}
/* On a phone there is room for one picture: the wide one, full width. */
@media (max-width:560px){.wrap{padding-left:20px;padding-right:20px}.show{min-height:440px}.screen-wide{inset:0}.screen-wide .moment{padding:0 24px 32px}.screen-phone{display:none}.unit b{font-size:40px}.units{gap:16px}h2{font-size:40px}}
@media (prefers-reduced-motion:reduce){.scene{animation:none}.card-pic{transition:none}.card:hover .card-pic{transform:none}}`;

const MARK = `<svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true"><circle cx="14" cy="14" r="13" fill="none" stroke="currentColor" stroke-width="1.2"/><path d="M14 5v18M5 14h18" style="stroke:var(--brass)" stroke-width="1.2"/><circle cx="14" cy="14" r="3" style="fill:var(--rose)"/></svg>`;

export type LandingOptions = {
  /** Whether a visitor may make an account: `setup` is the very first one. */
  signUp: 'setup' | 'open' | 'closed';
  now: number;
  assets: PageAssets;
  /** The public origin, for the canonical address and the social card. */
  baseUrl: URL;
  /** Whether search engines may index the page (the instance setting). */
  indexed: boolean;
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

const TITLE = 'Daymark · Self-hosted countdowns with photographs';
const DESCRIPTION =
  'Gather the trips, birthdays and reunions you are waiting for into full-screen photo countdowns to share by link or QR code. Free and self-hosted.';

/** Structured data for search engines: what Daymark is, and the site itself. */
function structuredData(url: string, image: string): string {
  const data = [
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
      sameAs: SOURCE,
    },
    { '@context': 'https://schema.org', '@type': 'WebSite', name: 'Daymark', url },
  ];
  // `<` can't close the script element this sits in.
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

export function landingPage({ signUp, now, assets, baseUrl, indexed }: LandingOptions): string {
  const url = new URL('/', baseUrl).href;
  const image = new URL(SOCIAL_CARD.path, baseUrl).href;
  // The hero's faces, so the headline doesn't wait for the stylesheet to find them.
  const fonts = assets.fontsCss.replace(/[^/]*$/, '');
  const preload = [
    'cormorant-garamond-latin-500-normal',
    'cormorant-garamond-latin-500-italic',
    'jost-latin-400-normal',
  ]
    .map(
      (f) =>
        `<link rel="preload" href="${esc(fonts + f)}.woff2" as="font" type="font/woff2" crossorigin>`,
    )
    .join('\n');
  const canJoin = signUp !== 'closed';
  const cta = canJoin
    ? `<a class="btn btn-primary" href="/app">Create your first deck</a>`
    : `<a class="btn btn-primary" href="/app">Sign in</a>`;
  const units = christmasUnits(now)
    .map(([n, label]) => `<div class="unit"><b>${esc(n)}</b><span>${esc(label)}</span></div>`)
    .join('');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="theme-color" content="#f7f1ec">
<meta name="robots" content="${indexed ? 'index, follow, max-image-preview:large' : 'noindex, nofollow'}">
<title>${TITLE}</title>
<meta name="description" content="${DESCRIPTION}">
<link rel="canonical" href="${esc(url)}">
<meta property="og:site_name" content="Daymark">
<meta property="og:title" content="Daymark · For the things worth looking forward to">
<meta property="og:description" content="${DESCRIPTION}">
<meta property="og:type" content="website">
<meta property="og:url" content="${esc(url)}">
<meta property="og:image" content="${esc(image)}">
<meta property="og:image:width" content="${String(SOCIAL_CARD.width)}">
<meta property="og:image:height" content="${String(SOCIAL_CARD.height)}">
<meta property="og:image:alt" content="Daymark: a countdown over a photograph of the northern lights">
<meta name="twitter:card" content="summary_large_image">
${ICON_LINKS}
${preload}
<link rel="stylesheet" href="${esc(assets.fontsCss)}">
<script type="application/ld+json">${structuredData(url, image)}</script>
<style>${CSS}</style>
</head>
<body>
<header class="wrap top">
<a class="mark" href="/">${MARK}<span>Daymark</span></a>
<nav aria-label="Main">
<a class="navlink" href="#how">How it works</a>
<a class="navlink" href="#self-host">Self-hosting</a>
<a class="navlink" href="${SOURCE}">Source code</a>
${canJoin ? `<a class="navlink" href="/app">Sign in</a><a class="btn btn-primary" href="/app">Create a deck</a>` : `<a class="btn btn-primary" href="/app">Sign in</a>`}
</nav>
</header>
<main>
<section class="wrap hero">
<div class="hero-text">
<h1><span class="eyebrow">Self-hosted photo countdowns</span> For the things worth <em>looking forward to</em>.</h1>
<p class="lead">Gather the trips, birthdays and reunions you are waiting for into a deck. Each one gets its own full-screen photograph, its own words and a live countdown, ready to share with a link or a QR code.</p>
<div class="actions">${cta}<a class="btn btn-quiet" href="#how">How it works</a></div>
</div>
<div class="show" aria-hidden="true">
<div class="screen screen-wide"><div class="scene pic" style="${pic('christmas-cabin')}"></div><div class="scrim"></div>
<div class="moment"><span class="moment-eyebrow">Aalborg · Christmas Eve</span><span class="moment-title">Home for the holidays</span><div class="units">${units}</div></div></div>
<div class="screen screen-phone"><div class="scene pic" style="${pic('ocean-sunset')}"></div><div class="scrim"></div>
<div class="moment"><span class="moment-title">A week of sun</span><span class="phone-count">72 · 10 · 47</span><span class="phone-route">AAL — LIS</span></div></div>
</div>
</section>
<section class="wrap moments" aria-labelledby="moments-title">
<div class="moments-head"><div><p class="eyebrow">For every kind of moment</p><h2 id="moments-title">Whatever you are waiting for, give it a picture.</h2></div>
<p>Upload your own photographs, link to one, or pick from the image library: travel, holidays, milestones, places and more.</p></div>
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
<section id="self-host" class="wrap host">
<div class="host-text">
<p class="eyebrow">Self-hosted from day one</p>
<h2>Your photographs stay on your server.</h2>
<p>Daymark runs as one container next to S3-compatible storage. No outside service is required.</p>
<ul>
<li>Single-owner or multi-user, with registration on or off</li>
<li>Uploads, a curated image library or external URLs: you choose which</li>
<li>Export any deck, with its settings, and import it elsewhere</li>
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
<section class="closing"><div class="scene scene-aurora pic" style="${pic('aurora-lake')}" aria-hidden="true"></div><div class="wrap">
<h2>Less a countdown app, more a collection of things to look forward to.</h2>
<a class="btn btn-light" href="/app">${canJoin ? 'Create your first deck' : 'Sign in'}</a>
</div></section>
</main>
<footer class="wrap">
<span>Daymark · self-hosted countdowns</span>
<nav aria-label="Footer"><a href="${SOURCE}/blob/main/docs/self-hosting.md">Documentation</a><a href="${SOURCE}">Source code</a></nav>
</footer>
</body>
</html>`;
}
