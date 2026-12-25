import { createServer, type Server } from 'node:http';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { PairingClient } from './pairing.ts';

let server: Server;
let address: string;
let seen: string[];
let answer: { status: number; body: string };
const VIEW = {
  on: true,
  running: true,
  port: 4392,
  error: null,
  addresses: ['http://192.168.1.5:4392/'],
  code: { digits: '123456', until: 2_000_000_000 },
  devices: [{ id: 'd1', name: 'iPad, Safari', ip: '192.168.1.9', at: 1, seen: 2 }],
};

beforeEach(async () => {
  seen = [];
  answer = { status: 200, body: JSON.stringify(VIEW) };
  server = createServer((request, response) => {
    if (request.url === '/?key=k') {
      response.writeHead(303, { Location: '/', 'Set-Cookie': 'app=k; HttpOnly; Path=/' }).end();
      return;
    }
    let body = '';
    request.on('data', (chunk) => (body += String(chunk)));
    request.on('end', () => {
      const allowed =
        request.headers.cookie === 'app=k' && `${request.headers.origin ?? ''}/` === address;
      seen.push(`${request.method ?? ''} ${request.url ?? ''} ${body}`.trim());
      response.writeHead(allowed ? answer.status : 401).end(allowed ? answer.body : '{}');
    });
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const at = server.address();
  address = `http://127.0.0.1:${String(typeof at === 'object' ? at?.port : 0)}/`;
});
afterEach(() => new Promise((closed) => server.close(closed)));

const client = () => new PairingClient(`${address}?key=k`, '/api/lan');

it('signs in with the one-time address, then reads the devices', async () => {
  const view = await client().view();
  expect(view.code?.digits).toBe('123456');
  expect(view.devices).toEqual([{ id: 'd1', name: 'iPad, Safari', at: 1, seen: 2 }]);
});

it('asks the app for each change, then reads again', async () => {
  const pairing = client();
  await pairing.change({ action: 'on' });
  await pairing.change({ action: 'off' });
  await pairing.change({ action: 'code' });
  await pairing.change({ action: 'remove', device: 'd1' });
  expect(seen.filter((line) => !line.startsWith('GET'))).toEqual([
    'PUT /api/lan {"on":true}',
    'PUT /api/lan {"on":false}',
    'POST /api/lan {"code":true}',
    'POST /api/lan {"remove":"d1"}',
  ]);
});

it('passes on what the app says is wrong', async () => {
  answer = { status: 409, body: '{"error":"Turn on other devices first."}' };
  await expect(client().change({ action: 'code' })).rejects.toThrow('Turn on other devices first.');
  answer = { status: 500, body: 'oops' };
  await expect(client().view()).rejects.toThrow('answered 500');
  answer = { status: 200, body: '{}' };
  await expect(client().view()).rejects.toThrow('can’t be read');
  await expect(new PairingClient('http://127.0.0.1:1/', '/x').view()).rejects.toThrow(
    'does not answer',
  );
});
