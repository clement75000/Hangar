import { z } from 'zod';

export const channelSchema = z.enum(['stable', 'dev']);
export type Channel = z.infer<typeof channelSchema>;

/** The rolling prerelease an app's CI refreshes for the Development channel. */
export const DEV_TAG = 'dev-build';

/** A build of an app, as published in a release of its repository. */
export const buildSchema = z.object({
  /** `1.2.3`, or `dev-<short sha>`. Also names the build's folder. */
  version: z.string().regex(/^[0-9A-Za-z][0-9A-Za-z.+-]{0,60}$/),
  channel: channelSchema,
  commit: z.string().regex(/^[0-9a-f]{40}$/),
  builtAt: z.iso.datetime(),
  assetId: z.number().int().positive(),
  sha256: z.string().regex(/^[0-9a-f]{64}$/),
  sizeBytes: z.number().int().positive(),
});
export type Build = z.infer<typeof buildSchema>;

/** The version a release tag names: `v1.2.3` or `1.2.3`, with an optional suffix. */
export function versionOfTag(tag: string): string | undefined {
  return /^v?(\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?)$/.exec(tag)?.[1];
}

/** Compares two `x.y.z` versions; returns a negative, zero or positive number. */
export function compareVersions(a: string, b: string): number {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) {
    const diff = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (diff !== 0) return diff;
  }
  return 0;
}
