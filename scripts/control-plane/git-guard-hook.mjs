#!/usr/bin/env node
/**
 * Git Guard Hook - PreToolUse for Bash
 *
 * Intercepts risky git commands and blocks force pushes without acknowledgment.
 * Claude Code and Codex send the event as JSON on stdin. The Pi guard passes the
 * bare command in TOOL_INPUT. Unreadable input exits 1, which shows as a hook error.
 */

import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { BASH_RULES, matchRules } from '../../.pi/extensions/updog-guard/rules.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const METRICS_FILE = path.join(REPO_ROOT, '.claude/artifacts/metrics.jsonl');

// Check kill switch
if (process.env.CLAUDE_HOOKS_DISABLE === '1') {
  emitTelemetry('hooks_disabled', { hook: 'git-guard' });
  process.exit(0);
}

const piCommand = process.env.TOOL_INPUT;
const command = piCommand || (JSON.parse(fs.readFileSync(0, 'utf8')).tool_input?.command ?? '');

const RESET_HARD_PATTERN = /git\s+reset\s+--hard/i;
const PROTECTED_BRANCH_RULES = new Set([
  'force-push-main',
  'force-push-refspec-main',
  'force-push-collective',
  'force-push-implicit', // no branch named, so Git may resolve it to main
]);
const INLINE_ACK = /^\s*(?:\w+=\S*\s+)*CLAUDE_ACK_GIT_RISK=1\s/;

// Match each chained command alone, so `git push && rm -f x` is not read as a force push.
const segments = command.replace(/\\\r?\n/g, ' ').split(/[;&|\n]/);
const forcePushes = segments.flatMap((segment) => {
  const ids = matchRules(BASH_RULES, segment).map((rule) => rule.id);
  if (!ids.some((id) => id.startsWith('force-push'))) return [];
  return {
    protectedBranch: ids.some((id) => PROTECTED_BRANCH_RULES.has(id)),
    // Pi asks the user itself, so an agent-typed acknowledgment must not count there.
    acknowledged:
      process.env.CLAUDE_ACK_GIT_RISK === '1' || (!piCommand && INLINE_ACK.test(segment)),
  };
});

function emitTelemetry(event, details = {}) {
  try {
    const branch = execSync('git rev-parse --abbrev-ref HEAD 2>/dev/null', {
      cwd: REPO_ROOT,
      encoding: 'utf8'
    }).trim() || 'unknown';

    const headSha = execSync('git rev-parse HEAD 2>/dev/null', {
      cwd: REPO_ROOT,
      encoding: 'utf8'
    }).trim() || '';

    const entry = {
      event,
      ts: new Date().toISOString(),
      repoRoot: REPO_ROOT,
      worktreePath: null,
      branch,
      headSha,
      mode: 'full',
      success: event !== 'force_push_blocked',
      details
    };

    fs.mkdirSync(path.dirname(METRICS_FILE), { recursive: true });
    fs.appendFileSync(METRICS_FILE, JSON.stringify(entry) + '\n');
  } catch {
    // Telemetry should not block execution
  }
}

// Check if command is a force push
if (forcePushes.length > 0) {
  // Check for protected branch
  if (forcePushes.some((push) => push.protectedBranch)) {
    console.error('BLOCKED: This force push targets, or could reach, main/master.');
    console.error('That is a protected branch. Use a PR workflow instead.');
    console.error('For another branch, name it: git push --force-with-lease origin <branch>');
    emitTelemetry('force_push_blocked', { command: command.slice(0, 200), reason: 'protected_branch' });
    process.exit(2);
  }

  // Check for acknowledgment
  if (!forcePushes.every((push) => push.acknowledged)) {
    console.error('BLOCKED: Force push requires explicit acknowledgment.');
    console.error('Prefix the push with CLAUDE_ACK_GIT_RISK=1 to proceed.');
    console.error('Consider using /checkpoint before this operation.');
    emitTelemetry('force_push_blocked', { command: command.slice(0, 200), reason: 'no_acknowledgment' });
    process.exit(2);
  }

  // Acknowledged - log bypass
  emitTelemetry('bypass_logged', { command: command.slice(0, 200), reason: 'CLAUDE_ACK_GIT_RISK=1' });
}

// Check for reset --hard
if (RESET_HARD_PATTERN.test(command)) {
  if (process.env.CLAUDE_ACK_GIT_RISK !== '1') {
    console.error('WARNING: git reset --hard detected.');
    console.error('This will discard uncommitted changes.');
    console.error('Set CLAUDE_ACK_GIT_RISK=1 to suppress this warning.');
    // Warning only, don't block
  }
}

// Allow command to proceed
process.exit(0);
