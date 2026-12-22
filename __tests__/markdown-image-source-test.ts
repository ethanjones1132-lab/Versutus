import { classifyImage } from '@/components/chat/markdown/image-source';
import { loadWorkspaceImage, workspaceLocations } from '@/lib/files/client';

const ROOTS = [
  { index: 0, name: 'app', path: 'C:\\Projects\\app' },
  { index: 1, name: 'site', path: '/home/me/site' },
];

const reply = (status: number, body: unknown) => ({ ok: status < 300, status, text: async () => JSON.stringify(body) }) as Response;

describe('classifyImage', () => {
  it('sorts a source into inline data, the web, a file on the PC, or nothing', () => {
    expect(classifyImage('data:image/png;base64,AAAA')).toEqual({ kind: 'data', uri: 'data:image/png;base64,AAAA' });
    expect(classifyImage('https://example.com/a.png?x=1')).toEqual({ kind: 'web', uri: 'https://example.com/a.png?x=1', host: 'example.com' });
    expect(classifyImage('C:\\Projects\\app\\a.png')).toEqual({ kind: 'file', path: 'C:\\Projects\\app\\a.png' });
    expect(classifyImage('file:///C:/Projects/app/my%20shot.png')).toEqual({ kind: 'file', path: 'C:/Projects/app/my shot.png' });
    expect(classifyImage('out/100%.png')).toEqual({ kind: 'file', path: 'out/100%.png' });
    for (const source of ['javascript:alert(1)', 'intent://x', 'content://media/1', 'data:image/svg+xml;base64,AAAA', 'data:text/html,x']) {
      expect(classifyImage(source)).toEqual({ kind: 'unsupported' });
    }
  });
});

describe('workspaceLocations', () => {
  it('tries a relative path in every folder, and an absolute one only in the folder that holds it', () => {
    expect(workspaceLocations('./out/a.png', ROOTS)).toEqual([{ root: 0, path: 'out/a.png' }, { root: 1, path: 'out/a.png' }]);
    expect(workspaceLocations('c:/projects/app/out/a.png', ROOTS)).toEqual([{ root: 0, path: 'out/a.png' }]);
    expect(workspaceLocations('/home/me/site/a.png', ROOTS)).toEqual([{ root: 1, path: 'a.png' }]);
    expect(workspaceLocations('/home/me/site-old/a.png', ROOTS)).toEqual([]);
  });
});

describe('loadWorkspaceImage', () => {
  it('reads the picture from the folder that has it and returns a data address', async () => {
    const asked: string[] = [];
    const fetchGate = async (path: string) => {
      asked.push(path);
      if (path === '/v1/files/roots') return reply(200, { environments: [{ environmentId: 'cli-1', label: 'CLI', roots: ROOTS }] });
      if (path.includes('root=0')) return reply(404, { error: { message: 'That file or folder does not exist.', code: 'not_found' } });
      return reply(200, { kind: 'image', mime: 'image/png', data: 'AAAA', path: 'a.png', size: 3 });
    };
    await expect(loadWorkspaceImage(fetchGate, 'cli-1', 'a.png')).resolves.toBe('data:image/png;base64,AAAA');
    expect(asked[2]).toBe('/v1/files/read?environmentId=cli-1&root=1&path=a.png&image=1');
  });

  it('says why when there is no picture to show', async () => {
    const fetchGate = async (path: string) => path === '/v1/files/roots'
      ? reply(200, { environments: [{ environmentId: 'cli-1', label: 'CLI', roots: [ROOTS[0]] }] })
      : reply(200, { kind: 'too_large', path: 'a.png', size: 9e7 });
    await expect(loadWorkspaceImage(fetchGate, 'cli-1', 'a.png')).rejects.toThrow('too large');
    await expect(loadWorkspaceImage(fetchGate, 'cli-1', 'D:\\else\\a.png')).rejects.toThrow('outside the agent’s folders');
    await expect(loadWorkspaceImage(fetchGate, 'other', 'a.png')).rejects.toThrow('no folders');
  });
});
