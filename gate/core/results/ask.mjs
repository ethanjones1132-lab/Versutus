/** Ask a routine's final answer to open with one line a person can act on. */
export const ASK = 'Start your final answer with one line: "Headline: " and what you found or did, in plain words, under 90 characters. If you could not do the job, make that line "Could not do it: " and why. If there is nothing to report, answer the way you normally would.';

/** Whether this prompt already carries the fixed paragraph. */
export function asks(prompt) {
  return typeof prompt === 'string' && prompt.includes(ASK);
}

/**
 * Add the paragraph at the end of what the routine is asked, exactly once.
 * The original text, including blank lines at its end, is left untouched.
 */
export function withAsk(prompt) {
  const text = typeof prompt === 'string' ? prompt : String(prompt ?? '');
  if (asks(text)) return text;
  return `${text}\n\n${ASK}`;
}

/**
 * Remove only the paragraph and the separator that was added with it.
 * Words a person wrote before or after it stay as they are.
 */
export function withoutAsk(prompt) {
  let text = typeof prompt === 'string' ? prompt : String(prompt ?? '');
  for (;;) {
    const index = text.indexOf(ASK);
    if (index < 0) return text;
    const start = index >= 2 && text.slice(index - 2, index) === '\n\n' ? index - 2 : index;
    text = `${text.slice(0, start)}${text.slice(index + ASK.length)}`;
  }
}
