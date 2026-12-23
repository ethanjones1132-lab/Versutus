import {
  attachmentChars,
  buildChatContent,
  chatAttachmentFromUnknown,
  chatAttachmentsFromPicker,
  chatFilesFromPicker,
  MAX_CHAT_ATTACHMENTS,
  MAX_CHAT_ATTACHMENT_CHARS,
  supportsImageInput,
  attachmentSupport,
} from '@/lib/gateway/chat-parts';

declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readSource(rel: string[]): string {
  return nodeFs
    .readFileSync([__dirname, '..', ...rel].join(SEP), 'utf8')
    .replace(/\r\n/g, '\n');
}

describe('chatAttachmentFromUnknown', () => {
  it('keeps an image with a uri', () => {
    expect(chatAttachmentFromUnknown({ uri: 'data:image/png;base64,AA', mimeType: 'image/png' })).toEqual({
      kind: 'image',
      uri: 'data:image/png;base64,AA',
      mimeType: 'image/png',
      name: undefined,
    });
  });

  it('drops a non-image or a uri-less record', () => {
    expect(chatAttachmentFromUnknown({ uri: 'x', mimeType: 'application/pdf' })).toBeNull();
    expect(chatAttachmentFromUnknown({ mimeType: 'image/png' })).toBeNull();
    expect(chatAttachmentFromUnknown(null)).toBeNull();
  });

  it('restores a bounded document attachment with its original base64 payload', () => {
    expect(chatAttachmentFromUnknown({
      kind: 'file', uri: 'file:///tmp/a.pdf', fileData: 'AQID', mimeType: 'application/pdf', name: 'a.pdf',
    })).toEqual({
      kind: 'file', uri: 'file:///tmp/a.pdf', fileData: 'AQID', mimeType: 'application/pdf', name: 'a.pdf',
    });
  });
});

describe('chatAttachmentsFromPicker', () => {
  it('caps the count and drops duplicates and non-images', () => {
    const assets = [
      { uri: 'img:1', mimeType: 'image/png' },
      { uri: 'img:1', mimeType: 'image/png' },
      { uri: 'doc:1', mimeType: 'application/pdf' },
      { uri: 'img:2', mimeType: 'image/jpeg' },
      { uri: 'img:3', mimeType: 'image/png' },
      { uri: 'img:4', mimeType: 'image/png' },
      { uri: 'img:5', mimeType: 'image/png' },
    ];
    expect(chatAttachmentsFromPicker(assets).attachments.map((a) => a.uri)).toEqual([
      'img:1',
      'img:2',
      'img:3',
      'img:4',
    ]);
  });

  it('turns a base64 picker asset into a data URL the provider can fetch', () => {
    const { attachments } = chatAttachmentsFromPicker([
      { uri: 'file:///tmp/a.png', mimeType: 'image/png', base64: 'QUJD', fileName: 'a.png' },
    ]);
    const [attachment] = attachments;
    expect(attachment.uri).toBe('data:image/png;base64,QUJD');
    expect(attachment.name).toBe('a.png');
  });

  it('respects the room left when attachments already exist', () => {
    const assets = [{ uri: 'a' }, { uri: 'b' }, { uri: 'c' }];
    expect(
      chatAttachmentsFromPicker(assets, MAX_CHAT_ATTACHMENTS - 1).attachments.map((a) => a.uri),
    ).toEqual(['a']);
  });
});

/**
 * ATTACH-2. A picker hands back the camera's own bytes as base64, and those
 * strings are held for as long as the operator is typing — then copied into the
 * user message AND into the one request body that carries them all or none.
 * Four camera-roll photos are tens of megabytes on a phone that has to survive
 * the picker, so a turn's image bytes are budgeted and a picture past it is
 * refused out loud rather than held until send.
 */
