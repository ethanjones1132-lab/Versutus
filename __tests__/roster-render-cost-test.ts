declare const __dirname: string;

const SEP = __dirname.includes('\\') ? '\\' : '/';
const nodeFs = jest.requireActual('fs') as {
  readFileSync(path: string, encoding: string): string;
};

function readBotsPageSource(): string {
  // bots-page.tsx is CRLF on disk; normalize so the block regexes below do
  // not depend on the file's line endings.
  return nodeFs
    .readFileSync(
      [__dirname, '..', 'src', 'components', 'bots', 'bots-page.tsx'].join(SEP),
      'utf8',
    )
    .replace(/\r\n/g, '\n');
}

describe('roster render cost', () => {
  test('BotsPage is exported via React.memo so unchanged props skip a re-render', () => {
    // The Chat tab landing re-renders on every provider change (streamed
    // frames, run events, connection pulses). Wrapping the export in memo
    // lets a parent that passes stable props skip remounting the whole list.
    const src = readBotsPageSource();
    expect(src).toMatch(/export const BotsPage = memo\(BotsPageImpl\)/);
    expect(src).toMatch(/BotsPage\.displayName = 'BotsPage'/);
  });

  test('the roster rows render through a windowed FlatList instead of a plain map', () => {
    // The Chat landing — the first screen the operator sees — was the last
    // large list without windowing. A 200-bot roster must mount only the rows
    // on screen, not the whole ScrollView at once per streamed frame.
    const src = readBotsPageSource();
    const list = src.match(/\n {4}<FlatList<PageItem>[\s\S]*?\n {4}\/>/)?.[0];
    expect(list).toBeDefined();
    expect(list).toMatch(/data=\{items\}/);
    expect(list).toMatch(/keyExtractor=\{\(item\) => item\.key\}/);
    expect(list).toMatch(/removeClippedSubviews/);
    expect(list).toMatch(/initialNumToRender=\{8\}/);
    expect(list).toMatch(/maxToRenderPerBatch=\{8\}/);
    expect(list).toMatch(/windowSize=\{5\}/);
  });

  test('the search TextField lives inside ListHeaderComponent, not the windowed rows', () => {
    // The search field is fixed chrome — it must not become a virtualized row
    // that unmounts as the operator scrolls. The group-room conversion keeps
    // the same split: fixed bits above/below, only the rows window.
    const src = readBotsPageSource();
    const list = src.match(/\n {4}<FlatList<PageItem>[\s\S]*?\n {4}\/>/)?.[0];
    expect(list).toBeDefined();
    // Header carries the search input, the agent error, and the rooms error.
    expect(list).toMatch(/ListHeaderComponent=\{[\s\S]*?placeholder="Search Bots and groups"/);
    expect(list).toMatch(/ListHeaderComponent=\{[\s\S]*?styles\.error/);
    // Footer carries the empty states and what this Gate cannot do.
    expect(list).toMatch(/ListFooterComponent=\{[\s\S]*?capabilityNotes\.map/);
    // The old unbounded JSX map into the ScrollView is gone — rows are now
    // built into the windowed `items` array (visibleRows.map(...) returns
    // RosterItem objects, not <ListRow>), and renderItem is the only place
    // that returns rows.
    expect(src).not.toMatch(/visibleRows\.map\(\(row\) => \{/);
    expect(src).not.toMatch(/visibleGroups\.map\(\(group\) => \(/);
    // Only the windowed renderItem returns a ListRow for a row/group.
    expect(src).toMatch(/const renderItem = useCallback\(\s*\(\{ item \}: \{ item: PageItem \}\) =>/);
  });
});
