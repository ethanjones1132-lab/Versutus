// ─── Agent questions on the phone ──────────────────────────────────────────
// The Gate's `questions.pending` answer is a list of open questions: each one
// is a small form the agent is waiting on. This parses the wire records into
// the shape the cards render, and turns the operator's draft into the answer
// the Gate validates. It fails closed — rows without an id, session or prompt
// are dropped, as are prompts with an unknown mode, and an answer is null
// until every prompt is validly answered.

export type QuestionMode = 'single' | 'multiple' | 'text';

export type QuestionOption = {
  label: string;
  description: string;
};

export type QuestionPrompt = {
  key: string;
  header: string;
  text: string;
  mode: QuestionMode;
  allowCustom: boolean;
  options: QuestionOption[];
};

export type AgentQuestion = {
  questionId: string;
  backendId?: string;
  environmentId?: string;
  botId?: string;
  sessionId: string;
  title: string;
  createdAt?: string;
  deadlineAt?: string;
  prompts: QuestionPrompt[];
};

export type QuestionAnswer = Record<string, string | string[]>;

export type QuestionDraft = Record<string, { selected: string[]; typed: string }>;

const MAX_DESCRIPTION_DISPLAY = 500;
const MAX_TYPED_ANSWER = 2000;
const MODES: ReadonlySet<string> = new Set(['single', 'multiple', 'text']);

function text(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function stringOrEmpty(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** The list payload may arrive as `{ questions: [...] }` (Gate) or a bare array. */
function rowsFrom(payload: unknown): unknown[] {
  if (Array.isArray(payload)) return payload;
  if (!payload || typeof payload !== 'object') return [];
  const record = payload as Record<string, unknown>;
  return Array.isArray(record.questions) ? record.questions : [];
}

function promptFrom(raw: unknown): QuestionPrompt | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const record = raw as Record<string, unknown>;
  const key = text(record.key);
  const mode = text(record.mode);
  if (!key || !mode || !MODES.has(mode)) return null;
  const options: QuestionOption[] = [];
  if (Array.isArray(record.options)) {
    for (const rawOption of record.options) {
      if (!rawOption || typeof rawOption !== 'object' || Array.isArray(rawOption)) continue;
      const option = rawOption as Record<string, unknown>;
      const label = text(option.label);
      if (!label) continue;
      options.push({
        label,
        description:
          typeof option.description === 'string'
            ? option.description.slice(0, MAX_DESCRIPTION_DISPLAY)
            : '',
      });
    }
  }
  return {
    key,
    header: stringOrEmpty(record.header),
    text: stringOrEmpty(record.text),
    mode: mode as QuestionMode,
    allowCustom: record.allowCustom === true,
    options,
  };
}

export function parseQuestions(payload: unknown): AgentQuestion[] {
  const questions: AgentQuestion[] = [];
  for (const raw of rowsFrom(payload)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const record = raw as Record<string, unknown>;
    const questionId = text(record.questionId);
    const sessionId = text(record.sessionId);
    if (!questionId || !sessionId) continue;
    if (!Array.isArray(record.prompts)) continue;
    const prompts: QuestionPrompt[] = [];
    for (const rawPrompt of record.prompts) {
      const prompt = promptFrom(rawPrompt);
      if (prompt) prompts.push(prompt);
    }
    if (prompts.length === 0) continue;
    const backendId = text(record.backendId);
    const environmentId = text(record.environmentId);
    const botId = text(record.botId);
    const createdAt = text(record.createdAt);
    const deadlineAt = text(record.deadlineAt);
    questions.push({
      questionId,
      ...(backendId ? { backendId } : {}),
      ...(environmentId ? { environmentId } : {}),
      ...(botId ? { botId } : {}),
      sessionId,
      title: stringOrEmpty(record.title),
      ...(createdAt ? { createdAt } : {}),
      ...(deadlineAt ? { deadlineAt } : {}),
      prompts,
    });
  }
  return questions;
}

/**
 * Build the answer for a question from the card's draft, or null until every
 * prompt is answered validly. Mirrors the Gate's answer shape: every prompt
 * key present, no unknown keys, single is a label or allowed typed string,
 * multiple is a non-empty duplicate-free list of labels plus at most one
 * allowed typed string, and text is one non-empty typed string.
 */
export function buildAnswer(question: AgentQuestion, draft: QuestionDraft): QuestionAnswer | null {
  if (!question || !Array.isArray(question.prompts) || question.prompts.length === 0) return null;
  if (!draft || typeof draft !== 'object') return null;
  const answer: QuestionAnswer = {};
  for (const prompt of question.prompts) {
    const entry = draft[prompt.key];
    if (!entry || typeof entry !== 'object') return null;
    const selected = Array.isArray(entry.selected)
      ? entry.selected.filter((value): value is string => typeof value === 'string')
      : [];
    const typed = typeof entry.typed === 'string' ? entry.typed.trim() : '';
    const hasTyped = typed.length > 0;
    if (hasTyped && typed.length > MAX_TYPED_ANSWER) return null;
    const labels = new Set(prompt.options.map((option) => option.label));

    if (prompt.mode === 'single') {
      if (selected.length > 1) return null;
      if (selected.length === 1) {
        const label = selected[0];
        if (!labels.has(label)) return null;
        if (hasTyped) return null;
        answer[prompt.key] = label;
        continue;
      }
      if (hasTyped && prompt.allowCustom) {
        answer[prompt.key] = typed;
        continue;
      }
      return null;
    }

    if (prompt.mode === 'multiple') {
      if (selected.length === 0 && !hasTyped) return null;
      const values: string[] = [];
      for (const label of selected) {
        if (!labels.has(label) || values.includes(label)) return null;
        values.push(label);
      }
      if (hasTyped) {
        if (!prompt.allowCustom || values.includes(typed)) return null;
        values.push(typed);
      }
      if (values.length === 0) return null;
      answer[prompt.key] = values;
      continue;
    }

    if (prompt.mode === 'text') {
      if (!hasTyped) return null;
      answer[prompt.key] = typed;
      continue;
    }

    return null;
  }
  return answer;
}

/**
 * What a card around a question asks in its own head: the title, else the only
 * prompt's text, else that there are several.
 */
export function questionHeading(question: AgentQuestion): string {
  const title = question.title.trim();
  if (title) return title;
  const [only, ...more] = question.prompts;
  if (more.length) return 'A few questions';
  return only?.text || only?.header || 'A question';
}
