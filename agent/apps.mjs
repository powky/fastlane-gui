// The apps' definitions, one file each in ~/.fastlane-gui/apps. They are the only commands the panel can run. The panel
// can add or edit an app, but only with the lanes and scripts found in its folder: the text of a command never comes
// from outside this Mac.

import fs from 'node:fs';
import path from 'node:path';

import { checkDefinition, DefinitionError, ID, trimDefinition } from '../shared/definition.mjs';
import { PRESETS } from '../shared/phases.mjs';
import { writeFile } from './config.mjs';

const PRESET_NAMES = Object.keys(PRESETS);

export class Apps {
  constructor(dir, log) {
    this.dir = dir;
    this.log = log;
    this.good = new Map();
    this.problems = new Map();
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }

  file(id) {
    if (!ID.test(id)) throw new DefinitionError(`id: «${id}» no sirve`);
    return path.join(this.dir, `${id}.json`);
  }

  /** Reads every definition again. One with a mistake keeps working as it was, and says so. */
  load() {
    const ids = fs.readdirSync(this.dir).filter((name) => name.endsWith('.json')).map((name) => name.slice(0, -5));
    for (const id of this.good.keys()) if (!ids.includes(id)) this.good.delete(id);
    this.problems.clear();
    for (const id of ids) {
      try {
        const app = checkDefinition(JSON.parse(fs.readFileSync(path.join(this.dir, `${id}.json`), 'utf8')), PRESET_NAMES);
        if (app.id !== id) throw new DefinitionError(`id: dice «${app.id}» y el archivo se llama ${id}.json`);
        this.good.set(id, app);
      } catch (error) {
        const message = error instanceof DefinitionError ? error.message : `no es un JSON que se entienda (${error.message})`;
        this.log(`${id}.json: ${message}`);
        this.problems.set(id, `Su archivo tiene un error: ${message}`);
      }
    }
    return this.list();
  }

  list() {
    return [...this.good.values()];
  }

  get(id) {
    return this.good.get(id) ?? null;
  }

  /** Saves a definition, new or changed. It takes both forms: the one of the file and the complete one. */
  save(raw) {
    const app = checkDefinition(trimDefinition(raw), PRESET_NAMES);
    writeFile(this.file(app.id), `${JSON.stringify(trimDefinition(app), null, 2)}\n`);
    this.good.set(app.id, app);
    this.problems.delete(app.id);
    return app;
  }

  /** The file moves aside instead of being deleted, in case it was a mistake. */
  remove(id) {
    const removed = path.join(this.dir, 'removed');
    fs.mkdirSync(removed, { recursive: true, mode: 0o700 });
    fs.renameSync(this.file(id), path.join(removed, `${id}-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}.json`));
    this.good.delete(id);
  }

  watch(onChange) {
    this.watcher = fs.watch(this.dir, () => {
      clearTimeout(this.timer);
      this.timer = setTimeout(onChange, 300);
    });
  }

  close() {
    this.watcher?.close();
    clearTimeout(this.timer);
  }
}
