// What the DNS of a domain says, asked to the servers that decide it and not to the ones that everybody uses. Those remember:
// a name that is asked for before its record is there stays as one that doesn't exist for up to an hour, on the phone of
// whoever is waiting for it too.

import { Resolver } from 'node:dns/promises';

/** Who is asked for what is surely there already. Another one, for a network that only lets its own answer. */
const OTHERS = process.env.FASTLANE_GUI_DNS?.split(',').filter(Boolean) ?? null;

/** Asks some servers: a list, which is empty when there is nothing, or null when nobody answers. */
function asking(servers) {
  const resolver = new Resolver({ timeout: 3000, tries: 2 });
  resolver.setServers(servers);
  return (name, type) => resolver.resolve(name, type).catch((error) => (['ENODATA', 'ENOTFOUND'].includes(error.code) ? [] : null));
}
const usual = asking(OTHERS ?? ['1.1.1.1', '8.8.8.8']);

/** «com.do», «co.uk»…: what is under one of these is a domain by itself. */
const SHARED = /^(com?|net|org|edu|gob|gov|mil|ac|or|ne|web|art|sld|nom|info|ltd|plc|me|id)\.[a-z]{2}$/;

/** Who keeps the DNS of a domain, by the name of its servers: it is where a person has to go. */
const PLACES = [
  [/\.ns\.cloudflare\.com$/, 'Cloudflare'], [/\.domaincontrol\.com$/, 'GoDaddy'], [/\.registrar-servers\.com$/, 'Namecheap'], [/\.(dns-parking|hostinger)\.com$/, 'Hostinger'], [/\.awsdns-/, 'Amazon Route 53'],
  [/\.(squarespacedns|googledomains)\.com$/, 'Squarespace'], [/\.digitalocean\.com$/, 'DigitalOcean'], [/\.vercel-dns\.com$/, 'Vercel'], [/\.porkbun\.com$/, 'Porkbun'], [/\.duckdns\.org$/, 'DuckDNS'], [/\.(ovh|anycast\.me)/, 'OVH'], [/\.hetzner\./, 'Hetzner'],
];

/** The domain that a name is of: { zone, place, host, ask }. `host` is how its record is called there. Null when there is none. */
export async function domainOf(name) {
  const parts = name.split('.');
  for (let i = 1; i < parts.length; i++) {
    // Only what is over the name is asked for here, and never the name itself.
    const over = parts.slice(i).join('.');
    const isItself = !over.includes('.') || SHARED.test(over);
    const zone = isItself ? parts.slice(i - 1).join('.') : over;
    const servers = await usual(zone, 'NS');
    if (servers?.length) {
      const addresses = OTHERS ?? (await Promise.all(servers.slice(0, 4).map((one) => usual(one, 'A')))).flatMap((list) => list?.slice(0, 1) ?? []);
      return { zone, place: PLACES.find(([shape]) => servers.some((one) => shape.test(one.toLowerCase())))?.[1] ?? null, host: name === zone ? '@' : name.slice(0, -zone.length - 1), ask: addresses.length ? asking(addresses) : async () => null };
    }
    if (isItself) return null;
  }
  return null;
}

/** Where a name goes now: { to, six }. `to` are its addresses, or null when its servers don't answer, and `six` the ones of IPv6. */
export async function goesTo(name, { ask }) {
  const [to, six] = [await ask(name, 'A'), await ask(name, 'AAAA')];
  if (to?.length || to === null) return { to, six: six ?? [] };
  // It can be another name for a third one, like the ones that follow an address that changes.
  const [other] = (await ask(name, 'CNAME')) ?? [];
  return { to: other ? (await usual(other, 'A')) ?? [] : [], six: six ?? [] };
}
