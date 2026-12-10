import { isWithin } from './paths.js';

export interface PermissionEvent {
  type: string;
  requestId?: string;
  toolName?: string;
  input?: unknown;
}

export interface FixtureScope {
  /** The disposable Project's worktree. */
  project: string;
  /** The preview server the agent may add a Frame for. */
  previewUrl: string;
}

/** Requests still waiting for an answer, oldest first: a resolved one is never answered again. */
export function unresolvedPermissions(events: readonly PermissionEvent[]): PermissionEvent[] {
  const open = new Map<string, PermissionEvent>();
  for (const event of events) {
    if (event.requestId === undefined) continue;
    if (event.type === 'permission.requested') open.set(event.requestId, event);
    else if (event.type === 'permission.resolved') open.delete(event.requestId);
  }
  return [...open.values()];
}

interface AskedInput {
  path?: unknown;
  oldString?: unknown;
  newString?: unknown;
  project?: unknown;
  url?: unknown;
  name?: unknown;
}

/**
 * The only operations this fixture approves: its own `styles.css` edit from `#2563eb` to
 * `#16a34a`, or a Frame it asked the agent to add for the preview server. Everything else
 * is denied, including an edit to a sibling path that merely shares a prefix.
 */
export function decidePermission(request: PermissionEvent | undefined, scope: FixtureScope): 'allow' | 'deny' {
  if (request === undefined) return 'deny';
  const input = (request.input ?? {}) as AskedInput;
  if (
    typeof input.path === 'string' &&
    isWithin(scope.project, input.path) &&
    typeof input.oldString === 'string' &&
    input.oldString.includes('#2563eb') &&
    typeof input.newString === 'string' &&
    input.newString.includes('#16a34a')
  ) {
    return 'allow';
  }
  if (input.project === scope.project && input.name === 'Agent Frame' && input.url === scope.previewUrl) {
    return 'allow';
  }
  return 'deny';
}
