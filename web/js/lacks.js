// What to do from the page when a program is missing: its installation, the page where it is, or the command for a terminal.

import { t } from '../shared/i18n.mjs';
import { button, copyText, h, icon } from './dom.js';
import { S } from './state.js';

/** The button that goes in the place of «Publish». `ask` opens the question of an action, and `of` is what it was for. */
export function lackButton(tools, ask, { kind = 'primary', small = false, of = null } = {}) {
  const named = (label) => ({ 'aria-label': of && `${t(label)}: ${t(of)}`, data: { key: `lack-${of ?? tools[0].id}` } });
  const id = tools.length === 1 ? `install-${tools[0].id}` : 'install-missing';
  const going = S.active.find((run) => run.app === S.mac?.id && [id, 'install-missing'].includes(run.action));
  if (going) return h('a', { class: `btn quiet ${small ? 'small' : ''}`.trim(), href: `#/run/${going.id}`, ...named('Installing') }, icon('spinner', 'spin'), 'Installing');
  const action = tools.every((tool) => tool.installs) && S.mac?.actions.find((one) => one.id === id);
  if (action) return button(action.label, { icon: 'download', kind, small, onclick: () => ask(S.mac, action), ...named(action.label) });
  const byHand = tools.find((tool) => !tool.installs) ?? tools[0];
  if (byHand.link) return h('a', { class: `btn ${kind} ${small ? 'small' : ''}`.trim(), href: byHand.link, target: '_blank', rel: 'noreferrer', ...named(`Get ${byHand.label}`) }, `Get ${byHand.label}`, icon('link'));
  // The licenses of the Android SDK are read and accepted by a person, in a terminal.
  return button('Copy the command', { icon: 'copy', kind, small, onclick: () => copyText('fastlane-gui doctor --fix'), ...named('Copy the command') });
}
