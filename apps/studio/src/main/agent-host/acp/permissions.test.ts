import { describe, expect, it } from 'bun:test';
import { withOnlookPermissions } from './permissions.js';

describe('withOnlookPermissions', () => {
  it('asks before edits and shell commands, and changes nothing else', () => {
    const env = { PATH: 'C:\\tools', HOME: 'C:\\Users\\me' };
    const result = withOnlookPermissions(env);

    expect(result['PATH']).toBe(env.PATH);
    expect(result['HOME']).toBe(env.HOME);
    expect(JSON.parse(result['OPENCODE_CONFIG_CONTENT'] ?? '')).toEqual({
      permissions: [
        { action: 'edit', resource: '*', effect: 'ask' },
        { action: 'shell', resource: '*', effect: 'ask' },
      ],
    });
    // A new object: the caller's environment is not edited in place.
    expect(env).not.toHaveProperty('OPENCODE_CONFIG_CONTENT');
  });

  it('leaves an explicit inline policy exactly as the person set it', () => {
    const env = { PATH: 'C:\\tools', OPENCODE_CONFIG_CONTENT: '{"permissions":[]}' };
    expect(withOnlookPermissions(env)).toBe(env);
  });
});
