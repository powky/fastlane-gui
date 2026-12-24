// The question that opens over the page. On a computer it is a window; on a phone, a sheet that comes up from the bottom
// and leaves by pulling it down. How it comes and goes is in the styles: here is what the finger does.

import { $ } from './dom.js';

const PHONE = matchMedia('(max-width: 780px)');
const CALM = matchMedia('(prefers-reduced-motion: reduce)');
/** What a finger moves before it means to pull. */
const SLACK = 8;

/** Moves something to its place from where it is and with the speed that it has, without going past it. */
function spring(from, to, speed, onFrame, onEnd) {
  const pull = (2 * Math.PI) / 0.34;
  const [away, push] = [from - to, speed + pull * (from - to)];
  const start = performance.now();
  let frame = requestAnimationFrame(function step(now) {
    const t = (now - start) / 1000;
    const left = (away + push * t) * Math.exp(-pull * t);
    const over = t > 1 || (t > 0.1 && Math.abs(left) < 0.5);
    onFrame(over ? to : to + left);
    if (over) return onEnd?.();
    frame = requestAnimationFrame(step);
  });
  return () => cancelAnimationFrame(frame);
}

/** Up there is nothing more: it gives in a little, and less the more it is pulled. */
const resist = (over, size) => (over * size * 0.3) / (size + 0.3 * Math.abs(over));

/** Lets the sheet be pulled down by its head, which is all that doesn't scroll. */
function followFinger(dialog) {
  let stop = null;
  let hold = null;
  let y = 0;

  const put = (value) => {
    y = value;
    dialog.style.transform = `translateY(${value}px)`;
    dialog.style.setProperty('--seen', String(Math.max(0, 1 - Math.max(0, value) / dialog.offsetHeight)));
  };
  const rest = () => {
    dialog.classList.remove('held');
    dialog.style.transform = '';
    dialog.style.removeProperty('--seen');
  };
  dialog.addEventListener('close', rest);

  dialog.addEventListener('pointerdown', (event) => {
    if (!PHONE.matches || !event.isPrimary || event.button || !event.target.closest('.grabber, .ask > header, .ask > .lead')) return;
    // It may still be on its way: it is taken from where it is seen.
    stop?.();
    const now = new DOMMatrix(getComputedStyle(dialog).transform).m42;
    hold = { from: event.clientY, at: now, moves: [[event.timeStamp, event.clientY]], pulling: now > 1 };
    if (hold.pulling) dialog.classList.add('held');
    dialog.setPointerCapture(event.pointerId);
  });
  dialog.addEventListener('pointermove', (event) => {
    if (!hold) return;
    const moved = event.clientY - hold.from;
    if (!hold.pulling) {
      if (Math.abs(moved) < SLACK) return;
      hold.pulling = true;
      hold.from = event.clientY;
      dialog.classList.add('held');
    }
    hold.moves = [...hold.moves, [event.timeStamp, event.clientY]].filter(([time]) => event.timeStamp - time < 100);
    const wanted = hold.at + event.clientY - hold.from;
    put(wanted < 0 ? resist(wanted, dialog.offsetHeight) : wanted);
  });
  const release = (event) => {
    if (!hold) return;
    const { moves, pulling } = hold;
    hold = null;
    if (!pulling) return;
    const [[since, first]] = moves;
    const speed = event.timeStamp > since ? ((event.clientY - first) / (event.timeStamp - since)) * 1000 : 0;
    // Where it would end up on its own decides, and not where the finger let it go.
    const leaves = event.type === 'pointerup' && y + speed * 0.499 > dialog.offsetHeight / 2;
    const end = leaves ? dialog.offsetHeight : 0;
    const done = () => (leaves ? dialog.close() : rest());
    if (CALM.matches) return done();
    stop = spring(y, end, speed, put, done);
  };
  dialog.addEventListener('pointerup', release);
  dialog.addEventListener('pointercancel', release);
}

let ready = false;
/** What the question that is open has to do when it leaves, and the control that opened it. */
let leave = null;
let from = null;

/** Opens the question with that content. `onClose` runs when it leaves, however it does. */
export function openDialog(content, onClose = null) {
  const dialog = $('#dialog');
  if (!ready) {
    ready = true;
    // It takes the focus itself. Its first control would show up marked, as if somebody had chosen it.
    dialog.tabIndex = -1;
    dialog.autofocus = true;
    followFinger(dialog);
    // Pressing outside closes it. Selecting a text and letting go of the mouse outside, doesn't.
    let pressed = null;
    dialog.addEventListener('pointerdown', (event) => (pressed = event.target));
    dialog.addEventListener('click', (event) => event.target === dialog && pressed === dialog && dialog.close());
  }
  // One can open another in its place, as the installation of what it lacks.
  if (!dialog.open) from = document.activeElement?.dataset.key ?? null;
  leave?.();
  leave = onClose;
  const grabber = document.createElement('div');
  grabber.className = 'grabber';
  dialog.replaceChildren(grabber, content);
  dialog.setAttribute('aria-label', content.querySelector('h2')?.textContent ?? '');
  dialog.onclose = () => {
    if (dialog.open) return;
    leave?.();
    leave = null;
    // The page may have been drawn again underneath: whoever opened it goes back to the same button, even if it is a new one.
    const lost = document.activeElement === document.body || dialog.contains(document.activeElement);
    if (from && lost) $(`[data-key="${CSS.escape(from)}"]`)?.focus({ preventScroll: true });
  };
  dialog.showModal();
  // Not every browser looks at its `autofocus`.
  dialog.focus({ preventScroll: true });
  return dialog;
}
