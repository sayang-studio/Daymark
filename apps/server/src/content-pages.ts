// The public site's content pages, from the design canvas (docs/design.md, Management → Content
// pages): a page per use case with a live demo deck, the self-hosting page and `/llms.txt`.
// Server-rendered and script-free like the landing page; the demo deck runs in its own frame.

import { countdown, type PresentedDeck } from '@daymark/core';
import { esc } from '@daymark/presentation';

import { FAQ, USE_CASES, type UseCase } from './content';
import type { Provider } from './config';
import type { PageAssets } from './pages';
import {
  GUIDE,
  SOURCE,
  USE_CASE_LINKS,
  fontPreloads,
  siteFooter,
  siteHead,
  siteHeader,
  type UseCaseSlug,
} from './site';

export type ContentOptions = {
  canJoin: boolean;
  baseUrl: URL;
  indexed: boolean;
  assets: PageAssets;
};

const PICTURES = '/assets/landing';
/** A drawn picture per use case for the links between them; bundled, so always there. */
const TILE: Record<UseCaseSlug, string> = {
  birthday: 'birthday-cake',
  wedding: 'wedding-rings',
  trip: 'plane-window',
  christmas: 'christmas-cabin',
  reunion: 'kopitiam-pagi',
};

const USE_CASE_CSS = `
.hero{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(440px,100%),1fr));gap:56px;align-items:center;padding-top:40px;padding-bottom:88px}
.hero-text{display:flex;flex-direction:column;gap:28px}
.demo{margin:0;display:flex;flex-direction:column;gap:14px}
.demo iframe{display:block;width:100%;aspect-ratio:4/3;border:0;border-radius:20px;background:var(--ink);box-shadow:0 30px 80px rgba(46,31,36,.28)}
.demo figcaption{font-size:14px;line-height:1.5;color:var(--soft)}
.about{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(420px,100%),1fr));gap:56px 64px;padding-top:96px;padding-bottom:96px}
.about-text{display:flex;flex-direction:column;gap:20px;max-width:640px}
.about-text p{margin:0;font-size:17px;line-height:1.7;color:var(--muted)}
.in-demo{align-self:start;display:flex;flex-direction:column;gap:18px;background:var(--paper);border:1px solid var(--line);border-radius:18px;padding:32px}
.in-demo ul{margin:0;padding:0;list-style:none}
.in-demo li{display:flex;justify-content:space-between;align-items:baseline;gap:16px;padding:14px 0;border-bottom:1px solid var(--line)}
.in-demo li:last-child{border-bottom:0}
.in-demo b{font:italic 500 22px/1.2 var(--serif)}
.in-demo li span,.in-demo>p:last-child{font-size:14px;line-height:1.6;color:var(--soft)}
.in-demo li span{white-space:nowrap}
.in-demo>p:last-child{margin:0}
.others{display:flex;flex-direction:column;gap:40px;padding-top:96px;padding-bottom:96px}
.others h2{font-size:44px}
.tiles{margin:0;padding:0;list-style:none;display:grid;grid-template-columns:repeat(auto-fit,minmax(min(150px,100%),1fr));gap:16px}
.tile{position:relative;display:flex;align-items:flex-end;aspect-ratio:3/2;padding:18px 22px;border-radius:18px;overflow:hidden;background:var(--ink) center/cover;color:var(--cream);text-decoration:none;font:italic 500 26px var(--serif)}
.tile::before{content:'';position:absolute;inset:0;background:linear-gradient(180deg,rgba(46,31,36,0) 35%,rgba(46,31,36,.82))}
.tile span{position:relative}
.tile:hover,.tile:focus-visible{color:var(--white)}
@media (max-width:560px){.demo iframe{aspect-ratio:4/5}.others h2{font-size:36px}.tile{padding:14px 16px;font-size:22px}}`;

