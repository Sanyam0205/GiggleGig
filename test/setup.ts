// Runs before each test file's imports: point the app at a throwaway data root so tests never touch real candidate data.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll } from 'vitest';

const root = mkdtempSync(join(tmpdir(), 'gigglegig-test-'));
process.env.GIGGLEGIG_DATA_ROOT = root;
delete process.env.JOBSOS_DB;
delete process.env.GIGGLEGIG_SCHEDULED;
// No real keys and no real network: a test that needs a response passes its own fetch.
for (const k of ['JSEARCH_API_KEY', 'ADZUNA_APP_ID', 'ADZUNA_APP_KEY', 'JOOBLE_API_KEY', 'FIRECRAWL_API_KEY', 'NTFY_TOPIC']) delete process.env[k];
globalThis.fetch = (async (input: unknown) => {
  throw new Error(`network call blocked in tests: ${String((input as any)?.url ?? input)}`);
}) as typeof fetch;

afterAll(() => { rmSync(root, { recursive: true, force: true }); });
