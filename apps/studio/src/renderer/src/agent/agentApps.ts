import { create } from 'zustand';
import type {
  AgentAppActivity,
  AgentAppFailure,
  AgentAppId,
  AgentAppResult,
  AgentAppRow,
  AgentAppSignIn,
  OutsideAgentClientKind,
  OutsideAgentSetupEntryPoint,
  OutsideAgentSetupError,
  OutsideAgentSetupStep,
} from '@studio/events';
import { studio } from '../bridge.js';
import { useFlag } from '../flags/store.js';
import { ignoreRefusal } from '../refusal.js';
import { useSettingsStore } from '../settings/store.js';

export type AgentAppStatus = 'installed' | 'connected' | 'working' | 'signed-out' | 'signing-in' | 'stale' | 'not-installed' | 'failed' | 'taken';
export type AgentAppAction = 'connect' | 'remove' | 'reconnect' | 'retry' | 'replace' | 'sign-in';
type AgentAppMarkTone = 'live' | 'done' | 'attention';

export interface AgentAppView {
  id: AgentAppId;
  status: AgentAppStatus;
  tone?: AgentAppMarkTone;
  action?: AgentAppAction;
  isBusy: boolean;
}

export interface AgentAppsState {
  rows: AgentAppRow[];
  connectionFile: string | undefined;
  isPrimed: boolean;
  openFrom: OutsideAgentSetupEntryPoint | null;
  busy: AgentAppId | null;
  failures: Partial<Record<AgentAppId, AgentAppFailure>>;
  /** Absent until the app's check answers. */
  signIns: Partial<Record<AgentAppId, AgentAppSignIn>>;
  /** Apps whose agent called a tool this launch. */
  reached: AgentAppId[];
  /** Apps whose agent reached Onlook's server this launch, by handshake or call, latest last. */
  arrived: AgentAppId[];
  /** Any agent called a tool this launch, one Onlook has no app for included. */
  hasAnyCalled: boolean;
  /** The app of the first call, when Onlook knows it. */
  firstCaller: AgentAppId | null;
  /** Apps connected from this launch's dialog, latest last. */
  connectedHere: AgentAppId[];
}

const INITIAL: AgentAppsState = { rows: [], connectionFile: undefined, isPrimed: false, openFrom: null, busy: null, failures: {}, signIns: {}, reached: [], arrived: [], hasAnyCalled: false, firstCaller: null, connectedHere: [] };

export const useAgentAppsStore = create<AgentAppsState>(() => INITIAL);

const withLast = (list: readonly AgentAppId[], id: AgentAppId): AgentAppId[] => [...list.filter((item) => item !== id), id];

const isSignedIn = (row: AgentAppRow, signIns: AgentAppsState['signIns']): boolean => row.entry === 'current' && signIns[row.id] === 'signed-in';

export function agentAppView(row: AgentAppRow, state: Pick<AgentAppsState, 'busy' | 'failures' | 'signIns' | 'reached' | 'arrived'>): AgentAppView {
  const base = { id: row.id, isBusy: state.busy === row.id };
  const failure = state.failures[row.id];
  const signedIn = isSignedIn(row, state.signIns);
  if (failure === 'foreign' || row.entry === 'foreign') return { ...base, status: 'taken', tone: 'attention', action: 'replace' };
  if (row.entry === 'current' && !row.isInstalled) return { ...base, status: 'not-installed', ...(signedIn ? { tone: 'done' as const } : {}), action: 'remove' };
  if (row.entry === 'current' && state.signIns[row.id] === 'signed-out') return { ...base, status: 'signed-out', tone: 'attention', action: row.canSignIn === false ? 'remove' : 'sign-in' };
  if (row.entry === 'current' && state.signIns[row.id] === 'pending') return { ...base, status: 'signing-in', action: 'remove' };
  if (row.entry === 'current') {
    const tone = state.arrived.includes(row.id) ? 'live' as const : signedIn ? 'done' as const : undefined;
    return { ...base, status: state.reached.includes(row.id) ? 'working' : 'connected', ...(tone === undefined ? {} : { tone }), action: 'remove' };
  }
  if (failure === 'not-installed' || !row.isInstalled) return { ...base, status: 'not-installed', action: 'connect' };
  if (failure !== undefined || row.entry === 'unreadable' || row.blocker === 'no-server') return { ...base, status: 'failed', tone: 'attention', action: 'retry' };
  if (row.entry === 'stale') return { ...base, status: 'stale', tone: 'attention', action: 'reconnect' };
  return { ...base, status: 'installed', action: 'connect' };
}

export function setUpAgentApps(state: Pick<AgentAppsState, 'rows' | 'signIns'>): AgentAppId[] {
  return state.rows.filter((row) => isSignedIn(row, state.signIns)).map((row) => row.id);
}

