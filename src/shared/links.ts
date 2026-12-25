export const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new';
export const MANIFEST_HELP_URL =
  'https://github.com/clement75000/Hangar/blob/main/docs/hangar-json.md';

/** The link if it is one of GitHub's pages, the only ones the window links to. */
export function githubUrl(url: string): string | undefined {
  if (!URL.canParse(url)) return undefined;
  const parsed = new URL(url);
  return parsed.protocol === 'https:' && parsed.hostname === 'github.com' ? parsed.href : undefined;
}
