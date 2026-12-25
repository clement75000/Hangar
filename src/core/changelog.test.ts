import { describe, expect, it } from 'vitest';
import { changelogRange, compareUrl, readChangelog } from './changelog.ts';
import type { Build } from './releases.ts';

interface TestCommit {
  sha: string;
  message: string;
  parents?: string[];
}

const answer = (commits: TestCommit[], total = commits.length) => ({
  total_commits: total,
  commits: commits.map(({ sha, message, parents = ['base'] }) => ({
    sha,
    commit: { message },
    parents: parents.map((parent) => ({ sha: parent })),
  })),
});

const changelog = (raw: unknown) => ({ result: readChangelog(raw, 'o/r', ['main', 'dev']) });

const merge = (number: number, title: string, head = `o/feat/${String(number)}`): TestCommit => ({
  sha: `m${String(number)}`,
  message: `Merge pull request #${String(number)} from ${head}${title && `\n\n${title}`}`,
  parents: ['base', `h${String(number)}`],
});

describe('readChangelog', () => {
  it('lists the merged pull requests, newest first, once each', () => {
    const { result } = changelog(
      answer([
        merge(1, 'feat: one'),
        { sha: 'c', message: 'fix: see #9' },
        merge(2, 'fix: two\r\n\r\nMore about it'),
        merge(1, 'feat: one'),
        merge(3, 'docs: three'),
      ]),
    );
    expect(result).toEqual({
      pullRequests: [
        { number: 3, title: 'docs: three', url: 'https://github.com/o/r/pull/3' },
        { number: 1, title: 'feat: one', url: 'https://github.com/o/r/pull/1' },
        { number: 2, title: 'fix: two', url: 'https://github.com/o/r/pull/2' },
      ],
      truncated: false,
    });
  });

  it('uses the merged commit when the merge has no title', () => {
    const { result } = changelog(
      answer([{ sha: 'h5', message: 'chore: five\n\nDetails' }, merge(5, ''), merge(6, '')]),
    );
    expect(result.pullRequests.map(({ title }) => title)).toEqual([
      'Pull request #6',
      'chore: five',
    ]);
  });

  it('skips releases from a channel branch, but not a fork branch of the same name', () => {
    const { result } = changelog(
      answer([
        merge(1, 'feat: one'),
        merge(2, 'Dev to Main', 'o/dev'),
        merge(3, 'fix: from a fork', 'someone/dev'),
      ]),
    );
    expect(result.pullRequests.map(({ number }) => number)).toEqual([3, 1]);
  });

  it('says when GitHub left commits out', () => {
    const { result } = changelog(answer([merge(1, 'feat: one')], 300));
    expect(result.truncated).toBe(true);
  });
});

describe('changelogRange', () => {
  const build = (version: string, commit = version): Build => ({
    version,
    channel: 'dev',
    commit,
    builtAt: '2026-12-24T10:00:00Z',
    assetId: 1,
    sha256: 'a'.repeat(64),
    sizeBytes: 1,
  });
  const [a, b, c] = [build('a'), build('b'), build('c')];

  it('compares the installed build to the available one', () => {
    expect(changelogRange({ current: b, previous: a }, c)).toEqual({
      kind: 'available',
      from: 'b',
      to: 'c',
    });
  });

  it('keeps the last update once up to date', () => {
    expect(changelogRange({ current: c, previous: b }, c)).toEqual({
      kind: 'installed',
      from: 'b',
      to: 'c',
    });
  });

  it('has nothing to compare without two different commits', () => {
    expect(changelogRange({}, c)).toBeUndefined();
    expect(changelogRange({ current: c }, c)).toBeUndefined();
    expect(changelogRange({ current: b, previous: a }, undefined)).toBeUndefined();
    expect(changelogRange({ current: build('stable', 'c') }, c)).toBeUndefined();
  });
});

describe('compareUrl', () => {
  it('is the comparison page on GitHub', () => {
    expect(compareUrl('o/r', 'a', 'b')).toBe('https://github.com/o/r/compare/a...b');
  });
});
