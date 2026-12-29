import { act, create, type ReactTestRenderer } from 'react-test-renderer';
import { BotPanelSheet } from '@/components/chat/bot-panel-sheet';

jest.mock('@/components/ui', () => ({
  BaseSheet: 'BaseSheet',
  PressableScale: 'PressableScale',
  Text: 'Text',
}));
jest.mock('@/components/chat/bot-avatar', () => ({ BotAvatar: 'BotAvatar' }));
jest.mock('@/hooks/use-crest-fleet', () => ({ useBotCrest: () => ({ tone: { from: '#000000', to: '#000000' } }) }));
jest.mock('@/hooks/use-tokens', () => ({ useTokens: () => ({ backgroundElevated: '#000000' }) }));
jest.mock('@/constants/tokens', () => ({ Spacing: { one: 4, two: 8, three: 16, four: 24 }, Radius: { full: 999 } }));

const bot = { id: 'writer', displayName: 'Writer', routable: true, model: { default: 'hy4-flash', provider: 'opencode-go' } };
let renderer: ReactTestRenderer;
const said = () => renderer.root.findAll((node) => (node.type as unknown) === 'Text').map((node) => [node.props.children].flat().join(''));
async function open(picked?: string) {
  await act(async () => {
    renderer = create(
      <BotPanelSheet visible onClose={jest.fn()} botId="writer" bot={bot} picked={picked}>
        {null}
      </BotPanelSheet>,
    );
  });
}
afterEach(() => act(() => renderer.unmount()));

test('the pill names the model the next message uses', async () => {
  await open('openai/gpt-5');
  expect(said()).toContain('openai/gpt-5');
  expect(said()).not.toContain('hy4-flash');
});

test('with nothing picked it names the Bot’s own', async () => {
  await open();
  expect(said()).toContain('hy4-flash');
});
