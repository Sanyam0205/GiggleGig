// The Claude Code sign-in check reads only the signed-in flag and method, never the account details.
import { describe, expect, it } from 'vitest';
import { signInFrom } from '../os/doctor.ts';

describe('signInFrom', () => {
  it('passes when signed in, and keeps the account email out of the detail', () => {
    const c = signInFrom(JSON.stringify({ loggedIn: true, authMethod: 'claude.ai', email: 'someone@example.test', orgName: 'Example' }), {});
    expect(c).toMatchObject({ ok: true, required: true, detail: 'signed in (claude.ai)' });
    expect(JSON.stringify(c)).not.toMatch(/example\.test|Example/);
  });
  it('fails when signed out or unreadable, unless an API key is set', () => {
    expect(signInFrom(JSON.stringify({ loggedIn: false }), {})).toMatchObject({ ok: false, detail: expect.stringMatching(/not signed in/) });
    expect(signInFrom('', {})).toMatchObject({ ok: false, detail: expect.stringMatching(/could not read/) });
    expect(signInFrom('', { ANTHROPIC_API_KEY: 'x' })).toMatchObject({ ok: true, detail: 'using ANTHROPIC_API_KEY' });
  });
});
