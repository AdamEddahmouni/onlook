import { tmpdir } from 'node:os';
import { describe, expect, it } from 'bun:test';
import type { AgentConnection, StudioEvent } from '@studio/events';
import type { BackendState } from '../backend.js';
import { AcpSession, acpCapabilities, acpSessionRequest, sessionAnswer } from './session.js';

interface Peer {
  respond(id: number | string, result: unknown): void;
}

interface PermissionParams {
  toolCall?: { toolCallId?: string; title?: string; kind?: string; rawInput?: unknown };
  options?: readonly { optionId?: string; name?: string; kind?: string }[];
}

function makeSession() {
  const events: StudioEvent[] = [];
  const states: BackendState[] = [];
  const connections: AgentConnection[] = [];
  const session = new AcpSession({
    cwd: tmpdir(),
    bin: 'opencode',
    onEvent: (event) => events.push(event),
    onState: (state) => states.push(state),
    onConnection: (connection) => connections.push(connection),
  });
  const answered: { id: number | string; result: unknown }[] = [];
  const peer: Peer = { respond: (id, result) => answered.push({ id, result }) };
  (session as unknown as { peer: Peer }).peer = peer;
  return { session, events, states, answered };
}

function ask(session: AcpSession, id: number, params: PermissionParams): void {
  (session as unknown as { onRequest(id: number, method: string, params: unknown): void })
    .onRequest(id, 'session/request_permission', params);
}

const offered: PermissionParams = {
  toolCall: { toolCallId: 'call-1', title: 'Write the file', kind: 'edit', rawInput: { path: 'a.ts' } },
  options: [
    { optionId: 'allow-once', name: 'Allow once', kind: 'allow_once' },
    { optionId: 'allow-always', name: 'Always allow', kind: 'allow_always' },
    { optionId: 'reject-once', name: 'Reject', kind: 'reject_once' },
  ],
};

describe('acpSessionRequest', () => {
  const servers = [{ name: 'onlook', url: 'http://127.0.0.1:1/mcp/token', headers: [] }];

  it('starts a new session when there is nothing to resume', () => {
    expect(acpSessionRequest(undefined, 'C:\\work', servers)).toEqual({
      method: 'session/new',
      params: { cwd: 'C:\\work', mcpServers: servers },
    });
  });

  it('resumes a stored session without replaying it', () => {
    expect(acpSessionRequest('ses_1', 'C:\\work', servers)).toEqual({
      method: 'session/resume',
      params: { sessionId: 'ses_1', cwd: 'C:\\work', mcpServers: servers },
    });
  });
});

describe('acpCapabilities', () => {
  it('reads what the agent advertised, not what the product usually does', () => {
    expect(acpCapabilities(undefined)).toEqual({ canResume: false, canHttpMcp: false });
    expect(acpCapabilities({ mcpCapabilities: { http: true }, sessionCapabilities: { resume: {} } })).toEqual({
      canResume: true,
      canHttpMcp: true,
    });
    expect(acpCapabilities({ mcpCapabilities: { sse: true } })).toEqual({ canResume: false, canHttpMcp: false });
  });
});

describe('sessionAnswer', () => {
  it('refuses an answer that is not a session object', () => {
    expect(() => sessionAnswer(null, 'session/resume')).toThrow(/answered no session/);
    expect(() => sessionAnswer(['a'], 'session/new')).toThrow(/answered no session/);
    expect(() => sessionAnswer({ sessionId: 7 }, 'session/new')).toThrow(/non-string session id/);
  });

  it('allows a resume answer with no id, since the caller already knows it', () => {
    expect(sessionAnswer({ configOptions: [] }, 'session/resume')).toEqual({ configOptions: [] });
  });
});

describe('AcpSession without a resolved executable', () => {
  it('announces cli_missing instead of searching the PATH again', async () => {
    const events: StudioEvent[] = [];
    const connections: AgentConnection[] = [];
    const session = new AcpSession({
      cwd: tmpdir(),
      onEvent: (event) => events.push(event),
      onState: () => {},
      onConnection: (connection) => connections.push(connection),
    });

    await (session as unknown as { connect(): Promise<void> }).connect();

    expect(connections).toEqual([
      { status: 'cli_missing', harness: 'opencode', detail: 'opencode was not found on the user PATH' },
    ]);
    expect(events.some((event) => event.type === 'session.error')).toBe(true);
  });
});

describe('AcpSession permissions', () => {
  it('keeps the request open when the answer was never offered', () => {
    const { session, events, answered } = makeSession();
    ask(session, 7, offered);

    expect(events.some((event) => event.type === 'permission.requested')).toBe(true);
    expect(session.needsAttention).toBe(true);

    expect(session.respond('7', 'made-up-option')).toBe(false);
    expect(answered).toEqual([]);
    expect(session.needsAttention).toBe(true);

    expect(session.respond('7', 'allow-once')).toBe(true);
    expect(answered).toEqual([
      { id: 7, result: { outcome: { outcome: 'selected', optionId: 'allow-once' } } },
    ]);
    expect(session.needsAttention).toBe(false);

    const resolved = events.filter((event) => event.type === 'permission.resolved');
    expect(resolved).toHaveLength(1);
    expect(resolved[0]).toMatchObject({ requestId: '7', optionId: 'allow-once', outcome: 'allow_once' });

    // The request is gone: a second answer is stale, not a second response.
    expect(session.respond('7', 'allow-once')).toBe(false);
    expect(answered).toHaveLength(1);
  });

  it('reports the outcome of an always-allow and a reject', () => {
    const always = makeSession();
    ask(always.session, 8, offered);
    expect(always.session.respond('8', 'allow-always')).toBe(true);
    expect(always.events.filter((event) => event.type === 'permission.resolved')[0]).toMatchObject({ outcome: 'allow_always' });

    const reject = makeSession();
    ask(reject.session, 9, offered);
    expect(reject.session.respond('9', 'reject-once')).toBe(true);
    expect(reject.events.filter((event) => event.type === 'permission.resolved')[0]).toMatchObject({ outcome: 'deny' });
  });

  it('refuses every answer when the agent offered no options', () => {
    const { session, answered } = makeSession();
    ask(session, 10, { toolCall: { toolCallId: 'call-2', title: 'Unknown' }, options: [] });

    expect(session.respond('10', 'allow-once')).toBe(false);
    expect(answered).toEqual([]);
    expect(session.needsAttention).toBe(true);
  });

  it('refuses an answer for a request it never received', () => {
    const { session, answered } = makeSession();
    expect(session.respond('missing', 'allow-once')).toBe(false);
    expect(answered).toEqual([]);
  });
});
