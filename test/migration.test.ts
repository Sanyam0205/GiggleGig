// G-22: the Codex-era leftovers are removed once, after a backup, on a temporary data root.
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { loadSearch } from '../os/config.ts';
import { db, kvGet, kvSet, migrateCodexEra } from '../os/db.ts';
import { DATA_DIR, LIVE_CONFIG_DIR } from '../os/paths.ts';
import { addManualJob } from '../os/store.ts';

const columns = () => (db.prepare('PRAGMA table_info(runs)').all() as { name: string }[]).map((c) => c.name);
const backups = () => (existsSync(join(DATA_DIR, 'backups')) ? readdirSync(join(DATA_DIR, 'backups')) : []);

describe('removing the Codex-era data (migrateCodexEra)', () => {
  it('a fresh database never gets the provider column', () => {
    expect(columns()).not.toContain('provider');
    expect(migrateCodexEra()).toEqual({ changed: false });
  });

  it('backs up first, then drops the column, the usage row and the old route keys, keeping everything else', () => {
    addManualJob('https://example.test/migration/1', 'A job description.', 'Example Co', 'Engineer');
    db.exec('ALTER TABLE runs ADD COLUMN provider TEXT');
    db.prepare(`INSERT INTO runs (agent, model, provider) VALUES ('triage', 'a-model', 'claude')`).run();
    kvSet('limits:codex', '{"status":"allowed"}');
    kvSet('limits:claude', '{"status":"allowed"}');
    const cfg = loadSearch();
    (cfg.agents.routes as any).triage = { model: 'a-model', provider: 'codex', effort: 'low', fallback: { model: 'b-model' } };
    writeFileSync(join(LIVE_CONFIG_DIR, 'search.json'), JSON.stringify(cfg, null, 2));

    expect(migrateCodexEra()).toEqual({ changed: true, column: true, kv: true, routes: true });
    expect(backups().some((f) => /^jobs-.*-before-migration\.db$/.test(f))).toBe(true);
    const savedCfg = backups().find((f) => /^search-.*-before-migration\.json$/.test(f))!;
    expect(JSON.parse(readFileSync(join(DATA_DIR, 'backups', savedCfg), 'utf8')).agents.routes.triage.provider).toBe('codex');

    expect(columns()).not.toContain('provider');
    expect(db.prepare(`SELECT agent, model FROM runs WHERE agent = 'triage'`).get()).toEqual({ agent: 'triage', model: 'a-model' });
    expect([kvGet('limits:codex'), kvGet('limits:claude')]).toEqual([undefined, '{"status":"allowed"}']);
    expect(loadSearch().agents.routes.triage).toEqual({ model: 'a-model' });
  });

  it('runs once: a second call changes nothing and takes no new backup', () => {
    const before = backups();
    expect(migrateCodexEra()).toEqual({ changed: false });
    expect(backups()).toEqual(before);
  });
});