function inDays(deck: PresentedDeck, now: number): string {
  return deck.events
    .map((event) => {
      const days = countdown(event.instant, now).days;
      const when = days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${String(days)} days`;
      return `<li><b>${esc(event.headline)}</b><span>${when}</span></li>`;
    })
    .join('');
}

/** A use case's page: what it is, a live demo deck in a frame, and the way to make one. */
export function useCasePage(
  useCase: UseCase,
  deck: PresentedDeck,
  now: number,
  options: ContentOptions,
): string {
  const path = `/countdown/${useCase.slug}`;
  const cta = options.canJoin
    ? `<a class="btn btn-primary" href="/app">${esc(useCase.cta)}</a>`
    : `<a class="btn btn-primary" href="/app">Sign in</a>`;
  const others = USE_CASE_LINKS.filter((u) => u.slug !== useCase.slug)
    .map(
      (u) =>
        `<li><a class="tile" href="/countdown/${u.slug}" style="background-image:url(${PICTURES}/${TILE[u.slug]}.webp)"><span>${u.name}</span></a></li>`,
    )
    .join('');
  const paragraphs = useCase.paragraphs.map((p) => `<p>${esc(p)}</p>`).join('');
  return `${siteHead({
    path,
    title: useCase.title,
    description: useCase.description,
    baseUrl: options.baseUrl,
    indexed: options.indexed,
    assets: options.assets,
    css: USE_CASE_CSS,
    head: fontPreloads(options.assets),
  })}
<body>
${siteHeader(options.canJoin, { how: '/#how', selfHost: '/self-hosting' })}
<main>
<section class="wrap hero">
<div class="hero-text">
<h1><span class="eyebrow">${esc(useCase.eyebrow)}</span> ${esc(useCase.heading[0])}<em>${esc(useCase.heading[1])}</em>.</h1>
<p class="lead">${esc(useCase.lead)}</p>
<div class="actions">${cta}<a class="btn btn-quiet" href="${path}/demo">Open the demo full screen</a></div>
</div>
<figure class="demo">
<iframe src="${path}/demo" title="Demo deck: ${esc(deck.name)}" loading="lazy"></iframe>
<figcaption>A live demo deck with fictional moments: scroll or swipe inside it.</figcaption>
</figure>
</section>
<section class="band"><div class="wrap about">
<div class="about-text"><h2>${esc(useCase.h2)}</h2>${paragraphs}</div>
<aside class="in-demo" aria-label="In this demo">
<p class="eyebrow">In this demo</p>
<ul>${inDays(deck, now)}</ul>
<p>Names and dates are made up. Pictures come from this site’s image library, or a soft gradient when it has none.</p>
</aside>
</div></section>
<section class="wrap others" aria-labelledby="others-title">
<h2 id="others-title">Other things to count down to</h2>
<ul class="tiles">${others}</ul>
</section>
<section class="closing"><div class="wrap">
<h2>${esc(useCase.closing)}</h2>
<a class="btn btn-light" href="/app">${options.canJoin ? esc(useCase.cta) : 'Sign in'}</a>
</div></section>
</main>
${siteFooter()}
</body>
</html>`;
}

const SELF_HOST_CSS = `
.intro{display:flex;flex-direction:column;gap:28px;padding-top:40px;padding-bottom:72px}
.intro h1{max-width:880px}
.ways{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(460px,100%),1fr));gap:32px;padding-bottom:96px}
.way{display:flex;flex-direction:column;gap:20px;background:var(--surface);border:1px solid var(--line);border-radius:18px;padding:36px}
.way h2{font-size:40px}
.way p{margin:0;font-size:16px;line-height:1.65;color:var(--muted)}
.way .terminal{border-radius:14px;padding:24px 28px}
.gets{display:flex;flex-direction:column;gap:48px;padding-top:96px;padding-bottom:96px}
.gets h2{max-width:640px}
.gets>p{margin:0;font-size:16px;color:var(--muted)}
@media (max-width:560px){.way{padding:28px 22px}.way .terminal{padding:20px}}`;

/** Facts about running Daymark, each true of the code (docs/self-hosting.md). */
const GETS: readonly [string, string][] = [
  [
    'Your data, in two places',
    'One SQLite file holds the decks and accounts; photographs live in a folder or an S3-compatible bucket. Back up both and you have everything.',
  ],
  [
    'No outside services',
    'Daymark serves its own fonts and pictures, needs no internet connection and has no analytics.',
  ],
  [
    'One owner or many',
    'Run it for yourself, or for family and friends, with registration open, by approval or closed, and quotas per person.',
  ],
  [
    'Out of search engines',
    'A new site asks search engines to stay away until its admin turns indexing on. A shared deck is found only when its owner and the admin both allow it.',
  ],
  [
    'Move decks freely',
    'Export any deck with its photographs to one file and import it on another Daymark.',
  ],
  [
    'Upgrades that keep your data',
    'Pull a newer image and start it again; Daymark updates the database as it starts.',
  ],
];

/** How to run your own Daymark, in short, with the full guide one link away. */
export function selfHostingPage(options: ContentOptions): string {
  const gets = GETS.map(([dt, dd]) => `<div><dt>${esc(dt)}</dt><dd>${esc(dd)}</dd></div>`).join('');
  return `${siteHead({
    path: '/self-hosting',
    title: 'Self-hosted countdown site with Docker · Daymark',
    description:
      'Run your own photo countdown site: Daymark is one Docker container with SQLite, or a Cloudflare Worker. No outside service, no tracking.',
    baseUrl: options.baseUrl,
    indexed: options.indexed,
    assets: options.assets,
    css: SELF_HOST_CSS,
    head: fontPreloads(options.assets),
  })}
<body>
${siteHeader(options.canJoin, { how: '/#how', selfHost: '/self-hosting', current: 'self-hosting' })}
<main>
<section class="wrap intro">
<h1><span class="eyebrow">Self-hosting</span> Run your own <em>countdown site</em>.</h1>
<p class="lead">Daymark is one container with its database in a single SQLite file. Start it with Docker on any machine, or deploy it to Cloudflare Workers. It needs no outside service, so it works without an internet connection.</p>
<div class="actions"><a class="btn btn-primary" href="#docker">Start with Docker</a><a class="btn btn-quiet" href="${GUIDE}">Read the full guide</a></div>
</section>
<section class="wrap ways">
<article id="docker" class="way">
<p class="eyebrow">On your own machine</p>
<h2>Docker Compose</h2>
<p>Runs Daymark beside RustFS, an S3-compatible store for the photographs. Docker is all you install.</p>
<div class="terminal"><pre><code>git clone ${SOURCE}.git
cd Daymark/docker
cp .env.example .env  <span class="c"># set DAYMARK_BASE_URL</span>
docker compose up -d</code></pre></div>
<p>Open <code>http://localhost:3000</code> and create the first account: it becomes the admin. Without Compose, the image alone keeps everything in one volume.</p>
</article>
<article class="way">
<p class="eyebrow">No server of your own</p>
<h2>Cloudflare Workers</h2>
<p>The database lives in a Durable Object and the photographs in R2. Your Cloudflare plan needs Durable Objects, R2 and Images.</p>
<div class="terminal"><pre><code>pnpm install &amp;&amp; pnpm build
cd apps/server
npx wrangler r2 bucket create daymark-media
DAYMARK_BASE_URL=<span class="u">https://…</span> pnpm run deploy:worker</code></pre></div>
<p>Open the address and create the first account. The guide also covers deploying from GitHub.</p>
</article>
</section>
<section class="band"><div class="wrap gets">
<h2>What you get when it runs on your server.</h2>
<dl class="qa">${gets}</dl>
<p>Reverse proxies, configuration, backups and restores: <a href="${GUIDE}">the full self-hosting guide</a>.</p>
</div></section>
</main>
${siteFooter()}
</body>
</html>`;
}

const PRIVACY_CSS = `
.intro{display:flex;flex-direction:column;gap:28px;padding-top:40px;padding-bottom:72px}
.intro h1{max-width:880px}
.policy{display:flex;flex-direction:column;gap:48px;padding-top:96px;padding-bottom:96px}
.policy h2{max-width:640px}
.policy>p,.steps{margin:0;font-size:16px;line-height:1.65;color:var(--muted);max-width:720px}
.steps{display:flex;flex-direction:column;gap:12px;padding-left:22px}`;

/**
 * What a Daymark keeps about the people who use it, each line true of the code. Sign-in
 * providers ask for a privacy policy, and Meta for a way to delete one's data (#delete).
 */
const KEPT: readonly [string, string][] = [
  [
    'Your account',
    'Your name and email address. With a password, only a scrypt hash of it, never the password itself. With a passkey, only its public key; with an authenticator app, its secret, encrypted.',
  ],
  [
    'While you are signed in',
    'A session cookie, and with each session the IP address and browser it began in. A session ends when you sign out, sign out everywhere else from your account, or it expires.',
  ],
  [
    'What you make',
    'Your decks, their moments, words and photographs, and the people you share them with. Uploads are kept in this Daymark’s own storage.',
  ],
  [
    'Invitations you send',
    'If you invite someone to a deck by email: their address, kept with the deck, and when you sent it, to limit how many invitations one person sends in a day.',
  ],
  [
    'Tries and mails, counted',
    'When someone tries a password, or asks for a mail or a reminder: how many times, under a code made from the network, the address or the account, never any of them as it is. It counts for a day at most, and goes when a later one is counted.',
  ],
  [
    'What you leave on others’ decks',
    'Greetings, photographs and reactions in a guest book are shown to that deck’s members with your name, and are kept until you or the deck’s maker remove them.',
  ],
  [
    'Reminders',
    'If you ask for one: the email address it goes to, or your browser’s notification subscription. Turn a reminder off and it is deleted.',
  ],
  [
    'Visits',
    'A count of a shared deck’s views per day, for its makers. Not who visited, nor from where.',
  ],
  [
    'In your browser',
    'A cookie for each password-protected deck you unlocked, and in local storage which surprises you have opened and the reminders you set. They stay on your device.',
  ],
];

/** What each sign-in provider sends; Daymark asks for the basic profile only, and keeps no tokens. */
const FROM_PROVIDER: Record<Provider, { name: string; settings: string }> = {
  google: {
    name: 'Google',
    settings:
      'Your Google Account, under Security, Your connections to third-party apps and services',
  },
  facebook: {
    name: 'Facebook',
    settings: 'Facebook’s Settings and privacy, under Apps and websites',
  },
  github: {
    name: 'GitHub',
    settings: 'GitHub’s Settings, under Applications, Authorized OAuth Apps',
  },
};

export type PrivacyOptions = {
  /** Where people write about their data (`DAYMARK_CONTACT_EMAIL`), if set. */
  contactEmail?: string | undefined;
  /** The sign-in providers switched on here, each with its own paragraph. */
  providers: readonly Provider[];
  /** How long backups keep a copy of what was deleted (M54), or `undefined` with no backups. */
  backupDays?: number | undefined;
  /** Whether the one-time unlock is sold here (M52), so the page says what a purchase keeps. */
  unlock?: boolean | undefined;
};

/** The site's privacy policy; it stays up with the landing page off, since sign-in links to it. */
export function privacyPage(options: ContentOptions, privacy: PrivacyOptions): string {
  const kept = KEPT.map(([dt, dd]) => `<div><dt>${esc(dt)}</dt><dd>${esc(dd)}</dd></div>`).join('');
  const names = privacy.providers.map((p) => FROM_PROVIDER[p].name);
  const anyOf = names.length > 1 ? `${names.slice(0, -1).join(', ')} or ${names.at(-1)}` : names[0];
  const providers = privacy.providers.length
    ? `<section class="wrap policy" id="sign-in">
<h2>Signing in with ${esc(anyOf ?? '')}.</h2>
<p>When you choose one, it tells this Daymark your name, your email address and whether it is confirmed, your profile picture and an ID for your account there. Daymark asks for nothing more: not your password, contacts, friends, posts, mail or files. It uses what it gets only to make and sign in your account here, keeps none of the provider’s access tokens, never posts anything and never calls the provider again.</p>
<p>${esc(names.join(', '))} keep${names.length === 1 ? 's' : ''} its own record that you signed in, under ${names.length === 1 ? 'its' : 'their'} own privacy policy.</p>
</section>`
    : '';
  const removeApp = privacy.providers
    .map(
      (p) =>
        `<li>Signed in with ${esc(FROM_PROVIDER[p].name)}? Remove Daymark in ${esc(FROM_PROVIDER[p].settings)}. That stops the sign-in; step 2 deletes what this Daymark holds.</li>`,
    )
    .join('');
  const contact = privacy.contactEmail
    ? `write to <a href="mailto:${esc(privacy.contactEmail)}">${esc(privacy.contactEmail)}</a>`
    : 'ask the admin of this Daymark, the person who invited you';
  return `${siteHead({
    path: '/privacy',
    title: 'Privacy policy · Daymark',
    description:
      'What this Daymark keeps about you, why, and how to have it deleted: no tracking, no ads, nothing sold or shared with anyone.',
    baseUrl: options.baseUrl,
    indexed: options.indexed,
    assets: options.assets,
    css: PRIVACY_CSS,
    head: fontPreloads(options.assets),
  })}
<body>
${siteHeader(options.canJoin, { how: '/#how', selfHost: '/self-hosting' })}
<main>
<section class="wrap intro">
<h1><span class="eyebrow">Privacy policy</span> Your countdowns, <em>kept to themselves</em>.</h1>
<p class="lead">This Daymark is run by its own admin on their own server. It keeps only what it needs to show your decks, has no analytics or ads, and never sells or shares what it keeps.</p>
</section>
<section class="band"><div class="wrap policy">
<h2>What it keeps, and why.</h2>
<dl class="qa">${kept}</dl>
</div></section>
${providers}
<section class="wrap policy" id="android">
<h2>The Android app.</h2>
<p>Daymark for Android works without an account: decks you make on the phone, and the photographs you add to them, made smaller and without the place they were taken, stay on the phone and are sent nowhere. Open the image library or start from a template, and the app fetches the library’s pictures from the Daymark it is set to, this one unless you chose your own, and keeps those your deck uses on the phone. It sends no name and nothing from your deck with that; the server sees which pictures were fetched and your network address, as on any visit. The app has no analytics, ads or trackers, and reads nothing else on your phone.</p>
<p>Sign in, and what you make goes only to the Daymark you chose, this one or your own. The app sends it your sign-in, the decks and moments you write and the photographs you choose, and a deck from the phone only when you move it to your account. It keeps a copy of your account’s decks on the phone, so you can read them offline and on your home screen, and a key that signs you in, kept in Android’s secure storage. Signing out removes the key and that copy; the decks made on the phone stay. A widget can keep the last moments it showed until you remove it or the app.</p>
<p>On Android 15 and later, Android’s own list of widgets shows your next moments with their photographs, so you can see what a widget will look like. Daymark hands Android those pictures, and Android keeps them on the phone. Signing out takes your account’s moments out of that list; moments from decks made on the phone can still show there. Removing the app takes them all away.</p>
${
  privacy.unlock
    ? '<p>Buy the unlock in the app and Google Play takes the payment; Daymark never sees your card. This Daymark asks Google whether the purchase was paid, and keeps its order number and a fingerprint of the purchase with your account, to unlock it and to lock it again if the payment is refunded. Google’s part for payments, which is built into the app, also sends Google figures about how it runs when you open Settings signed in without the unlock, and when you buy or restore it: the phone’s make and model, its version of Android, language, time zone, country and mobile network, the app’s version, and any errors. We never get them.</p>\n'
    : ''
}<p>Android’s own backup, when it is on, keeps the decks made on the phone and their photographs, in your Google account as Android does it, so a new phone can have them back. It never keeps the key that signs you in, or the copy of your account’s decks. Removing the app removes everything it kept on the phone.</p>
</section>
<section class="wrap policy">
<h2>Who sees it.</h2>
<p>Your decks are seen by the people you share them with, and a deck you make public by anyone with its link. The admin of this Daymark can see accounts and open any deck, to look after the site and deal with reports. No one else gets your data: Daymark serves its own fonts and pictures. Photographs picked from Unsplash or Pexels load from their servers, as those services ask.</p>
<p>The server that hosts this Daymark may keep its own access logs. Daymark’s own logs record errors, never passwords, addresses or what you made.</p>
</section>
<section class="wrap policy" id="delete">
<h2>Deleting your data.</h2>
<ol class="steps">
<li>Delete a deck in the management app and its moments and photographs go with it.</li>
<li>To delete your whole account, with every deck you own and everything you uploaded, sign in and choose <a href="/app/account#delete">Delete my account</a> under Your account. It is gone at once. Can’t sign in? To have it deleted for you, ${contact}.</li>
${removeApp}
</ol>
${
  privacy.backupDays
    ? `<p>This Daymark makes a backup every night, in case something goes wrong. What you delete stays in those backups for up to ${String(privacy.backupDays)} days, unread, and is then gone for good.</p>\n`
    : ''
}<p>For anything else about your data, ${contact}.</p>
</section>
</main>
${siteFooter()}
</body>
</html>`;
}

/** `/llms.txt`: what Daymark is, in Markdown, for AI assistants (llmstxt.org). */
export function llmsTxt(baseUrl: URL): string {
  const at = (path: string) => new URL(path, baseUrl).href;
  const cases = USE_CASE_LINKS.map((u) => {
    const c = USE_CASES[u.slug];
    return `- [${c.eyebrow}](${at(`/countdown/${u.slug}`)}): ${c.lead}`;
  }).join('\n');
  const faq = FAQ.map((f) => `- ${f.q} ${f.a}`).join('\n');
  return `# Daymark

> Daymark is a self-hosted web app for photo countdowns. Owners gather the things they look forward to (trips, birthdays, weddings, reunions) into decks; each moment in a deck is a full-screen photograph with its own words and a live countdown, shared by link or QR code.

It runs as one Docker container with a SQLite database, or on Cloudflare Workers, and needs no outside service.

## Pages

- [Daymark](${at('/')}): what Daymark is, how it works, and answers to common questions.
${cases}
- [Self-hosting](${at('/self-hosting')}): how to run your own Daymark with Docker or on Cloudflare Workers.
- [Privacy policy](${at('/privacy')}): what this Daymark keeps about you, and how to have it deleted.

## Questions

${faq}

## Source

- [Source code](${SOURCE}): the repository on GitHub.
- [Self-hosting guide](${GUIDE}): installation, configuration, backups and upgrades.
`;
}
