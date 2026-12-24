// A QR code on the page: something for the camera of a phone, which is how it gets an address without writing it.

import { qr } from '../shared/qr.mjs';
import { t } from '../shared/i18n.mjs';

const SVG = 'http://www.w3.org/2000/svg';
/** The light border that a camera needs around it, in squares. */
const EDGE = 3;

/** An element with the code of that text. `label` says what it is for to whoever doesn't see it. */
export function qrCode(text, label) {
  const code = qr(text);
  const size = code.length + EDGE * 2;
  const make = (tag, props) => {
    const el = document.createElementNS(SVG, tag);
    for (const [name, value] of Object.entries(props)) el.setAttribute(name, value);
    return el;
  };
  const svg = make('svg', { viewBox: `0 0 ${size} ${size}`, class: 'qr', role: 'img', 'aria-label': t(label), 'shape-rendering': 'crispEdges' });
  // Always dark over light, also when the page is dark: not every camera reads it the other way around.
  svg.append(make('rect', { width: size, height: size, fill: '#fff' }), make('path', { fill: '#14171f', d: code.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x + EDGE} ${y + EDGE}h1v1h-1z` : ''))).join('') }));
  return svg;
}
