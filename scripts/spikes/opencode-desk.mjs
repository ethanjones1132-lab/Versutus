/**
 * Trial: can the phone share one OpenCode chat with the desk?
 *
 * Connects straight to the service named in ~/.local/state/opencode/service.json.
 * The address and password stay in memory: nothing here prints, logs or writes
 * a credential, a prompt, a transcript or a response body. Each check prints
 * only `pass` or `fail`. Everything made by the trial is deleted on exit.
 *
 * Run: node scripts/spikes/opencode-desk.mjs
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';

const DEBUG = process.env.SPIKE_DEBUG === '1';
const MODEL = { id: 'hy4-flash', providerID: 'opencode-go' };
const AGENT_NAME = 'spike-sentinel';
const WAIT_MS = 90_000;
const CLI_TIMEOUT_MS = 45_000;

function note(...args) {
  if (DEBUG) console.log('[debug]', ...args);
}

function readService() {
  const path = join(homedir(), '.local', 'state', 'opencode', 'service.json');
  return JSON.parse(readFileSync(path, 'utf8'));
}

const service = readService();
const baseUrl = String(service.url).replace(/\/+$/, '');
const headers = {
  Authorization: `Basic ${Buffer.from(`opencode:${service.password}`).toString('base64')}`,
  'Content-Type': 'application/json',
};

async function api(method, path, body) {
  const response = await fetch(`${baseUrl}${path}`, {
    method,
    headers,
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!response.ok) {
    const detail = DEBUG ? `: ${(await response.text()).replace(service.password, '<redacted>').slice(0, 300)}` : '';
    throw new Error(`HTTP ${method} ${path} ${response.status}${detail}`);
  }
  const text = await response.text();
  return text ? JSON.parse(text) : null;
}

/** Read the event stream as it arrives, keeping only frames for our sessions. */
function openEvents(ids, onEvent) {
  const controller = new AbortController();
  const done = (async () => {
    const response = await fetch(`${baseUrl}/api/event`, {
      headers,
      signal: controller.signal,
    });
    if (!response.ok || !response.body) throw new Error(`event stream ${response.status}`);
    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    while (true) {
      const { value, done: ended } = await reader.read();
      if (ended) break;
      buffer += decoder.decode(value, { stream: true });
      let split;
      while ((split = buffer.indexOf('\n\n')) !== -1) {
        const frame = buffer.slice(0, split);
        buffer = buffer.slice(split + 2);
        const dataLines = frame.split(/\r?\n/).filter((line) => line.startsWith('data:'));
        if (dataLines.length === 0) continue;
        let payload;
        try {
          payload = JSON.parse(dataLines.map((line) => line.slice(5).trim()).join('\n'));
        } catch {
          continue;
        }
        const event = payload.type && payload.data ? payload : payload;
        const body = event.data ?? event;
        const sessionID = body?.sessionID ?? body?.properties?.sessionID ?? body?.session?.id;
        if (sessionID && ids.has(sessionID)) onEvent(event.type ?? 'unknown', body);
      }
    }
  })().catch((error) => {
    if (!controller.signal.aborted) note('event stream ended', error.message);
  });
  return { close: () => controller.abort(), done };
}

async function waitFor(predicate, timeoutMs = WAIT_MS) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return true;
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return false;
}

function runCli(sessionID, cwd, text) {
  return new Promise((resolve) => {
    const isWin = process.platform === 'win32';
    const args = ['run', '--session', sessionID, '--model', `${MODEL.providerID}/${MODEL.id}`, text];
    const command = isWin ? 'cmd.exe' : 'opencode';
    const commandArgs = isWin
      ? ['/d', '/s', '/c', ['opencode.cmd', ...args].map((arg) => `"${arg.replace(/"/g, '""')}"`).join(' ')]
      : args;
    const child = spawn(command, commandArgs, {
      cwd,
      windowsHide: true,
      ...(isWin ? { windowsVerbatimArguments: true } : {}),
    });
    let out = '';
    let err = '';
    child.stdout.on('data', (chunk) => { out += String(chunk); });
    child.stderr.on('data', (chunk) => { err += String(chunk); });
    const timer = setTimeout(() => {
      note('cli timed out', out.length, err.length);
      if (isWin) spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true });
      else child.kill();
      resolve({ code: -1, out, err });
    }, CLI_TIMEOUT_MS);
    child.on('error', () => {
      clearTimeout(timer);
      resolve({ code: -1, out, err });
    });
    child.on('exit', (code) => {
      clearTimeout(timer);
      resolve({ code, out, err });
    });
  });
}

/** Extract assistant text from a v2 message list without exposing it. */
function assistantTexts(messages) {
  const result = [];
  for (const message of messages ?? []) {
    if (message.type !== 'assistant' && message.info?.role !== 'assistant') continue;
    const content = Array.isArray(message.content) ? message.content : message.parts ?? [];
    const text = content
      .filter((part) => part?.type === 'text' && typeof part.text === 'string')
      .map((part) => part.text)
      .join(' ');
    if (text) result.push({ text, created: message.time?.created ?? 0 });
  }
  return result;
}

