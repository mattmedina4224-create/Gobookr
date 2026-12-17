'use strict';
(() => {
  const gallery = document.querySelector('[data-editorial-gallery]');
  if (!gallery) return;
  const toggle = gallery.querySelector('.tv-gallery-toggle');
  const figures = Array.from(gallery.querySelectorAll('figure'));
  if (!toggle || !figures.length) return;
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const photos = ['tile-colorist','tile-lashes','tile-tattoo','tile-esthetician','tile-makeup','tile-brows','tile-stylist','tile-barber','tile-nails','tile-wedding'].map(name => '/images/editorial/' + name + '-720.webp');
  let paused = motion.matches, visible = true, timer, index = 0, slot = 0, busy = false;
  const layers = figures.map(figure => {
    const img = document.createElement('img');
    img.className = 'tv-gallery-next'; img.alt = ''; img.decoding = 'async';
    figure.appendChild(img); return img;
  });
  function sync() {
    clearInterval(timer);
    toggle.textContent = paused ? 'Play photos' : 'Pause photos';
    if (!paused && visible && !document.hidden) timer = setInterval(advance, 3200);
  }
  async function advance() {
    if (busy || paused || !visible || document.hidden) return;
    busy = true;
    const target = layers[slot++ % layers.length];
    const url = photos[index++ % photos.length];
    const next = new Image(); next.src = url;
    try {
      await next.decode();
      if (paused || !visible || document.hidden) return;
      const replacement = next;
      replacement.alt = ''; replacement.className = 'tv-gallery-next';
      target.parentNode.appendChild(replacement);
      requestAnimationFrame(() => requestAnimationFrame(() => replacement.classList.add('is-visible')));
      await new Promise(resolve => setTimeout(resolve, 1200));
      target.replaceWith(replacement);
      layers[(slot-1) % layers.length] = replacement;
    } catch (_) { /* Keep the previous image if an asset fails. */ }
    finally { busy = false; }
  }
  gallery.classList.add('tv-gallery-ready');
  toggle.hidden = false;
  toggle.addEventListener('click', () => { paused = !paused; sync(); });
  motion.addEventListener('change', e => { paused = e.matches; sync(); });
  document.addEventListener('visibilitychange', sync);
  if ('IntersectionObserver' in window) {
    visible = false;
    new IntersectionObserver(entries => { visible = entries[0].isIntersecting; sync(); }, { threshold: 0.15 }).observe(gallery);
  }
  sync();
})();
