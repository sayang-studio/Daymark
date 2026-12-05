// `/embed.js` (M14): the script embed. It turns every `<div data-daymark="<deck>/<moment>">` on
// another site into the moment's iframe, sized from `data-size` so nobody has to work out a
// height. Plain ES5-safe JavaScript, as it runs on pages Daymark doesn't control.
import { EMBED_SIZES } from '@daymark/core';

/** The script, for this instance's public origin. */
export function embedScript(origin: string): string {
  const sizes = Object.fromEntries(
    Object.entries(EMBED_SIZES).map(([id, s]) => [id, { w: s.width, h: s.height }]),
  );
  return `/* Daymark embed: ${origin}/embed.js */
(function () {
  var ORIGIN = ${JSON.stringify(origin)};
  var SIZES = ${JSON.stringify(sizes)};
  function mount(el) {
    if (el.hasAttribute('data-daymark-ready')) return;
    var parts = (el.getAttribute('data-daymark') || '').split('/');
    if (parts.length !== 2 || !parts[0] || !parts[1]) return;
    var size = el.getAttribute('data-size');
    if (!Object.prototype.hasOwnProperty.call(SIZES, size)) size = 'card';
    var style = el.getAttribute('data-style') === 'light' ? 'light' : 'dark';
    var s = SIZES[size];
    var frame = document.createElement('iframe');
    frame.src = ORIGIN + '/e/' + encodeURIComponent(parts[0]) + '/' + encodeURIComponent(parts[1]) +
      '?size=' + size + '&style=' + style;
    frame.title = el.getAttribute('data-title') || 'Countdown';
    frame.setAttribute('loading', 'lazy');
    frame.style.cssText = 'display:block;box-sizing:border-box;border:0;border-radius:16px;' +
      'width:100%;max-width:' + s.w + 'px;height:auto;aspect-ratio:' + s.w + ' / ' + s.h +
      ';min-height:' + Math.min(s.h, 96) + 'px';
    el.setAttribute('data-daymark-ready', '');
    el.appendChild(frame);
  }
  function mountAll() {
    var found = document.querySelectorAll('[data-daymark]');
    for (var i = 0; i < found.length; i++) mount(found[i]);
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mountAll);
  else mountAll();
})();
`;
}
