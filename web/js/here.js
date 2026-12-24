// Where this browser is: on the Mac itself, which is the only place where a window of macOS is seen, or on another device.

import { S } from './state.js';

/** Whether the page was opened by a name that only works on the computer that it is on. */
export const isLocal = () => /^(.+\.)?localhost$|^127\.0\.0\.1$|^\[::1\]$/.test(location.hostname);

/** Whether what builds has windows. Somebody on another device doesn't see them, but can go there. */
export const isMac = () => S.agent.platform !== 'linux';
/** Whether somebody here would see a window to choose a file or a folder. */
export const hasWindow = () => isMac() && isLocal();
