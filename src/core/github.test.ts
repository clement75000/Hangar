import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { GitHub, parseExpiry } from './github.ts';
import type { Build } from './releases.ts';

const TOKEN = 'github_pat_secret';
const API = 'https://api.github.com';
interface Call {
  url: string;
  token: string | undefined;
}

/** A GitHub that answers from `answers`, by path, and records who asked. */
function setup(
  answers: Record<string, (token: string | undefined) => Response>,
  token: string | undefined = TOKEN,
) {
  const calls: Call[] = [];
  const states: { expires: Date | undefined; rejected: boolean }[] = [];
  const github = new GitHub({
    token: () => token,
    onToken: (state) => states.push(state),
    fetch: (input, init) => {
      const url = input instanceof URL ? input.href : '';
      const auth = new Headers(init?.headers).get('authorization') ?? undefined;
      calls.push({ url, token: auth });
      const answer = answers[url.replace(API, '')];
      return Promise.resolve(answer?.(auth) ?? new Response('{}', { status: 404 }));
    },
  });
  return { github, calls, states };
}
const json =
  (body: unknown, init?: ResponseInit): (() => Response) =>
  () =>
    Response.json(body, init);

const REPO = { id: 7, full_name: 'o/r', private: true, default_branch: 'main' };
const zip = Buffer.from('a zip');
const sha256 = createHash('sha256').update(zip).digest('hex');
const asset = {
  id: 9,
  name: 'app-1.2.0-win-x64.zip',
  size: zip.length,
  digest: `sha256:${sha256}`,
  updated_at: '2026-12-25T10:00:00Z',
};
const commit = 'c'.repeat(40);
const build: Build = {
  version: '1.2.0',
  channel: 'stable',
  commit,
  builtAt: '2026-12-25T10:00:00.000Z',
  assetId: 9,
  sha256,
  sizeBytes: zip.length,
};

describe('builds', () => {
  const ASSET = 'app-*-win-x64.zip';
  const release = (change: object = {}) => ({ tag_name: 'v1.2.0', assets: [asset], ...change });

  it('reads the latest release, with its checksum and its commit', async () => {
    const { github } = setup({
      '/repos/o/r/releases/latest': json(release()),
      '/repos/o/r/commits/v1.2.0': json({ sha: commit }),
    });
    expect(await github.latest('o/r', 'stable', ASSET)).toEqual(build);
  });

  it('names a development build after its commit', async () => {
    const { github } = setup({
      '/repos/o/r/releases/tags/dev-build': json(release({ tag_name: 'dev-build' })),
      '/repos/o/r/commits/dev-build': json({ sha: commit }),
    });
    expect((await github.latest('o/r', 'dev', ASSET))?.version).toBe('dev-ccccccc');
  });

  it('tells no release from a release that can not be used', async () => {
    expect(await setup({}).github.latest('o/r', 'stable', ASSET)).toBeUndefined();
    const latest = (change: object) =>
      setup({
        '/repos/o/r/releases/latest': json(release(change)),
        '/repos/o/r/commits/nightly': json({ sha: commit }),
      }).github.latest('o/r', 'stable', ASSET);
    await expect(latest({ assets: [] })).rejects.toThrow('no file');
    await expect(latest({ assets: [asset, { ...asset, id: 10 }] })).rejects.toThrow('several');
    await expect(latest({ assets: [{ ...asset, digest: null }] })).rejects.toThrow('no checksum');
    await expect(latest({ tag_name: 'nightly' })).rejects.toThrow('not named');
  });

  const STORE = 'https://release-assets.githubusercontent.com/x?sig=1';
  const redirect = (Location: string) => () =>
    new Response(null, { status: 302, headers: { Location } });

  it('downloads without sending the token to where GitHub redirects', async () => {
    const { github, calls } = setup({
      '/repos/o/r/releases/assets/9': redirect(STORE),
      [STORE]: () => new Response(zip),
    });
    expect((await github.download('o/r', build)).equals(zip)).toBe(true);
    expect(calls).toEqual([
      { url: `${API}/repos/o/r/releases/assets/9`, token: `Bearer ${TOKEN}` },
      { url: STORE, token: undefined },
    ]);
  });

  it('refuses a damaged download, a longer one, and an address that is not secure', async () => {
    const from = (location: string, body: string) =>
      setup({
        '/repos/o/r/releases/assets/9': redirect(location),
        [location]: () => new Response(body),
      }).github.download('o/r', build);
    await expect(from(STORE, 'b zip')).rejects.toThrow('checksum is wrong');
    await expect(from(STORE, 'a zip and more')).rejects.toThrow('checksum is wrong');
    await expect(from('http://x.test/a', 'a zip')).rejects.toThrow('not secure');
  });
});

