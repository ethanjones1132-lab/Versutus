const MAX = 160;
const plain = (line) => line.trim()
  .replace(/^(?:>\s*)*(?:#{1,6}\s+|[-*+•]\s+|\d+[.)]\s+)?(?:\[[ xX]\]\s+)?/, '')
  .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
  .replace(/(\*\*|__|~~)(.+?)\1/g, '$2')
  .replace(/(^|[\s(])([*_])(\S(?:.*?\S)?)\2(?=$|[\s).,;:!?])/g, '$1$3')
  .replace(/`+([^`]+)`+/g, '$1').trim();
const ASKED = /^(headline|could not do it)\s*:\s*(\S.*)$/i;
const SILENT = /^\W*(?:silent|no[_ ]reply)\W*$/i;
const NOTICES = new Set([
  'Your request was not processed. Send it again if you still want me to carry it out.',
  'This turn did not complete. Some actions may already have run; verify their effects before resending.',
  'An automated delivery was interrupted and was not run again. Some actions may already have run; verify their effects.',
]);
const VERDICT = /^(?:the\s+)?(?:bottom line|verdict|summary|outcome|result|tl;?dr|in short|operating verdict)\b/i;
const FAILED = /^(?:sorry[,.]?\s+)?(?:(?:i|we)\s+(?:could\s?n[o’']?t|could not|can(?:no|['’])t|was\s?n[o’']?t able|was not able|were unable|was unable|am unable|did\s?n[o’']?t (?:finish|complete)|did not (?:finish|complete)|failed to|reached the maximum)|unable to\b|could not\b|couldn[’']t\b|failed to\b|blocked:|(?:this )?(?:run|job|task)\s+(?:was\s+)?(?:failed|blocked|aborted|did not (?:finish|complete)))/i;
const LABEL = /^(?:[-*]\s+)?\*\*[^*]{1,40}(?::\*\*|\*\*\s*:)|^[A-Z][\w /-]{1,24}:\s*(?:`|\d|[A-Za-z-]+$)/;
const THINKING = /^(?:ok(?:ay)?[,.]?\s+)?(?:now\b|let me\b|let['’]s\b|i(?:['’]ll| will| need to| also need| should|['’]m going)\b|next[,:]|first[,:]|fixing\b|corrected:)/i;
const JUNK = /^(?:<|[\w.-]+[\\/][\w.\\/-]+$|\?\?|operation interrupted|response truncated)/i;
const LOST = /^(?:operation interrupted\.?|response truncated due to output length limit)$/i;
const ITERATION_LIMIT = /^I reached the maximum iterations \(\d+\) but couldn['’]t summarize\. Error: [^\r\n]+$/;
function sentence(text, max = MAX) {
  const t = text.replace(/\s+/g, ' ').trim();
  const m = /^(.{12,}?[.!?])(?=\s+[A-Z“"'(*`]|$)/.exec(t);
  let s = m && m[1].length <= max ? m[1] : t;
  if (s.length > max) {
    const end = s.lastIndexOf(' ', max - 1);
    s = `${s.slice(0, end > 0 ? end : max - 1)}…`;
  }
  return s;
}
export function readAnswer(answer) {
  const text = String(answer ?? '').replace(/\r\n/g, '\n').trim();
  if (!text || text === '(empty)') return { kind: 'none' };
  if (NOTICES.has(text) || LOST.test(text) || ITERATION_LIMIT.test(text)) return { kind: 'failed' };
  let lines = text.split('\n'); let declared = false;
  if (lines[0].trim() === '[CRON_FAILURE]') { declared = true; lines = lines.slice(1); }
  const real = lines.filter((l) => l.trim());
  if (!declared && real.length === 1 && SILENT.test(real[0])) return { kind: 'nothing' };
  for (const l of real.slice(0, 3)) {
    const m = ASKED.exec(plain(l));
    if (m) return { kind: 'asked', text: sentence(m[2]), ...(declared || /^could/i.test(m[1]) ? { couldNot: true } : {}) };
  }
  const usable = []; let fence = false;
  lines.forEach((raw, i) => {
    if (/^\s*```/.test(raw)) { fence = !fence; return; }
    if (fence || !raw.trim() || /^\s*(?:[-*_=]{3,}|\|.*)\s*$/.test(raw)) return;
    const head = /^\s*#{1,6}\s/.test(raw) || /^\s*\*\*[^*]+\*\*\s*$/.test(raw);
    usable.push({ i, raw, head, words: plain(raw) });
  });
  const give = (words, max = MAX) => ({ kind: 'read', text: sentence(words, max), ...(declared || FAILED.test(words) ? { couldNot: true } : {}) });
  // the run's own verdict, wherever it sits
  for (let k = 0; k < usable.length; k += 1) {
    const u = usable[k]; const bare = u.words.replace(/^[\d.)\s]+/, '');
    if (!VERDICT.test(bare)) continue;
    const after = bare.replace(VERDICT, '').replace(/^[^A-Za-z0-9“"'`]*[:—–-]?\s*/, '');
    if (!u.head && after.length > 12) return give(after);
    const next = usable[k + 1]; if (u.head && after.length > 24) return give(after);
    if (next && !next.head) return give(next.words);
  }
  const good = (u) => !LABEL.test(u.raw.trim()) && !/:$/.test(u.words) && !THINKING.test(u.words) && !JUNK.test(u.words) && /[a-z]{2}/i.test(u.words);
  const item = (u) => /^\s*(?:[-*+•]|\d+[.)])\s/.test(u.raw);
  const prose = usable.find((u) => !u.head && !item(u) && good(u) && u.words.split(/\s+/).length >= 4);
  const list = usable.findIndex((u) => !u.head && item(u) && good(u));
  const early = prose && (list < 0 || prose.i < usable[list].i);
  if (early) return give(prose.words);
  if (list >= 0) {
    const run = [];
    for (let k = list; k < usable.length && item(usable[k]) && !usable[k].head && run.length < 3; k += 1) if (good(usable[k])) run.push(usable[k].words.replace(/[.;,]$/, ''));
    let joined = run[0];
    for (const more of run.slice(1)) if (`${joined}, ${more}`.length <= 110) joined = `${joined}, ${more}`; else break;
    return give(joined, 110);
  }
  if (prose) return give(prose.words);
  return { kind: 'none' };
}
