// The map zooms between pages, as it does inside the explorer. When a page with a map opens
// another page with a map (home, the explorer, territory, capability and skill pages), the new
// map starts at the old map's view and zooms or pans to its own view. Going up zooms out.
//
// It uses cross-document view transitions (Chrome and Edge 126+, Safari 18.2+). Other browsers,
// and people who ask for reduced motion, load the page as before. Every other navigation skips
// the transition, and so does a map that is mostly off screen. The opt-in is inline in
// Base.astro; the styles for the zoom are in site.css.
//
// The old page names its map and saves the map's view in sessionStorage (pageswap). The new
// page reads it and animates both snapshots (pagereveal): each is moved and scaled so the same
// world point stays at the same place, while the snapshots cross-fade.
//
// Base.astro inlines this file in <head> as a classic script. pagereveal needs a listener
// before the new page's first frame, and a module script can run too late for that.
(() => {
  const KEY = 'pe-map-zoom';
  const MS = 480;
  const STEPS = 24;
  const root = document.documentElement;
  // The explorer's easing, so the zoom feels the same on every page.
  const ease = (t) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2);
  const lerp = (a, b, t) => a + (b - a) * t;
  const isMapPage = (path) => path === '/' || path.startsWith('/skills-map/');
  const MAPS = 'figure.map > svg.pm, #ex-map';
  /** The map a page zooms: a MapFigure with `zoom`, or the explorer's map. */
  const pageMap = () => document.querySelector('figure[data-map-zoom] > svg.pm, #ex-map');

  /** The part of the world an element shows: its SVG's viewBox, widened to the element's shape as SVG does. */
  function worldBox(el) {
    const svg = el.matches('svg') ? el : el.querySelector('svg.pm');
    const vb = svg && svg.viewBox.baseVal;
    const r = el.getBoundingClientRect();
    if (!vb || !vb.width || !vb.height || !r.width || !r.height) return null;
    const aspect = r.width / r.height;
    let { x, y, width: w, height: h } = vb;
    if (w / h > aspect) {
      y -= (w / aspect - h) / 2;
      h = w / aspect;
    } else {
      x -= (h * aspect - w) / 2;
      w = h * aspect;
    }
    return { x, y, w, h };
  }

  /** At least a third of the map is on screen: a zoom far outside the viewport only looks broken. */
  function onScreen(el) {
    const r = el.getBoundingClientRect();
    return r.height > 0 && Math.min(r.bottom, innerHeight) - Math.max(r.top, 0) > r.height / 3;
  }

  /** The explorer draws ?at= only once its data loads, so before that its map is not the view the page will show. */
  function explorerPending(el) {
    const svg = el.querySelector('svg.pm');
    return el.id === 'ex-map' && new URLSearchParams(location.search).has('at') && !(svg && svg.dataset.focus);
  }

  /** The old page's map view, when it was saved for this page in the last few seconds. */
  function saved() {
    try {
      const s = JSON.parse(sessionStorage.getItem(KEY) || 'null');
      return s && Date.now() - s.t < 10000 && (!s.to || s.to === location.pathname) ? s : null;
    } catch {
      return null;
    }
  }

  let named = null;
  function clear() {
    if (named) named.style.viewTransitionName = '';
    named = null;
    root.classList.remove('map-zoom', 'map-zoom-in', 'map-zoom-out', 'map-zoom-pan');
  }
  function name(el) {
    clear();
    el.style.viewTransitionName = 'map';
    named = el;
    root.classList.add('map-zoom');
  }

  // The last link clicked, and the map it was on: a click on a map zooms from that map, even on
  // a page with several maps.
  let click = null;
  addEventListener(
    'click',
    (e) => {
      const a = e.target instanceof Element && e.target.closest('a[href]');
      if (a) click = { url: new URL(a.getAttribute('href'), location.href), map: a.closest(MAPS), t: Date.now() };
    },
    true,
  );

  // ---- the old page, just before it is replaced
  addEventListener('pageswap', (e) => {
    const vt = e.viewTransition;
    if (!vt) return;
    // the new page can still drop the transition; that is not an error here
    vt.ready.catch(() => {});
    vt.finished.catch(() => {});
    const act = e.activation; // the Navigation API; Safari has no activation, so the click tells where it goes
    const to = act && act.entry && act.entry.url ? new URL(act.entry.url) : null;
    const clicked = click && Date.now() - click.t < 10000 && (!to || click.url.pathname === to.pathname) ? click : null;
    const target = to || (clicked && clicked.url);
    const el = (clicked && clicked.map) || pageMap();
    const box = el && onScreen(el) ? worldBox(el) : null;
    if (!box || (act && act.navigationType === 'reload') || (target && !isMapPage(target.pathname))) return vt.skipTransition();
    try {
      sessionStorage.setItem(KEY, JSON.stringify({ box, to: target ? target.pathname : null, t: Date.now() }));
    } catch {
      return vt.skipTransition();
    }
    name(el);
  });

  // ---- the new page, before its first frame
  addEventListener('pagereveal', (e) => {
    clear(); // a page back from the back/forward cache still has the name it set when it was left
    const vt = e.viewTransition;
    if (!vt) return;
    const old = saved();
    try {
      sessionStorage.removeItem(KEY);
    } catch {}
    const el = pageMap();
    const to = el && onScreen(el) && !explorerPending(el) ? worldBox(el) : null;
    if (!old || !to) return vt.skipTransition();

    const from = old.box;
    const ratio = to.w / from.w;
    const mode = ratio < 0.9 ? 'in' : ratio > 1.1 ? 'out' : 'pan';
    name(el);
    root.classList.add(`map-zoom-${mode}`);

    // Each frame shows the world box between the two views, as the explorer's viewBox animation
    // does. A snapshot of `box` is scaled and moved to show that frame. Both snapshots fill the
    // width of the map's group, so percentages keep them aligned while the group moves.
    const frames = (box) =>
      Array.from({ length: STEPS + 1 }, (_, i) => {
        const t = ease(i / STEPS);
        const x = lerp(from.x, to.x, t);
        const y = lerp(from.y, to.y, t);
        const w = lerp(from.w, to.w, t);
        const tx = ((box.x - x) / w) * 100;
        const ty = (((box.y - y) * box.w) / (w * box.h)) * 100;
        return { offset: i / STEPS, transform: `translate(${tx}%, ${ty}%) scale(${box.w / w})` };
      });
    const run = (part, keyframes) =>
      root.animate(keyframes, { duration: MS, easing: 'linear', fill: 'both', pseudoElement: `::view-transition-${part}(map)` });

    vt.ready
      .then(() => {
        run('old', frames(from));
        run('new', frames(to));
        // Zooming in, the new map grows from a small tile over the old one. Zooming out, the old
        // map shrinks into the new one (on top, see site.css) and fades at the end. Panning
        // cross-fades. The smaller map gets soft edges while the other one shows around it.
        const soft = (start, mid, end, at) => [{ '--map-feather': start }, { '--map-feather': mid, offset: at }, { '--map-feather': end }];
        if (mode === 'out') {
          run('old', [{ opacity: 1 }, { opacity: 1, offset: 0.5 }, { opacity: 0 }]);
          run('old', soft('0%', '12%', '12%', 0.3));
        } else {
          run('new', mode === 'in' ? [{ opacity: 0 }, { opacity: 1, offset: 0.25 }, { opacity: 1 }] : [{ opacity: 0 }, { opacity: 1 }]);
          run('new', soft('12%', '12%', '0%', 0.6));
        }
      })
      .catch(() => {});
    vt.finished.then(clear, clear);
  });
})();