describe('one turn of photos is bounded by bytes, not only by count', () => {
  /** A picker asset of `chars` base64 characters — the size that is held here. */
  function photo(chars: number, index: number) {
    return {
      uri: `file:///tmp/${index}.jpg`,
      mimeType: 'image/jpeg',
      // Distinct content per picture: the fold dedupes identical data URLs, so
      // equal bytes would read as the same photo picked twice.
      base64: String.fromCharCode(65 + index).repeat(chars),
      fileName: `${index}.jpg`,
    };
  }

  it('a photo that would push the turn past the budget is refused, not staged', () => {
    const oneMiB = 1024 * 1024;
    const picked = chatAttachmentsFromPicker([
      photo(oneMiB, 1),
      // A second picture that on its own would swallow the whole turn's budget.
      photo(MAX_CHAT_ATTACHMENT_CHARS - 4096, 2),
    ]);

    expect(picked.attachments).toHaveLength(1);
    expect(picked.refused).toBe(1);
    // The refused picture is not held anywhere, so its bytes are not this
    // phone's problem: the staged list is what the send would carry.
    expect(attachmentChars(picked.attachments)).toBeLessThan(MAX_CHAT_ATTACHMENT_CHARS);
  });

  it('the budget is spent across picks, not reset by each one', () => {
    const half = Math.floor(MAX_CHAT_ATTACHMENT_CHARS / 2) - 8192;
    const first = chatAttachmentsFromPicker([photo(half, 1), photo(half, 2)]);
    expect(first.refused).toBe(0);
    expect(first.attachments).toHaveLength(2);

    // What is already staged counts against the next pick: two more of the same
    // pictures do not double what this phone is holding.
    const second = chatAttachmentsFromPicker(
      [photo(half, 3), photo(half, 4)],
      first.attachments.length,
      attachmentChars(first.attachments),
    );
    expect(second.attachments).toHaveLength(0);
    expect(second.refused).toBe(2);
  });

  it('the pick asks the picker to compress, not for the camera bytes', () => {
    const screen = readSource(['src', 'components', 'chat', 'chat-screen.tsx']);
    const options = screen.match(/launchImageLibraryAsync\(\{[\s\S]*?\}\)/)?.[0];
    expect(options).toBeDefined();
    // quality: 1 is expo-image-picker's "maximum quality" — the bytes are the
    // camera's, which is the whole cost this budget exists to bound.
    expect(options).not.toMatch(/quality:\s*1\b/);
    expect(options).toMatch(/quality:\s*0\.5/);
  });

  it('a refused photo is said out loud, and the notice is rendered', () => {
    const screen = readSource(['src', 'components', 'chat', 'chat-screen.tsx']);
    expect(screen).toMatch(/if \(picked\.refused > 0\) setAttachNotice\(attachmentRefusedCopy\(picked\.refused\)\)/);
    expect(screen).toContain('attachmentRefusedCopy');
    expect(screen).toMatch(/\{attachNotice \?/);
  });
});

describe('buildChatContent', () => {
  it('keeps a plain string when there are no attachments', () => {
    expect(buildChatContent('  hello  ')).toBe('hello');
    expect(buildChatContent('hello', [])).toBe('hello');
  });

  it('puts text first, then each image part', () => {
    expect(
      buildChatContent('what is this?', [
        { kind: 'image', uri: 'data:image/png;base64,AA' },
        { kind: 'image', uri: 'data:image/png;base64,BB' },
      ]),
    ).toEqual([
      { type: 'text', text: 'what is this?' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AA' } },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,BB' } },
    ]);
  });

  it('allows an image-only turn with no empty text part', () => {
    expect(buildChatContent('   ', [{ kind: 'image', uri: 'data:image/png;base64,AA' }])).toEqual([
      { type: 'image_url', image_url: { url: 'data:image/png;base64,AA' } },
    ]);
  });
});

describe('supportsImageInput', () => {
  it('is true only for an explicit image signal', () => {
    expect(supportsImageInput({ capabilities: ['image'] })).toBe(true);
    expect(supportsImageInput({ input_modalities: ['text', 'image'] })).toBe(true);
  });

  it('fails closed for an absent or text-only model', () => {
    expect(supportsImageInput(null)).toBe(false);
    expect(supportsImageInput({ capabilities: ['text', 'tools'] })).toBe(false);
    expect(supportsImageInput({ capabilities: 'image' })).toBe(false);
  });
});

describe('attachmentSupport', () => {
  const backend = ['chat', 'image-input', 'file-input'];

  it('offers both when the backend takes them and no model is picked', () => {
    expect(attachmentSupport(undefined, backend)).toEqual({ images: true, files: true });
    expect(attachmentSupport({ capabilities: ['tools'] }, backend)).toEqual({ images: true, files: true });
  });

  it('keeps photos off for a model that lists its inputs without images', () => {
    expect(attachmentSupport({ input_modalities: ['text'] }, backend)).toEqual({ images: false, files: true });
  });

  it('leaves a backend that declares neither to the model, as before', () => {
    expect(attachmentSupport(undefined, ['chat'])).toEqual({ images: false, files: false });
    expect(attachmentSupport({ capabilities: ['vision', 'pdf'] }, undefined)).toEqual({ images: true, files: true });
  });
});

