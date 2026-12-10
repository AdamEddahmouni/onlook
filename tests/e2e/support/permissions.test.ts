import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'bun:test';
import { decidePermission, unresolvedPermissions, type PermissionEvent } from './permissions.js';

const project = mkdtempSync(join(tmpdir(), 'permission-project-'));
const previewUrl = 'http://127.0.0.1:4000/second.html';
const scope = { project, previewUrl };

const requested = (requestId: string, input?: unknown): PermissionEvent => ({ type: 'permission.requested', requestId, input });

describe('unresolvedPermissions', () => {
  it('keeps only requests with no resolution', () => {
    const events: PermissionEvent[] = [
      requested('1'),
      requested('2'),
      { type: 'permission.resolved', requestId: '1' },
      requested('2'),
    ];
    expect(unresolvedPermissions(events).map((event) => event.requestId)).toEqual(['2']);
  });

  it('answers nothing when every request resolved', () => {
    expect(unresolvedPermissions([requested('1'), { type: 'permission.resolved', requestId: '1' }])).toEqual([]);
  });
});

describe('decidePermission', () => {
  const edit = {
    path: join(project, 'styles.css'),
    oldString: '#cta { background: #2563eb; color: white; }',
    newString: '#cta { background: #16a34a; color: white; }',
  };

  it('allows exactly the intended edit', () => {
    expect(decidePermission(requested('1', edit), scope)).toBe('allow');
  });

  it('refuses a sibling path that only shares the prefix', () => {
    expect(decidePermission(requested('1', { ...edit, path: `${project}-other/styles.css` }), scope)).toBe('deny');
  });

  it('refuses traversal, another edit and a missing request', () => {
    expect(decidePermission(requested('1', { ...edit, path: join(project, '..', 'styles.css') }), scope)).toBe('deny');
    expect(decidePermission(requested('1', { ...edit, newString: '#cta { color: red; }' }), scope)).toBe('deny');
    expect(decidePermission(undefined, scope)).toBe('deny');
  });

  it('allows only the Frame it asked for', () => {
    expect(decidePermission(requested('2', { project, url: previewUrl, name: 'Agent Frame' }), scope)).toBe('allow');
    expect(decidePermission(requested('2', { project, url: previewUrl, name: 'Other' }), scope)).toBe('deny');
    expect(decidePermission(requested('2', { project: `${project}-other`, url: previewUrl, name: 'Agent Frame' }), scope)).toBe('deny');
    expect(decidePermission(requested('2', { project, url: 'http://127.0.0.1:4000/index.html', name: 'Agent Frame' }), scope)).toBe('deny');
  });
});
