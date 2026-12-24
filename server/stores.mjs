// What the stores said of each app the last time that the Mac asked them. It is shown at once, with its time, and asked
// again when somebody opens an app and it is old, and a moment after something of it was published.
//
// Google takes one draft of each app at a time, and asking opens one: while something of an app is running, nobody asks.

import { buildOf, cleanStores, FRESH, isMoving, STEPS } from '../shared/stores.mjs';
import { HttpError } from './http.mjs';

/** When there is news on the way, or something went wrong that may be over, it is worth asking before that. */
const RETRY = 60e3;
/** What was asked a moment ago is still how a store is, for whoever is about to say yes to something. */
const RECENT = 30e3;
/** What a store takes to know what was just published in it. */
const MOMENT = 5000;
/** The two of them, step by step, with a slow network. */
const PATIENCE = 120_000;
const PLATFORMS = ['android', 'ios'];

export class StoreAnswers {
  /** `announce` tells the browsers how an app is now, and `accounts` gives the store accounts of the Mac. */
  constructor({ store, agent, accounts, announce, now = Date.now, moment = MOMENT }) {
    Object.assign(this, { store, agent, accounts, announce, now, moment });
    this.going = new Map();
    /** When it was tried, and what went wrong with the Mac and not with a store. */
    this.tried = new Map();
    this.troubles = new Map();
    /** The apps whose stores still have to tell what was published: { app: { run, at } }. `at` is of the clock of the panel. */
    this.owed = new Map();
    this.timers = new Map();
  }

  kept(id) {
    return JSON.parse(this.store.setting(`stores:${id}`) ?? 'null');
  }

  /** What an app is asked with. An answer from before it changed is of another one. */
  key({ definition: { packages, setup } }) {
    return JSON.stringify([packages.android, packages.ios, setup?.google, setup?.apple, this.accounts().map(({ type, id }) => `${type} ${id}`)]);
  }

  /** As the page sees it. What was said of another identifier isn't of this app any more. */
  view({ id, definition }) {
    const kept = this.kept(id);
    const mine = (platform) => (definition.packages[platform] && kept?.[platform]?.id === definition.packages[platform] ? kept[platform] : null);
    return { askedAt: kept?.askedAt ?? null, lasts: this.lasts(id, kept), asking: this.going.has(id), trouble: this.troubles.get(id) ?? null, android: mine('android'), ios: mine('ios') };
  }

  /** For how long the answer of an app is good. */
  lasts(id, kept = this.kept(id)) {
    const soon = this.owed.has(id) || this.troubles.has(id) || isMoving(kept?.ios, this.now()) || PLATFORMS.some((platform) => ['connection', 'trouble'].includes(kept?.[platform]?.reason));
    return soon ? RETRY : FRESH;
  }

  busy(id) {
    return this.store.active().some((run) => run.app === id && run.status === 'running');
  }

  isOld(app) {
    const [kept, tried, key] = [this.kept(app.id), this.tried.get(app.id), this.key(app)];
    const last = Math.max(kept?.key === key ? kept.askedAt : 0, tried?.key === key ? tried.at : 0);
    return this.now() - last > this.lasts(app.id, kept);
  }

  /** Somebody opened an app. They get what there is right away, and what is old is asked again meanwhile. */
  look(app) {
    if (this.agent.online && !this.busy(app.id) && this.isOld(app)) this.ask(app, { again: false }).catch(() => {});
    return this.view(app);
  }

  /**
   * What the stores have at this moment, for whoever is about to say yes. When nobody can ask them, because the Mac is away or
   * something of the app is running, it is what they said last.
   */
  async fresh(app) {
    const { askedAt } = this.view(app);
    if (askedAt !== null && this.now() - askedAt < RECENT && !this.going.has(app.id)) return;
    await Promise.resolve().then(() => this.ask(app)).catch(() => {});
  }

