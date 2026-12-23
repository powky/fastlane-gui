// The ways to make a build faster, which each app turns on if it wants to. This is how each one looks and when it is
// worth suggesting. What it changes is in agent/addons.mjs: always the environment of the run, never the project.

export const ADDONS = {
  ccache: {
    label: 'ccache', needs: 'ccache', kinds: ['expo', 'react-native', 'flutter', 'capacitor', 'android'], platforms: ['android'], native: true,
    description: "Remembers the C and C++ that was already compiled, so a clean build doesn't compile it again.",
    gain: 'The most of all in apps with native modules: compiling them goes from minutes to seconds.',
  },
  'gradle-cache': {
    label: 'Gradle cache', needs: null, kinds: ['expo', 'react-native', 'flutter', 'capacitor', 'multiplatform', 'android', 'native'], platforms: ['android'],
    description: 'Gradle keeps what each step left and reuses it, also after a clean build, and runs steps at the same time.',
    gain: 'Every module that did not change is skipped.',
  },
  'gradle-memory': {
    label: 'More memory for Gradle', needs: null, kinds: ['expo', 'react-native', 'flutter', 'capacitor', 'multiplatform', 'android', 'native'], platforms: ['android'], memory: 16,
    description: 'Gives Gradle 4GB instead of the usual 2GB. With too little it stops to tidy up, or falls and starts over.',
    gain: 'It shows in big apps, in the steps that shrink the code.',
  },
  'phone-processors': {
    label: 'Only phone processors', needs: null, kinds: ['expo', 'react-native'], platforms: ['android'],
    description: "Doesn't build for x86, which only emulators on Intel computers and a few Chromebooks use.",
    gain: 'Takes away half of the native compiling. Google Play stops offering the app to those devices.',
  },
  'keep-native': {
    label: 'Keep the native folder', needs: null, kinds: ['expo'], platforms: ['android', 'ios'], recipes: true,
    description: "Regenerates android/ and ios/ only when something native changed, and doesn't throw away what was compiled.",
    gain: 'When only JavaScript changed, almost everything is already built.',
  },
  'xcode-cache': {
    label: 'Xcode compilation cache', needs: null, kinds: ['expo', 'react-native', 'flutter', 'capacitor', 'multiplatform', 'xcode', 'native'], platforms: ['ios'], xcode: 26,
    description: 'Xcode remembers the Swift, C and Objective-C that it already compiled, also after a clean build or on another branch.',
    gain: 'The second archive of the same code compiles almost nothing.',
  },
};

/** The add-ons that make sense for a project. `mac` is what is known of the Mac: { memory, xcode }. */
export function addonsFor({ kind, platforms = [], recipes = false }, mac = {}) {
  return Object.entries(ADDONS)
    .filter(([, addon]) => addon.kinds.includes(kind) && addon.platforms.some((platform) => platforms.includes(platform)))
    .filter(([, addon]) => (!addon.recipes || recipes) && (!addon.memory || (mac.memory ?? 0) >= addon.memory) && (!addon.xcode || (mac.xcode ?? 0) >= addon.xcode))
    .map(([id]) => id);
}
