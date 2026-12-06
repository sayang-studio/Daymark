// The words of the public site's content pages: the FAQ, the use cases and their demo decks.
// Every claim here must match the code (docs/milestones/m13.md); names and dates are fictional.

import type { TemplateMoment, ThemeId } from '@daymark/core';

import type { UseCaseSlug } from './site';

/** Questions answered in their first sentence, shown on the landing page and as `FAQPage`. */
export const FAQ: readonly { q: string; a: string }[] = [
  {
    q: 'Is Daymark free?',
    a: 'Yes. Daymark has no price and no plans: you run it yourself, and it is MIT-licensed, free to change and use for anything.',
  },
  {
    q: 'Can I host it myself?',
    a: 'Yes, that is how it is made to run: as one Docker container on your own machine, or on Cloudflare Workers.',
  },
  {
    q: 'Does it work offline?',
    a: 'Yes. A Daymark server needs no internet connection: it serves its own fonts, pictures and database, so it also runs on a home network.',
  },
  {
    q: 'Can visitors see my photos?',
    a: 'Only in decks you share. A new deck is private; once shared, it opens for anyone with its link, or only for those who know its password.',
  },
  {
    q: 'Can I password-protect a deck?',
    a: 'Yes. Visitors enter the password before they see anything; Daymark stores it hashed, and you never need it yourself.',
  },
  {
    q: 'Does it work on a phone?',
    a: 'Yes. A deck fills the screen of a phone, a tablet or a computer, and visitors swipe or scroll from one moment to the next.',
  },
  {
    q: 'Does Daymark track visitors?',
    a: 'No. It has no analytics and loads nothing from other sites, except photographs an owner links to by address.',
  },
  {
    q: 'Can I keep a moment a surprise?',
    a: 'Yes. Cover a moment until a date and time you choose: visitors see only when it will be revealed. One covered moment a day makes an advent calendar.',
  },
  {
    q: 'Can I show a deck on a TV?',
    a: 'Yes. Kiosk mode shows a deck full screen with no controls and moves from moment to moment by itself, for a TV, a tablet on the wall or a picture frame.',
  },
  {
    q: 'Can I bring in dates I already have?',
    a: 'Yes. Import a calendar file or link, a list of birthdays or your contacts, and choose which moments to add before anything is made.',
  },
  {
    q: 'Can I move my decks elsewhere?',
    a: 'Yes. Export a deck with its photographs to one file and import it on any other Daymark.',
  },
];

/** A demo moment: a template moment (M18) that always names its words and its time zone. */
export type DemoMoment = TemplateMoment & {
  eyebrow: string;
  arrivalText: string;
  timeZone: string;
};

export type UseCase = {
  slug: UseCaseSlug;
  /** The page's `<title>`. */
  title: string;
  description: string;
  eyebrow: string;
  /** The h1 after the eyebrow; the part in `em` is set in rose. */
  heading: [string, string];
  lead: string;
  cta: string;
  h2: string;
  paragraphs: string[];
  closing: string;
  deckName: string;
  /** The demo deck's theme, one that suits the occasion. */
  theme: ThemeId;
  moments: DemoMoment[];
};

const CPH = 'Europe/Copenhagen';