describe('the composer attach is capability-gated', () => {
  it('chat-screen offers onAttach only when the model declares image input', () => {
    const screen = readSource(['src', 'components', 'chat', 'chat-screen.tsx']);
    expect(screen).toContain('attachmentSupport(selectedModelInfo, threadBackend?.capabilities)');
    expect(screen).toContain('onAttach={canAttach ? handleAttach : undefined}');
    expect(screen).toContain("sendChatInput(text, { skills: skillsState.skills, attachments: files })");
  });

  it('the composer renders the attach control and the staged chips', () => {
    const composer = readSource(['src', 'components', 'chat', 'chat-composer.tsx']);
    expect(composer).toContain('onAttach');
    expect(composer).toContain('attachmentRow');
    expect(composer).toContain('onRemoveAttachment');
  });
});

describe('a denied photo-library permission is never a silent no-op', () => {
  it('the denial branch records a notice instead of returning with no state', () => {
    const screen = readSource(['src', 'components', 'chat', 'chat-screen.tsx']);
    expect(screen).not.toContain('if (!permission.granted) return;');
    expect(screen).toMatch(/if \(!permission\.granted\) \{[\s\S]{0,400}?setAttachNotice\(/);
  });

  it('the notice is rendered beside the composer and cleared before the picker opens', () => {
    const screen = readSource(['src', 'components', 'chat', 'chat-screen.tsx']);
    expect(screen).toMatch(/\{attachNotice \?/);
    expect(screen).toMatch(/setAttachNotice\(undefined\)/);
  });

  it('a permanent denial names Settings; an askable denial offers another tap', () => {
    const screen = readSource(['src', 'components', 'chat', 'chat-screen.tsx']);
    expect(screen).toMatch(/Photos access is off[^']*Settings/);
    expect(screen).toMatch(/canAskAgain/);
  });

  it('the notice can be dismissed and the capability gate is untouched', () => {
    const screen = readSource(['src', 'components', 'chat', 'chat-screen.tsx']);
    expect(screen).toContain('onAttach={canAttach ? handleAttach : undefined}');
    expect(screen).toContain('accessibilityLabel="Dismiss attach notice"');
  });
});

describe('a refused export handoff is never a silent no-op', () => {
  it('the export awaits the share result instead of discarding it', () => {
    const screen = readSource(['src', 'components', 'bots', 'bot-sheets.tsx']);
    expect(screen).not.toContain('void shareBotHandoff(');
    expect(screen).toMatch(/await shareBotHandoff\(/);
  });

  it('a false answer records the refusal line and a new attempt clears the old one', () => {
    const screen = readSource(['src', 'components', 'bots', 'bot-sheets.tsx']);
    expect(screen).toContain('setHandoffShareNotice(shareRefusalCopy())');
    expect(screen).toMatch(
      /const handleExportBot = useCallback\([\s\S]{0,200}?setHandoffShareNotice\(undefined\)/,
    );
  });

  it('the notice is threaded to the detail sheet and rendered under the export row', () => {
    const screen = readSource(['src', 'components', 'bots', 'bot-sheets.tsx']);
    expect(screen).toContain('exportNotice={handoffShareNotice}');
    const sheet = readSource(['src', 'components', 'chat', 'bot-detail-sheet.tsx']);
    expect(sheet).toMatch(/\{onExport && exportNotice \?/);
    expect(sheet).toContain('accessibilityLabel="Dismiss export notice"');
  });

  it('closing the sheet clears the notice so a later Bot never inherits it', () => {
    const screen = readSource(['src', 'components', 'bots', 'bot-sheets.tsx']);
    expect(screen).toMatch(
      /onClose=\{\(\) => \{[\s\S]{0,120}?setDetailBot\(null\);[\s\S]{0,120}?setHandoffShareNotice\(undefined\)/,
    );
  });

  it('keep-working: the payload and readiness gate are untouched', () => {
    const screen = readSource(['src', 'components', 'bots', 'bot-sheets.tsx']);
    expect(screen).toContain(
      'skills: known?.skills ?? [],',
    );
    expect(screen).toContain(
      'routines: known?.routines ?? [],',
    );
    expect(screen).toContain(
      'onExport={described && handoffShareReady ? handleExportBot : undefined}',
    );
    // Another Bot's skills or routines never leak into this one's packet.
    const chat = readSource(['src', 'components', 'chat', 'chat-screen.tsx']);
    expect(chat).toContain('skills: skillsState.botId === botId ? skillsState.skills : []');
    expect(chat).toContain('routines: routineState.botId === botId ? routineState.jobs : []');
    expect(screen).toContain('shareRefusalCopy()');
  });
});

describe('P1 camera capture rides the existing bounded image path', () => {
  it('the screen asks for camera permission and renders a denial notice', () => {
    const screen = readSource(['src', 'components', 'chat', 'chat-screen.tsx']);
    expect(screen).toMatch(/requestCameraPermissionsAsync/);
    expect(screen).not.toMatch(/if \(!permission\.granted\) return;/);
    expect(screen).toMatch(/setAttachNotice\(/);
  });

  it('camera capture folds through chatAttachmentsFromPicker, honoring the turn budget', () => {
    const screen = readSource(['src', 'components', 'chat', 'chat-screen.tsx']);
    expect(screen).toMatch(/launchCameraAsync/);
    expect(screen).toMatch(/chatAttachmentsFromPicker\(result\.assets/);
  });

  it('the camera control is gated on the image capability, like the library control', () => {
    const screen = readSource(['src', 'components', 'chat', 'chat-screen.tsx']);
    // The same canAttach flag that hides the paperclip for a text model must
    // also hide camera capture: a model that cannot take an image cannot take
    // a photo either. `attachmentSupport` is the authority for that flag.
    expect(screen).toContain('const { images: canAttach, files: canAttachFile } = attachmentSupport(selectedModelInfo, threadBackend?.capabilities)');
    expect(screen).toContain('onTakePhoto={canAttach ? handleTakePhoto : undefined}');
  });
});

describe('P1 non-image documents', () => {
  it('a non-image file is staged as a file attachment rather than dropped', () => {
    const { attachments } = chatFilesFromPicker([
      { uri: 'file:///tmp/a.pdf', mimeType: 'application/pdf', base64: 'AQID', name: 'a.pdf' },
    ]);
    expect(attachments).toHaveLength(1);
    expect(attachments[0]).toMatchObject({ kind: 'file', uri: 'file:///tmp/a.pdf', fileData: 'AQID', mimeType: 'application/pdf', name: 'a.pdf' });
  });

  it('a non-image attachment counts against the turn byte budget and is refused past it', () => {
    const huge = 'x'.repeat(MAX_CHAT_ATTACHMENT_CHARS + 1);
    const picked = chatFilesFromPicker([{ uri: 'file:///tmp/large.pdf', mimeType: 'application/pdf', base64: huge }]);
    expect(picked.attachments).toHaveLength(0);
    expect(picked.refused).toBe(1);
  });

  it('serializes a file attachment as an OpenAI Chat Completions file content part', () => {
    expect(
      buildChatContent('read it', [
        { kind: 'file', uri: 'file:///tmp/a.pdf', fileData: 'AA==', mimeType: 'application/pdf', name: 'a.pdf' },
      ]),
    ).toEqual([
      { type: 'text', text: 'read it' },
      { type: 'file', file: { filename: 'a.pdf', file_data: 'AA==' } },
    ]);
  });

  it('supportsFileInput is exported and fails closed like supportsImageInput', () => {
    // Use a dynamic require so a missing export reads as RED rather than as a
    // compile-time failure that skips the file.
    const mod = require('@/lib/gateway/chat-parts');
    expect(typeof mod.supportsFileInput).toBe('function');
    expect(mod.supportsFileInput(null)).toBe(false);
    expect(mod.supportsFileInput({ capabilities: ['text', 'tools'] })).toBe(false);
    expect(mod.supportsFileInput({ capabilities: 'file' })).toBe(false);
    expect(mod.supportsFileInput({ capabilities: ['image'] })).toBe(false);
    expect(mod.supportsFileInput({ capabilities: ['file'] })).toBe(true);
    expect(mod.supportsFileInput({ capabilities: ['document'] })).toBe(true);
    expect(mod.supportsFileInput({ capabilities: ['pdf'] })).toBe(true);
    expect(mod.supportsFileInput({ input_modalities: ['text', 'file'] })).toBe(true);
  });

  it('the chat screen offers document attach only for a file-capable model', () => {
    const screen = readSource(['src', 'components', 'chat', 'chat-screen.tsx']);
    expect(screen).toContain('const { images: canAttach, files: canAttachFile } = attachmentSupport(selectedModelInfo, threadBackend?.capabilities)');
  });
});
