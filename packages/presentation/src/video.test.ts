// Tests for video backgrounds in the browser, with just enough of a page to play them on.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { savesData, videoControl } from './video';

/** An element's classes, data and events: what `video.ts` touches. */
class FakeElement extends EventTarget {
  dataset: Record<string, string | undefined> = {};
  hidden = false;
  attributes = new Map<string, string>();
  classes = new Set<string>();
  classList = {
    add: (name: string) => void this.classes.add(name),
    remove: (name: string) => void this.classes.delete(name),
  };
  setAttribute(name: string, value: string) {
    this.attributes.set(name, value);
  }
}

class FakeSource extends FakeElement {
  src = '';
  constructor(format: string) {
    super();
    this.dataset = { src: `/clip.${format}?w=960`, srcLarge: `/clip.${format}?w=1920` };
  }
}

class FakeVideo extends FakeElement {
  paused = true;
  loop = false;
  loads = 0;
  plays = 0;
  /** Set when the browser refuses to play by itself. */
  refuses = false;
  constructor(
    readonly slide: FakeSlide,
    readonly sources: FakeSource[],
  ) {
    super();
  }
  load() {
    this.loads++;
  }
  play() {
    this.plays++;
    if (this.refuses) return Promise.reject(new Error('NotAllowedError'));
    this.paused = false;
    this.dispatchEvent(new Event('playing'));
    return Promise.resolve();
  }
  pause() {
    this.paused = true;
  }
  /** Plays to its end, as a clip that doesn't loop does. */
  finish() {
    this.paused = true;
    this.dispatchEvent(new Event('ended'));
  }
  remove() {
    this.slide.video = null;
  }
  closest = () => this.slide;
  querySelectorAll = () => this.sources;
  querySelector = () => this.sources.at(-1) ?? null;
}

class FakeSlide extends FakeElement {
  video: FakeVideo | null;
  constructor(kind: 'loop' | 'live', seconds: number, formats: string[]) {
    super();
    this.dataset.video = kind;
    this.video = new FakeVideo(
      this,
      formats.map((f) => new FakeSource(f)),
    );
    this.video.dataset.seconds = String(seconds);
  }
  querySelector = () => this.video;
}

/** A moment showing one slide. */
class FakeMoment extends FakeElement {
  constructor(public slide: FakeSlide | null) {
    super();
  }
  querySelector = () => this.slide;
}

const page = Object.assign(new EventTarget(), { hidden: false });
const reduced = Object.assign(new EventTarget(), { matches: false });
const connection = { saveData: false };

beforeEach(() => {
  page.hidden = false;
  reduced.matches = false;
  connection.saveData = false;
  vi.stubGlobal('document', page);
  vi.stubGlobal('navigator', { connection });
  vi.stubGlobal('window', { innerWidth: 390, innerHeight: 844, devicePixelRatio: 1 });
});
const stops: (() => void)[] = [];
afterEach(() => {
  stops.splice(0).forEach((stop) => stop());
  vi.unstubAllGlobals();
});

/** A deck with one slide per moment, opened on the first. */
function deck(...slides: FakeSlide[]) {
  const videos = slides.map((s) => s.video as FakeVideo);
  const moments = slides.map((s) => new FakeMoment(s));
  const button = new FakeElement();
  const root = { querySelectorAll: () => videos, querySelector: () => button };
  let at = 0;
  const control = videoControl(
    root as unknown as HTMLElement,
    () => moments[at] as unknown as HTMLElement,
    reduced as unknown as MediaQueryList,
  );
  stops.push(() => control.stop());
  control.update();
  return {
    control,
    button,
    moments,
    video: videos[0] as FakeVideo,
    videos,
    go(to: number) {
      at = to;
      control.update();
    },
  };
}
const loop = (seconds = 8, formats = ['webm', 'mp4']) => new FakeSlide('loop', seconds, formats);
const live = (seconds = 3) => new FakeSlide('live', seconds, ['mp4']);
const playing = (video: FakeVideo) => video.slide.classes.has('is-playing');