describe('the token', () => {
  it('is not needed for a public repository, even once it has expired', async () => {
    const { github, states } = setup({
      '/repos/o/r': (token) =>
        token ? new Response('{}', { status: 401 }) : Response.json({ ...REPO, private: false }),
    });
    expect((await github.repo('o/r')).private).toBe(false);
    expect(states).toEqual([{ expires: undefined, rejected: true }]);
  });

  it('is explained when it can not read, has ended, or is missing', async () => {
    const refused = (status: number, token?: string) =>
      setup({ '/repos/o/r': json({}, { status }) }, token).github.repo('o/r');
    await expect(refused(404)).rejects.toThrow('can’t read o/r');
    await expect(refused(401)).rejects.toThrow('has expired');
    await expect(refused(500)).rejects.toThrow('(500)');
    const anonymous = new GitHub({
      token: () => undefined,
      fetch: () => Promise.resolve(new Response('{}', { status: 404 })),
    });
    await expect(anonymous.repo('o/r')).rejects.toThrow('save a GitHub token');
  });

  it('is asked for only when GitHub hides the repository', async () => {
    const error = (status: number, headers = {}) =>
      setup({ '/repos/o/r': json({}, { status, headers }) }).github.repo('o/r');
    for (const status of [401, 403, 404]) {
      await expect(error(status)).rejects.toMatchObject({ needsToken: true });
    }
    await expect(error(500)).rejects.toMatchObject({ needsToken: false });
    const limit = {
      'x-ratelimit-remaining': '0',
      'x-ratelimit-reset': String(Math.floor(Date.now() / 1000) + 600),
    };
    await expect(error(403, limit)).rejects.toMatchObject({
      needsToken: false,
      message: 'GitHub limits how often it can be asked. Try again in 10 min.',
    });
  });

  it('says when it ends', async () => {
    const headers = { 'github-authentication-token-expiration': '2027-03-25 17:00:00 UTC' };
    const { github, states } = setup({ '/repos/o/r': json(REPO, { headers }) });
    await github.repo('o/r');
    expect(states[0]?.expires?.toISOString()).toBe('2027-03-25T17:00:00.000Z');
    expect(parseExpiry('2027-03-25 17:00:00 +0200')?.toISOString()).toBe(
      '2027-03-25T15:00:00.000Z',
    );
    expect(parseExpiry('soon')).toBeUndefined();
  });
});

it('explains a rate limit and a lost connection', async () => {
  const headers = { 'x-ratelimit-remaining': '0' };
  const { github, calls } = setup({ '/repos/o/r': json({}, { status: 403, headers }) });
  await expect(github.repo('o/r')).rejects.toThrow('Try again in a few minutes');
  expect(calls).toHaveLength(1);
  const offline = new GitHub({
    token: () => undefined,
    fetch: () => Promise.reject(new TypeError('fetch failed')),
  });
  await expect(offline.repo('o/r')).rejects.toThrow('can’t be reached');
});

it('reads hangar.json, or says there is none', async () => {
  const repo = { id: 7, name: 'o/r', private: true, defaultBranch: 'feat/x' };
  const path = '/repos/o/r/contents/hangar.json?ref=feat%2Fx';
  expect(await setup({}).github.manifest(repo)).toBeUndefined();
  await expect(setup({ [path]: json({ schema: 9 }) }).github.manifest(repo)).rejects.toThrow(
    'not valid',
  );
});

it('lists repositories but the archived ones, and compares commits', async () => {
  const { github } = setup({
    '/user/repos?per_page=100&sort=pushed': json([REPO, { ...REPO, id: 8, archived: true }]),
    '/repos/o/r/compare/a...b': json({ ok: 1 }),
  });
  expect((await github.repos()).map(({ id }) => id)).toEqual([7]);
  const list = json([{ ...REPO, private: false }]);
  const owner = setup({ '/users/o/repos?per_page=100&sort=pushed': list }).github;
  expect((await owner.publicRepos('o')).map(({ name }) => name)).toEqual(['o/r']);
  expect(await github.compare('o/r', 'a', 'b')).toEqual({ ok: 1 });
});