export function connectedAgentApps(state: Pick<AgentAppsState, 'rows' | 'signIns' | 'connectedHere'>): AgentAppId[] {
  const current = setUpAgentApps({ rows: state.rows.filter((row) => row.isInstalled), signIns: state.signIns });
  return [...state.connectedHere.filter((id) => current.includes(id)).reverse(), ...current.filter((id) => !state.connectedHere.includes(id))];
}

/** An agent app is set up, or some agent has reached Onlook: what lets the agents step continue without a subscription. */
export function hasAgentApp(state: Pick<AgentAppsState, 'rows' | 'signIns' | 'connectedHere' | 'arrived' | 'hasAnyCalled'>): boolean {
  return connectedAgentApps(state).length > 0 || state.arrived.length > 0 || state.hasAnyCalled;
}

/** "Ask your agent" stands in for the first project only with an agent app and no subscription. */
export function showsAskYourAgent(facts: { isOn: boolean; hasSubscription: boolean } & Pick<AgentAppsState, 'rows' | 'signIns' | 'connectedHere' | 'arrived' | 'hasAnyCalled'>): boolean {
  return facts.isOn && !facts.hasSubscription && hasAgentApp(facts);
}

function telemetryClient(id: AgentAppId): OutsideAgentClientKind {
  return id === 'antigravity' ? 'gemini' : id;
}

function errorClass(failure: AgentAppFailure): OutsideAgentSetupError {
  return failure === 'not-installed' ? 'not_installed' : failure === 'unreadable' ? 'unreadable_config' : failure === 'permission' ? 'permission' : 'other';
}

export function reportSetupStep(step: OutsideAgentSetupStep, extra: { id?: AgentAppId; failure?: AgentAppFailure } = {}): void {
  const entryPoint = useAgentAppsStore.getState().openFrom;
  if (entryPoint === null) return;
  studio().telemetryEvent({
    event: 'outside_agent_setup_step',
    properties: {
      step,
      entry_point: entryPoint,
      ...(extra.id === undefined ? {} : { client_kind: telemetryClient(extra.id) }),
      ...(extra.failure === undefined ? {} : { error_class: errorClass(extra.failure) }),
    },
  });
}

/** A check that throws leaves the last answer standing. */
async function checkAgentApp(id: AgentAppId): Promise<void> {
  try {
    const signIn = await studio().agentAppsCheck(id);
    useAgentAppsStore.setState((state) => ({ signIns: { ...state.signIns, [id]: signIn } }));
  } catch {
    return;
  }
}

let changes = 0;
let lastRefresh = 0;
const settledAt = new Map<AgentAppId, number>();

/** A list read before a connect or remove settled keeps that row as the change left it. */
export async function refreshAgentApps(): Promise<void> {
  const startedAt = ++changes;
  try {
    const snapshot = await studio().agentAppsList();
    if (startedAt < lastRefresh) return;
    lastRefresh = startedAt;
    useAgentAppsStore.setState((state) => {
      const rows = snapshot.rows.map((row) => ((settledAt.get(row.id) ?? 0) > startedAt ? state.rows.find((item) => item.id === row.id) ?? row : row));
      const current = rows.filter((row) => row.entry === 'current').map((row) => row.id);
      const signIns = Object.fromEntries(Object.entries(state.signIns).filter(([id]) => current.includes(id as AgentAppId)));
      return { rows, connectionFile: snapshot.connectionFile, isPrimed: true, signIns };
    });
    const current = useAgentAppsStore.getState().rows.filter((row) => row.entry === 'current');
    await Promise.all(current.map((row) => checkAgentApp(row.id)));
  } catch {
    useAgentAppsStore.setState({ isPrimed: true });
  }
}

function settle(id: AgentAppId, row: AgentAppRow, failure: AgentAppFailure | undefined): void {
  settledAt.set(id, ++changes);
  useAgentAppsStore.setState((state) => {
    const failures = { ...state.failures };
    if (failure === undefined) delete failures[id];
    else failures[id] = failure;
    return { busy: null, failures, rows: state.rows.map((item) => (item.id === id ? row : item)) };
  });
}

/** Someone who connected an app, in onboarding or anywhere else, has no use for the Projects screen's card offering it. */
function resolveProjectsCard(): void {
  const settings = useSettingsStore.getState();
  if (settings.agentSetupCardResolved || settings.isAgentSetupResolvedInSession) return;
  void settings.resolveAgentSetupCard().catch(ignoreRefusal('agent', 'agent setup card resolve'));
}

async function act(id: AgentAppId, call: () => Promise<AgentAppResult>): Promise<AgentAppResult | undefined> {
  if (useAgentAppsStore.getState().busy !== null) return undefined;
  useAgentAppsStore.setState({ busy: id });
  try {
    const result = await call();
    settle(id, result.row, result.ok ? undefined : result.failure);
    return result;
  } catch {
    useAgentAppsStore.setState((state) => ({ busy: null, failures: { ...state.failures, [id]: 'not-kept' } }));
    return { ok: false, failure: 'not-kept', row: useAgentAppsStore.getState().rows.find((row) => row.id === id) ?? { id, isInstalled: false, entry: 'none' } };
  }
}

