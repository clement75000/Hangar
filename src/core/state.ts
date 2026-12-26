import { z } from 'zod';
import { manifestSchema } from './manifest.ts';
import { buildSchema, channelSchema } from './releases.ts';

/** `owner/name`, as GitHub allows them. */
export const repoSchema = z
  .string()
  .regex(/^[A-Za-z0-9](?:-?[A-Za-z0-9])*\/(?!\.{1,2}$)[\w.-]{1,100}$/, 'must be owner/name');

/** Reads what a person types or pastes: `owner/name` or the repository's GitHub address. */
export function parseRepo(typed: string): string | undefined {
  const name = typed
    .trim()
    .replace(/^(?:https?:\/\/)?(?:www\.)?github\.com\//i, '')
    .replace(/[?#].*$/, '')
    .split('/')
    .slice(0, 2)
    .join('/')
    .replace(/\.git$/i, '');
  const result = repoSchema.safeParse(name);
  return result.success ? result.data : undefined;
}

/** Folder and settings key of a repository. GitHub owners never hold `--`, so it can't clash. */
export const keyOf = (repo: string) => repo.toLowerCase().replace('/', '--');

/** A connected repository and the person's choices for its app. */
export const connectionSchema = z.object({
  repo: repoSchema,
  /** GitHub's number for the repository, pinned when it is first reached. */
  repoId: z.number().int().positive().optional(),
  /**
   * hangar.json as last read from the repository. One that a newer Hangar no longer accepts is
   * dropped alone and read again, never the settings around it.
   */
  manifest: manifestSchema.optional().catch(undefined),
  channel: channelSchema.default('stable'),
  port: z.number().int().min(1024).max(65_535).optional(),
  /** Chosen folders, by the id hangar.json gives them. */
  folders: z.record(z.string(), z.string()).default({}),
  /** Folder chosen for the app's builds and data; the default under Hangar's folder when unset. */
  installFolder: z.string().min(1).optional(),
});
export type Connection = z.infer<typeof connectionSchema>;

/** Connected from the start; each can be disconnected. */
export const FIRST_REPOS = [
  { repo: 'clement75000/Sim-Pilot', repoId: 1_507_073_082 },
  { repo: 'clement75000/Flight-Studio', repoId: 1_511_659_171 },
] as const;

export const settingsSchema = z.object({
  selected: z.string().optional(),
  /** Install new versions of Hangar when it closes; only offer them when off. */
  autoUpdate: z.boolean().default(true),
  connections: z
    .array(connectionSchema)
    .default(() => FIRST_REPOS.map((first) => connectionSchema.parse(first))),
});
export type Settings = z.infer<typeof settingsSchema>;

/** What is installed: the active build and the one before it, kept for going back. */
export const installStateSchema = z.object({
  current: buildSchema.optional(),
  previous: buildSchema.optional(),
});
export type InstallState = z.infer<typeof installStateSchema>;

/** Parses stored JSON, falling back to `fallback` when it is missing or invalid. */
export function parseStored<T>(schema: z.ZodType<T>, raw: string | undefined, fallback: T): T {
  if (raw === undefined) return fallback;
  try {
    const result = schema.safeParse(JSON.parse(raw));
    return result.success ? result.data : fallback;
  } catch {
    return fallback;
  }
}
