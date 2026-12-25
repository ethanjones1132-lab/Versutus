declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readSource(...parts: string[]): string {
  return nodeFs.readFileSync([__dirname, '..', ...parts].join(SEP), 'utf8').replace(/\r\n/g, '\n');
}

const activity = () => readSource('src', 'app', '(tabs)', 'activity.tsx');
const runCard = () => readSource('src', 'components', 'activity', 'run-card.tsx');
const cronSection = () => readSource('src', 'components', 'activity', 'cron-section.tsx');
const cronJobSheet = () => readSource('src', 'components', 'activity', 'cron-job-sheet.tsx');
const approvalCard = () => readSource('src', 'components', 'activity', 'approval-decision-card.tsx');
const scorecards = () => readSource('src', 'components', 'activity', 'scorecards-section.tsx');
const agentTargets = () => readSource('src', 'components', 'activity', 'agent-targets.tsx');
const spendEntry = () => readSource('src', 'components', 'gateway', 'spend-entry-row.tsx');
const activityPart = (name: string) => () => readSource('src', 'components', 'activity', `${name}.tsx`);
const pageParts = ['activity-page', 'day-timeline', 'working-now', 'up-next', 'finished-list', 'approval-inbox', 'lit-shell'].map(activityPart);

describe('Activity carries quieter violet weight than Chat', () => {
  test('resting Activity surfaces avoid focus, glass, and gold roles', () => {
    for (const read of [activity, runCard, cronSection, cronJobSheet, approvalCard, scorecards, agentTargets, spendEntry, ...pageParts]) {
      const src = read();
      expect(src).not.toMatch(/accentWarm|accentWarmMuted|glassBorder|glassHighlight|Palette\.gold|rgba\(229, 198, 126/);
    }
  });

  test('run and approval cards use the muted brand pair for their visual state', () => {
    // A run card rings only when it means something: violet for the run a
    // notice or an Activity tap named, red for a failure; at rest, nothing.
    const run = runCard();
    expect(run).toContain('? tokens.accent');
    expect(run).toContain('? tokens.statusDisconnected');
    expect(run).toContain(": 'transparent'");

    const approval = approvalCard();
    expect(approval).toContain('tokens.statusDisconnected : tokens.accent');
    expect(approval).toContain('color="accent"');
    expect(approval).not.toContain('color="accentWarm"');
  });

  test('health and failure copy uses semantic status colors', () => {
    const cron = cronSection();
    expect(cron).toContain("warn: 'statusConnecting'");
    expect(cron).toContain('color="statusDisconnected"');

    const scorecardsSource = scorecards();
    expect(scorecardsSource).toContain('color="statusDisconnected"');
  });

  test('secondary Activity cards sit on inset panels while their surfaces stay flat', () => {
    const screen = activity();
    // The two Activity views own their loading panels; legacy Activity cards
    // no longer sit on this screen.
    expect(screen).toContain('<ActivityPage');
    expect(readSource('src', 'components', 'activity', 'activity-page.tsx')).toContain('<WorkingNow');
    const day = readSource('src', 'components', 'activity', 'day-timeline.tsx');
    expect(day).toContain("backgroundColor: '#111115'");
    expect(day).toContain('<Skeleton height={LANE} />');
    expect(readSource('src', 'components', 'activity', 'routines-section.tsx')).toContain(
      '<Card variant="stage" padding={Spacing.three} style={styles.skeleton}>',
    );
    expect(screen).not.toMatch(/tokens\.glass|tokens\.glassBorder|Palette\.gold/);
  });

  test("Activity's supporting entry points keep their existing routes and callbacks", () => {
    const screen = activity();
    expect(screen).toContain("pathname: '/routines/run/[runId]'");
    expect(screen).toContain("router.push(mode === 'setup' ? '/routines/edit' : '/routines')");
    expect(readSource('src', 'components', 'activity', 'activity-page.tsx')).toContain('<ApprovalInbox ');
    expect(screen).not.toContain('<RoutinesSection');
    expect(screen).not.toContain('<CronSection');
    expect(screen).not.toContain('<SpendEntryRow');
    expect(screen).not.toContain('<AgentTargets');

    const cron = cronSection();
    expect(cron).toContain('botJobs.create(gatewayJobInput(submitted))');
    expect(cron).toContain('onPress={() => setOpenJob(job)}');
  });
});
