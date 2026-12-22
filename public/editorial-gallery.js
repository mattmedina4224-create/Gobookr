// Hero photo wall controls. The motion itself is a CSS animation (see
// .tv-wall in gobookr-ui.css), so it runs on the compositor and needs no
// timers, image decoding or visibility bookkeeping to start. This script only
// wires the Pause/Play button and respects prefers-reduced-motion: with that
// setting on, the wall starts still and Play lets the visitor opt in.
(function () {
  var wall = document.querySelector('[data-editorial-gallery]');
  if (!wall) return;
  var button = wall.querySelector('.tv-gallery-toggle');
  if (!button) return;
  var reduce = window.matchMedia ? window.matchMedia('(prefers-reduced-motion: reduce)') : null;

  function moving() {
    if (wall.classList.contains('is-paused')) return false;
    if (reduce && reduce.matches) return wall.classList.contains('is-playing');
    return true;
  }
  function render() {
    var on = moving();
    button.textContent = on ? 'Pause photos' : 'Play photos';
    button.setAttribute('aria-pressed', on ? 'false' : 'true');
    button.setAttribute('aria-label', on ? 'Pause moving photos' : 'Play moving photos');
  }
  function play() { wall.classList.remove('is-paused'); wall.classList.add('is-playing'); render(); }
  function pause() { wall.classList.remove('is-playing'); wall.classList.add('is-paused'); render(); }

  button.addEventListener('click', function () { if (moving()) pause(); else play(); });
  if (reduce) {
    var onChange = function () { wall.classList.remove('is-playing', 'is-paused'); render(); };
    if (reduce.addEventListener) reduce.addEventListener('change', onChange);
    else if (reduce.addListener) reduce.addListener(onChange);
  }
  button.hidden = false;
  render();
})();
