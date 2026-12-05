import { describe, expect, it } from 'vitest';
import { createIcyParser, mapRadioBrowser, parseJsonList, parseM3u, parsePls } from '../src/radio-sources/parse.js';

describe('radio parsers', () => {
  it('reads m3u, pls and json and drops non-http urls', () => {
    const m3u = parseM3u('#EXTM3U\n#EXTINF:-1 tvg-logo="http://icon/a.png",Češka\nhttp://example/a\nftp://no\n');
    expect(m3u).toHaveLength(1);
    expect(m3u[0]?.name).toBe('Češka');
    expect(m3u[0]?.faviconUrl).toBe('http://icon/a.png');
    const pls = parsePls('File1=https://example/a\nTitle1=Extra\nFile2=ftp://bad\n');
    expect(pls.map((station) => station.name)).toEqual(['Extra']);
    const json = parseJsonList(
      { stations: [{ title: 'Narodni', url: 'http://example/n' }, { title: 'Bad', url: 'rtmp://x' }] },
      'stations',
      { name: 'title', streamUrl: 'url' },
    );
    expect(json).toHaveLength(1);
    expect(json[0]?.name).toBe('Narodni');
  });

  it('maps Radio Browser rows', () => {
    const rows = mapRadioBrowser([
      { stationuuid: 'hr-1', name: 'Otvoreni', url: 'http://a', url_resolved: 'http://a/r', countrycode: 'HR', votes: 3 },
      { stationuuid: 'x', name: 'Local', url: 'file:///tmp/a' },
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.externalId).toBe('hr-1');
    expect(rows[0]?.countrycode).toBe('HR');
  });

  it('pulls StreamTitle out of an ICY block', () => {
    const meta = Buffer.from("StreamTitle='Cesarica';");
    const pad = Buffer.alloc(Math.ceil(meta.length / 16) * 16);
    meta.copy(pad);
    const titles: string[] = [];
    const parser = createIcyParser(16, (title) => titles.push(title));
    const audio = parser.push(Buffer.concat([Buffer.alloc(16, 7), Buffer.from([pad.length / 16]), pad, Buffer.alloc(4, 9)]));
    expect(titles).toEqual(['Cesarica']);
    expect(audio.length).toBe(16);
  });
});