describe('a video background', () => {
  it('plays only in the moment in view, loaded the first time it does', () => {
    const { videos, go } = deck(loop(), loop());
    const [first, second] = videos as [FakeVideo, FakeVideo];
    expect([first.paused, second.paused]).toEqual([false, true]);
    expect([first.loads, second.loads]).toEqual([1, 0]);
    expect(first.loop).toBe(true);
    expect(playing(first)).toBe(true);
    go(1);
    expect([first.paused, second.paused]).toEqual([true, false]);
    expect(playing(first)).toBe(false);
    go(0);
    expect(first.loads).toBe(1);
  });

  it('follows the slide shown within the moment', () => {
    const { video, moments, control } = deck(loop());
    (moments[0] as FakeMoment).slide = null;
    control.update();
    expect(video.paused).toBe(true);
    expect(playing(video)).toBe(false);
  });

  it('takes the large size for a screen that has use for it', () => {
    const src = (d: { video: FakeVideo }) => d.video.sources.map((s) => s.src);
    expect(src(deck(loop()))).toEqual(['/clip.webm?w=960', '/clip.mp4?w=960']);
    vi.stubGlobal('window', { innerWidth: 390, innerHeight: 844, devicePixelRatio: 3 });
    expect(src(deck(loop()))).toEqual(['/clip.webm?w=1920', '/clip.mp4?w=1920']);
  });

  it('stops while the visitor pauses it, and says what the button does', () => {
    const { video, button, go } = deck(loop(), loop());
    expect(button.hidden).toBe(false);
    button.dispatchEvent(new Event('click'));
    expect(video.paused).toBe(true);
    expect(button.attributes.get('aria-pressed')).toBe('true');
    expect(button.attributes.get('aria-label')).toBe('Play the background video');
    // It stays paused in the next moment too.
    go(1);
    go(0);
    expect(video.paused).toBe(true);
    button.dispatchEvent(new Event('click'));
    expect(video.paused).toBe(false);
    expect(button.attributes.get('aria-label')).toBe('Pause the background video');
  });

  it('plays a Live Photo once each time its moment comes into view', () => {
    const { video, control, go } = deck(live(), loop());
    expect(video.loop).toBe(false);
    expect(video.plays).toBe(1);
    video.finish();
    expect(playing(video)).toBe(false);
    control.update();
    expect(video.plays).toBe(1);
    go(1);
    go(0);
    expect(video.plays).toBe(2);
  });

  it('offers a pause for a loop and a long Live Photo, not for a short one', () => {
    expect(deck(loop(2)).button.hidden).toBe(false);
    expect(deck(live(6)).button.hidden).toBe(false);
    expect(deck(live(3)).button.hidden).toBe(true);
  });

  it('stays a still, and loads nothing, under reduced motion', () => {
    reduced.matches = true;
    const { video, button } = deck(loop());
    expect([video.loads, video.plays]).toEqual([0, 0]);
    expect(button.hidden).toBe(true);
    // Switched while the page is open, either way.
    reduced.matches = false;
    reduced.dispatchEvent(new Event('change'));
    expect(video.paused).toBe(false);
    reduced.matches = true;
    reduced.dispatchEvent(new Event('change'));
    expect(video.paused).toBe(true);
    expect(playing(video)).toBe(false);
  });

  it('stays a still, and loads nothing, for a visitor who saves data', () => {
    connection.saveData = true;
    expect(savesData()).toBe(true);
    const { video } = deck(loop());
    expect([video.loads, video.plays]).toEqual([0, 0]);
    expect(savesData({} as Navigator)).toBe(false);
  });

  it('rests while the page is hidden', () => {
    const { video } = deck(loop());
    page.hidden = true;
    page.dispatchEvent(new Event('visibilitychange'));
    expect(video.paused).toBe(true);
    page.hidden = false;
    page.dispatchEvent(new Event('visibilitychange'));
    expect(video.paused).toBe(false);
  });

  it('moves on from a WebM that fails, and leaves the still when the MP4 does too', () => {
    const { video } = deck(loop());
    const [webm, mp4] = video.sources as [FakeSource, FakeSource];
    webm.dispatchEvent(new Event('error'));
    expect(video.slide.video).toBe(video);
    mp4.dispatchEvent(new Event('error'));
    expect(video.slide.video).toBeNull();
  });

  it('shows the still when the browser won’t play by itself', async () => {
    const slide = loop();
    const video = slide.video as FakeVideo;
    video.refuses = true;
    slide.classes.add('is-playing');
    deck(slide);
    await vi.waitFor(() => expect(playing(video)).toBe(false));
  });

  it('stops for good', () => {
    const { video, control } = deck(loop());
    control.stop();
    expect(video.paused).toBe(true);
    page.dispatchEvent(new Event('visibilitychange'));
    expect(video.paused).toBe(true);
  });

  it('does nothing on a deck without videos', () => {
    const { control, button } = deck();
    control.update();
    expect(button.hidden).toBe(false);
  });
});
