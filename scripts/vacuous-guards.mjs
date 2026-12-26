// Guards that stop a verification script from reporting PASS while having
// inspected nothing (VS-234).
//
// Every release gate in `scripts/` is built to fail on a bad fact. None of them
// was built to fail on a MISSING fact, so each one had a path where the source
// it reads was empty, the import it followed was skipped, or the section it
// exercised never ran — and the script still printed green. These helpers are
// the shared, testable half of the fix:
//
//   * missingInspectionInputs / serviceDeclarationGaps — the handsfree manifest
//     and service source (verify-config.mts) must exist and declare the thing
//     being checked, or the forbidden-declaration checks pass over nothing.
//   * importTargetBases — resolve relative and workspace-relative imports, not
//     only `@/` ones (verify-config.mts' worklet-call check).
//   * codeIdentifierNames — a context key mentioned in a comment or a string is
//     not a consumer; only identifiers in parsed code are (verify-config.mts).
//   * smokeRunVerdict — a fully skipped section is a partial run, and a partial
//     run is not a pass (smoke-live-gateway.mts).
//   * spawnLeg / killProcessTree — the leg deadline decides a timeout, not a
//     grandchild holding the stdio pipes open (smoke-signoff.mjs).
//   * deadlineReader — the stream deadline applies DURING a read, so a stream
//     that stops producing frames still times out (replay-probe.mjs).
//
// Everything here is pure or process-local: it writes nothing, so the scripts
// that use it keep their "writes only to a temp dir" property.

import { spawn, spawnSync } from 'node:child_process';
import { dirname, join, resolve } from 'node:path';

// ---------------------------------------------------------------------------
// 1. Inputs that must exist before a check can inspect anything.
// ---------------------------------------------------------------------------

/**
 * Report each input a check needs but cannot read. A check whose source file is
 * missing previously read `''` and passed every "does not contain X" assertion.
 *
 * @param {{ label: string, path: string, exists: boolean }[]} inputs
 * @returns {string[]} one problem per missing input, empty when all are present
 */
export function missingInspectionInputs(inputs) {
  return inputs
    .filter((input) => !input.exists)
    .map(
      (input) =>
        `${input.label} (${input.path}) is missing, so the checks that read it inspect nothing`,
    );
}

/**
 * The handsfree service manifest/source must actually declare the service: the
 * forbidden-tag and attribute checks are "must not contain" rules, so a file
 * with no `<service>` element satisfies all of them vacuously.
 *
 * @param {string} manifestText AndroidManifest.xml contents
 * @param {string} sourceText HandsfreeCallService.kt contents
 * @returns {string[]} gaps, empty when both declare something checkable
 */
export function serviceDeclarationGaps(manifestText, sourceText) {
  const gaps = [];
  if (!/<service\b/.test(manifestText)) {
    gaps.push('AndroidManifest.xml declares no <service>, so the service-attribute checks inspect nothing');
  }
  if (!/class\s+HandsfreeCallService\b/.test(sourceText)) {
    gaps.push('HandsfreeCallService.kt declares no HandsfreeCallService class, so the restart-mode check inspects nothing');
  }
  return gaps;
}

// ---------------------------------------------------------------------------
// 2. Import resolution for the worklet-call check.
// ---------------------------------------------------------------------------

/**
 * The module base paths a specifier could name, or [] for a third-party
 * package (its own directives are not ours to inspect).
 *
 * Before this existed the worklet check did `if (!spec.startsWith('@/'))
 * continue`, so every relative and workspace-relative import was skipped — a
 * helper imported as `./helper` could be called from a worklet and never be
 * looked at.
 *
 * @param {string} file absolute path of the importing file
 * @param {string} spec the specifier as written
 * @param {string} root repo root
 * @returns {string[]} candidate base paths (extensions added by the caller)
 */
export function importTargetBases(file, spec, root) {
  if (spec.startsWith('@/')) return [join(root, 'src', spec.slice(2))];
  if (spec.startsWith('./') || spec.startsWith('../')) return [resolve(dirname(file), spec)];
  // A workspace-relative spec (`src/lib/x`) is still this repo's code.
  if (spec.startsWith('src/')) return [resolve(root, spec)];
  return [];
}

// ---------------------------------------------------------------------------
// 3. Consumers: identifiers in code, not words in comments or strings.
// ---------------------------------------------------------------------------

