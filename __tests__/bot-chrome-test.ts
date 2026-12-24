import { botChromeCombined } from '@/lib/gateway/bot-chrome';
import { EMPTY_ROUTINES, routinesToggleLabel } from '@/lib/gateway/routines';
import { EMPTY_SKILLS, skillsToggleLabel } from '@/lib/gateway/skills';
import { EMPTY_TOOLSETS, toolsetsToggleLabel } from '@/lib/gateway/toolsets';

declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readSource(...parts: string[]): string {
  return nodeFs
    .readFileSync([__dirname, '..', ...parts].join(SEP), 'utf8')
    .replace(/\r\n/g, '\n');
}

describe('botChromeCombined', () => {
  test('Bot Chat uses one strip; configurable chat still shows Tools alone', () => {
    expect(botChromeCombined({ kind: 'bot' })).toBe(true);
    expect(botChromeCombined({ kind: 'configurable' })).toBe(false);
    expect(botChromeCombined({ kind: 'opening' })).toBe(false);
    expect(botChromeCombined({ kind: 'group' })).toBe(false);
  });
});

describe('the Bot panel', () => {
  test('opens from the Bot name in the header instead of a strip above the transcript', () => {
    const screen = readSource('src', 'components', 'chat', 'chat-screen.tsx');
    expect(screen).toContain("onBotPress={surface.kind === 'bot' ? () => setBotPanelVisible(true) : undefined}");
    expect(screen).toMatch(/<BotPanelSheet[\s\S]*?visible=\{botPanelVisible\}[\s\S]*?<BotChrome/);
    const chrome = readSource('src', 'components', 'chat', 'bot-chrome.tsx');
    expect(chrome).not.toContain('<Button');
    expect(chrome).not.toContain('useState');
  });

  test('inner pane labels stay Skills, Tools, and Routines', () => {
    expect(skillsToggleLabel(EMPTY_SKILLS, false)).toBe('Skills');
    expect(toolsetsToggleLabel(EMPTY_TOOLSETS, false)).toBe('Tools');
    expect(routinesToggleLabel(EMPTY_ROUTINES, false)).toBe('Routines');
  });
});

describe('the Bot chrome voice picker', () => {
  test('it draws the fold’s own rows, and authors no label or identifier of its own', () => {
    const chrome = readSource('src', 'components', 'chat', 'bot-chrome.tsx');

    // Every row comes off the options the pure fold answered
    // (`src/lib/voice/bot-voices.ts`), so the order the operator sees and what
    // counts as a voice are that module's rules rather than a second copy here.
    expect(chrome).toMatch(/voiceOptions\?\.map\(\(option\) => \(/);
    expect(chrome).toMatch(/label=\{option\.label\}/);
    expect(chrome).toMatch(/selected=\{option\.selected\}/);
    // A row's tap hands the fold's own identifier back — absent on the row that
    // means the platform's default, which is how a voice is cleared.
    expect(chrome).toMatch(/onPress=\{\(\) => onVoiceSelect\?\.\(option\.identifier\)\}/);
  });

  test('a device with no voice is offered no section rather than a row that cannot change anything', () => {
    const chrome = readSource('src', 'components', 'chat', 'bot-chrome.tsx');

    expect(chrome).toMatch(/const showVoice = !!voiceOptions\?\.length && !!onVoiceSelect;/);
    // The picker reaches neither the package nor the store: it is handed rows
    // and a callback, and knows nothing else about either.
    expect(chrome).not.toContain('expo-speech');
    expect(chrome).not.toContain('voice-preferences');
  });
});

describe('the Bot chrome voice block', () => {
  test('keeps the sheet’s own 22 dp margin, adding none of its own', () => {
    const chrome = readSource('src', 'components', 'chat', 'bot-chrome.tsx');
    expect(chrome).toMatch(/voice: \{ gap: Spacing\.two \}/);
  });
});

describe('the Bot chrome refinement rows', () => {
  test('the ladder, the labels and the normal are the fold’s, and the surface authors no number of its own', () => {
    const chrome = readSource('src', 'components', 'chat', 'bot-chrome.tsx');

    // Every step comes off the rows the pure fold answered
    // (`src/lib/voice/bot-voices.ts`), so which steps exist, what they are
    // called and which one this Bot stands at are that module's rules.
    expect(chrome).toMatch(/voiceRefinements\?\.map\(\(row\) => \(/);
    expect(chrome).toMatch(/row\.steps\.map\(\(step\) => \(/);
    expect(chrome).toMatch(/label=\{step\.label\}/);
    expect(chrome).toMatch(/selected=\{step\.selected\}/);
    // A tap hands the fold's own field and value back — the surface has no
    // ladder step and no normal to write.
    expect(chrome).toMatch(/onPress=\{\(\) => onVoiceRefine\?\.\(row\.field, step\.value\)\}/);
    // The range is the module's own line, and no number is authored here at
    // all: a step this surface spelled would be a value the fold does not hold.
    expect(chrome).toMatch(/\{BOT_VOICE_RANGE_COPY\}/);
    expect(chrome).not.toMatch(/\d/);
  });

  test('a Bot with no voice chosen is offered no refinement rather than a control that cannot finish', () => {
    const chrome = readSource('src', 'components', 'chat', 'bot-chrome.tsx');

    // The store's entry is a voice with its refinements, so there is nothing to
    // tune until one is chosen — and the fold answers no rows until then.
    expect(chrome).toMatch(/const showRefine = !!voiceRefinements\?\.length && !!onVoiceRefine;/);
    expect(chrome).toMatch(/\{showRefine \? \(/);
  });
});
