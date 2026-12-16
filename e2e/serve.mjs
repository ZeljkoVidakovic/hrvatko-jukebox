import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hj-e2e-'));
const fakeMpv = path.resolve('scripts/fake-mpv.ts');
const child = spawn('pnpm', ['--filter', '@hrvatko-jukebox/host', 'exec', 'tsx', 'src/main.ts'], {
  env: {
    ...process.env,
    HJ_PORT: '8791',
    HJ_DATA_DIR: dir,
    HJ_DISABLE_PLAYER: '0',
    PLAYER_BIN: fakeMpv,
    FAKE_MPV_DURATION_MS: '30000',
    HJ_DISABLE_MDNS: '1',
    HJ_DISABLE_WATCH: '1',
  },
  stdio: 'inherit',
});
child.on('exit', (code) => process.exit(code ?? 0));
process.on('SIGTERM', () => child.kill('SIGTERM'));
process.on('SIGINT', () => child.kill('SIGINT'));
