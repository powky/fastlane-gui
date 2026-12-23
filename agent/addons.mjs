// What each add-on changes: only the environment of a run. So it works the same for a ready-made action and for a lane
// or a script of the project, and turning it off leaves nothing behind.

import fs from 'node:fs';
import path from 'node:path';

import { ADDONS, addonsFor } from '../shared/addons.mjs';
import { writeFile } from './config.mjs';

const atLeast = (version, big, small) => {
  const [a, b = 0] = String(version ?? '0').split('.').map(Number);
  return a > big || (a === big && b >= small);
};

/** A line of GRADLE_OPTS, which gradlew splits as a shell would. */
const gradle = (env, ...options) => ({ GRADLE_OPTS: [env.GRADLE_OPTS, ...options].filter(Boolean).join(' ') });

const EFFECT = {
  ccache({ env, tools, top, on }) {
    const { ccache } = tools;
    if (!ccache) return {};
    return {
      // Before 4.8 it stumbles on React Native, which already puts one in front of the compiler.
      ...(atLeast(ccache.version, 4, 8) ? { CMAKE_C_COMPILER_LAUNCHER: ccache.path, CMAKE_CXX_COMPILER_LAUNCHER: ccache.path } : {}),
      // The same code in your folder and in the copy of a branch is the same for the cache.
      CCACHE_BASEDIR: top,
      CCACHE_NOHASHDIR: '1',
      // Without this it leaves out what uses precompiled headers, which is most of React Native.
      CCACHE_SLOPPINESS: env.CCACHE_SLOPPINESS || 'pch_defines,time_macros,include_file_mtime,include_file_ctime',
      ...(on.has('xcode-cache') ? {} : { USE_CCACHE: '1' }),
    };
  },
  'gradle-cache': ({ env }) => gradle(env, '-Dorg.gradle.caching=true', '-Dorg.gradle.parallel=true'),
  'gradle-memory': ({ env }) => gradle(env, '"-Dorg.gradle.jvmargs=-Xmx4g -XX:MaxMetaspaceSize=1g"'),
  'phone-processors': () => ({ ORG_GRADLE_PROJECT_reactNativeArchitectures: 'armeabi-v7a,arm64-v8a' }),
  'xcode-cache'({ env, base }) {
    // xcodebuild adds this file to every build, whoever starts it.
    const file = path.join(base, 'xcode-cache.xcconfig');
    const own = env.XCODE_XCCONFIG_FILE && env.XCODE_XCCONFIG_FILE !== file ? `#include "${env.XCODE_XCCONFIG_FILE}"\n` : '';
    const text = `${own}COMPILATION_CACHE_ENABLE_CACHING = YES\n`;
    if (!fs.existsSync(file) || fs.readFileSync(file, 'utf8') !== text) writeFile(file, text);
    return { XCODE_XCCONFIG_FILE: file };
  },
  // The lanes do this one: see expo_prebuild in the Fastfile.
  'keep-native': () => ({}),
};

export const isOn = (app, id) => app.addons[id] === true;

/** The environment with the add-ons that an app has on. `top` is where the code that is going to be built starts. */
export function addonsEnv(app, { env, base, top, toolbox }) {
  const on = new Set(Object.keys(ADDONS).filter((id) => isOn(app, id)));
  let out = env;
  for (const id of on) out = { ...out, ...EFFECT[id]({ env: out, base, top, on, tools: toolbox.known?.tools ?? {} }) };
  return out;
}

/** How each add-on is for an app: on, suggested, or not wanted, and the program it still needs. */
export function addonsOf(app, project, known) {
  if (!project) return [];
  const mac = { memory: known?.memory ?? 0, xcode: Number(known?.xcodes?.[0]?.version.split('.')[0]) || 0 };
  return addonsFor({ kind: project.kind, platforms: project.platforms, recipes: app.actions.some((action) => action.recipe) }, mac).map((id) => ({
    id, on: isOn(app, id), dismissed: app.addons[id] === false, missing: ADDONS[id].needs && !known?.tools?.[ADDONS[id].needs] ? ADDONS[id].needs : null,
  }));
}
