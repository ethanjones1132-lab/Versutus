import { botToEditInput, buildBotUpdatePatch, type PublicBot } from '@/lib/gateway/bots';

function bot(overrides: Partial<PublicBot> = {}): PublicBot {
  return {
    id: 'coder',
    displayName: 'Coder',
    routable: true,
    ...overrides,
  };
}

describe('bot edit form helpers', () => {
  test('botToEditInput prefills from what the Gate reports', () => {
    const input = botToEditInput(
      bot({
        description: 'Reads code and writes findings',
        model: { default: 'opencode-zen/laguna-s-2.1-free', provider: 'opencode-zen' },
      }),
    );
    expect(input).toEqual({
      name: 'Coder',
      description: 'Reads code and writes findings',
      modelId: 'opencode-zen/laguna-s-2.1-free',
      providerId: 'opencode-zen',
    });
  });

  test('botToEditInput tolerates an older Gate that reports neither description nor pin', () => {
    expect(botToEditInput(bot())).toEqual({
      name: 'Coder',
      description: '',
      modelId: '',
      providerId: '',
    });
  });

  test('buildBotUpdatePatch keeps only the fields the form actually filled', () => {
    // Blank means "leave unchanged" — the patch must omit it entirely so the
    // Gate never wipes a stored value the form did not show.
    expect(buildBotUpdatePatch({ description: 'Reads code' })).toEqual({ description: 'Reads code' });
  });

  test('buildBotUpdatePatch trims values and drops whitespace-only ones', () => {
    expect(
      buildBotUpdatePatch({
        description: '  Reads code  ',
        soul: '   ',
        modelId: 'zen/laguna',
        providerId: '',
      }),
    ).toEqual({ description: 'Reads code', modelId: 'zen/laguna' });
  });

  test('an all-blank form produces an empty patch instead of a wipe', () => {
    expect(buildBotUpdatePatch({})).toEqual({});
  });

  test('a blank description on a Bot that has one is an explicit clear', () => {
    // The form is prefilled with the description it shows, so a blank field is
    // the operator emptying it — not the Gate's "leave what I hold" (VS-235).
    // A Bot with no description has nothing to clear, so the key stays absent.
    const stored = bot({ description: 'Reads code and writes findings' });
    expect(buildBotUpdatePatch({ description: '' }, stored)).toEqual({ description: null });
    expect(buildBotUpdatePatch({}, stored)).toEqual({ description: null });
    expect(buildBotUpdatePatch({ description: '   ' }, stored)).toEqual({ description: null });
  });

  test('an untouched description still produces no key', () => {
    // undefined (or an all-blank draft) against a Bot with nothing stored is
    // still silence: the patch may not invent a clear from a missing field.
    expect('description' in buildBotUpdatePatch({ description: undefined })).toBe(false);
    expect(buildBotUpdatePatch({ description: '' }, bot())).toEqual({});
    expect(buildBotUpdatePatch({}, bot({ description: '   ' }))).toEqual({});
  });

  test('a filled description still wins over what the Bot holds, trimmed', () => {
    expect(buildBotUpdatePatch({ description: '  Writes tests  ' }, bot({ description: 'Reads code' }))).toEqual({
      description: 'Writes tests',
    });
  });

  test('an explicit null description is preserved as a clear instruction', () => {
    expect(buildBotUpdatePatch({ description: null })).toEqual({ description: null });
  });

  test('explicit null model fields are preserved as clear instructions', () => {
    expect(buildBotUpdatePatch({ modelId: null, providerId: null })).toEqual({
      modelId: null,
      providerId: null,
    });
  });
});
