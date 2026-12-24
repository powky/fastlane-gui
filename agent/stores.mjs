// What people have now, asked to each store: the version, its build number and what its notes said. Nothing changes
// there. Google Play needs the service account of the app, and opens a draft that is thrown away. The App Store says it
// to anybody.

import { withDraft } from './google.mjs';
import { ask } from './web.mjs';

/** The first country is the one of this Mac: an app can be for sale only there. */
const COUNTRIES = ['us'];

/** What is in the production track: { version, build, notes, language }, or null when there is nothing yet. */
export const onGooglePlay = (id, keyFile) =>
  withDraft(id, keyFile, async ({ get }) => {
    const { releases = [] } = await get('tracks/production');
    // One that is only reaching some people is still not what most of them have.
    const live = releases.filter((release) => release.status === 'completed' && release.versionCodes?.length).at(-1);
    if (!live) return null;
    const note = live.releaseNotes?.[0];
    return { version: /\d+(?:\.\d+)+/.exec(live.name ?? '')?.[0] ?? null, build: Math.max(...live.versionCodes.map(Number)), notes: note?.text ?? null, language: note?.language ?? null, at: null };
  });

/** What the App Store shows to anybody: { version, notes, at }, or null when it isn't there. */
export async function onAppStore(id, countries = COUNTRIES) {
  for (const country of new Set(countries)) {
    const { results } = await ask(`https://itunes.apple.com/lookup?bundleId=${encodeURIComponent(id)}&country=${encodeURIComponent(country)}`);
    const [found] = results ?? [];
    if (found?.version) return { version: String(found.version), build: null, notes: found.releaseNotes ?? null, language: null, at: Date.parse(found.currentVersionReleaseDate) || null };
  }
  return null;
}
