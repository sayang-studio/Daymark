// Video backgrounds in the browser (M27): only the active slide of the moment in view plays, muted,
// and only while motion is welcome: not under `prefers-reduced-motion`, not on Save-Data, not
// while the page is in the background, and not after the visitor pauses it. A loop plays on; a
// Live Photo plays once each time its moment comes into view, then shows its still again.

type NetworkInformation = { saveData?: boolean };

/** Whether the visitor's browser asks to save data. */
export function savesData(nav: Navigator = navigator): boolean {
  return (nav as Navigator & { connection?: NetworkInformation }).connection?.saveData === true;
}

/** Above this many device pixels on the longer side, the larger size of a video is worth it. */
const LARGE_FROM = 1100;

/** Gives a video its sources the first time it plays, at the size the screen wants. */
function load(video: HTMLVideoElement): void {
  if (video.dataset.loaded) return;
  video.dataset.loaded = '1';
  const large =
    Math.max(window.innerWidth, window.innerHeight) * window.devicePixelRatio > LARGE_FROM;
  for (const source of video.querySelectorAll<HTMLSourceElement>('source[data-src]')) {
    const src = (large && source.dataset.srcLarge) || source.dataset.src;
    if (src) source.src = src;
  }
  video.load();
}

export type VideoControl = {
  /** Plays what should play now and pauses the rest; call after any change of moment or slide. */
  update(): void;
  stop(): void;
};

export function videoControl(
  root: HTMLElement,
  activeMoment: () => HTMLElement | undefined,
  reduced: MediaQueryList,
): VideoControl {
  const videos = [...root.querySelectorAll<HTMLVideoElement>('video.dm-video')];
  const button = root.querySelector<HTMLButtonElement>('[data-pause-video]');
  if (videos.length === 0) return { update: () => undefined, stop: () => undefined };

  let paused = false;
  /** The Live Photo that already played in this visit to its moment. */
  const played = new WeakSet<HTMLVideoElement>();
  let lastMoment: HTMLElement | undefined;
  const cleanups: (() => void)[] = [];

  const welcome = () => !reduced.matches && !savesData() && !document.hidden;
  const slideOf = (video: HTMLVideoElement) => video.closest<HTMLElement>('.dm-slide');

  const halt = (video: HTMLVideoElement) => {
    if (!video.paused) video.pause();
  };

  const update = () => {
    const moment = activeMoment();
    if (moment !== lastMoment) {
      // Coming back to a moment plays its Live Photo again.
      lastMoment = moment;
      for (const video of videos) played.delete(video);
    }
    const slide = moment?.querySelector<HTMLElement>('.dm-slide.is-active');
    const current = slide?.querySelector<HTMLVideoElement>('video.dm-video') ?? null;
    for (const video of videos) {
      if (video !== current) {
        halt(video);
        slideOf(video)?.classList.remove('is-playing');
      }
    }
    // A loop, or a Live Photo longer than five seconds, may be paused by the visitor.
    const long =
      !!current && (slide?.dataset.video === 'loop' || Number(current.dataset.seconds) > 5);
    if (button) button.hidden = !current || !long || !welcome();
    if (!current) return;
    const live = slide?.dataset.video === 'live';
    if (!welcome() || paused || (live && played.has(current))) {
      halt(current);
      if (!welcome()) slide?.classList.remove('is-playing');
      return;
    }
    current.loop = !live;
    load(current);
    void current.play().catch(() => {
      // Autoplay refused (a battery saver, say): the poster stays.
      slide?.classList.remove('is-playing');
    });
  };

  const on = (
    target: EventTarget,
    type: string,
    handler: (event: Event) => void,
    capture = false,
  ) => {
    target.addEventListener(type, handler, capture);
    cleanups.push(() => target.removeEventListener(type, handler, capture));
  };

  for (const video of videos) {
    on(video, 'playing', () => slideOf(video)?.classList.add('is-playing'));
    on(video, 'ended', () => {
      played.add(video);
      slideOf(video)?.classList.remove('is-playing');
    });
    // A video that can't be played leaves its poster for good. A failing WebM source only moves
    // the browser on to the MP4; the last source failing (or the video itself) ends it.
    on(video, 'error', () => video.remove());
    const last = video.querySelector('source:last-of-type');
    if (last) on(last, 'error', () => video.remove());
  }
  if (button) {
    on(button, 'click', () => {
      paused = !paused;
      button.setAttribute('aria-pressed', String(paused));
      button.setAttribute(
        'aria-label',
        paused ? 'Play the background video' : 'Pause the background video',
      );
      update();
    });
  }
  on(document, 'visibilitychange', update);
  on(reduced, 'change', update);

  return {
    update,
    stop() {
      for (const video of videos) halt(video);
      cleanups.forEach((stop) => stop());
    },
  };
}
