import { createHash } from 'node:crypto';
import { z } from 'zod';
import { matchesAsset, MANIFEST_FILE, parseManifest, type Manifest } from './manifest.ts';
import { DEV_TAG, versionOfTag, type Build, type Channel } from './releases.ts';

export const GITHUB_API = 'https://api.github.com';
export type Progress = (receivedBytes: number, totalBytes: number) => void;

export class GitHubError extends Error {
  readonly status: number | undefined;
  /** GitHub hides it from this reader: it is private (or not there), and only a token can open it. */
  readonly needsToken: boolean;
  constructor(message: string, status?: number, needsToken = false) {
    super(message);
    this.status = status;
    this.needsToken = needsToken;
  }
}

const repoSchema = z.object({
  id: z.number().int().positive(),
  full_name: z.string(),
  private: z.boolean(),
  default_branch: z.string(),
  archived: z.boolean().default(false),
});

const releaseSchema = z.object({
  tag_name: z.string(),
  body: z.string().nullish(),
  assets: z.array(
    z.object({
      id: z.number().int().positive(),
      name: z.string(),
      size: z.number().int().positive(),
      digest: z.string().nullish(),
      updated_at: z.string(),
    }),
  ),
});

export interface Repo {
  id: number;
  name: string;
  private: boolean;
  defaultBranch: string;
}

const toRepo = (repo: z.infer<typeof repoSchema>): Repo => ({
  id: repo.id,
  name: repo.full_name,
  private: repo.private,
  defaultBranch: repo.default_branch,
});

export interface GitHubOptions {
  token(): string | undefined;
  /** Told when GitHub says when the token ends, or that it no longer works. */
  onToken?(state: { expires: Date | undefined; rejected: boolean }): void;
  api?: string;
  fetch?: typeof fetch;
}

/** GitHub's `2027-03-25 17:00:00 UTC` (or `+0200`), in the token expiry header. */
export function parseExpiry(header: string | null): Date | undefined {
  const [, day, time, zone] =
    /^(\d{4}-\d\d-\d\d) (\d\d:\d\d:\d\d) (UTC|[+-]\d{4})$/.exec(header ?? '') ?? [];
  if (!day || !time || !zone) return undefined;
  const date = new Date(`${day}T${time}${zone === 'UTC' ? 'Z' : zone}`);
  return Number.isNaN(date.getTime()) ? undefined : date;
}

/**
 * Reads GitHub with the saved token, which goes to GitHub's API and nowhere else: redirects are
 * followed by hand, without it. Public repositories still work without a token, or with one that
 * has expired.
 */
export class GitHub {
  private readonly options: GitHubOptions;
  private readonly api: string;

  constructor(options: GitHubOptions) {
    this.options = options;
    this.api = options.api ?? GITHUB_API;
  }

  async repo(name: string): Promise<Repo> {
    return toRepo(repoSchema.parse(await this.json(`/repos/${name}`, name)));
  }

  /** The repositories the token can see, last changed first. */
  async repos(): Promise<Repo[]> {
    const found = z
      .array(repoSchema)
      .parse(await this.json('/user/repos?per_page=100&sort=pushed', 'your repositories'));
    return found.filter((repo) => !repo.archived).map(toRepo);
  }

  /** An owner's public repositories, last changed first. Needs no token. */
  async publicRepos(owner: string): Promise<Repo[]> {
    const path = `/users/${encodeURIComponent(owner)}/repos?per_page=100&sort=pushed`;
    const found = z.array(repoSchema).parse(await this.json(path, `the repositories of ${owner}`));
    return found.filter((repo) => !repo.archived).map(toRepo);
  }

  /** hangar.json on the repository's default branch; undefined when it has none. */
  async manifest(repo: Repo): Promise<Manifest | undefined> {
    const path = `/repos/${repo.name}/contents/${MANIFEST_FILE}?ref=${encodeURIComponent(repo.defaultBranch)}`;
    try {
      const response = await this.request(path, repo.name, 'application/vnd.github.raw+json');
      return parseManifest(await response.text());
    } catch (error) {
      if (error instanceof GitHubError && error.status === 404) return undefined;
      throw error;
    }
  }

  /** The newest build of a channel; undefined when nothing is published there yet. */
  async latest(name: string, channel: Channel, asset: string): Promise<Build | undefined> {
    const path = channel === 'stable' ? 'latest' : `tags/${DEV_TAG}`;
    let raw: unknown;
    try {
      raw = await this.json(`/repos/${name}/releases/${path}`, name);
    } catch (error) {
      if (error instanceof GitHubError && error.status === 404) return undefined;
      throw error;
    }
    const release = releaseSchema.parse(raw);
    const found = release.assets.filter((candidate) => matchesAsset(asset, candidate.name));
    const [zip] = found;
    if (!zip || found.length > 1) {
      const hint = !zip && channel === 'stable' ? ' The Development channel may have one.' : '';
      const problem = zip ? 'several files' : 'no file';
      throw new GitHubError(
        `Release ${release.tag_name} has ${problem} named like ${asset}.${hint}`,
      );
    }
    const sha256 = /^sha256:([0-9a-f]{64})$/.exec(zip.digest ?? '')?.[1];
    if (!sha256) throw new GitHubError(`GitHub gives no checksum for ${zip.name}.`);
    const { sha } = z
      .object({ sha: z.string().regex(/^[0-9a-f]{40}$/) })
      .parse(
        await this.json(`/repos/${name}/commits/${encodeURIComponent(release.tag_name)}`, name),
      );
    const version = channel === 'dev' ? `dev-${sha.slice(0, 7)}` : versionOfTag(release.tag_name);
    if (!version) throw new GitHubError(`Release ${release.tag_name} is not named v1.2.3.`);
    return {
      version,
      channel,
      commit: sha,
      builtAt: new Date(zip.updated_at).toISOString(),
      assetId: zip.id,
      sha256,
      sizeBytes: zip.size,
    };
  }

