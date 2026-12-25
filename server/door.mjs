// The door: each way to get into the panel, and what it leaves. Whoever gets in leaves with a token, and nothing else opens
// anything: the page is only a page, that anybody can read on GitHub, and what is yours is asked for with that token. It is
// random, it goes in a header, here there is only a print of it, and it is closed from Settings.
//
// The first password is created with a link that only the Mac can make. Until there is one nobody is in, not even with a
// token of before. After it there are more ways: a passkey, a code for the camera of a phone, and the one that gets back in
// when the password is forgotten. And one more step for whoever wants it: the numbers of an app.
//
// What changes any of this asks who it is again: a page that somebody left open doesn't make another way in. And with another
// password, what was made with the one of before opens nothing: whoever knew it could have left themselves another way in.

import { randomBytes, timingSafeEqual } from 'node:crypto';
import net from 'node:net';

import {
  Attempts, checkPassword, CODE_LIFE, Codes, deviceName, hashPassword, HOUSE, IDLE, isEasy, isOldHash, MIN_PASSWORD, momentOf, newRecovery, newSecret, newToken, recoveryPrint, STREET, USUAL_IDLE,
} from './auth.mjs';
import { HttpError, readJson } from './http.mjs';
import { Challenges, checkSigned, readNew } from './passkeys.mjs';

/** For how long somebody is who they said they are, for what asks it again. */
const SURE = 5 * 60e3;
/** Each password that is checked takes 32MB and a while of a processor: from outside, only a couple at a time. */
const MOST_CHECKING = 2;
const MOST_PASSKEYS = 50;
/** A password is a few letters: whoever takes longer to send it only wants the place. */
const SHORT = [4096, 10_000];
const NONE = 'There is no password yet. The first one is created from your Mac, with: fastlane-gui open';

const howLong = (wait) => (wait < 60 ? `${wait}s` : `${Math.ceil(wait / 60)}min`);
const tooMany = (wait) => `Too many tries: wait ${howLong(wait)}`;

/**
 * `reach` says how people get here, and `remote` the way in from outside. `nameOf` and `comesFrom` say by which name and from
 * where a request comes. `onClosed` hears which sessions are left when some are closed, and `about` is what else Settings
 * reads together with who is in.
 */