/**
 * Every identifier that appears in real code, parsed by TypeScript's own
 * parser. Comments, string literals, template-literal text and JSX text are
 * not identifiers, so `// tlsFingerprintChange lives here` or
 * `"tlsFingerprintChange banner"` no longer counts as a consumer.
 *
 * A string literal whose ENTIRE text is the key still counts: that is code
 * naming the key (`Pick<GatewayContextValue, 'tlsFingerprintChange'>`), not
 * prose about it. Only whole-value matches are kept, so a sentence that
 * happens to contain the word does not resurrect the old false positive.
 *
 * Parsing (rather than stripping quotes with a regex) matters in a React
 * Native tree: JSX text such as `Don't` would open a bogus string in any
 * hand-rolled scanner and swallow the code that follows it.
 *
 * @param {string} source file contents
 * @param {string} fileName used to pick the TS/TSX grammar
 * @returns {Promise<Set<string>>}
 */
export async function codeIdentifierNames(source, fileName = 'consumer.tsx') {
  const imported = await import('typescript');
  const ts = imported.default ?? imported;
  const scriptKind = /\.(tsx|jsx|js)$/.test(fileName) ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const file = ts.createSourceFile(
    fileName,
    source,
    ts.ScriptTarget.Latest,
    /* setParentNodes */ false,
    scriptKind,
  );

  const names = new Set();
  const visit = (node) => {
    if (
      node.kind === ts.SyntaxKind.Identifier ||
      node.kind === ts.SyntaxKind.JsxIdentifier ||
      node.kind === ts.SyntaxKind.PrivateIdentifier
    ) {
      const name = node.text ?? node.escapedText;
      if (typeof name === 'string') names.add(name);
    } else if (
      node.kind === ts.SyntaxKind.StringLiteral ||
      node.kind === ts.SyntaxKind.NoSubstitutionTemplateLiteral
    ) {
      // A whole-value literal names the key; anything longer is prose.
      if (typeof node.text === 'string' && node.text.length > 0) names.add(node.text);
    }
    ts.forEachChild(node, visit);
  };
  visit(file);
  return names;
}

// ---------------------------------------------------------------------------
// 4. smoke:live — skipped sections are not a pass.
// ---------------------------------------------------------------------------

/**
 * Decide the smoke run's exit code from what it actually exercised.
 *
 * `smoke-live-gateway.mts` used to exit on `failures` alone, so a run with no
 * token (every authenticated check skipped) printed "All live checks passed."
 * and exited 0. A section that performed no check at all is now a partial run:
 * non-zero, unless the operator passed `--allow-partial` to accept it.
 *
 * @param {{ failures?: number, skips?: number, emptySections?: string[], partial?: boolean }} input
 * @returns {{ exitCode: number, headline: string, detail: string[] }}
 */
export function smokeRunVerdict({ failures = 0, skips = 0, emptySections = [], partial = false } = {}) {
  const detail = [];
  if (skips > 0) detail.push(`${skips} check(s) skipped`);
  if (emptySections.length > 0) {
    detail.push(`no check ran in: ${emptySections.join(', ')}`);
  }

  if (failures > 0) {
    return {
      exitCode: 1,
      headline: `${failures} check(s) failed.${emptySections.length > 0 ? ' The run was also partial.' : ''}`,
      detail,
    };
  }

  if (emptySections.length > 0) {
    return partial
      ? {
          exitCode: 0,
          headline: `PARTIAL RUN (--allow-partial): ${emptySections.length} section(s) checked nothing.`,
          detail,
        }
      : {
          exitCode: 1,
          headline: `PARTIAL RUN: ${emptySections.length} section(s) checked nothing — not a pass (pass --allow-partial to accept a partial run).`,
          detail,
        };
  }

  if (partial) {
    return {
      exitCode: 0,
      headline: `PARTIAL RUN (--allow-partial accepted it): ${skips} check(s) skipped.`,
      detail,
    };
  }

  return {
    exitCode: 0,
    headline:
      skips > 0
        ? `All live checks passed; ${skips} check(s) skipped (every section ran at least one check).`
        : 'All live checks passed.',
    detail,
  };
}

// ---------------------------------------------------------------------------
// 5. smoke:signoff — the deadline must be able to fire.
// ---------------------------------------------------------------------------

/**
 * Kill a child and every process it spawned.
 * Windows: `taskkill /T` walks the tree; the plain `kill()` only ends the
 * shell, whose grandchild keeps the inherited stdio handles open.
 *
 * @param {import('node:child_process').ChildProcess} child
 * @param {NodeJS.Platform} [platform]
 * @returns {boolean} whether a kill was issued
 */
