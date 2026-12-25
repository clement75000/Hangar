import { expect, it } from 'vitest';
import { FIRST_REPOS, keyOf, parseRepo, parseStored, settingsSchema } from './state.ts';
import { githubUrl } from '../shared/links.ts';
import { appPaths, hangarPaths } from './paths.ts';

it.each([
  ['clement75000/Sim-Pilot', 'clement75000/Sim-Pilot'],
  [' https://github.com/o/r.git ', 'o/r'],
  ['github.com/o/r/tree/main?x#y', 'o/r'],
  ['o', undefined],
  ['o/..', undefined],
  ['../r', undefined],
  ['https://evil.test/o/r', undefined],
])('reads the repository in %j', (typed, repo) => {
  expect(parseRepo(typed)).toBe(repo);
});

it('starts with Sim Pilot and Flight Studio, and keeps an empty list empty', () => {
  const repos = (raw?: string) =>
    parseStored(settingsSchema, raw, settingsSchema.parse({})).connections.map(({ repo }) => repo);
  const first = FIRST_REPOS.map(({ repo }) => repo);
  expect(repos()).toEqual(first);
  expect(repos('{"connections":[]}')).toEqual([]);
  expect(repos('not json')).toEqual(first);
  expect(repos('{"connections":[{"repo":"../.."}]}')).toEqual(first);
});

it('gives each repository a folder of its own', () => {
  expect(keyOf('Clement75000/Sim-Pilot')).toBe('clement75000--sim-pilot');
  const paths = hangarPaths('/h');
  expect(appPaths(paths, 'o--r', '/else').root).toBe('/else');
  expect(appPaths(paths, 'o--r').root).toContain('o--r');
});

it('links to GitHub only', () => {
  expect(githubUrl('https://github.com/o/r')).toBe('https://github.com/o/r');
  expect(githubUrl('https://github.com.evil.test/')).toBeUndefined();
  expect(githubUrl('http://github.com/')).toBeUndefined();
  expect(githubUrl('calc')).toBeUndefined();
});
