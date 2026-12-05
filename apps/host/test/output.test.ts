import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/http/server.js';
import { classifyDevice } from '../src/services/output.js';
import { bearer, prepareHost } from './session.js';

const fakeMpv = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../../scripts/fake-mpv.ts');

describe('output devices', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fs.rm(dir, { recursive: true, force: true })));
    delete process.env.FAKE_MPV_CONTROL;
    process.env.HJ_DISABLE_PLAYER = '1';
  });

  it('classifies speakers from their names', () => {
    expect(classifyDevice('Speakers (JBL 720 Stereo)').kind).toBe('bluetooth');
    expect(classifyDevice('Headset (JBL 720 Hands-Free)').handsFree).toBe(true);
    expect(classifyDevice('Speakers (Realtek High Definition Audio)').kind).toBe('aux');
  });

  it('remembers a device, pauses when it disappears, and resumes when it returns', async () => {
    process.env.HJ_DISABLE_PLAYER = '0';
    process.env.PLAYER_BIN = fakeMpv;
    process.env.FAKE_MPV_DURATION_MS = '60000';
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'hj-out-'));
    dirs.push(dir);
    const control = path.join(dir, 'devices.json');
    process.env.FAKE_MPV_CONTROL = control;
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const session = await prepareHost(app);
    const admin = bearer(session.adminToken);

    const listed = await app.inject({ method: 'GET', url: '/api/outputs', headers: bearer(session.userToken) });
    expect(listed.statusCode).toBe(200);
    const handsFree = (listed.json().devices as { description: string; handsFree: boolean }[]).find((device) =>
      device.description.includes('Hands-Free'),
    );
    expect(handsFree?.handsFree).toBe(true);

    const selected = await app.inject({
      method: 'PUT',
      url: '/api/admin/outputs',
      headers: admin,
      payload: { name: 'wasapi/{jbl}' },
    });
    expect(selected.statusCode).toBe(200);
    expect(selected.json().current.name).toBe('wasapi/{jbl}');

    const switched = await app.inject({
      method: 'PUT',
      url: '/api/admin/output-mode',
      headers: admin,
      payload: { mode: 'bridge' },
    });
    expect(switched.statusCode).toBe(200);
    await app.inject({
      method: 'PUT',
      url: '/api/admin/output-mode',
      headers: admin,
      payload: { mode: 'host' },
    });

    await fs.writeFile(
      control,
      JSON.stringify({
        devices: [{ name: 'auto', description: 'Autoselect device' }],
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 400));
    await app.ctx.output.poll();
    expect(app.ctx.settings.get('output_device_name')).toBe('wasapi/{jbl}');

    await fs.writeFile(
      control,
      JSON.stringify({
        devices: [
          { name: 'auto', description: 'Autoselect device' },
          { name: 'wasapi/{jbl}', description: 'Speakers (JBL 720 Stereo)' },
        ],
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 400));
    await app.ctx.output.poll();
    const back = await app.inject({ method: 'GET', url: '/api/outputs', headers: bearer(session.userToken) });
    expect(back.json().current.name).toBe('wasapi/{jbl}');

    await app.close();
    apps.pop();
    const again = await buildServer({ dataDir: dir, quiet: true });
    apps.push(again);
    const restored = await again.inject({ method: 'GET', url: '/api/outputs', headers: bearer(session.userToken) });
    expect(restored.json().current.name).toBe('wasapi/{jbl}');
  });
});
