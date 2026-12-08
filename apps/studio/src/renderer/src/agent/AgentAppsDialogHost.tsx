import { useEffect } from 'react';
import { Icon, type IconType } from '@astryxdesign/core/Icon';
import type { AgentAppId } from '@studio/events';
import { t, type StringKey } from '@studio/i18n';
import { AgentAppsDialog, type AgentAppRowProps } from '@studio/onboarding-ui';
import { AiProvidersIcon, CheckIcon, CircleCheckIcon, ClaudeMarkIcon, CopyIcon, MoreIcon, OpenAiMarkIcon } from '../icons/glyphs.js';
import {
  agentAppView,
  closeAgentSetup,
  connectAgentApp,
  removeAgentApp,
  reportSetupStep,
  signInAgentApp,
  subscribeToAgentApps,
  useAgentAppsStore,
  type AgentAppAction,
  type AgentAppStatus,
  type AgentAppView,
} from './agentApps.js';

const MARK: Record<AgentAppId, IconType> = {
  'claude-code': ClaudeMarkIcon,
  codex: OpenAiMarkIcon,
  'claude-desktop': ClaudeMarkIcon,
  antigravity: AiProvidersIcon,
};

export function agentAppGlyph(id: AgentAppId): React.ReactNode {
  return <Icon icon={MARK[id]} size="md" color="inherit" />;
}

const NAME: Record<AgentAppId, StringKey> = {
  'claude-code': 'onboarding.agentApps.name.claude-code',
  codex: 'onboarding.agentApps.name.codex',
  'claude-desktop': 'onboarding.agentApps.name.claude-desktop',
  antigravity: 'onboarding.agentApps.name.antigravity',
};

export function agentAppName(id: AgentAppId): string {
  return t(NAME[id]);
}

const STATUS: Record<AgentAppStatus, StringKey> = {
  installed: 'onboarding.agentApps.status.installed',
  connected: 'onboarding.tile.connected',
  working: 'onboarding.agentApps.status.working',
  'signed-out': 'onboarding.agentApps.status.signedOut',
  'signing-in': 'onboarding.tile.signingIn',
  stale: 'onboarding.tile.outdated',
  'not-installed': 'settings.readiness.not-installed',
  failed: 'onboarding.agentApps.status.failed',
  taken: 'onboarding.agentApps.status.taken',
};

const ACTION: Record<AgentAppAction, { label: StringKey; variant: 'primary' | 'secondary' | 'ghost' }> = {
  connect: { label: 'onboarding.agentApps.connect', variant: 'primary' },
  remove: { label: 'onboarding.agentApps.remove', variant: 'ghost' },
  reconnect: { label: 'onboarding.agentApps.reconnect', variant: 'primary' },
  retry: { label: 'onboarding.action.retry', variant: 'primary' },
  replace: { label: 'onboarding.agentApps.replace', variant: 'secondary' },
  'sign-in': { label: 'onboarding.action.signIn', variant: 'primary' },
};

export function statusText(status: AgentAppStatus): string {
  return t(STATUS[status]);
}

export function actionLabel(action: AgentAppAction): string {
  return t(ACTION[action].label);
}

export function runAgentAppAction(view: AgentAppView): void {
  switch (view.action) {
    case 'connect':
    case 'reconnect':
    case 'retry':
      void connectAgentApp(view.id);
      return;
    case 'replace':
      void connectAgentApp(view.id, { replace: true });
      return;
    case 'remove':
      void removeAgentApp(view.id);
      return;
    case 'sign-in':
      void signInAgentApp(view.id);
      return;
    case undefined:
      return;
  }
}

async function copyOtherPrompt(connectionFile: string | undefined): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(t('onboarding.agentApps.other.prompt', { path: connectionFile ?? 'mcp.json' }));
    reportSetupStep('prompt_copied');
    return true;
  } catch {
    return false;
  }
}

/** Mounted once per view; `openAgentSetup` opens it from any screen. */
export function AgentAppsDialogHost(): React.JSX.Element | null {
  const openFrom = useAgentAppsStore((state) => state.openFrom);
  const rows = useAgentAppsStore((state) => state.rows);
  const busy = useAgentAppsStore((state) => state.busy);
  const failures = useAgentAppsStore((state) => state.failures);
  const reached = useAgentAppsStore((state) => state.reached);
  const arrived = useAgentAppsStore((state) => state.arrived);
  const signIns = useAgentAppsStore((state) => state.signIns);
  const connectionFile = useAgentAppsStore((state) => state.connectionFile);
  useEffect(() => subscribeToAgentApps(), []);
  if (openFrom === null) return null;
  const views = rows.map((row) => agentAppView(row, { busy, failures, signIns, reached, arrived }));
  const rowProps: AgentAppRowProps[] = views.map((view) => ({
    id: view.id,
    name: agentAppName(view.id),
    glyph: agentAppGlyph(view.id),
    status: statusText(view.status),
    ...(view.tone === undefined ? {} : { tone: view.tone }),
    isMuted: view.status === 'not-installed',
    isBusy: view.isBusy,
    ...(view.action === undefined ? {} : { action: { label: actionLabel(view.action), variant: ACTION[view.action].variant, onPress: () => runAgentAppAction(view) } }),
  }));
  return (
    <AgentAppsDialog
      isOpen
      onOpenChange={(isOpen) => {
        if (!isOpen) closeAgentSetup();
      }}
      title={t('onboarding.agentApps.dialogTitle')}
      rows={rowProps}
      other={{
        name: t('onboarding.agentApps.other'),
        glyph: <Icon icon={MoreIcon} size="md" color="inherit" />,
        label: t('onboarding.agentApps.copyPrompt'),
        copiedLabel: t('onboarding.agentApps.copied'),
        copyGlyph: <CopyIcon />,
        copiedGlyph: <CircleCheckIcon width={16} height={16} aria-hidden="true" />,
        onCopy: () => copyOtherPrompt(connectionFile),
      }}
      doneGlyph={<Icon icon={CheckIcon} size="sm" color="inherit" />}
    />
  );
}