  /** Downloads a build and checks it against the checksum GitHub gave. */
  async download(name: string, build: Build, onProgress?: Progress): Promise<Buffer> {
    const response = await this.request(
      `/repos/${name}/releases/assets/${String(build.assetId)}`,
      name,
      'application/octet-stream',
      undefined,
    );
    const chunks: Uint8Array[] = [];
    let received = 0;
    for await (const chunk of response.body ?? []) {
      chunks.push(chunk);
      received += chunk.byteLength;
      if (received > build.sizeBytes) break;
      onProgress?.(received, build.sizeBytes);
    }
    const zip = Buffer.concat(chunks);
    if (createHash('sha256').update(zip).digest('hex') !== build.sha256) {
      throw new GitHubError('The download is damaged: its checksum is wrong. Try again.');
    }
    return zip;
  }

  async compare(name: string, from: string, to: string): Promise<unknown> {
    return this.json(`/repos/${name}/compare/${from}...${to}`, name);
  }

  private async json(path: string, subject: string): Promise<unknown> {
    return (await this.request(path, subject, 'application/vnd.github+json')).json();
  }

  private async request(
    path: string,
    subject: string,
    accept: string,
    timeoutMs: number | undefined = accept === 'application/octet-stream' ? undefined : 15_000,
  ): Promise<Response> {
    const token = this.options.token();
    let response = await this.send(this.api + path, accept, token, timeoutMs);
    if (token) {
      const rejected = response.status === 401;
      const expires = parseExpiry(response.headers.get('github-authentication-token-expiration'));
      if (rejected || expires) this.options.onToken?.({ expires, rejected });
      // A public repository answers anyone, whatever the token is worth.
      if ([401, 403, 404].includes(response.status) && !isRateLimited(response)) {
        const anonymous = await this.send(this.api + path, accept, undefined, timeoutMs);
        if (anonymous.ok) response = anonymous;
      }
    }
    if (!response.ok) throw failure(response, subject, token !== undefined);
    return response;
  }

  private async send(
    start: string,
    accept: string,
    token: string | undefined,
    timeoutMs: number | undefined,
  ): Promise<Response> {
    const api = new URL(this.api).origin;
    let url = new URL(start);
    for (let hop = 0; hop < 5; hop++) {
      const headers: Record<string, string> = { Accept: accept, 'User-Agent': 'hangar' };
      if (url.origin === api) {
        headers['X-GitHub-Api-Version'] = '2022-11-28';
        if (token) headers.Authorization = `Bearer ${token}`;
      }
      let response: Response;
      try {
        response = await (this.options.fetch ?? globalThis.fetch)(url, {
          headers,
          redirect: 'manual',
          ...(timeoutMs === undefined ? {} : { signal: AbortSignal.timeout(timeoutMs) }),
        });
      } catch {
        throw new GitHubError('GitHub can’t be reached. Check the internet connection.');
      }
      const location = response.headers.get('location');
      if (response.status < 300 || response.status >= 400 || !location) return response;
      const next = new URL(location, url);
      if (next.protocol !== 'https:' && next.origin !== api) {
        throw new GitHubError('GitHub sent the download to an address that is not secure.');
      }
      url = next;
    }
    throw new GitHubError('GitHub redirected too many times.');
  }
}

const isRateLimited = (response: Response) =>
  (response.status === 403 || response.status === 429) &&
  (response.headers.get('x-ratelimit-remaining') === '0' || response.headers.has('retry-after'));

function failure(response: Response, subject: string, hasToken: boolean): GitHubError {
  const { status } = response;
  const say = (message: string) => new GitHubError(message, status);
  if (isRateLimited(response)) {
    const reset = Number(response.headers.get('x-ratelimit-reset')) * 1000;
    const minutes = Math.ceil((reset - Date.now()) / 60_000);
    const when = minutes > 0 ? `${String(minutes)} min` : 'a few minutes';
    return say(`GitHub limits how often it can be asked. Try again in ${when}.`);
  }
  const closed = (message: string) => new GitHubError(message, status, true);
  if (status === 401) {
    return closed(
      'GitHub refuses the token: it has expired or was deleted. Save a new one in Settings.',
    );
  }
  if (status === 404 || status === 403) {
    return closed(
      hasToken
        ? `The token can’t read ${subject}. Add the repository to it on GitHub, with Contents: Read-only.`
        : `${subject} was not found. If it is private, save a GitHub token in Settings.`,
    );
  }
  return say(`GitHub answered with an error (${String(status)}). Try again later.`);
}
