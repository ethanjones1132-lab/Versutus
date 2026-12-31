jest.mock('@react-native-async-storage/async-storage', () =>
  require('@react-native-async-storage/async-storage/jest/async-storage-mock'),
);

import { folderChoice, createFolderMemory } from '@/lib/work/folder-memory';
import { withBots } from '@/lib/work/work';

const usual = { id: null, name: 'home', path: '/home', there: true, chats: 0 };
const orchard = { id: 'f1', name: 'orchard', path: '/orchard', there: true, chats: 0 };

test('a folder is offered only for a coding tool on a Gate that reads PC work', () => {
  const memory = createFolderMemory();
  const who = { gatewayId: 'pc', botId: 'claude', adapterId: 'claude-code' };
  expect(folderChoice(memory, who)).toBeNull();
  memory.setFolders('pc', [usual, orchard]);
  expect(folderChoice(memory, { ...who, adapterId: 'hermes' })).toBeNull();
  expect(folderChoice(memory, { ...who, adapterId: undefined })).toBeNull();
  expect(folderChoice(memory, who)).toEqual({ value: null, label: 'home', folders: [usual, orchard] });
  memory.keepBot('pc', 'bot:claude', 'f1');
  expect(folderChoice(memory, who)).toMatchObject({ value: 'f1', label: 'orchard' });
});

test('a PC row that names no Bot takes the only Bot on its backend', () => {
  const chat = { id: 'c', backendId: 'cl', title: null, last_active: 1, folder: { id: 'f1', name: 'orchard' } };
  expect(withBots([chat], [{ id: 'claude', backendId: 'cl' }])[0].botId).toBe('claude');
  expect(withBots([chat], [{ id: 'a', backendId: 'cl' }, { id: 'b', backendId: 'cl' }])[0].botId).toBeUndefined();
  // A name no Bot answers to is a tool's own helper: it goes under the Bot there is.
  expect(withBots([{ ...chat, botId: 'z' }], [{ id: 'claude', backendId: 'cl' }])[0].botId).toBe('claude');
  expect(withBots([{ ...chat, botId: 'a' }], [{ id: 'a', backendId: 'cl' }, { id: 'b', backendId: 'cl' }])[0].botId).toBe('a');
});
