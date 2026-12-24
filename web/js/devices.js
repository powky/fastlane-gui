// The iPhones that the Mac knows, to register one: nobody knows a UDID by heart. Choosing one writes its name and its
// number in the fields of the question, which can also be written by hand.

import { api } from './api.js';
import { button, h, icon, raw, swap } from './dom.js';

/** The list. It goes in the same form as the fields that it writes in: `name` and `udid`, in the `data-input` of each one. */
export function devicePicker() {
  const list = h('div', { class: 'device-list' });
  const state = h('p', { class: 'sub', role: 'status' });
  const again = button('Look again', { kind: 'link', small: true, hidden: true, onclick: () => look() });
  const el = h('div', { class: 'devices' }, list, h('div', { class: 'device-state' }, state, again));

  const fieldOf = (id) => el.closest('form')?.querySelector(`[data-input="${id}"]`)?.querySelector('input');
  const write = (id, text) => {
    const field = fieldOf(id);
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true }));
  };
  /** Which one of the list is written, if it is any of them. */
  const mark = () => list.querySelectorAll('input').forEach((one) => (one.checked = one.value === fieldOf('udid')?.value.trim()));

  const row = (one) => h('label', { class: 'device' },
    h('input', { type: 'radio', name: 'device', value: one.udid, onchange: () => (write('name', one.name), write('udid', one.udid)) }),
    h('span', { class: 'main' }, h('span', { class: 'strong' }, raw(one.name)), h('span', { class: 'sub' }, raw(one.model), one.connected && [raw(' · '), 'connected now'])));

  let asking = false;
  async function look() {
    if (asking) return;
    asking = true;
    swap(state, icon('spinner', 'spin'), 'Asking your Mac which ones it knows');
    try {
      const { devices, xcode } = await api.get('/api/devices');
      swap(list, devices.length > 0 && h('fieldset', {}, h('legend', {}, 'The ones that your Mac knows'), devices.map(row)));
      swap(state, !devices.length && (xcode ? 'Your Mac knows no iPhone yet. Connect one with its cable, unlock it, and tap “Trust” on it.' : "Only Xcode knows which iPhones there are, and your Mac doesn't have it."));
      // Without Xcode the answer would be the same again.
      again.hidden = !xcode;
      mark();
      el.closest('form')?.addEventListener('input', mark);
    } catch (error) {
      swap(state, error.message);
      again.hidden = false;
    }
    asking = false;
  }
  look();
  return el;
}
