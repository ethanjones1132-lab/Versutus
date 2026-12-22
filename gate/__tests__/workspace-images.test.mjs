import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { createWorkspaceFiles, MAX_IMAGE_BYTES } from '../core/workspace-files.mjs';

const PNG = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13]);

test('a picture is handed over as bytes only when asked for as a picture', async () => {
  const root = await mkdtemp(join(tmpdir(), 'ws-img-'));
  try {
    const files = createWorkspaceFiles({ listEnvironments: async () => [{ id: 'e', workspacePolicy: { roots: [root] } }] });
    const cases = {
      'a.png': [PNG, 'image/png'],
      'b.jpg': [Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0]), 'image/jpeg'],
      'c.gif': [Buffer.from('GIF89a\x00\x00', 'binary'), 'image/gif'],
      'd.webp': [Buffer.from('RIFF\x00\x00\x00\x00WEBPVP8 ', 'binary'), 'image/webp'],
    };
    for (const [name, [bytes, mime]] of Object.entries(cases)) {
      await writeFile(join(root, name), bytes);
      const read = await files.read('e', 0, name, { image: true });
      assert.deepEqual([read.kind, read.mime, read.data], ['image', mime, bytes.toString('base64')]);
      assert.equal((await files.read('e', 0, name)).data, undefined, 'the file viewer is answered as before');
    }

    // The name is not believed: only the bytes decide.
    await writeFile(join(root, 'fake.png'), 'just text');
    assert.equal((await files.read('e', 0, 'fake.png', { image: true })).kind, 'text');

    await writeFile(join(root, 'big.png'), Buffer.concat([PNG, Buffer.alloc(MAX_IMAGE_BYTES)]));
    const big = await files.read('e', 0, 'big.png', { image: true });
    assert.deepEqual([big.kind, big.data], ['too_large', undefined]);

    await assert.rejects(files.read('e', 0, '../a.png', { image: true }), { code: 'outside_workspace' });
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
