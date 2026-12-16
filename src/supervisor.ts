import { spawn } from 'node:child_process';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

type Request = {
  file: string; args: string[]; input: string; cwd: string; env: NodeJS.ProcessEnv;
  timeoutMs: number; signal?: AbortSignal;
};
type Failure = 'spawn' | 'timeout' | 'cancelled' | 'overflow' | 'uncertain';
type Result = { exit: number | null; stdout: string; stderr: string; error: Failure | null };
const maxBytes = 256 * 1024;
const windows = process.platform === 'win32';

// Reject drive-relative, root-relative and network paths on Windows.
export function absoluteExecutable(file: string) {
  return windows ? /^[A-Za-z]:[\\/]/.test(file) : isAbsolute(file);
}

// ProcessStartInfo on Windows PowerShell takes one native command line, not
// argv. Escape literal quotes and double any backslashes before a quote.
function quote(arg: string) {
  let quoted = '"';
  let slashes = 0;
  for (const char of arg) {
    if (char === '"') quoted += '\\'.repeat(slashes + 1);
    quoted += char;
    slashes = char === '\\' ? slashes + 1 : 0;
  }
  return quoted + '\\'.repeat(slashes) + '"';
}

function start({ file, args, cwd, env }: Request) {
  if (!absoluteExecutable(file)) throw new TypeError('Expected absolute executable path');
  if (!windows) return spawn(file, args, { cwd, env, detached: true, shell: false });
  const powershell = join(process.env.SystemRoot ?? '', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
  if (!absoluteExecutable(powershell)) throw new TypeError('Expected absolute PowerShell path');
  const script = fileURLToPath(new URL('./supervisor.ps1', import.meta.url));
  return spawn(powershell, ['-NoLogo', '-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'RemoteSigned', '-File', script], {
    cwd, shell: false, windowsHide: true,
    env: { ...env, NEMESIS_OWNER: String(process.pid), NEMESIS_FILE: file, NEMESIS_ARGS: args.map(quote).join(' ') },
  });
}

export function supervise(request: Request): Promise<Result> {
  return new Promise(resolve => {
    const { signal } = request;
    const fail = (error: Failure) => resolve({ exit: null, stdout: '', stderr: '', error });
    if (signal?.aborted) return fail('cancelled');
    let child: ReturnType<typeof start>;
    try { child = start(request); } catch { return fail('spawn'); }
    let error: Failure | null = null;
    let exited = false;
    let drain: NodeJS.Timeout | undefined;

    function killGroup() {
      if (!windows && child.pid !== undefined) {
        try { process.kill(-child.pid, 'SIGKILL'); }
        catch (e) {
          // The last group member may already have exited.
          if ((e as NodeJS.ErrnoException).code !== 'ESRCH') error = 'uncertain';
        }
      }
    }
    function stop(reason: Failure) {
      if (error) return;
      error = reason;
      if (!exited) {
        killGroup();
        if (windows || error === 'uncertain') child.kill('SIGKILL');
      }
    }
    const cancel = () => stop('cancelled');
    const timer = setTimeout(() => stop('timeout'), request.timeoutMs);
    signal?.addEventListener('abort', cancel, { once: true });
    child.once('error', () => { error ??= 'spawn'; });
    // 'close' can be blocked by descendants inheriting stdout/stderr. Tear the
    // tree down on 'exit' even for success, then allow buffered bytes to drain.
    child.once('exit', () => {
      exited = true;
      killGroup();
      drain = setTimeout(() => {
        error ??= 'uncertain';
        child.stdout.destroy();
        child.stderr.destroy();
      }, 1_000);
    });
    function capture(stream: typeof child.stdout) {
      let size = 0;
      const chunks: Buffer[] = [];
      stream.on('error', () => stop('uncertain'));
      stream.on('data', (chunk: Buffer) => {
        if (error) return;
        size += chunk.length;
        if (size > maxBytes) stop('overflow');
        else chunks.push(chunk);
      });
      return () => Buffer.concat(chunks).toString('utf8');
    }
    const stdout = capture(child.stdout);
    const stderr = capture(child.stderr);
    child.once('close', exit => {
      clearTimeout(timer);
      clearTimeout(drain);
      signal?.removeEventListener('abort', cancel);
      if (error) return fail(error);
      if (exit === null || (windows && exit === 254)) return fail('spawn');
      resolve({ exit, stdout: stdout(), stderr: stderr(), error: null });
    });
    child.stdin.on('error', () => { /* Early CLI exit is reported by its status. */ });
    child.stdin.end(request.input);
  });
}
