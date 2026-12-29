/**
 * How busy this PC is, for the Tools page: processor, memory, graphics card and
 * the three programs using the most memory. Read when a phone asks and kept
 * nowhere. What cannot be read is left out rather than guessed.
 *
 * The route asks for `terminal:use`: a shell could read all of this.
 */

import { execFile } from 'node:child_process';
import os from 'node:os';

const SAMPLE_MS = 500;
const KEEP_MS = 3_000;
const COMMAND_MS = 5_000;
const PROGRAMS = 3;
const MIB = 1024 * 1024;

function runCommand(file, args) {
  return new Promise((resolve, reject) => {
    execFile(file, args, { timeout: COMMAND_MS, windowsHide: true, maxBuffer: 4 * MIB },
      (error, stdout) => (error ? reject(error) : resolve(String(stdout))));
  });
}

const ticks = (cores) => cores.reduce((sum, core) => {
  const all = Object.values(core.times).reduce((total, value) => total + value, 0);
  return { busy: sum.busy + all - core.times.idle, all: sum.all + all };
}, { busy: 0, all: 0 });

/** The first card `nvidia-smi` lists; null on a PC without it. */
function parseGraphics(text) {
  const [name, percent, used, total] = String(text).split(/\r?\n/)[0].split(',').map((part) => part.trim());
  const number = (value) => (/^\d+(\.\d+)?$/.test(value ?? '') ? Number(value) : null);
  if (!name || number(used) === null || !number(total)) return null;
  return { name, percent: number(percent), used: number(used) * MIB, total: number(total) * MIB };
}

/** `tasklist` writes memory in the PC's own number format, so only its digits count. */
function parseTasklist(text) {
  return String(text).split(/\r?\n/).flatMap((line) => {
    const fields = line.match(/"([^"]*)"/g)?.map((field) => field.slice(1, -1));
    const kilobytes = Number(fields?.[4]?.replace(/\D/g, ''));
    return fields && kilobytes ? [{ name: fields[0].replace(/\.exe$/i, ''), bytes: kilobytes * 1024 }] : [];
  });
}

function parsePs(text) {
  return String(text).split(/\r?\n/).flatMap((line) => {
    const match = /^\s*(\d+)\s+(.+?)\s*$/.exec(line);
    return match ? [{ name: match[2].split('/').pop(), bytes: Number(match[1]) * 1024 }] : [];
  });
}

/** A program's many processes count as one, as a person would name it. */
function biggest(processes) {
  const sums = new Map();
  for (const { name, bytes } of processes) sums.set(name, (sums.get(name) ?? 0) + bytes);
  return [...sums].map(([name, bytes]) => ({ name, bytes }))
    .sort((a, b) => b.bytes - a.bytes).slice(0, PROGRAMS);
}

export function createPcHealth({
  cpus = os.cpus, totalmem = os.totalmem, freemem = os.freemem, platform = process.platform,
  run = runCommand, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)), now = Date.now,
} = {}) {
  let last = null;
  let reading = null;

  async function processor() {
    const before = ticks(cpus());
    await sleep(SAMPLE_MS);
    const after = ticks(cpus());
    const all = after.all - before.all;
    return { percent: all > 0 ? Math.round(((after.busy - before.busy) / all) * 100) : null };
  }

  const graphics = () => run('nvidia-smi', ['--query-gpu=name,utilization.gpu,memory.used,memory.total', '--format=csv,noheader,nounits'])
    .then(parseGraphics, () => null);

  const programs = () => (platform === 'win32'
    ? run('tasklist', ['/FO', 'CSV', '/NH']).then(parseTasklist)
    : run('ps', ['-A', '-o', 'rss=,comm=']).then(parsePs)
  ).then(biggest, () => []);

  async function fresh() {
    const [cpu, card, top] = await Promise.all([processor(), graphics(), programs()]);
    const total = totalmem();
    return { at: now(), processor: cpu, memory: { used: total - freemem(), total }, graphics: card, programs: top };
  }

  return {
    read() {
      if (last && now() - last.at < KEEP_MS) return Promise.resolve(last);
      reading ??= fresh().then((value) => { last = value; return value; }).finally(() => { reading = null; });
      return reading;
    },
  };
}
