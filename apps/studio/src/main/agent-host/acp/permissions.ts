import type { Env } from '../../env/shell-env.js';

/**
 * OpenCode's own permission policy, not Onlook's: without one, its build mode auto-approves
 * edits and shell commands, and Onlook's approval card never sees them. Inline content is
 * authoritative while it is set, so these asks also outrank a Project or global allow rule;
 * that is deliberate, because Onlook's card is the approval surface here. A person who
 * already set inline content keeps it: their explicit policy wins.
 */
export function withOnlookPermissions(env: Env): Env {
  if (env['OPENCODE_CONFIG_CONTENT'] !== undefined) return env;
  return {
    ...env,
    OPENCODE_CONFIG_CONTENT: JSON.stringify({
      permissions: [
        { action: 'edit', resource: '*', effect: 'ask' },
        { action: 'shell', resource: '*', effect: 'ask' },
      ],
    }),
  };
}
