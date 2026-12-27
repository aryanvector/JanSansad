/* Every document load gets a new timeline. No visit flags or storage. */
(() => {
  'use strict';
  const root = document.documentElement;
  const overlay = document.getElementById('opening');
  const content = document.querySelector('.container');
  const hole = document.getElementById('keyhole');
  if (window.janSansadInternalNavigation) {
    overlay?.remove();
    root.classList.add('opening-complete');
    return;
  }
  if (!overlay || !hole || !content) return;
  const reduced = matchMedia('(prefers-reduced-motion: reduce)');
  let raf, finished = false, scale = 1, started;
  const clamp = n => Math.max(0, Math.min(1, n));
  const position = () => {
    const w = innerWidth, h = innerHeight;
    const unit = Math.min(h / 600, w / 290);
    hole.setAttribute('transform', `translate(${w / 2} ${h / 2}) scale(${unit * scale})`);
  };
  function finish() {
    if (finished) return;
    finished = true;
    cancelAnimationFrame(raf);
    clearTimeout(window.openSansadFallback);
    root.classList.remove('opening-pending', 'opening-ready');
    root.classList.add('opening-complete');
    content.inert = false;
    const skipHadFocus = document.activeElement === document.getElementById('skip-opening');
    overlay.remove();
    removeEventListener('resize', position);
    reduced.removeEventListener('change', motionChanged);
    if (skipHadFocus) document.querySelector('.explore-cta, .brand-name')?.focus({preventScroll:true});
  }
  function motionChanged() { if (reduced.matches) finish(); }
  content.inert = true;
  position();
  addEventListener('resize', position, {passive:true});
  reduced.addEventListener('change', motionChanged);
  document.getElementById('skip-opening').addEventListener('click', finish);
  root.classList.add('opening-ready');
  // Reduced motion goes straight to the page.
  function frame(now) {
    if (finished) return;
    if (started === undefined) started = now;
    const t = (now - started) / 1000;
    if (reduced.matches) {
      return finish();
    } else {
      // Start at the keyhole and keep the original expansion curve.
      const expansion = clamp(t / 1.65);
      scale = 1 + 24 * Math.pow(expansion, 4);
      position();
      if (t >= 1.48) root.classList.add('hero-arriving');
      if (t >= 1.70) return finish();
    }
    raf = requestAnimationFrame(frame);
  }
  if (reduced.matches) finish();
  else raf = requestAnimationFrame(frame);
  // A bfcache restore is not a new page load and must not replay the intro.
  addEventListener('pagehide', finish, {once:true});
})();