export async function connectAgentApp(id: AgentAppId, options: { replace?: boolean } = {}): Promise<void> {
  if (useAgentAppsStore.getState().busy !== null) return;
  reportSetupStep('client_chosen', { id });
  const result = await act(id, () => studio().agentAppsConnect({ id, ...(options.replace === true ? { replace: true } : {}) }));
  if (result === undefined) return;
  if (!result.ok) {
    reportSetupStep('config_failed', { id, failure: result.failure });
    return;
  }
  useAgentAppsStore.setState((state) => ({ connectedHere: withLast(state.connectedHere, id) }));
  reportSetupStep('config_written', { id });
  resolveProjectsCard();
  await checkAgentApp(id);
}

export async function signInAgentApp(id: AgentAppId): Promise<void> {
  const result = await act(id, () => studio().agentAppsSignIn(id));
  if (result === undefined) return;
  if (!result.ok) {
    reportSetupStep('sign_in_failed', { id, failure: result.failure });
    return;
  }
  reportSetupStep('sign_in_started', { id });
  await checkAgentApp(id);
}

export async function removeAgentApp(id: AgentAppId): Promise<void> {
  const result = await act(id, () => studio().agentAppsRemove(id));
  if (result === undefined) return;
  if (!result.ok) {
    reportSetupStep('remove_failed', { id, failure: result.failure });
    await checkAgentApp(id);
    return;
  }
  reportSetupStep('removed', { id });
  useAgentAppsStore.setState((state) => {
    const signIns = { ...state.signIns };
    delete signIns[id];
    return { signIns, connectedHere: state.connectedHere.filter((item) => item !== id), reached: state.reached.filter((item) => item !== id) };
  });
}

export function useAgentSetupOn(): boolean {
  const isSetupOn = useFlag('outsideAgentSetup');
  const isHostedOn = useFlag('cloudMcp');
  return isSetupOn && isHostedOn;
}

/** The one door into setup, for onboarding, Settings and the Projects screen. */
export function openAgentSetup({ entryPoint }: { entryPoint: OutsideAgentSetupEntryPoint }): void {
  useAgentAppsStore.setState({ openFrom: entryPoint, failures: {} });
  reportSetupStep('opened');
  void refreshAgentApps();
}

export function closeAgentSetup(): void {
  reportSetupStep('closed');
  useAgentAppsStore.setState({ openFrom: null });
}

function noteAgentAppActivity(activity: AgentAppActivity): void {
  const { id, what } = activity;
  if (what === 'called') useAgentAppsStore.setState((state) => (state.hasAnyCalled ? {} : { hasAnyCalled: true, firstCaller: id }));
  if (id === null) return;
  const isNew = !useAgentAppsStore.getState().arrived.includes(id);
  useAgentAppsStore.setState((state) => ({ arrived: withLast(state.arrived, id), ...(what === 'called' ? { reached: withLast(state.reached, id) } : {}) }));
  if (isNew) reportSetupStep('connected', { id });
  const { rows, signIns } = useAgentAppsStore.getState();
  if (what === 'called' && signIns[id] !== 'signed-in' && rows.some((row) => row.id === id && row.entry === 'current')) void checkAgentApp(id);
}

const RECHECK_GAP_MS = 10_000;
let isRechecking = false;
let lastRecheckAt = Number.NEGATIVE_INFINITY;

/** Claude chat is left to its first hosted call, which no CLI can see. */
export async function refreshOnReturn(now = Date.now()): Promise<void> {
  const { rows, signIns, isPrimed } = useAgentAppsStore.getState();
  if (!isPrimed || isRechecking || now - lastRecheckAt < RECHECK_GAP_MS) return;
  const waiting = rows.filter((row) => row.entry === 'current' && row.id !== 'claude-desktop' && signIns[row.id] !== 'signed-in');
  if (waiting.length === 0) return;
  isRechecking = true;
  lastRecheckAt = now;
  try {
    await Promise.all(waiting.map((row) => checkAgentApp(row.id)));
  } finally {
    isRechecking = false;
  }
}

export async function noteSignInEnded(id: AgentAppId): Promise<void> {
  if (useAgentAppsStore.getState().rows.some((row) => row.id === id && row.entry === 'current')) await checkAgentApp(id);
}

function onFocus(): void {
  void refreshOnReturn();
}

export function subscribeToAgentApps(): () => void {
  const stop = studio().onAgentAppActivity(noteAgentAppActivity);
  const stopEnded = studio().onAgentAppSignInEnded((id) => void noteSignInEnded(id));
  window.addEventListener('focus', onFocus);
  return () => {
    stop();
    stopEnded();
    window.removeEventListener('focus', onFocus);
  };
}