  /** Asks the stores now. Without `again`, what the Mac asked a moment ago for something else is good too. */
  ask(app, { again = true } = {}) {
    if (this.going.has(app.id)) return this.going.get(app.id);
    if (this.busy(app.id)) throw new HttpError(409, 'Something of this app is running: the stores are asked when it ends');
    if (!this.agent.online) throw new HttpError(503, "The Mac isn't connected");
    // It is written down before it starts: what fails right away has to find it there to take it out.
    const work = Promise.resolve().then(async () => {
      this.tried.set(app.id, { at: this.now(), key: this.key(app) });
      try {
        const owed = this.owed.get(app.id);
        const said = cleanStores(await this.agent.ask('stores', { app: app.id, again: again || Boolean(owed) }, PATIENCE), this.now());
        const before = this.view(app);
        for (const platform of PLATFORMS) if (said[platform]) said[platform] = this.withPast(app.id, platform, said[platform], before[platform], owed?.run);
        this.store.setSetting(`stores:${app.id}`, JSON.stringify({ key: this.key(app), askedAt: this.now(), ...said }));
        this.troubles.delete(app.id);
        if (owed && this.owed.get(app.id) === owed && this.arrived(owed, said)) this.owed.delete(app.id);
      } catch (error) {
        this.troubles.set(app.id, String(error.message).slice(0, 300));
        throw error;
      } finally {
        this.going.delete(app.id);
        this.announce(app.id);
      }
      return this.view(this.store.app(app.id) ?? app);
    });
    this.going.set(app.id, work);
    this.announce(app.id);
    return work;
  }

  /**
   * The answer of a store, with what is known here. When it said no, what it said before is still the best there is, with
   * its own time. And Google doesn't say since when a version is in a place, nor which version is a build with another
   * name: what went out from this panel does.
   */
  withPast(id, platform, said, before, run) {
    if (said.error && before && (before.tracks ?? before.versions).length) return { ...before, error: said.error, reason: said.reason };
    if (platform === 'ios') return said;
    const sent = this.store.releases(id, 'android').filter((one) => one.raised && one.build !== null);
    const forAll = run?.audience === 'everyone' && this.moves(run);
    for (const { track, releases } of said.tracks) {
      const everyone = track === 'production';
      for (const release of releases) {
        const there = before?.tracks.find((one) => one.track === track)?.releases.find((one) => one.build === release.build);
        const mine = sent.find((one) => one.build === release.build && (one.audience === 'everyone') === everyone && (!one.track || one.track === track));
        release.version ??= sent.find((one) => one.build === release.build)?.version ?? null;
        // One that reached some people and now reaches all of them does since now, and not since it started.
        const raised = Boolean(there) && there.status !== 'completed' && release.status === 'completed';
        release.staged = raised || there?.staged === true;
        // What changed in production with a job that reaches everyone, changed with it. In Play Console, nobody knows when.
        const byJob = forAll && everyone && before && (raised || !there) ? run.endedAt : null;
        release.at ??= byJob ?? (raised ? null : there?.at ?? mine?.at) ?? null;
      }
    }
    return said;
  }

  /** Whether a job takes versions somewhere. Of the ready-made ones it is known, and a lane of theirs is taken at its word. */
  moves({ app, action }) {
    const recipe = this.store.app(app)?.definition.actions.find((one) => one.id === action)?.recipe;
    return !recipe || STEPS.android.includes(recipe);
  }

  /**
   * Whether the stores already tell what a job published. The first answer can be from before: they take a while to notice,
   * and Apple a few minutes to show a build. What isn't there by then isn't waited for.
   */
  arrived({ run, at }, { ios }) {
    const since = this.now() - at;
    const shown = !ios?.whole || !run.bumps.includes('ios') || ios.testflight.some((one) => one.build === buildOf(run.after?.ios));
    return since > FRESH || (since > RETRY && shown);
  }

  /** A job of an app ended. If it published something there, the stores have news in a moment, unless another one is going. */
  ended(run) {
    if (run.status === 'ok' && run.group === 'release') this.owed.set(run.app, { run, at: this.now() });
    if (!this.owed.has(run.app)) return;
    clearTimeout(this.timers.get(run.app));
    this.timers.set(run.app, setTimeout(() => {
      const app = this.store.app(run.app);
      // The one that is going will bring us back here when it ends. Without the Mac, whoever opens the app will.
      if (app && this.agent.online && !this.busy(run.app)) this.ask(app).catch(() => {});
    }, this.moment).unref());
  }

  close() {
    for (const timer of this.timers.values()) clearTimeout(timer);
  }
}