export function createDoor({ store, browsers, reach, remote, nameOf, comesFrom, onClosed, about, now }) {
  const attempts = new Attempts(now);
  const codes = new Codes(now);
  const challenges = new Challenges(now);
  /** Until when each session is sure to be of its owner. */
  const sure = new Map();
  /** The secret that somebody is putting in the app of their phone, until it says its first numbers. */
  const pending = new Map();
  let checking = 0;

  const kept = (name) => JSON.parse(store.setting(name) ?? 'null');
  const keep = (name, value) => store.setSetting(name, JSON.stringify(value));
  const hasPassword = () => store.setting('password') !== null;
  const idle = () => (Object.hasOwn(IDLE, store.setting('idle') ?? '') ? store.setting('idle') : USUAL_IDLE);

  // The ones that were opened when a panel could be without a password.
  if (!hasPassword()) store.dropOtherSessions(null);

  /**
   * How to get in changed, or who is in: Settings says it, and it has to be true at once. `came` is a device that just signed
   * in from outside, or with a code of this page: whoever has it open knows it at that moment, and can close it.
   */
  const tell = (came = null) => browsers.send({ type: 'door', hasPassword: hasPassword(), reach: reach(), ...(came ? { came } : {}) });

  /** Closes sessions, and with them what they still had open: their streams, their downloads and the links to them. */
  function closeSessions(drop) {
    const ok = drop() !== false;
    const alive = new Set(store.sessions().map((session) => session.id));
    browsers.keepOnly(alive);
    codes.keepOnly(alive);
    for (const list of [sure, pending]) for (const id of [...list.keys()]) if (!alive.has(id)) list.delete(id);
    onClosed(alive);
    return { ok };
  }

  /** Who is asking: { kind: 'mac' }, { kind: 'web', session } or null. */
  function identify(req, { near }) {
    const token = /^Bearer ([\w-]{20,100})$/.exec(req.headers.authorization ?? '')?.[1];
    if (!token) return null;
    // The Mac comes from this same computer: through its socket, or at the end of its tunnel. Nobody from outside is the Mac.
    if (near && store.tokenName(token)) return { kind: 'mac' };
    const session = hasPassword() ? store.session(token) : null;
    if (!session) return null;
    if (now() - session.seenAt > IDLE[idle()]) {
      closeSessions(() => store.dropSession(session.id));
      return null;
    }
    store.useSession(session);
    return { kind: 'web', session: session.id };
  }

  /** The ones that nobody used for that long are closed, also with their page still open. */
  function tidyUp() {
    const over = store.sessions().filter(({ seenAt }) => now() - seenAt > IDLE[idle()]);
    if (over.length) closeSessions(() => over.forEach(({ id }) => store.dropSession(id)));
  }

  /**
   * The last step of all the ways: that device is in, and leaves with its token. It takes a moment to get here, and in that
   * moment the way that it came by can have been closed.
   */
  function enter(req, from, how) {
    comesFrom(req);
    attempts.succeed(from.address);
    const token = newToken();
    const device = deviceName(req.headers['user-agent']);
    const id = store.addSession(token, device, { place: from.outside ? 'outside' : null, how });
    // Whoever came with a code said nothing that only its owner knows.
    if (how !== 'device') sure.set(id, now() + SURE);
    tell(from.outside || how === 'device' ? { device, how, outside: from.outside } : null);
    return { token };
  }

  /**
   * Looks at something that somebody could be guessing: a few wrong ones make their address wait. Of the ones that something
   * else brings, their address is only what that says, so together they have a limit too.
   */
  async function look(from, isRight, wrong) {
    const { address, outside } = from;
    const wait = attempts.wait(address);
    if (wait) throw new HttpError(429, tooMany(wait));
    const all = groupOf(from) ? attempts.wait(groupOf(from)) : 0;
    if (all) throw new HttpError(429, outside ? `Too many wrong tries from outside: wait ${howLong(all)}. At home, or on the Mac, you can get in now` : tooMany(all));
    if (outside && checking >= MOST_CHECKING) throw new HttpError(429, 'Others are signing in right now: try again in a moment');
    // Counted before checking it: many guesses sent at once don't get past the limit.
    attempts.fail(address);
    checking += outside ? 1 : 0;
    try {
      if (await isRight()) return;
    } finally {
      checking -= outside ? 1 : 0;
    }
    refuse(from, wrong);
  }
  const groupOf = ({ passed, outside }) => (outside ? STREET : passed ? HOUSE : null);
  function refuse(from, wrong, more = {}) {
    if (groupOf(from)) attempts.fail(groupOf(from));
    throw new HttpError(401, wrong, more);
  }

  /** The same from inside: whoever has a session that isn't theirs doesn't get to guess the password from it either. */
  async function own({ session }, password) {
    const who = `session ${session}`;
    const wait = attempts.wait(who);
    if (wait) throw new HttpError(429, tooMany(wait));
    const stored = store.setting('password');
    if (!stored) throw new HttpError(401, 'Sign in first');
    attempts.fail(who);
    if (!isWritten(password) || !(await checkPassword(password, stored))) throw new HttpError(403, "That isn't the password");
    attempts.succeed(who);
  }

  /** What somebody sends, or looking at a password, takes a moment, and in that moment that session can have been closed. */
  function stillIn({ session }) {
    if (!store.sessions().some(({ id }) => id === session)) throw new HttpError(401, 'Sign in first');
  }

  /** What makes another way in, or takes one out, is for its owner: a session isn't enough. The Mac is its owner. */
  function onlySure(who) {
    if (who.kind !== 'mac' && !((sure.get(who.session) ?? 0) > now())) throw new HttpError(403, 'First, show that it is you', { prove: true });
  }

  // ── the password ──────────────────────────────────────────────────────────

  const isWritten = (password) => typeof password === 'string' && password.length > 0 && password.length <= 200;
  function checkNew(password) {
    if (typeof password !== 'string' || password.length < MIN_PASSWORD || password.length > 200) throw new HttpError(400, `Use at least ${MIN_PASSWORD} characters`);
    if (isEasy(password)) throw new HttpError(400, 'That one is among the first that anybody would try. Use another one');
  }
  function keepPassword(print) {
    store.setSetting('password', print);
    store.setSetting('password-at', String(now()));
  }
  /**
   * Another password in the place of the one that there was. What was made with that one goes with it: the code to get back
   * in is another one, and the passkeys are out unless their owner says that they are all theirs.
   */
  function changePassword(print, { keepPasskeys = false } = {}) {
    keepPassword(print);
    if (keepPasskeys !== true) dropPasskeys();
    return makeRecovery();
  }
  const dropPasskeys = () => store.passkeys().forEach(({ id }) => store.dropPasskey(id));
  function makeRecovery() {
    const code = newRecovery();
    keep('recovery', { print: recoveryPrint(code).toString('base64url'), at: now() });
    return code;
  }

  // ── passkeys ──────────────────────────────────────────────────────────────

  /** The name that a passkey is of, which is the one that the page has now. */
  function placeOf(req) {
    const name = nameOf(req);
    if (net.isIP(name.replace(/^\[|\]$/g, ''))) throw new HttpError(409, 'A passkey takes a name with HTTPS, and not an address made of numbers');
    return name;
  }

  /** Whether a page at that address is this one: with HTTPS and its name, or on the computer itself. */
  const isOurs = (req, { byRemote }) => (origin) => {
    if (typeof origin !== 'string' || !URL.canParse(origin)) return false;
    const { protocol, hostname, host } = new URL(origin);
    if (hostname !== nameOf(req)) return false;
    if (protocol === 'https:') return !byRemote || origin === remote().address;
    return protocol === 'http:' && /^([\w-]+\.)*localhost$/.test(hostname) && host === String(req.headers.host).toLowerCase();
  };

  /** Checks what a passkey signed. It can be a device that somebody took out: then it isn't here any more. */
  function checkPasskey(req, from, body) {
    const place = placeOf(req);
    const known = typeof body?.id === 'string' ? store.passkey(body.id) : null;
    if (known?.place !== place) throw new HttpError(401, "The panel doesn't know that passkey any more. Use the password");
    store.usePasskey(known.id, checkSigned(body, known, { place, isOurs: isOurs(req, from), takes: (one) => challenges.use('get', one) }));
  }

  /** The same for all of them, so a device keeps one for this panel and not one more each time. */
  function owner() {
    if (!store.setting('owner')) store.setSetting('owner', randomBytes(16).toString('base64url'));
    return store.setting('owner');
  }

  /** What there is to get in with. Nothing of this opens anything. */
  function access(req) {
    const [second, recovery] = [kept('second'), kept('recovery')];
    return {
      password: hasPassword() ? { at: Number(store.setting('password-at')) || null } : null,
      passkeys: store.passkeys().map(({ id, name, place, addedAt, usedAt }) => ({ id, name, place, addedAt, usedAt, here: place === nameOf(req) })),
      second: second && { at: second.at }, recovery: recovery && { at: recovery.at }, idle: idle(),
    };
  }

  /** What the page of the door needs to know. */
  const seen = (req, who) => ({ ok: who !== null, hasPassword: hasPassword(), passkey: hasPassword() && store.passkeys().some(({ place }) => place === nameOf(req)), recovery: kept('recovery') !== null });

  const routes = [
    ['GET', '/api/session', 'anyone', ({ req, who }) => seen(req, who)],

    // ── getting in ──────────────────────────────────────────────────────────

    ['POST', '/api/start', 'anyone', async ({ req, from }) => {
      if (from.outside) throw new HttpError(403, 'The first password is created on your Mac, or in your network');
      const { code, password } = await readJson(req, ...SHORT);
      if (hasPassword()) throw new HttpError(409, 'The panel has a password already: sign in with it');
      if (!codes.has('first', code)) throw new HttpError(401, 'That link was used already, or its time is over. Open another one with: fastlane-gui open');
      checkNew(password);
      const print = await hashPassword(password);
      // It takes a moment to make, and in that moment somebody else could have created it.
      if (hasPassword() || !codes.use('first', code)) throw new HttpError(409, 'The panel has a password already: sign in with it');
      keepPassword(print);
      return { ...enter(req, from, 'password'), recovery: makeRecovery() };
    }],
    ['POST', '/api/login', 'anyone', async ({ req, from }) => {
      const stored = store.setting('password');
      if (!stored) throw new HttpError(409, NONE);
      const { password, numbers } = await readJson(req, ...SHORT);
      await look(from, () => isWritten(password) && checkPassword(password, stored), "That isn't the password");
      const second = kept('second');
      if (second && numbers === undefined) {
        // It isn't a wrong one: it goes half way.
        attempts.giveBack(from.address);
        throw new HttpError(401, 'Now, the numbers that your app says', { needs: 'numbers' });
      }
      if (second) {
        const moment = momentOf(second.secret, numbers, { now: now(), last: second.last });
        if (moment === null) refuse(from, "Those aren't the numbers of now. Wait for the next ones", { needs: 'numbers' });
        // Whoever saw them being written can't use them again.
        keep('second', { ...second, last: moment });
      }
      const again = isOldHash(stored) ? await hashPassword(password) : null;
      // Checking it takes a moment, and in that moment it could be changed: the old one no longer opens anything.
      if (store.setting('password') !== stored) throw new HttpError(401, "That isn't the password");
      if (again) store.setSetting('password', again);
      return enter(req, from, 'password');
    }],
    ['POST', '/api/passkey', 'anyone', ({ req }) => ({ challenge: challenges.create('get'), place: placeOf(req) })],
    ['POST', '/api/login/passkey', 'anyone', async ({ req, from }) => {
      if (!hasPassword()) throw new HttpError(409, NONE);
      checkPasskey(req, from, await readJson(req, 16 * 1024, 10_000));
      return enter(req, from, 'passkey');
    }],
    ['POST', '/api/enter', 'anyone', async ({ req, from }) => {
      const { code } = await readJson(req, ...SHORT);
      if (!hasPassword() || !codes.use('device', code)) throw new HttpError(401, 'That code was used already, or its time is over. Make another one on the device where you are in');
      return enter(req, from, 'device');
    }],
    ['POST', '/api/recover', 'anyone', async ({ req, from }) => {
      if (!hasPassword()) throw new HttpError(409, NONE);
      const { code, password } = await readJson(req, ...SHORT);
      checkNew(password);
      const recovery = kept('recovery');
      await look(from, () => recovery && timingSafeEqual(recoveryPrint(code), Buffer.from(recovery.print, 'base64url')), "That isn't the recovery code");
      const print = await hashPassword(password);
      // It works once, and in this moment it could be used, or be another one.
      if (!recovery || kept('recovery')?.print !== recovery.print) throw new HttpError(401, "That isn't the recovery code");
      const next = changePassword(print);
      // Whoever lost their app gets in this way too.
      store.dropSetting('second');
      closeSessions(() => store.dropOtherSessions(null));
      return { ...enter(req, from, 'recovery'), recovery: next };
    }],
    ['POST', '/api/logout', 'web', ({ who }) => closeSessions(() => store.dropSession(who.session))],

    // ── who is in ───────────────────────────────────────────────────────────

    ['GET', '/api/sessions', 'user', ({ who }) => ({ sessions: store.sessions().map((one) => ({ ...one, current: one.id === who.session })), ...about() })],
    ['DELETE', '/api/sessions/(\\d+)', 'user', ({ params: [id] }) => closeSessions(() => store.dropSession(Number(id)))],
    // For the camera of a phone, which gets in with it: it is made for whoever is already in and shows who they are.
    ['POST', '/api/link', 'web', ({ who }) => {
      onlySure(who);
      codes.drop(who.session);
      return { code: codes.create('device', who.session), lasts: CODE_LIFE.device };
    }],
    ['DELETE', '/api/link', 'web', ({ who }) => codes.drop(who.session)],

    // ── what there is to get in with ────────────────────────────────────────

    ['GET', '/api/access', 'user', ({ req }) => access(req)],
    ['GET', '/api/prove', 'web', ({ who }) => onlySure(who)],
    ['POST', '/api/prove', 'web', async ({ req, from, who }) => {
      const { password, passkey } = await readJson(req, 16 * 1024, 10_000);
      if (passkey) checkPasskey(req, from, passkey);
      else await own(who, password);
      stillIn(who);
      sure.set(who.session, now() + SURE);
      return { ok: true };
    }],
    ['POST', '/api/password', 'web', async ({ req, from, who }) => {
      const { current, next, keepPasskeys } = await readJson(req, ...SHORT);
      if (current === undefined) onlySure(who);
      else await own(who, current);
      checkNew(next);
      const print = await hashPassword(next);
      stillIn(who);
      const recovery = changePassword(print, { keepPasskeys });
      // This device stays in, with another token: if somebody has a copy of the one that it had, that one is over too.
      closeSessions(() => store.dropOtherSessions(null));
      return { ...enter(req, from, 'password'), recovery };
    }],
    ['POST', '/api/passkeys/new', 'web', ({ req, who }) => {
      onlySure(who);
      const place = placeOf(req);
      return { challenge: challenges.create(`create ${who.session}`), place, owner: owner(), known: store.passkeys().filter((one) => one.place === place).map(({ id }) => id) };
    }],
    // It is signed over what was only given to who had just shown who they are.
    ['POST', '/api/passkeys', 'web', async ({ req, from, who }) => {
      const body = await readJson(req, 32 * 1024, 10_000);
      stillIn(who);
      const place = placeOf(req);
      if (store.passkeys().length >= MOST_PASSKEYS) throw new HttpError(409, 'There are too many: take out the ones that you no longer use');
      const made = readNew(body, { place, isOurs: isOurs(req, from), takes: (one) => challenges.use(`create ${who.session}`, one) });
      if (store.passkey(made.id)) throw new HttpError(409, 'That passkey is here already');
      store.addPasskey({ ...made, name: deviceName(req.headers['user-agent']), place });
      return access(req);
    }],
    ['DELETE', '/api/passkeys/([\\w-]{1,1400})', 'user', ({ req, who, params: [id] }) => {
      onlySure(who);
      if (!store.dropPasskey(id)) throw new HttpError(404, 'That passkey is no longer here');
      return access(req);
    }],
    ['POST', '/api/second-step', 'web', ({ req, who }) => {
      onlySure(who);
      const secret = newSecret();
      pending.set(who.session, { secret, ends: now() + 3 * SURE });
      return { secret, url: `otpauth://totp/fastlane-gui:${encodeURIComponent(nameOf(req))}?secret=${secret}&issuer=fastlane-gui` };
    }],
    ['PUT', '/api/second-step', 'web', async ({ req, who }) => {
      const { numbers } = await readJson(req, ...SHORT);
      const one = pending.get(who.session);
      if (!one || one.ends < now()) throw new HttpError(409, 'It took too long. Start again');
      const moment = momentOf(one.secret, numbers, { now: now() });
      if (moment === null) throw new HttpError(400, "Those aren't the numbers of now. If they don't change every 30s, look at the clock of that device");
      pending.delete(who.session);
      keep('second', { secret: one.secret, at: now(), last: moment });
      return access(req);
    }],
    ['DELETE', '/api/second-step', 'user', ({ req, who }) => {
      onlySure(who);
      store.dropSetting('second');
      return access(req);
    }],
    ['POST', '/api/recovery', 'user', ({ who }) => {
      onlySure(who);
      if (!hasPassword()) throw new HttpError(409, NONE);
      return { recovery: makeRecovery() };
    }],
    ['PUT', '/api/idle', 'user', async ({ req, who }) => {
      const { idle: wanted } = await readJson(req, ...SHORT);
      onlySure(who);
      if (!Object.hasOwn(IDLE, wanted ?? '')) throw new HttpError(400, `Say after how long: ${Object.keys(IDLE).join(', ')}`);
      store.setSetting('idle', wanted);
      tidyUp();
      return access(req);
    }],

    // ── from the Mac ────────────────────────────────────────────────────────

    /** The link that creates the first password. With one there already, the page asks for it as anywhere else. */
    ['POST', '/mac/code', 'mac', () => ({ code: hasPassword() ? null : codes.create('first') })],
    ['POST', '/mac/password', 'mac', async ({ req }) => {
      // Whoever is at the Mac could start over anyway.
      const { next, keepPasskeys } = await readJson(req, ...SHORT);
      checkNew(next);
      const recovery = changePassword(await hashPassword(next), { keepPasskeys });
      return { ...closeSessions(() => store.dropOtherSessions(null)), recovery };
    }],
    // As on the first day: nothing of what there was gets in any more.
    ['POST', '/mac/reset-password', 'mac', async ({ req }) => {
      if ((await readJson(req, ...SHORT)).person !== true) throw new HttpError(403, 'A person has to do this, in a terminal: fastlane-gui reset-password');
      for (const name of ['password', 'password-at', 'second', 'recovery']) store.dropSetting(name);
      dropPasskeys();
      return closeSessions(() => store.dropOtherSessions(null));
    }],
  ];

  return { routes, identify, hasPassword, closeSessions, tell, tidyUp };
}
