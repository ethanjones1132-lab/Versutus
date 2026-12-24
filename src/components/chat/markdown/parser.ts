/**
 * Minimal, dependency-free markdown parser tuned for agent chat output.
 * Supports: fenced code blocks, headings (1-4), blockquotes, ordered/unordered
 * lists, horizontal rules, pipe tables, paragraphs, images, and inline bold /
 * italic / code / strikethrough / links. Bold spans may contain nested inline
 * styles.
 */

export type MdInline = {
  text: string;
  bold?: boolean;
  italic?: boolean;
  code?: boolean;
  strike?: boolean;
  link?: string;
  /** `![alt](src)`: the words stand in the text, the picture follows the block. */
  image?: { src: string; alt: string };
  /** A live reply's newest words are drawn faint. */
  alpha?: number;
};

export type MdAlign = 'left' | 'center' | 'right';

export type MdBlock =
  | { type: 'paragraph'; spans: MdInline[] }
  | { type: 'heading'; level: 1 | 2 | 3 | 4; spans: MdInline[] }
  | { type: 'code'; language?: string; code: string }
  | { type: 'quote'; spans: MdInline[] }
  // `start` is the number the model wrote on an ordered list's first item
  // (0 is valid). It is absent on unordered lists and on list blocks built by
  // hand before this field existed; the renderer treats absent as 1.
  | { type: 'list'; ordered: boolean; start?: number; items: MdInline[][] }
  | { type: 'table'; align: MdAlign[]; header: MdInline[][]; rows: MdInline[][][] }
  | { type: 'image'; src: string; alt: string }
  | { type: 'hr' };

const LIST_ITEM = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/;
const HEADING = /^(#{1,4})\s+(.*)$/;
const FENCE = /^\s*(```+|~~~+)\s*([\w+-]*)\s*$/;
const HR = /^\s*([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^>\s?(.*)$/;
const DELIMITER_CELL = /^:?-+:?$/;

const WORD_CHAR = /\w/;
const SPACE_CHAR = /\s/;

function isWordChar(ch: string | undefined): boolean {
  return ch !== undefined && WORD_CHAR.test(ch);
}

function isSpaceChar(ch: string | undefined): boolean {
  return ch !== undefined && SPACE_CHAR.test(ch);
}

/**
 * Is this `__` run one half of an identifier-like dunder (`__init__`,
 * `__name__`, `foo__bar__`)? Prose bold hugs words too, so the character
 * before the opener cannot tell them apart — `__init__.py` begins the text
 * with no character before it. A run belongs to a dunder when an identifier
 * joins it to the matching `__` run with no space or punctuation between.
 */
function isDunderHalf(text: string, at: number): boolean {
  // Opening half: walk the identifier to the next `__`.
  if (isWordChar(text[at + 2])) {
    for (let j = at + 2; j < text.length; j += 1) {
      if (text[j] === '_' && text[j + 1] === '_') return true;
      if (isSpaceChar(text[j]) || !isWordChar(text[j])) break;
    }
  }
  // Closing half: walk the identifier back to the previous `__`.
  if (isWordChar(text[at - 1])) {
    for (let j = at - 1; j >= 1; j -= 1) {
      if (text[j] === '_' && text[j - 1] === '_') return true;
      if (isSpaceChar(text[j]) || !isWordChar(text[j])) break;
    }
  }
  return false;
}

/**
 * Flanking rules for an emphasis opener: it may not be followed by whitespace
 * (so `2 * 3 * 4` and a lone `*` keep their stars). `__` also may not open
 * inside an identifier (`foo__bar`) or form a dunder (`__init__`). Plain `_`
 * additionally needs a word boundary at the start, which keeps snake_case
 * literal.
 */
function canOpenEmphasis(text: string, at: number, marker: string): boolean {
  const next = marker.length === 2 ? text[at + 2] : text[at + 1];
  if (next === undefined || isSpaceChar(next)) return false;
  if (marker === '__') {
    return !isWordChar(text[at - 1]) && !isDunderHalf(text, at);
  }
  if (marker === '_') {
    return at === 0 || isSpaceChar(text[at - 1]);
  }
  return true;
}

/**
 * First closer the flanking rules accept: it may not be preceded by
 * whitespace, a `__` closer may not be a dunder half, and a lone `*`/`_`
 * never closes on the first half of a `**`/`__` run, so `*a **b** c*` leaves
 * the inner pair for the bold branch.
 */
function findCloser(text: string, from: number, marker: string): number {
  for (let at = from; at <= text.length - marker.length; at += 1) {
    if (!text.startsWith(marker, at)) continue;
    if (marker.length === 1 && text[at + 1] === marker) {
      at += 1;
      continue;
    }
    if (isSpaceChar(text[at - 1])) continue;
    if (marker === '__' && isDunderHalf(text, at)) continue;
    return at;
  }
  return -1;
}

function mergeAdjacent(spans: MdInline[]): MdInline[] {
  const merged: MdInline[] = [];
  for (const span of spans) {
    const prev = merged[merged.length - 1];
    if (
      prev &&
      prev.bold === span.bold &&
      prev.italic === span.italic &&
      prev.code === span.code &&
      prev.strike === span.strike &&
      prev.link === span.link &&
      prev.image === span.image
    ) {
      prev.text += span.text;
    } else {
      merged.push({ ...span });
    }
  }
  return merged;
}

/**
 * `![alt](src)` starting at `at`. Brackets in the source are counted, because
 * a file called `shot (1).png` is ordinary; a title and `<...>` are dropped.
 */
function readImage(text: string, at: number): { alt: string; src: string; end: number } | null {
  const closeBracket = text.indexOf(']', at + 2);
  if (closeBracket < 0 || text[closeBracket + 1] !== '(') return null;
  let depth = 1;
  let end = closeBracket + 2;
  for (; end < text.length && text[end] !== '\n'; end += 1) {
    if (text[end] === '(') depth += 1;
    else if (text[end] === ')') {
      depth -= 1;
      if (depth === 0) break;
    }
  }
  if (depth !== 0) return null;
  const src = text
    .slice(closeBracket + 2, end)
    .trim()
    .replace(/\s+("[^"]*"|'[^']*')$/, '')
    .replace(/^<(.*)>$/, '$1');
  return src ? { alt: text.slice(at + 2, closeBracket), src, end: end + 1 } : null;
}

/** A table row's cells. A pipe that is escaped or inside code stays in its cell. */
function splitRow(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let inCode = false;
  const row = line.trim();
  for (let at = 0; at < row.length; at += 1) {
    if (row[at] === '\\' && row[at + 1] === '|') {
      cell += '|';
      at += 1;
    } else if (row[at] === '|' && !inCode) {
      cells.push(cell);
      cell = '';
    } else {
      if (row[at] === '`') inCode = !inCode;
      cell += row[at];
    }
  }
  cells.push(cell);
  // The outer pipes are optional, and leave an empty cell at each end.
  if (row.startsWith('|')) cells.shift();
  if (row.endsWith('|') && !row.endsWith('\\|')) cells.pop();
  return cells.map((entry) => entry.trim());
}

