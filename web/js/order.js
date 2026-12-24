// Putting the things of a list in their order: with a mouse, by their handle with a finger, and with the arrows of the
// keyboard. The one that moves follows the hand, and the others make room for it.

const CALM = matchMedia('(prefers-reduced-motion: reduce)');
const GLIDE = { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' };
/** What a hand moves before it means to move something. */
const SLACK = 6;
/** So close to the edge of the window, the page goes along. */
const EDGE = 84;

const STEP = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 };

/**
 * `item` and `handle` are selectors of what moves and of what it is moved by. A finger only takes it by its handle: on the
 * rest of it, it goes down the page. `onMove(from, to)` runs when one stays in another place. The list has to be a flex box,
 * and what isn't an item goes at its end.
 */
export function sortable(list, { item, handle, onMove }) {
  const items = () => [...list.children].filter((one) => one.matches(item));
  const placeOf = (el) => ({ x: el.offsetLeft, y: el.offsetTop });
  const shift = (x, y) => `translate(${x}px,${y}px)`;
  let hold = null;

  /** Changes something in the list, and lets each one go to its new place instead of jumping there. */
  function glide(change, except = null) {
    const before = new Map(items().map((el) => [el, placeOf(el)]));
    change();
    if (CALM.matches) return;
    for (const [el, from] of before) {
      const to = placeOf(el);
      if (el !== except && (from.x !== to.x || from.y !== to.y)) el.animate([{ transform: shift(from.x - to.x, from.y - to.y) }, { transform: 'none' }], GLIDE);
    }
  }

  /** While one is in the hand, only what is seen changes. Out of its place in the page, a phone would let go of it. */
  function arrange(all) {
    for (const el of list.children) el.style.order = all ? String(all.includes(el) ? all.indexOf(el) : all.length) : '';
  }

  /** Keeps it under the hand. It counts from the page and not from the window: that way it doesn't matter if the page moves. */
  function carry() {
    const { el, start, home } = hold;
    const slot = placeOf(el);
    el.style.transform = shift(hold.x + scrollX - start.x - (slot.x - home.x), hold.y + scrollY - start.y - (slot.y - home.y));
  }

  function follow() {
    carry();
    const box = list.getBoundingClientRect();
    const [x, y] = [hold.x - box.left, hold.y - box.top];
    const over = hold.all.find((one) => one !== hold.el && x >= one.offsetLeft && x <= one.offsetLeft + one.offsetWidth && y >= one.offsetTop && y <= one.offsetTop + one.offsetHeight) ?? null;
    // The one it just changed places with can still be under the hand: it doesn't change back until the hand leaves it.
    if (over === hold.over) return;
    hold.over = over;
    if (!over) return;
    const to = hold.all.indexOf(over);
    hold.all = hold.all.filter((one) => one !== hold.el);
    hold.all.splice(to, 0, hold.el);
    glide(() => arrange(hold.all), hold.el);
    carry();
  }

  function goAlong() {
    if (!hold?.moving) return;
    const push = hold.y < EDGE ? hold.y - EDGE : hold.y > innerHeight - EDGE ? hold.y - innerHeight + EDGE : 0;
    if (push) {
      scrollBy(0, push / 5);
      follow();
    }
    hold.frame = requestAnimationFrame(goAlong);
  }

  function leave(stays) {
    const { el, all, from, moving, frame } = hold;
    hold = null;
    if (!moving) return;
    cancelAnimationFrame(frame);
    const [now, slot] = [el.style.transform, placeOf(el)];
    const to = all.indexOf(el);
    el.style.transform = '';
    el.classList.remove('is-held');
    list.classList.remove('is-moving');
    if (stays) {
      arrange(null);
      list.prepend(...all);
    } else glide(() => arrange(null), el);
    const rest = placeOf(el);
    if (!CALM.matches) el.animate([{ transform: `${shift(slot.x - rest.x, slot.y - rest.y)} ${now}` }, { transform: 'none' }], GLIDE);
    // Letting go of it isn't pressing it.
    const quiet = (event) => (event.preventDefault(), event.stopPropagation());
    el.addEventListener('click', quiet, { capture: true, once: true });
    setTimeout(() => el.removeEventListener('click', quiet, { capture: true }), 60);
    if (stays && to !== from) onMove(from, to);
  }

  list.addEventListener('pointerdown', (event) => {
    const el = event.target.closest(item);
    const all = items();
    if (!all.includes(el) || all.length < 2 || hold?.moving || !event.isPrimary || event.button || event.target.closest('[data-still]')) return;
    if (event.pointerType === 'touch' && !event.target.closest(handle)) return;
    hold = { el, all, from: all.indexOf(el), x: event.clientX, y: event.clientY, start: { x: event.clientX + scrollX, y: event.clientY + scrollY }, home: placeOf(el), moving: false, over: null };
  });
  list.addEventListener('pointermove', (event) => {
    if (!hold || !event.isPrimary) return;
    // It was let go somewhere else, before it began to move.
    if (!event.buttons) return void (hold = null);
    [hold.x, hold.y] = [event.clientX, event.clientY];
    if (!hold.moving) {
      if (Math.hypot(hold.x + scrollX - hold.start.x, hold.y + scrollY - hold.start.y) < SLACK) return;
      hold.moving = true;
      hold.el.setPointerCapture(event.pointerId);
      hold.el.classList.add('is-held');
      list.classList.add('is-moving');
      hold.frame = requestAnimationFrame(goAlong);
    }
    follow();
  });
  list.addEventListener('pointerup', () => hold && leave(true));
  list.addEventListener('pointercancel', () => hold && leave(false));
  // A text or a picture that the browser drags on its own would take the hand away.
  list.addEventListener('dragstart', (event) => event.preventDefault());

  list.addEventListener('keydown', (event) => {
    if (/^Esc/.test(event.key) && hold?.moving) return leave(false);
    const grip = event.target.closest(handle);
    const all = items();
    const from = all.indexOf(grip?.closest(item));
    const to = { Home: 0, End: all.length - 1 }[event.key] ?? from + (STEP[event.key] ?? NaN);
    if (from < 0 || Number.isNaN(to)) return;
    event.preventDefault();
    if (to < 0 || to >= all.length || to === from) return;
    glide(() => (to > from ? all[to].after(all[from]) : all[to].before(all[from])));
    grip.focus();
    onMove(from, to);
  });

  return { get busy() { return hold?.moving === true; } };
}