async function messages(sessionID) {
  const response = await api('GET', `/api/session/${sessionID}/message`);
  return response.data ?? [];
}

async function main() {
  const scratch = await mkdtemp(join(tmpdir(), 'versutus-opencode-desk-'));
  const sessionIds = [];
  const events = [];
  const ids = new Set();
  const feed = openEvents(ids, (type, body) => {
    events.push({ type, body });
    note('event', type);
  });
  const results = {};

  try {
    const info = await api('GET', '/api/info');
    note('service', info.version ?? 'unknown');
    await mkdir(join(scratch, '.opencode', 'agents'), { recursive: true });
    await writeFile(
      join(scratch, '.opencode', 'agents', `${AGENT_NAME}.md`),
      `---\ndescription: Trial sentinel agent\nmode: primary\n---\nYou are the trial sentinel. Reply with only SENTINEL-OK.\n`,
    );

    // One chat in the scratch folder, on Hy4 Flash.
    const created = await api('POST', '/api/session', {
      title: 'desk trial',
      model: MODEL,
      location: { directory: scratch },
    });
    const sessionID = created.data?.id ?? created.id;
    sessionIds.push(sessionID);
    ids.add(sessionID);

    // (a) opencode run in the same chat, seen on the event stream.
    const cli = await runCli(sessionID, scratch, 'Reply with only: PING-ALPHA');
    note('cli exit', cli.code);
    results.a = cli.code === 0 && await waitFor(() => events.some(({ type, body }) =>
      /text|delta|message/i.test(type) && JSON.stringify(body).includes('PING-ALPHA')), 3_000);

    // (b) two queued prompts sent together, answered in order.
    const startedAt = Date.now();
    await Promise.all([
      api('POST', `/api/session/${sessionID}/prompt`, { text: 'Reply with only: QUEUE-ONE', delivery: 'queue' }),
      api('POST', `/api/session/${sessionID}/prompt`, { text: 'Reply with only: QUEUE-TWO', delivery: 'queue' }),
    ]);
    results.b = await waitFor(async () => {
      const replies = assistantTexts(await messages(sessionID))
        .filter(({ created }) => created >= startedAt - 2000)
        .sort((a, b) => a.created - b.created);
      const first = replies.findIndex(({ text }) => text.includes('QUEUE-ONE'));
      const second = replies.findIndex(({ text }) => text.includes('QUEUE-TWO'));
      return first !== -1 && second > first;
    });

    // (c) an approval raised in the chat reaches the stream and can be answered.
    const before = events.length;
    await api('POST', `/api/session/${sessionID}/prompt`, {
      text: 'Use the bash tool to run git status, then reply with only APPROVAL-DONE.',
    });
    const asked = await waitFor(() => events.slice(before).some(({ type }) => type === 'permission.asked'), 30_000);
    let replied = false;
    if (asked) {
      const found = events.slice(before).find(({ type }) => type === 'permission.asked');
      const body = found.body;
      const requestID = body?.id ?? body?.permission?.id;
      const target = body?.sessionID ?? sessionID;
      const reply = await fetch(`${baseUrl}/api/session/${target}/permission/${requestID}/reply`, {
        method: 'POST', headers, body: JSON.stringify({ decision: 'once' }),
        signal: AbortSignal.timeout(15_000),
      });
      replied = reply.ok;
    }
    results.c = Boolean(asked && replied);

    // (d) a chat started with an agent file in the folder keeps that agent.
    const agentSession = await api('POST', '/api/session', {
      title: 'desk trial agent',
      agent: AGENT_NAME,
      model: MODEL,
      location: { directory: scratch },
    });
    const agentID = agentSession.data?.id ?? agentSession.id;
    sessionIds.push(agentID);
    ids.add(agentID);
    await api('POST', `/api/session/${agentID}/prompt`, { text: 'Say hello.' });
    const agentView = await api('GET', `/api/session/${agentID}`);
    results.d = (agentView.data ?? agentView).agent === AGENT_NAME;

    // (e) stopping the script leaves the service running (also checked by caller).
    const after = await api('GET', '/api/info');
    results.e = after.pid === info.pid;

    for (const key of ['a', 'b', 'c', 'd', 'e']) console.log(`${key}: ${results[key] ? 'pass' : 'fail'}`);
  } finally {
    feed.close();
    for (const id of sessionIds) {
      await fetch(`${baseUrl}/api/session/${id}`, { method: 'DELETE', headers })
        .catch(() => undefined);
    }
    for (let attempt = 0; attempt < 5; attempt++) {
      try {
        await rm(scratch, { recursive: true, force: true });
        break;
      } catch {
        await new Promise((resolve) => setTimeout(resolve, 300));
      }
    }
  }
}

main().catch((error) => {
  if (DEBUG) note('failed', String(error?.message ?? error).replace(service.password, '<redacted>'));
  console.log('trial: fail');
  process.exitCode = 1;
});
