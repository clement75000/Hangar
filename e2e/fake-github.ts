import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { buffer } from 'node:stream/consumers';
import { ZipFile } from 'yazl';
import { FIRST_REPOS } from '../src/core/state.ts';

const APP = 'clement75000/Sim-Pilot';
const node = process.platform === 'win32' ? 'bin/node.exe' : 'bin/node';
export const TOKEN = `github_pat_${'x'.repeat(30)}`;

export const manifest = {
  schema: 1,
  id: 'sim-pilot',
  name: 'Sim Pilot',
  description: 'Plan, fly and film flights in Microsoft Flight Simulator.',
  asset: 'sim-pilot-*-win-x64.zip',
  run: {
    command: node,
    args: ['app/main.js', '{port}', '{data}', '{folder:flights}'],
    port: 4391,
    ready: { output: String.raw`^Open:\s+(http://127\.0\.0\.1:\S+)` },
  },
  pairing: { path: '/api/lan', port: 4392 },
  folders: [{ id: 'flights', label: 'Flights folder', help: 'Where your flights are kept.' }],
  needs: ['claude-code', 'plugin:media@clement75000/Claude-Skills', 'ffmpeg?', 'msfs?'],
};

/** The official Node.js of the test itself, so the zip holds a program that is signed. */
const program = readFileSync(process.execPath);

async function release(version: string, commit: string, id: number) {
  const zip = new ZipFile();
  const store = { compress: false };
  zip.addBuffer(Buffer.from(JSON.stringify(manifest)), 'hangar.json', store);
  zip.addBuffer(Buffer.from(version), 'app/version.txt', store);
  zip.addBuffer(readFileSync('e2e/sample-app.js'), 'app/main.js', store);
  zip.addBuffer(program, node, store);
  zip.end();
  const data = await buffer(zip.outputStream);
  const digest = `sha256:${createHash('sha256').update(data).digest('hex')}`;
  const asset = {
    id,
    name: `sim-pilot-${version}-win-x64.zip`,
    size: data.length,
    digest,
    updated_at: '2026-12-24T10:00:00Z',
  };
  return { tag: `v${version}`, commit: commit.repeat(40), data, asset };
}

/** A GitHub with a private app, a public one without a release, and one without hangar.json. */
export async function fakeGitHub() {
  const [first, second] = await Promise.all([release('1.0.0', 'a', 11), release('1.1.0', 'b', 12)]);
  const repoId: number = FIRST_REPOS[0].repoId;
  const state = { newest: first, repoId };
  const repo = (id: number, name: string, secret: boolean) => ({
    id,
    full_name: name,
    private: secret,
    default_branch: 'main',
  });
  const studio = repo(FIRST_REPOS[1].repoId, 'clement75000/Flight-Studio', false);
  const notes = repo(3, 'clement75000/notes', false);
  // Enough of them that the last one is far below the window.
  const others = Array.from({ length: 30 }, (_, i) =>
    repo(100 + i, `clement75000/other-${String(i)}`, false),
  );
  const answers = (): Record<string, unknown> => ({
    [`/repos/${APP}`]: repo(state.repoId, APP, true),
    [`/repos/${APP}/contents/hangar.json`]: manifest,
    [`/repos/${APP}/releases/latest`]: { tag_name: state.newest.tag, assets: [state.newest.asset] },
    [`/repos/${APP}/commits/${state.newest.tag}`]: { sha: state.newest.commit },
    [`/repos/${APP}/compare/${first.commit}...${second.commit}`]: {
      total_commits: 1,
      commits: [
        {
          sha: second.commit,
          commit: { message: 'Merge pull request #7 from x/y\n\nfeat: plan a flight by voice' },
          parents: [{ sha: first.commit }, { sha: 'c'.repeat(40) }],
        },
      ],
    },
    '/repos/clement75000/Flight-Studio': studio,
    '/repos/clement75000/Flight-Studio/contents/hangar.json': {
      ...manifest,
      id: 'flight-studio',
      name: 'Flight Studio',
      description: 'Record flights and edit them.',
      asset: 'flight-studio-*.zip',
    },
    '/repos/clement75000/notes': notes,
    '/user/repos': [repo(state.repoId, APP, true), studio, ...others, notes],
    '/users/clement75000/repos': [studio, ...others, notes],
  });
  const server = createServer((request, response) => {
    const { pathname } = new URL(request.url ?? '/', 'http://x');
    const build = [first, second].find(({ asset }) =>
      pathname.endsWith(`/assets/${String(asset.id)}`),
    );
    // Private: without the token, GitHub says there is nothing here.
    const secret = build ?? (pathname === '/user/repos' || pathname.startsWith(`/repos/${APP}`));
    if (secret && request.headers.authorization !== `Bearer ${TOKEN}`)
      response.writeHead(404).end('{}');
    else if (build) response.end(build.data);
    else {
      const body = answers()[pathname];
      response
        .writeHead(body ? 200 : 404, {
          'github-authentication-token-expiration': '2027-12-01 10:00:00 UTC',
        })
        .end(JSON.stringify(body ?? {}));
    }
  });
  await new Promise<void>((ready) => server.listen(0, '127.0.0.1', ready));
  const address = server.address();
  const port = typeof address === 'object' && address ? address.port : 0;
  return {
    url: `http://127.0.0.1:${String(port)}`,
    publishUpdate: () => {
      state.newest = second;
    },
    replaceRepository: () => {
      state.repoId = 99;
    },
    close: () => server.close(),
  };
}
