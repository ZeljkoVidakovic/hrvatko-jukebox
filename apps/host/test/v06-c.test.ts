import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { buildServer } from '../src/http/server.js';
import { jukeboxPortOrder } from '../src/listen.js';
import { classifyMdns, classifySsdp, discoveredFromSsdp, dlnaSetAvTransportXml, mergeTvLists, parseSsdpHeaders, castReceiverUrl } from '../src/services/discovery.js';
import { ssdpSearchMessage } from '../src/services/ssdp.js';
import { bearer, prepareHost } from './session.js';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

describe('0.6.0 batch C', () => {
  const dirs: string[] = [];
  const apps: Awaited<ReturnType<typeof buildServer>>[] = [];

  afterEach(async () => {
    await Promise.all(apps.splice(0).map((app) => app.close()));
    await Promise.all(dirs.splice(0).map((dir) => fsPromises.rm(dir, { recursive: true, force: true })));
  });

  it('classifies SSDP/mDNS TVs and builds DLNA/cast payloads', () => {
    const headers = parseSsdpHeaders(
      'HTTP/1.1 200 OK\r\nLOCATION: http://192.168.1.20:8008/ssdp/device-desc.xml\r\nST: urn:dial-multiscreen-org:service:dial:1\r\nUSN: uuid:abc\r\nSERVER: Chrome/120\r\n',
    );
    expect(classifySsdp(headers)).toBe('dial');
    const tv = discoveredFromSsdp(headers);
    expect(tv?.ip).toBe('192.168.1.20');
    expect(classifyMdns('googlecast')).toBe('chromecast');
    const soap = dlnaSetAvTransportXml('http://192.168.1.5/api/stream/current');
    expect(soap).toContain('SetAVTransportURI');
    expect(soap).toContain('http://192.168.1.5/api/stream/current');
    expect(castReceiverUrl('http://192.168.1.5', 'queue', '')).toBeNull();
    expect(castReceiverUrl('http://192.168.1.5', 'queue', 'ABCDEFGH')?.url).toContain('/tv?screen=queue');
    const merged = mergeTvLists(
      [{ id: 'tv1', name: 'Bar', ip: '192.168.1.20', online: true, code: 'ABCD' }],
      [tv!],
    );
    expect(merged.some((row) => row.source === 'both')).toBe(true);
    expect(ssdpSearchMessage('ssdp:all')).toContain('M-SEARCH');
  });

  it('tries port 80 then 8787 and advertises the easy addresses', async () => {
    expect(jukeboxPortOrder()).toEqual([80, ...Array.from({ length: 20 }, (_, i) => 8787 + i)]);
    expect(jukeboxPortOrder(8791)[0]).toBe(8791);
    const dir = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'hj-v06c-'));
    dirs.push(dir);
    const app = await buildServer({ dataDir: dir, quiet: true });
    apps.push(app);
    const session = await prepareHost(app);
    const admin = bearer(session.adminToken);
    const hello = await app.inject({ method: 'GET', url: '/api/hello', headers: { host: '127.0.0.1' } });
    expect(hello.json().pcUrl).toContain('hrvatkojukebox');
    expect(hello.json().mdnsUrl).toContain('hrvatkojukebox.local');
    await app.inject({ method: 'PATCH', url: '/api/admin/settings', headers: admin, payload: { castAppId: 'ABCD1234' } });
    const settings = await app.inject({ method: 'GET', url: '/api/admin/settings', headers: admin });
    expect(settings.json().castAppId).toBe('ABCD1234');
    const hidden = await app.inject({ method: 'GET', url: '/api/admin/cast', headers: admin });
    expect(hidden.json().cast.appId).toBe('ABCD1234');
    const discover = await app.inject({ method: 'GET', url: '/api/admin/tvs/discover', headers: admin });
    expect(discover.statusCode).toBe(200);
    expect(Array.isArray(discover.json().tvs)).toBe(true);
  });

  it('uses the app ico for the tray and writes hosts/port-80 installer steps', () => {
    const tray = fs.readFileSync(path.join(repoRoot, 'apps/host/src/tray.ts'), 'utf8');
    expect(tray).toMatch(/hrvatko-jukebox\.ico/);
    const iss = fs.readFileSync(path.join(repoRoot, 'packaging/windows/hrvatko-jukebox.iss'), 'utf8');
    expect(iss).toMatch(/localport=80/);
    expect(iss).toMatch(/hrvatkojukebox/);
    expect(iss).toMatch(/urlacl/);
    const manifest = fs.readFileSync(
      path.join(repoRoot, 'apps/android/android/app/src/main/AndroidManifest.xml'),
      'utf8',
    );
    expect(manifest).toMatch(/LEANBACK_LAUNCHER/);
  });
});