export const USE_CASES: Record<UseCaseSlug, UseCase> = {
  birthday: {
    slug: 'birthday',
    title: 'Birthday countdown with photos · Daymark',
    description:
      'Count down to a birthday on a full-screen photograph, with the new age filled in each year. Share it by link or QR code. Free and self-hosted.',
    eyebrow: 'Birthday countdown',
    heading: ['A birthday countdown ', 'with photographs'],
    lead: 'Count down to a birthday on a full-screen photograph, with the new age filled in every year, and share it with a link or a QR code.',
    cta: 'Create a birthday deck',
    h2: 'More than a number of days.',
    paragraphs: [
      'A birthday deck gives each birthday its own full-screen moment: a photograph, a headline such as “Ida turns thirty”, and a countdown to the minute in the right time zone. Set it to come back every year with the year of birth, and Daymark fills in the new age and starts counting again the day after.',
      'Gather the whole family’s birthdays in one deck, or make a deck for one big day with the party, the dinner and the trip after it. Upload your own photographs, link to one, or pick a picture from the image library.',
      'Share it with a short link, or print the QR code on the invitation. Keep the deck to yourself, open it to anyone with the link, or ask for a password.',
      'Got the birthdays in a calendar or your contacts already? Import them, tick the ones you want, and each comes in set to repeat. Print a poster with the QR code for the party, and once the day has passed, keep its photographs as a memory.',
    ],
    closing: 'Make the next birthday something to look forward to.',
    deckName: 'Birthdays this year',
    theme: 'party',
    moments: [
      {
        headline: 'Ida turns {years}',
        eyebrow: 'Aarhus · Ida’s birthday',
        arrivalText: 'Happy birthday, Ida',
        inDays: 18,
        time: '15:00',
        timeZone: CPH,
        yearsAt: 30,
        pictures: ['birthday cake', 'party lights', 'champagne'],
      },
      {
        headline: 'Grandpa Aksel turns {years}',
        eyebrow: 'Odense · a big one',
        arrivalText: 'Eighty years, and counting',
        inDays: 47,
        time: '12:00',
        timeZone: CPH,
        yearsAt: 80,
        pictures: ['candles glowing', 'warm bulbs', 'champagne'],
      },
      {
        headline: 'The twins turn {years}',
        eyebrow: 'Malmö · cake for two',
        arrivalText: 'Happy first birthday, Alva and Nils',
        inDays: 102,
        time: '10:00',
        timeZone: 'Europe/Stockholm',
        yearsAt: 1,
        pictures: ['heart balloons', 'baby mobile', 'party lights'],
      },
    ],
  },
  wedding: {
    slug: 'wedding',
    title: 'Wedding countdown slideshow · Daymark',
    description:
      'A wedding countdown as a slideshow of full-screen photographs: the day itself, the dinner before and the honeymoon after. Free and self-hosted.',
    eyebrow: 'Wedding countdown',
    heading: ['A wedding countdown, ', 'as a slideshow'],
    lead: 'Put the wedding day, the dinner before it and the honeymoon after it into one deck of full-screen photographs, each counting down to the minute.',
    cta: 'Create a wedding deck',
    h2: 'Every part of the day, in one place.',
    paragraphs: [
      'A wedding is rarely one moment. A Daymark deck holds as many as you like, from the engagement party to the flight home, and opens on the next one to come. Each gets its own photographs, which cross-fade slowly while the countdown runs.',
      'Write the words to show when a moment arrives, such as “Today we say yes”, and give a honeymoon flight its route, from your airport to theirs. Dates keep their time zone, so a ceremony abroad counts down to the right minute at home.',
      'Send guests a short link or put the QR code on the save-the-date. A password keeps the deck between you and the people you invite.',
      'On the day itself, the countdown gives way to the programme: the ceremony, the dinner and the first dance, with what is happening now and what is next. Print place cards and a poster with the deck’s QR code, and invite your partner to edit the deck with you.',
    ],
    closing: 'Let the guests count the days with you.',
    deckName: 'Sofie and Malik’s wedding',
    theme: 'quiet',
    moments: [
      {
        headline: 'The rehearsal dinner',
        eyebrow: 'Skagen · the night before',
        arrivalText: 'See you at the table',
        inDays: 111,
        time: '19:00',
        timeZone: CPH,
        pictures: ['string', 'candles glowing', 'warm bulbs'],
      },
      {
        headline: 'Sofie and Malik say yes',
        eyebrow: 'Skagen · the wedding',
        arrivalText: 'Today we say yes',
        inDays: 112,
        time: '14:00',
        timeZone: CPH,
        pictures: ['wedding rings', 'heart balloons', 'love letter'],
      },
      {
        headline: 'Honeymoon by the sea',
        eyebrow: 'Lisbon · a week of sun',
        arrivalText: 'Off we go',
        inDays: 115,
        time: '09:40',
        timeZone: CPH,
        route: { from: 'CPH', to: 'LIS' },
        pictures: ['sun setting over the sea', 'plane window', 'sand dunes'],
      },
    ],
  },
  trip: {
    slug: 'trip',
    title: 'Trip countdown with photos · Daymark',
    description:
      'Count down to your next trip on full-screen photographs, with the flight route and the right time zone. Share it with your travel companions.',
    eyebrow: 'Trip countdown',
    heading: ['A countdown to your ', 'next trip'],
    lead: 'Count down to the flight, the road trip or the week away on full-screen photographs, with the route on the screen and the time in the right zone.',
    cta: 'Create a travel deck',
    h2: 'The waiting is part of the journey.',
    paragraphs: [
      'A travel deck puts every trip you are looking forward to in order, nearest first, and opens on the next one. Give a flight its route, with a stop on the way if there is one, and it shows from airport to airport under the countdown.',
      'Each moment keeps its own time zone, so a train that leaves at nine in Tokyo counts down to nine in Tokyo, whatever the clock says at home, and daylight saving never moves it.',
      'Share the deck with the people coming along, or put it on a screen in the hall. It works on a phone, a tablet or a computer, and from your own server.',
      'Planning a surprise? Keep the destination covered until the day you choose to reveal it. Add the trip to a calendar, and once you are home, the moment becomes a memory with an album of the photographs you took.',
    ],
    closing: 'Start counting down to the next departure.',
    deckName: 'Trips ahead',
    theme: 'summer',
    moments: [
      {
        headline: 'A week of sun',
        eyebrow: 'Lisbon · spring break',
        arrivalText: 'Wheels up',
        inDays: 42,
        time: '09:40',
        timeZone: CPH,
        route: { from: 'AAL', via: 'AMS', to: 'LIS' },
        pictures: ['plane window', 'sun setting over the sea', 'suitcase'],
      },
      {
        headline: 'Along the coast in a camper van',
        eyebrow: 'Norway · road trip',
        arrivalText: 'The road is ours',
        inDays: 75,
        time: '08:00',
        timeZone: 'Europe/Oslo',
        pictures: ['camper van', 'mountain ridges', 'misty'],
      },
      {
        headline: 'Cherry blossom season',
        eyebrow: 'Kyoto · two weeks in Japan',
        arrivalText: 'Konnichiwa, Kyoto',
        inDays: 130,
        time: '09:00',
        timeZone: 'Asia/Tokyo',
        pictures: ['pagoda', 'blossom', 'steam train'],
      },
    ],
  },
  christmas: {
    slug: 'christmas',
    title: 'Christmas countdown with photos · Daymark',
    description:
      'A Christmas countdown on full-screen winter photographs that starts again every year. Share it with the family by link or QR code. Free and self-hosted.',
    eyebrow: 'Christmas countdown',
    heading: ['A Christmas countdown that ', 'comes back every year'],
    lead: 'Count down to Christmas Eve, the tree and New Year on full-screen winter photographs. Set them to repeat, and the deck is ready again every December.',
    cta: 'Create a Christmas deck',
    h2: 'Set it up once, enjoy it every winter.',
    paragraphs: [
      'A moment can come back every year. Christmas Eve counts down to the evening you celebrate, in your own time zone, and once the day is over it starts counting to the next one.',
      'Put the whole season in one deck: the day the tree goes up, Christmas Eve, the trip home and New Year’s Eve. The deck opens on whichever comes next, and the words you write for the arrival show when it does.',
      'Share it with the family by link, or show it on a screen at home. Use your own photographs or the image library’s winter pictures.',
      'For an advent calendar, give each door its own moment and keep it covered until its morning: one surprise a day until Christmas Eve. Print the doors as a sheet with a QR code, or let a tablet on the wall show the deck by itself.',
    ],
    closing: 'Make December something to count down to.',
    deckName: 'The holidays',
    theme: 'winter',
    moments: [
      {
        headline: 'The tree goes up',
        eyebrow: 'At home · Advent',
        arrivalText: 'Lights on',
        inDays: 0,
        everyYearOn: '12-13',
        time: '16:00',
        timeZone: CPH,
        pictures: ['christmas tree', 'warm bulbs'],
      },
      {
        headline: 'Home for the holidays',
        eyebrow: 'Aalborg · Christmas Eve',
        arrivalText: 'Merry Christmas',
        inDays: 0,
        everyYearOn: '12-24',
        time: '18:00',
        timeZone: CPH,
        pictures: ['snowy cabin', 'christmas tree'],
      },
      {
        headline: 'A new year begins',
        eyebrow: 'Copenhagen · New Year’s Eve',
        arrivalText: 'Happy new year',
        inDays: 0,
        everyYearOn: '01-01',
        time: '00:00',
        timeZone: CPH,
        pictures: ['fireworks', 'party lights', 'champagne'],
      },
    ],
  },
  reunion: {
    slug: 'reunion',
    title: 'Reunion countdown for friends and family · Daymark',
    description:
      'Count down to a reunion with old friends or the whole family on full-screen photographs, and share it with everyone coming. Free and self-hosted.',
    eyebrow: 'Reunion countdown',
    heading: ['A countdown to ', 'seeing everyone again'],
    lead: 'Count down to the class reunion, the family weekend or coffee with old friends, on full-screen photographs everyone can open from one link.',
    cta: 'Create a reunion deck',
    h2: 'Something to look forward to, together.',
    paragraphs: [
      'A reunion is better when everyone counts down to it. Make a deck with the date, the place and a photograph from the last time, and send the link to everyone coming.',
      'Add the moments around it: the dinner on the first night, the walk the morning after, the next time you meet. Each counts down to the minute in its own time zone, so friends abroad see the same moment.',
      'A short link or a QR code is all anyone needs; nobody has to sign up to see a deck. Keep it open to anyone with the link, or ask for a password.',
      'Let the others help: invite a friend to edit the deck with you, add it to everyone’s calendar, and print a poster for the notice board. Afterwards, the moment keeps its photographs as a memory of the day.',
    ],
    closing: 'Give everyone a reason to mark the date.',
    deckName: 'Seeing everyone again',
    theme: 'coast',
    moments: [
      {
        headline: 'Kopi with old friends',
        eyebrow: 'Penang · the usual table',
        arrivalText: 'Same table as always',
        inDays: 12,
        time: '08:30',
        timeZone: 'Asia/Kuala_Lumpur',
        pictures: ['kopi', 'heart latte', 'boba'],
      },
      {
        headline: 'Ten years since graduation',
        eyebrow: 'Aarhus · class reunion',
        arrivalText: 'Welcome back, everyone',
        inDays: 64,
        time: '18:00',
        timeZone: CPH,
        pictures: ['graduation caps', 'champagne', 'party lights'],
      },
      {
        headline: 'The cousins’ summer weekend',
        eyebrow: 'Funen · by the lake',
        arrivalText: 'Tents up, everyone',
        inDays: 150,
        time: '16:00',
        timeZone: CPH,
        pictures: ['tent', 'campfire', 'rolling hills'],
      },
    ],
  },
};
