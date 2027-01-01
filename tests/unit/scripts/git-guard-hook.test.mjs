import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { afterAll, describe, expect, it } from 'vitest';

const HOOK = 'scripts/control-plane/git-guard-hook.mjs';

// Run a copy: the hook logs to the metrics file of whichever checkout holds it.
const root = mkdtempSync(path.join(os.tmpdir(), 'git-guard-'));
for (const file of [HOOK, '.pi/extensions/updog-guard/rules.ts']) {
  cpSync(file, path.join(root, file));
}
afterAll(() => rmSync(root, { recursive: true, force: true }));

// Unset anything the developer's own shell exports; spawn drops undefined values.
const CLEAR = {
  TOOL_INPUT: undefined,
  CLAUDE_ACK_GIT_RISK: undefined,
  CLAUDE_HOOKS_DISABLE: undefined,
};

function runHook({ input = '', env = {} }) {
  return spawnSync(process.execPath, [path.join(root, HOOK)], {
    input,
    env: { ...process.env, ...CLEAR, ...env },
    encoding: 'utf8',
  });
}

const fromClaude = (command) =>
  runHook({ input: JSON.stringify({ tool_name: 'Bash', tool_input: { command } }) });
const fromPi = (command) => runHook({ env: { TOOL_INPUT: command } });

describe('git-guard-hook', () => {
  it.each([
    'git push --force origin main',
    'git push -f origin main',
    'git push origin main --force',
    'git push origin +HEAD:main',
    'git push \\\n  --force origin main',
    'CLAUDE_ACK_GIT_RISK=1 git push --force origin main',
    'CLAUDE_ACK_GIT_RISK=1 git push --force',
    'CLAUDE_ACK_GIT_RISK=1 git push --force-with-lease origin HEAD',
  ])('blocks a force push that can reach main: %s', (command) => {
    const result = fromClaude(command);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('protected branch');
  });

  it.each([
    'git push --force-with-lease origin feat/x',
    'cd /repo && git push -f origin feat/x',
    'CLAUDE_ACK_GIT_RISK=1 git push -f origin feat/x; git push -f origin feat/y',
  ])('requires an acknowledgment on every force push: %s', (command) => {
    const result = fromClaude(command);
    expect(result.status).toBe(2);
    expect(result.stderr).toContain('acknowledgment');
  });

  it.each([
    'CLAUDE_ACK_GIT_RISK=1 git push --force origin feat/x',
    'cd /repo && CLAUDE_ACK_GIT_RISK=1 git push --force-with-lease origin feat/x',
    'git push origin feat/x && rm -f /tmp/x',
    'git push -u origin feat/x',
    'npm test',
  ])('allows: %s', (command) => {
    expect(fromClaude(command).status).toBe(0);
  });

  it('keeps the Pi contract: TOOL_INPUT is read and an inline acknowledgment does not count', () => {
    expect(fromPi('git push --force origin main').stderr).toContain('protected branch');
    expect(fromPi('CLAUDE_ACK_GIT_RISK=1 git push -f origin feat/x').status).toBe(2);
    expect(fromPi('git push origin feat/x').status).toBe(0);
  });

  it('reports unreadable input instead of passing silently', () => {
    expect(runHook({ input: 'not json' }).status).toBe(1);
  });
});
