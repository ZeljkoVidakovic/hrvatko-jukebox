/**
 * Local stand-in for Radio Browser, M3U, PLS, JSON and an ICY stream.
 *   npx tsx scripts/fake-radio-server.ts
 * Prints the base URL. Tests import startFakeRadio().
 */
import http from 'node:http';

export function startFakeRadio(): Promise<{ url: string; close: () => Promise<void> }> {
  let port = 0;
  const server = http.createServer((req, res) => {
    const path = req.url?.split('?')[0] ?? '/';
    if (path === '/json/stations/search') {
      res.setHeader('content-type', 'application/json');
      res.end(
        JSON.stringify([
          {
            stationuuid: 'hr-1',
            name: 'Otvoreni radio',
            url: `http://127.0.0.1:${port}/stream`,
            url_resolved: `http://127.0.0.1:${port}/stream`,
            country: 'Croatia',
            countrycode: 'HR',
            tags: 'pop',
            codec: 'MP3',
            bitrate: 128,
            votes: 40,
            lastcheckok: 1,
            hls: 0,
          },
          { stationuuid: 'bad', name: 'Nope', url: 'ftp://secret', countrycode: 'HR', votes: 1 },
        ]),
      );
      return;
    }
    if (path.startsWith('/json/url/')) {
      res.end('{}');
      return;
    }
    if (path === '/list.m3u') {
      res.end(
        `#EXTM3U\n#EXTINF:-1 tvg-logo="http://127.0.0.1:${port}/icon.png" group-title="HR",Češka\nhttp://127.0.0.1:${port}/stream\nfile:///etc/passwd\n`,
      );
      return;
    }
    if (path === '/empty.m3u') {
      res.end('#EXTM3U\n');
      return;
    }
    if (path === '/list.pls') {
      res.end(`[playlist]\nFile1=http://127.0.0.1:${port}/stream\nTitle1=Extra FM\nFile2=ftp://bad\nTitle2=Bad\n`);
      return;
    }
    if (path === '/custom.json') {
      res.end(JSON.stringify({ stations: [{ title: 'Narodni', url: `http://127.0.0.1:${port}/stream` }] }));
      return;
    }
    if (path === '/boom') {
      res.statusCode = 500;
      res.end('no');
      return;
    }
    if (path === '/stream') {
      const meta = Buffer.from("StreamTitle='Cesarica';");
      const pad = Buffer.alloc(Math.ceil(meta.length / 16) * 16);
      meta.copy(pad);
      res.writeHead(200, { 'icy-metaint': '16', 'content-type': 'audio/mpeg' });
      res.end(Buffer.concat([Buffer.alloc(16, 0), Buffer.from([pad.length / 16]), pad]));
      return;
    }
    res.statusCode = 404;
    res.end();
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      port = typeof address === 'object' && address ? address.port : 0;
      resolve({
        url: `http://127.0.0.1:${port}`,
        close: () =>
          new Promise((done) => {
            server.close(() => done());
          }),
      });
    });
  });
}

if (process.argv[1]?.endsWith('fake-radio-server.ts')) {
  const started = await startFakeRadio();
  console.log(started.url);
}
