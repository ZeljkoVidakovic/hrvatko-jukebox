import { spawn } from 'node:child_process';

/** Start a new host process, then let this one exit. The child retries the instance lock. */
export function spawnRestartedHost(): void {
  const child = spawn(process.execPath, process.argv.slice(1), {
    detached: true,
    stdio: 'ignore',
    windowsHide: true,
    env: { ...process.env, HJ_RESTART: '1' },
  });
  child.unref();
}
