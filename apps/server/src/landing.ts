// The landing page at `/`, from the design canvas (docs/design.md, Management → Landing page).
// Server-rendered and script-free; admins can switch it off, and `/` then opens the app.

import { countdown, zonedToInstant } from '@daymark/core';
import { esc } from '@daymark/presentation';

import { FAQ } from './content';
import type { PageAssets } from './pages';
import { SOCIAL_CARD } from './seo';
import { SOURCE, fontPreloads, jsonLd, siteFooter, siteHead, siteHeader } from './site';

// The landing page's own look; the shared tokens and parts are in site.ts.
const CSS = `
.hero{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(480px,100%),1fr));gap:64px;align-items:center;padding-top:56px;padding-bottom:96px}
.hero-text{display:flex;flex-direction:column;gap:28px}
h1{font-size:clamp(48px,6vw,84px)}
.closing .wrap{padding-top:120px;padding-bottom:120px}.closing h2{font-size:clamp(40px,5vw,64px)}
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
/* On a phone there is room for one picture: the wide one, full width. */
@media (max-width:560px){.show{min-height:440px}.screen-wide{inset:0}.screen-wide .moment{padding:0 24px 32px}.screen-phone{display:none}.unit b{font-size:40px}.units{gap:16px}}
@media (prefers-reduced-motion:reduce){.scene{animation:none}.card-pic{transition:none}.card:hover .card-pic{transform:none}}`;

export type LandingOptions = {
  /** Whether a visitor may make an account: `setup` is the very first one. */
  signUp: 'setup' | 'open' | 'closed';
  now: number;
  assets: PageAssets;
  /** The public origin, for the canonical address and the social card. */
  baseUrl: URL;
  /** Whether search engines may index the page (the instance setting). */
  indexed: boolean;
  /** Whether the header links the gallery of discoverable decks (M30). */
  explore?: boolean;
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
      sameAs: SOURCE,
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
  explore = false,
}: LandingOptions): string {
  const url = new URL('/', baseUrl).href;
  const image = new URL(SOCIAL_CARD.path, baseUrl).href;
  const canJoin = signUp !== 'closed';
  const cta = canJoin
    ? `<a class="btn btn-primary" href="/app">Create your first deck</a>`
    : `<a class="btn btn-primary" href="/app">Sign in</a>`;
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
    head: `${fontPreloads(assets)}\n${structuredData(url, image)}`,
  })}
<body>
${siteHeader(canJoin, { how: '#how', selfHost: '#self-host', explore })}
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
<p>Daymark runs as one container next to S3-compatible storage. No outside service is required. <a href="/self-hosting">How to run your own</a>.</p>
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
<section class="band"><div class="wrap faq" id="faq">
<div class="how-head"><p class="eyebrow">Questions</p><h2>Asked often, answered plainly.</h2></div>
<dl class="qa">${faq}</dl>
</div></section>
<section class="closing"><div class="scene scene-aurora pic" style="${pic('aurora-lake')}" aria-hidden="true"></div><div class="wrap">
<h2>Less a countdown app, more a collection of things to look forward to.</h2>
<a class="btn btn-light" href="/app">${canJoin ? 'Create your first deck' : 'Sign in'}</a>
</div></section>
</main>
${siteFooter()}
</body>
</html>`;
}
