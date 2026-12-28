declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
  readdirSync(path: string, opts: { withFileTypes: boolean }): Array<{
    name: string;
    isDirectory(): boolean;
  }>;
};
const nodePath = jest.requireActual('path') as {
  join(...parts: string[]): string;
};

function readSource(...parts: string[]): string {
  return nodeFs.readFileSync([__dirname, ...parts].join(SEP), 'utf8');
}

function readListRowSource(): string {
  return readSource('..', 'src', 'components', 'ui', 'ListRow.tsx');
}

function listFilesWithListRow(dir: string, out: string[]): void {
  for (const entry of nodeFs.readdirSync(dir, { withFileTypes: true })) {
    const full = nodePath.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (entry.name !== 'ui') {
        listFilesWithListRow(full, out);
      }
      continue;
    }
    if (!full.endsWith('.tsx')) {
      continue;
    }
    const src = nodeFs.readFileSync(full, 'utf8');
    if (/<ListRow[\s>]/.test(src)) {
      out.push(full);
    }
  }
}

// `ListRow` took no `selected` prop and emitted no `accessibilityState`, so a
// marked row read as a flat one. The optional `selected` is forwarded
// defined-only, mirroring the `Button` pattern.
describe('ListRow selected state screen-reader wiring', () => {
  test('the kit declares an optional selected prop on ListRowProps', () => {
    const src = readListRowSource();
    // Optional, so every existing call site compiles untouched and emits no
    // state — exactly as today.
    expect(src).toContain('selected?: boolean;');
  });

  test('the kit forwards selected defined-only into accessibilityState', () => {
    const src = readListRowSource();
    // Mirrors the Button defined-only pattern at Button.tsx:38: an undefined
    // selected spreads nothing, so rows that never pass it emit an empty
    // state object — no behaviour change for any other call site.
    expect(src).toMatch(
      /accessibilityState=\{\{\s*\.\.\.\(selected !== undefined \? \{ selected \} : null\)\s*\}\}/,
    );
  });

  test('the kit keeps role, label, and hint wiring byte-identical', () => {
    const src = readListRowSource();
    // The new state supplements the existing row semantics; it does not
    // replace them.
    expect(src).toContain(
      "accessibilityRole={interactive ? 'button' : undefined}",
    );
    // The derived label is unchanged for every caller that hands no
    // announcement of its own — only the `??` in front of it is new, and the
    // fallback below is the label this line has always produced.
    expect(src).toContain(
      'accessibilityLabel={accessibilityLabel ?? (subtitle ? `${title}, ${subtitle}` : title)}',
    );
    expect(src).toContain('accessibilityHint={accessibilityHint}');
  });

  test('no other ListRow call site passes selected', () => {
    // Every other ListRow leaves selected undefined and emits no state. The
    // backend rows left ListRow for rows of their own (config-sheets-test).
    const srcRoot = [__dirname, '..', 'src', 'components'].join(SEP);
    const withListRow: string[] = [];
    listFilesWithListRow(srcRoot, withListRow);
    // The kit file itself declares and forwards the prop but renders no row.
    const callSites = withListRow.filter(
      (file) => !file.endsWith('ui/ListRow.tsx'),
    );
    expect(callSites.length).toBeGreaterThan(0);
    const passing = callSites.filter((file) => {
      const src = nodeFs.readFileSync(file, 'utf8');
      return /<ListRow[\s\S]*?selected=\{/.test(src);
    });
    expect(passing).toEqual([
      // ADR 0028: the mode sheet marks the chat's mode, one of three.
      nodePath.join(srcRoot, 'chat', 'chat-mode-sheet.tsx'),
      // VS-094: the changes sheet marks the file whose diff is open.
      nodePath.join(srcRoot, 'chat', 'session-changes-sheet.tsx'),
    ]);
  });
});

// `ListRow` announces a row with the string it draws, so a row drawn from a
// line composed to a budget — the Scorecards card's is (`scorecardCardLine`) —
// would drop the same facts from the sentence a screen reader reads as from the
// pixels. An optional announcement the kit reads verbatim is what lets such a
// row say the whole thing while drawing what fits; a row that hands none keeps
// the label it has always derived.
describe('ListRow announcement screen-reader wiring', () => {
  test('the kit declares an optional accessibilityLabel on ListRowProps', () => {
    const src = readListRowSource();
    // Optional, so every existing call site compiles untouched and announces
    // exactly what it draws — the label derived from title and subtitle.
    expect(src).toContain('accessibilityLabel?: string;');
  });

  test('a row handed an announcement reads it, and the drawn label is the fallback', () => {
    const src = readListRowSource();
    // ONE expression, so the two rules cannot drift: the handed string wins,
    // and everything else is the label this row announced before the prop
    // existed.
    expect(src).toContain(
      'accessibilityLabel={accessibilityLabel ?? (subtitle ? `${title}, ${subtitle}` : title)}',
    );
    // The row still draws what it draws: the new prop is not a visual.
    expect(src).toContain('{subtitle}');
  });

  test('scorecards and the side drawer are the callers that hand an a11y label', () => {
    // Scorecards composes a budgeted line; the side drawer announces Gate /
    // nav rows with an explicit label. Every other ListRow still derives its
    // own label from title/subtitle.
    const srcRoot = [__dirname, '..', 'src', 'components'].join(SEP);
    const withListRow: string[] = [];
    listFilesWithListRow(srcRoot, withListRow);
    const callSites = withListRow.filter(
      (file) => !file.endsWith('ui/ListRow.tsx'),
    );
    expect(callSites.length).toBeGreaterThan(0);
    const passing = callSites.filter((file) => {
      const src = nodeFs.readFileSync(file, 'utf8');
      return /<ListRow[\s\S]*?accessibilityLabel=\{/.test(src);
    });
    expect(passing.sort()).toEqual(
      [
        nodePath.join(srcRoot, 'activity', 'scorecards-section.tsx'),
      ].sort(),
    );
  });
});
