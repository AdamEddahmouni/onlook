import { expect, test } from '@playwright/test';
import { cleanupTempFixtures, makeSourceCheckout, makeWorkspaceRoot } from '@studio/fixtures';
import { TESTID } from './contract.js';
import {
  addCodebaseFromFolder,
  closeStudio,
  editorPage,
  expectCanvasDocument,
  FIRST_RUN_ENV,
  isTargetPresent,
  launchStudio,
  missingHint,
  stubFolderPicker,
  type Target,
} from './launch.js';

const target = (process.env['STUDIO_TARGET'] ?? 'build') as Target;

test('OpenCode is offered without sign-in and reaches the canvas', async () => {
  test.setTimeout(180_000);
  expect(isTargetPresent(target), missingHint(target)).toBe(true);
  const app = await launchStudio(target, {
    ...FIRST_RUN_ENV,
    STUDIO_WORKSPACE_ROOT: makeWorkspaceRoot(),
  });
  try {
    const window = await editorPage(app);
    await window.waitForLoadState('domcontentloaded');
    await expect(window.getByTestId(TESTID.onboardingAgents)).toBeVisible({ timeout: 30_000 });

    // The local CLI row needs no install and no sign-in: picking it is the whole setup.
    const tile = window.getByTestId('onboarding-tile-opencode');
    await expect(tile).toBeVisible();
    await tile.click();
    await expect(tile).toHaveAttribute('data-state', 'picked');

    const cont = window.getByTestId(TESTID.onboardingContinue);
    await expect(cont).toBeEnabled();
    await cont.click();

    await stubFolderPicker(app, makeSourceCheckout().path);
    await addCodebaseFromFolder(window);
    await expect(window.getByTestId(TESTID.canvasRegion)).toBeVisible({ timeout: 60_000 });
    await expectCanvasDocument(window);
  } finally {
    await closeStudio(app);
    cleanupTempFixtures();
  }
});
