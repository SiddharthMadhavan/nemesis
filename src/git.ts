import { execFileSync } from 'node:child_process';
import { isAbsolute, join } from 'node:path';

// Git for Windows understands POSIX /dev/null, not Node's Win32 device path.
const devNull = '/dev/null';

/** Operator-selected executable, never resolved by searching a target's PATH. */
export function git(args: string[], cwd?: string): string {
  const binary = process.env.NEMESIS_GIT_BIN ?? (process.platform === 'win32'
    ? join(process.env.ProgramFiles ?? 'C:\\Program Files', 'Git', 'cmd', 'git.exe') : '/usr/bin/git');
  if (!isAbsolute(binary)) throw new Error('Expected an absolute Git path');
  return execFileSync(binary, ['--no-replace-objects', '-c', `core.hooksPath=${devNull}`, ...args], {
    cwd, env: { SystemRoot: process.env.SystemRoot, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: devNull,
      GIT_TERMINAL_PROMPT: '0', GIT_ALLOW_PROTOCOL: '', GIT_NO_LAZY_FETCH: '1' },
    encoding: 'utf8', maxBuffer: 512 * 1024, timeout: 10_000, stdio: ['ignore', 'pipe', 'pipe'],
  });
}