export function killProcessTree(child, platform = process.platform) {
  const pid = child?.pid;
  if (!pid) return false;
  if (platform === 'win32') {
    const result = spawnSync('taskkill', ['/pid', String(pid), '/T', '/F'], {
      windowsHide: true,
      stdio: 'ignore',
    });
    // ENOENT (no taskkill) falls through to the plain kill below.
    if (!result.error) return true;
  } else {
    try {
      // Negative pid = the whole process group the child leads. A child that
      // leads none has no such group, so this throws and the plain kill runs.
      // A ChildProcess does not say whether it was spawned detached.
      process.kill(-pid, 'SIGKILL');
      return true;
    } catch {
      // Fall through.
    }
  }
  try {
    child.kill('SIGKILL');
    return true;
  } catch {
    return false;
  }
}

/**
 * Run one command and resolve when it finishes OR when the deadline expires.
 *
 * The sign-off script used to wait for `close`, which fires only after every
 * stdio pipe closes. With `shell: true` a grandchild inherits those pipes, so a
 * hung leg kept the promise pending forever and the timeout could never fire —
 * the whole run wedged instead of recording a red leg.
 *
 * @param {string} command
 * @param {string[]} args
 * @param {{ cwd?: string, shell?: boolean, env?: NodeJS.ProcessEnv, timeoutMs?: number, platform?: NodeJS.Platform }} [options]
 * @returns {Promise<{ code: number|null, timedOut: boolean, stdout: string, stderr: string }>}
 */
export function spawnLeg(command, args, options = {}) {
  const {
    cwd,
    shell = false,
    env,
    timeoutMs = 60_000,
    platform = process.platform,
  } = options;

  return new Promise((resolvePromise) => {
    const child = spawn(command, args, {
      cwd,
      shell,
      env,
      windowsHide: true,
      // A process group of its own is what lets a POSIX kill reach the tree.
      detached: platform !== 'win32',
    });

    let stdout = '';
    let stderr = '';
    let timedOut = false;
    let settled = false;
    let timer;

    const finish = (code) => {
      if (settled) return;
      settled = true;
      if (timer) clearTimeout(timer);
      resolvePromise({ code, timedOut, stdout, stderr });
    };

    child.stdout?.on('data', (chunk) => {
      stdout += chunk;
    });
    child.stderr?.on('data', (chunk) => {
      stderr += chunk;
    });
    child.on('error', (error) => {
      stderr += `\n[spawn error] ${error.message}`;
      finish(null);
    });
    child.on('close', (code) => finish(code));

    timer = setTimeout(() => {
      timedOut = true;
      killProcessTree(child, platform);
      // Deliberately not waiting for 'close': the whole point is that it may
      // never arrive while a grandchild holds stdout.
      finish(null);
    }, timeoutMs);
  });
}

// ---------------------------------------------------------------------------
// 6. replay-probe — the stream deadline applies during a read.
// ---------------------------------------------------------------------------

/**
 * Wrap a stream reader so every `read()` races a hard deadline.
 *
 * The probe used to check `Date.now() > deadline` *between* reads, which only
 * fires if a read returns. A server that accepted the replay request and then
 * sent nothing left the probe waiting forever.
 *
 * @param {{ read: () => Promise<unknown>, cancel?: () => Promise<unknown> }} reader
 * @param {number} timeoutMs
 * @returns {{ read: () => Promise<any>, disarm: () => void, cancel: () => Promise<void> }}
 */
export function deadlineReader(reader, timeoutMs) {
  let timer;
  let expired = false;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => {
      expired = true;
      // Abort the stream too: the caller has already been told the deadline
      // passed, and a socket left open would keep a failed probe alive.
      Promise.resolve(reader.cancel?.()).catch(() => {});
      reject(new Error(`stream deadline of ${timeoutMs}ms exceeded`));
    }, Math.max(0, timeoutMs));
  });
  // The deadline promise is only ever raced; mark it handled so a read that
  // wins the race does not surface an unhandled rejection later.
  deadline.catch(() => {});

  const expiredError = () => new Error(`stream deadline of ${timeoutMs}ms exceeded`);

  return {
    async read() {
      if (expired) throw expiredError();
      return Promise.race([reader.read(), deadline]);
    },
    disarm() {
      if (timer) clearTimeout(timer);
    },
    async cancel() {
      this.disarm();
      try {
        await reader.cancel?.();
      } catch {
        // Cancelling a stream that already failed is not itself a failure.
      }
    },
  };
}
