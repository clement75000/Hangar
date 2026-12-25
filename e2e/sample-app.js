// The app the end-to-end test installs. It behaves like Sim Pilot: a one-time address in its
// output, a pairing API, and long work in a process of its own.
/* eslint-disable @typescript-eslint/no-require-imports -- it runs alone, without a package.json */
const { spawn } = require('node:child_process');
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs');
const http = require('node:http');
const { join } = require('node:path');

const [port, data, flights] = process.argv.slice(2);
if (port === 'work') {
  setInterval(() => appendFileSync(join(data, 'work.txt'), '.'), 100);
} else {
  const version = readFileSync(join(__dirname, 'version.txt'), 'utf8');
  const lan = { on: false, code: null, devices: [] };
  const LAN_PORT = Number(port) + 1;
  const keys = new Map();
  const answer = (response, status, body, headers = {}) =>
    response.writeHead(status, headers).end(JSON.stringify(body));
  const read = (request, use) => {
    let body = '';
    request.on('data', (chunk) => (body += chunk));
    request.on('end', () => use(JSON.parse(body || '{}')));
  };
  const view = () => ({
    ...lan,
    running: lan.on,
    port: LAN_PORT,
    error: null,
    addresses: lan.on ? [`http://127.0.0.1:${LAN_PORT}/`] : [],
  });

  http
    .createServer((request, response) => {
      if (request.url === '/?key=once') {
        answer(response, 303, {}, { Location: '/', 'Set-Cookie': 'sample=yes; Path=/' });
      } else if (request.url === '/about') {
        answer(response, 200, { version, flights });
      } else if (request.url !== '/api/lan' || request.headers.cookie !== 'sample=yes') {
        answer(response, 401, { error: 'Not signed in.' });
      } else {
        read(request, (body) => {
          if ('on' in body) lan.on = body.on;
          if (body.code) lan.code = { digits: '123456', until: Date.now() / 1000 + 600 };
          if (body.remove) lan.devices = lan.devices.filter(({ id }) => id !== body.remove);
          answer(response, 200, view());
        });
      }
    })
    .listen(Number(port), '127.0.0.1', () => {
      const work = spawn(process.execPath, [__filename, 'work', data], {
        detached: true,
        stdio: 'ignore',
      });
      work.unref();
      writeFileSync(join(data, 'work.pid'), String(work.pid));
      console.log(`Open: http://127.0.0.1:${port}/?key=once`);
    });

  // What a tablet reaches.
  http
    .createServer((request, response) => {
      const id = keys.get(request.headers.cookie);
      if (request.url === '/pair') {
        read(request, ({ code }) => {
          if (!lan.on || code !== lan.code?.digits) return answer(response, 401, {});
          lan.code = null;
          const at = Math.floor(Date.now() / 1000);
          lan.devices.push({ id: 'tablet', name: 'iPad, Safari', at, seen: at });
          keys.set('device=tablet', 'tablet');
          answer(response, 200, {}, { 'Set-Cookie': 'device=tablet' });
        });
      } else {
        const known = lan.on && lan.devices.some((device) => device.id === id);
        answer(response, known ? 200 : 401, {});
      }
    })
    .listen(LAN_PORT, '127.0.0.1');
}
