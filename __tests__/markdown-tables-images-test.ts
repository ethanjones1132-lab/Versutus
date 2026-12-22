import { markdownBlocksForDisplay, parseMarkdown } from '@/components/chat/markdown/parser';

const plain = (cells: { text: string }[][]) => cells.map((cell) => cell.map((span) => span.text).join(''));

describe('pipe tables', () => {
  it('reads a header, alignment and rows, with or without outer pipes', () => {
    for (const source of [
      '| File | Lines | Note |\n|:-----|------:|:----:|\n| a.ts | 12 | **new** |\n| b.ts | 3 |  |',
      'File | Lines | Note\n:--- | ---: | :---:\na.ts | 12 | **new**\nb.ts | 3 |',
    ]) {
      const [table] = parseMarkdown(source);
      if (table.type !== 'table') throw new Error(`not a table: ${table.type}`);
      expect(table.align).toEqual(['left', 'right', 'center']);
      expect(plain(table.header)).toEqual(['File', 'Lines', 'Note']);
      expect(table.rows.map(plain)).toEqual([['a.ts', '12', 'new'], ['b.ts', '3', '']]);
      expect(table.rows[0][2][0].bold).toBe(true);
    }
  });

  it('ends at the first line that is not a row, and keeps the text around it', () => {
    const blocks = parseMarkdown('Results:\n| a | b |\n|---|---|\n| 1 | 2 |\n\nDone.');
    expect(blocks.map((block) => block.type)).toEqual(['paragraph', 'table', 'paragraph']);
  });

  it('keeps a pipe that is escaped or inside code in its cell, and evens out short and long rows', () => {
    const [table] = parseMarkdown('| cmd | means |\n|---|---|\n| `a | b` | x \\| y |\n| only |\n| 1 | 2 | 3 |');
    if (table.type !== 'table') throw new Error('not a table');
    expect(table.rows.map(plain)).toEqual([['a | b', 'x | y'], ['only', ''], ['1', '2']]);
  });

  it('leaves prose with pipes alone', () => {
    for (const source of ['run a | b', 'a | b\n---', '| a | b |\n|---|']) {
      expect(parseMarkdown(source).some((block) => block.type === 'table')).toBe(false);
    }
  });
});

describe('images', () => {
  it('makes a line that is only an image into an image', () => {
    expect(parseMarkdown('![chart](out/chart.png)')).toEqual([{ type: 'image', src: 'out/chart.png', alt: 'chart' }]);
  });

  it('keeps the words around an image and shows the picture after them', () => {
    const blocks = parseMarkdown('Before ![shot](C:\\Users\\A B\\shot.png) after');
    expect(blocks.map((block) => block.type)).toEqual(['paragraph', 'image']);
    expect(blocks[1]).toEqual({ type: 'image', src: 'C:\\Users\\A B\\shot.png', alt: 'shot' });
  });

  it('shows pictures named in a list, a heading and a table after that block', () => {
    const list = parseMarkdown('1. ![a](a.png)\n2. ![b](b.png)');
    expect(list.map((block) => block.type)).toEqual(['list', 'image', 'image']);
    const table = parseMarkdown('| shot |\n|---|\n| ![c](c.png) |');
    expect(table.map((block) => block.type)).toEqual(['table', 'image']);
  });

  it('drops a title and angle brackets from the source, and leaves code alone', () => {
    expect(parseMarkdown('![](<my shot.png> "Title")')).toEqual([{ type: 'image', src: 'my shot.png', alt: '' }]);
    expect(parseMarkdown('`![x](y.png)`').map((block) => block.type)).toEqual(['paragraph']);
  });

  it('waits for the reply to finish before drawing anything', () => {
    expect(markdownBlocksForDisplay('![a](a.png)', true).map((block) => block.type)).toEqual(['paragraph']);
  });
});