/** The column alignments when `header` and `delimiter` open a table. */
function tableAlignment(header: string, delimiter: string | undefined): MdAlign[] | null {
  if (!header.includes('|') || !delimiter?.includes('|')) return null;
  const cells = splitRow(delimiter);
  if (cells.length !== splitRow(header).length || !cells.every((cell) => DELIMITER_CELL.test(cell))) return null;
  return cells.map((cell) => (cell.endsWith(':') ? (cell.startsWith(':') ? 'center' : 'right') : 'left'));
}

/** Push a block, then the pictures its text names. */
function pushWithImages(blocks: MdBlock[], block: MdBlock, spans: MdInline[]) {
  blocks.push(block);
  pushImages(blocks, spans);
}

function pushImages(blocks: MdBlock[], spans: MdInline[]) {
  for (const span of spans) {
    if (span.image) blocks.push({ type: 'image', ...span.image });
  }
}

export function parseInline(text: string): MdInline[] {
  const spans: MdInline[] = [];
  let i = 0;
  let plainStart = 0;

  const pushPlain = (end: number) => {
    if (end > plainStart) spans.push({ text: text.slice(plainStart, end) });
  };

  while (i < text.length) {
    // Inline code span (backticks; no nested parsing inside)
    if (text[i] === '`') {
      const ticks = text.slice(i).match(/^`+/)?.[0] ?? '`';
      const close = text.indexOf(ticks, i + ticks.length);
      if (close > i + ticks.length - 1 && close !== -1) {
        pushPlain(i);
        spans.push({ text: text.slice(i + ticks.length, close), code: true });
        i = close + ticks.length;
        plainStart = i;
        continue;
      }
    }

    // Image ![alt](src)
    if (text[i] === '!' && text[i + 1] === '[') {
      const found = readImage(text, i);
      if (found) {
        pushPlain(i);
        spans.push({ text: found.alt || 'image', image: { src: found.src, alt: found.alt } });
        i = found.end;
        plainStart = i;
        continue;
      }
    }

    // Link [label](url)
    if (text[i] === '[') {
      const closeBracket = text.indexOf(']', i + 1);
      if (closeBracket > i + 1 && text[closeBracket + 1] === '(') {
        const closeParen = text.indexOf(')', closeBracket + 2);
        if (closeParen > closeBracket + 2) {
          pushPlain(i);
          spans.push({
            text: text.slice(i + 1, closeBracket),
            link: text.slice(closeBracket + 2, closeParen),
          });
          i = closeParen + 1;
          plainStart = i;
          continue;
        }
      }
    }

    // Bold **text** / __text__ (may contain nested inline styles)
    if (text.startsWith('**', i) || text.startsWith('__', i)) {
      const marker = text.slice(i, i + 2);
      const close = canOpenEmphasis(text, i, marker) ? findCloser(text, i + 2, marker) : -1;
      if (close > i + 2) {
        pushPlain(i);
        const inner = parseInline(text.slice(i + 2, close)).map((span) => ({
          ...span,
          bold: true,
        }));
        spans.push(...inner);
        i = close + 2;
        plainStart = i;
        continue;
      }
    }

    // Strikethrough ~~text~~
    if (text.startsWith('~~', i)) {
      const close = text.indexOf('~~', i + 2);
      if (close > i + 2) {
        pushPlain(i);
        spans.push({ text: text.slice(i + 2, close), strike: true });
        i = close + 2;
        plainStart = i;
        continue;
      }
    }

    // Italic *text* / _text_ (both obey the flanking rules above; plain `_`
    // still needs a word boundary at the start to keep snake_case literal)
    if (text[i] === '*' || text[i] === '_') {
      const marker = text[i];
      const close = canOpenEmphasis(text, i, marker) ? findCloser(text, i + 1, marker) : -1;
      if (close > i + 1) {
        pushPlain(i);
        spans.push({ text: text.slice(i + 1, close), italic: true });
        i = close + 1;
        plainStart = i;
        continue;
      }
    }

    i += 1;
  }

  pushPlain(text.length);
  return mergeAdjacent(spans.filter((span) => span.text.length > 0));
}

/**
 * Is this line the closing fence for a block opened by `minLength` copies of
 * `marker`? The closer uses the same character, runs at least as long as the
 * opener, and carries nothing but whitespace after the run — so a long fence
 * can wrap short ones:
 *
 * ````md
 * ```ts        <- content: the run is too short to close a four-backtick fence
 * ````
 *
 * and a code line that merely starts with a fence run (` ```ts `) stays inside
 * the block instead of ending it. Leading whitespace is tolerated, matching the
 * opener's `^\s*` tolerance.
 */
function isClosingFence(line: string, marker: string, minLength: number): boolean {
  let at = 0;
  while (at < line.length && isSpaceChar(line[at])) at += 1;
  let runLength = 0;
  while (line[at + runLength] === marker) runLength += 1;
  if (runLength < minLength) return false;
  for (let rest = at + runLength; rest < line.length; rest += 1) {
    if (!isSpaceChar(line[rest])) return false;
  }
  return true;
}

export function parseMarkdown(text: string): MdBlock[] {
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  const blocks: MdBlock[] = [];
  let paragraph: string[] = [];
  let i = 0;

  const flushParagraph = () => {
    if (paragraph.length === 0) return;
    const spans = parseInline(paragraph.join('\n'));
    // A paragraph that is only pictures is drawn as the pictures alone.
    if (spans.some((span) => !span.image && span.text.trim().length > 0)) {
      blocks.push({ type: 'paragraph', spans });
    }
    pushImages(blocks, spans);
    paragraph = [];
  };

  while (i < lines.length) {
    const line = lines[i];

    // Fenced code block. An unterminated fence (truncated turn, model cut
    // off mid-block) stays prose so the rest of the reply does not flip into
    // one monospace block the moment streaming ends.
    const fence = line.match(FENCE);
    if (fence) {
      const marker = fence[1][0];
      const minLength = fence[1].length;
      let closeAt = i + 1;
      while (closeAt < lines.length && !isClosingFence(lines[closeAt], marker, minLength)) {
        closeAt += 1;
      }
      if (closeAt < lines.length) {
        flushParagraph();
        const language = fence[2] || undefined;
        blocks.push({ type: 'code', language, code: lines.slice(i + 1, closeAt).join('\n') });
        i = closeAt + 1;
        continue;
      }
    }

    // Blank line ends the current paragraph
    if (line.trim() === '') {
      flushParagraph();
      i += 1;
      continue;
    }

    const heading = line.match(HEADING);
    if (heading) {
      flushParagraph();
      const spans = parseInline(heading[2].trim());
      pushWithImages(blocks, { type: 'heading', level: heading[1].length as 1 | 2 | 3 | 4, spans }, spans);
      i += 1;
      continue;
    }

    if (HR.test(line)) {
      flushParagraph();
      blocks.push({ type: 'hr' });
      i += 1;
      continue;
    }

    const quote = line.match(QUOTE);
    if (quote) {
      flushParagraph();
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const match = lines[i].match(QUOTE);
        if (!match) break;
        quoteLines.push(match[1]);
        i += 1;
      }
      const spans = parseInline(quoteLines.join('\n'));
      pushWithImages(blocks, { type: 'quote', spans }, spans);
      continue;
    }

    const listItem = line.match(LIST_ITEM);
    if (listItem) {
      flushParagraph();
      const ordered = /^\d/.test(listItem[2]);
      // Keep the first written marker, so a list resumed after a paragraph or
      // code block ("... 3. 4.") still displays the numbers the model wrote.
      const start = ordered ? parseInt(listItem[2], 10) : undefined;
      const items: MdInline[][] = [];
      while (i < lines.length) {
        const match = lines[i].match(LIST_ITEM);
        if (!match) break;
        // A numbered run and a bulleted run are different lists: merging them
        // would draw chosen numbers as dots (or number the bullets). The
        // indentation is ignored — the renderer has no nesting, so a nested
        // item reads as a flat sibling rather than as a false hierarchy.
        if (/^\d/.test(match[2]) !== ordered) break;
        items.push(parseInline(match[3]));
        i += 1;
      }
      pushWithImages(
        blocks,
        start === undefined
          ? { type: 'list', ordered, items }
          : { type: 'list', ordered, start, items },
        items.flat(),
      );
      continue;
    }

    const align = tableAlignment(line, lines[i + 1]);
    if (align) {
      flushParagraph();
      const header = splitRow(line).map(parseInline);
      const rows: MdInline[][][] = [];
      i += 2;
      while (i < lines.length && lines[i].includes('|')) {
        const cells = splitRow(lines[i]);
        // Every row has the header's width: missing cells are empty, extras go.
        rows.push(align.map((_, column) => parseInline(cells[column] ?? '')));
        i += 1;
      }
      pushWithImages(blocks, { type: 'table', align, header, rows }, [header, ...rows].flat(2));
      continue;
    }

    paragraph.push(line);
    i += 1;
  }

  flushParagraph();
  return blocks;
}

