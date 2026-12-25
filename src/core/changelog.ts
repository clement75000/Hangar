import { z } from 'zod';
import type { Build } from './releases.ts';
import type { InstallState } from './state.ts';

/** A merged pull request an update brings. */
export interface ChangelogEntry {
  number: number;
  title: string;
  url: string;
}

export interface ChangelogResult {
  /** Newest first. */
  pullRequests: ChangelogEntry[];
  /** GitHub left out the oldest commits: there may be more pull requests. */
  truncated: boolean;
}

const compareSchema = z.object({
  total_commits: z.number().int(),
  commits: z.array(
    z.object({
      sha: z.string(),
      commit: z.object({ message: z.string() }),
      parents: z.array(z.object({ sha: z.string() })),
    }),
  ),
});
type Comparison = z.infer<typeof compareSchema>;

const mergeSubject = /^Merge pull request #(\d+) from (\S+)/;

const firstLine = (text: string) => text.trim().split(/\r?\n/)[0] ?? '';

export interface ChangelogRange {
  /** What the available build would change, or what the last update did. */
  kind: 'available' | 'installed';
  from: string;
  to: string;
}

/**
 * The commits to compare: installed to available while there is another build to install, then
 * previous to installed. Undefined when there is nothing to compare.
 */
export function changelogRange(
  { current, previous }: InstallState,
  latest: Build | undefined,
): ChangelogRange | undefined {
  if (!current || !latest) return undefined;
  const range: ChangelogRange | undefined =
    current.commit !== latest.commit
      ? { kind: 'available', from: current.commit, to: latest.commit }
      : previous && { kind: 'installed', from: previous.commit, to: current.commit };
  return range && range.from !== range.to ? range : undefined;
}

/** GitHub page with every change between two commits. */
export function compareUrl(repo: string, from: string, to: string): string {
  return `https://github.com/${repo}/compare/${from}...${to}`;
}

/** The pull requests whose merge commits are in the comparison, newest first. */
function mergedPullRequests(
  { commits }: Comparison,
  repo: string,
  branches: readonly string[],
): ChangelogEntry[] {
  const owner = repo.split('/')[0] ?? '';
  const releaseHeads = new Set(branches.map((branch) => `${owner}/${branch}`));
  const messages = new Map(commits.map(({ sha, commit }) => [sha, commit.message]));
  const found = new Map<number, ChangelogEntry>();
  // GitHub lists the oldest commit first.
  for (const { commit, parents } of commits.toReversed()) {
    const [, digits, head] = mergeSubject.exec(commit.message) ?? [];
    if (!digits || !head || releaseHeads.has(head)) continue;
    const number = Number(digits);
    if (found.has(number)) continue;
    const body = commit.message.split('\n').slice(1).join('\n');
    // Without a body, the last commit of the merged branch says what it was about.
    const title =
      firstLine(body) ||
      firstLine(messages.get(parents[1]?.sha ?? '') ?? '') ||
      `Pull request #${digits}`;
    found.set(number, { number, title, url: `https://github.com/${repo}/pull/${digits}` });
  }
  return [...found.values()];
}

/** The pull requests merged between two builds, from GitHub's comparison of their commits. */
export function readChangelog(raw: unknown, repo: string, branches: readonly string[]) {
  const comparison = compareSchema.parse(raw);
  return {
    pullRequests: mergedPullRequests(comparison, repo, branches),
    truncated: comparison.total_commits > comparison.commits.length,
  };
}