/**
 * Blocks for the chat bubble.
 *
 * A streaming body is one plain paragraph so each token does not re-parse
 * the whole growing buffer. Markdown runs when the stream completes.
 */
export function markdownBlocksForDisplay(text: string, streaming = false): MdBlock[] {
  if (streaming) {
    return text.length === 0 ? [] : [{ type: 'paragraph', spans: [{ text }] }];
  }
  return parseMarkdown(text);
}

/** How faint the last three words of a live reply are, newest first. */
const TAIL_ALPHA = [0.2, 0.44, 0.72];

/** The spans with their last three words drawn faint. Code is left as it is. */
export function fadeTail(spans: MdInline[]): MdInline[] {
  const out: MdInline[] = [];
  let faded = 0;
  for (let index = spans.length - 1; index >= 0; index -= 1) {
    const span = spans[index];
    let rest = span.text;
    while (faded < TAIL_ALPHA.length && rest) {
      const word = rest.match(/\S+\s*$/);
      if (!word) break;
      out.unshift(span.code ? { ...span, text: word[0] } : { ...span, text: word[0], alpha: TAIL_ALPHA[faded] });
      rest = rest.slice(0, word.index);
      faded += 1;
    }
    if (rest) out.unshift({ ...span, text: rest });
  }
  return out;
}

/**
 * A live reply split at its last blank line outside code: what is whole, which
 * need not be read again, and the block still being written. An open code
 * block is closed so it reads as code while it arrives.
 */
export function splitLiveReply(text: string): { whole: string; tail: string } {
  let at = 0;
  let end = 0;
  let open: string | null = null;
  for (const line of text.split('\n')) {
    const fence = line.match(FENCE);
    if (open) {
      if (isClosingFence(line, open[0], open.length)) open = null;
    } else if (fence) {
      open = fence[1];
    } else if (!line.trim()) {
      end = at;
    }
    at += line.length + 1;
  }
  const tail = text.slice(end);
  return { whole: text.slice(0, end), tail: open ? `${tail}\n${open}` : tail };
}
