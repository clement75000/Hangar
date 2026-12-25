import { z } from 'zod';
import { parseNeed } from './needs.ts';

/**
 * `hangar.json`: the only contract between an app's repository and Hangar. It sits at the root of
 * the repository (read when connecting it) and at the root of its release zip (used to run the
 * build it came with). It only describes; it can never name a command outside the zip.
 */
export const MANIFEST_FILE = 'hangar.json';

/** A path inside the zip: forward slashes, never absolute, never leaving its folder. */
const insidePath = z
  .string()
  .min(1)
  .max(200)
  .refine(
    (path) =>
      !/[\\:*?"<>|]/.test(path) &&
      !path.startsWith('/') &&
      !path.split('/').some((part) => part === '' || part === '.' || part === '..'),
    'must be a path inside the zip, with forward slashes',
  );

const urlPath = z.string().regex(/^\/(?!\/)[\w\-./]*$/, 'must start with / and hold no query');
const port = z.number().int().min(1024).max(65_535);
const text = (max: number) => z.string().trim().min(1).max(max);
const shortId = z.string().regex(/^[a-z][a-z0-9-]{0,29}$/, 'lowercase letters, digits and dashes');

const pattern = z
  .string()
  .max(200)
  .refine((source) => {
    try {
      return new RegExp(`${source}|`).exec('')?.length === 2;
    } catch {
      return false;
    }
  }, 'must be a regular expression with one group: the address');

const readySchema = z.union([
  /** The app prints its address: the first group of the pattern is the address. */
  z.strictObject({ output: pattern }),
  /** The app answers 2xx here once it is ready; its address is http://127.0.0.1:<port>/. */
  z.strictObject({ health: urlPath }),
]);

const PLACEHOLDER = /\{([^{}]*)\}/g;

export const manifestSchema = z
  .strictObject({
    $schema: z.string().optional(),
    schema: z.literal(1),
    id: shortId,
    name: text(40),
    description: text(300),
    /** Release asset to install; `*` stands for the version. */
    asset: z
      .string()
      .max(100)
      .regex(/^[\w.-]*\*[\w.-]*\.zip$/, 'must be a zip name with one *'),
    run: z.strictObject({
      command: insidePath,
      args: z.array(z.string().max(500)).max(40).default([]),
      /** Folder of the build the app starts in; the build itself when unset. */
      cwd: insidePath.optional(),
      env: z.record(z.string().regex(/^[A-Z][A-Z0-9_]*$/), z.string().max(500)).default({}),
      /** Folders of the build added to PATH, after the tools the computer really has. */
      path: z.array(insidePath).max(10).default([]),
      port: port.optional(),
      ready: readySchema,
    }),
    /** The app's own API for other devices; see docs/hangar-json.md. */
    pairing: z.strictObject({ path: urlPath, port }).optional(),
    folders: z
      .array(z.strictObject({ id: shortId, label: text(40), help: text(200).optional() }))
      .max(5)
      .default([]),
    needs: z
      .array(
        z.string().refine((need) => parseNeed(need) !== undefined, 'is not a need Hangar knows'),
      )
      .max(20)
      .default([]),
  })
  .superRefine((manifest, context) => {
    const known = new Set(['build', 'data', ...manifest.folders.map(({ id }) => `folder:${id}`)]);
    if (manifest.run.port !== undefined) known.add('port');
    for (const value of [...manifest.run.args, ...Object.values(manifest.run.env)]) {
      for (const [whole, name = ''] of value.matchAll(PLACEHOLDER)) {
        if (!known.has(name)) {
          context.addIssue({ code: 'custom', path: ['run'], message: `${whole} is not known` });
        }
      }
    }
    if ('health' in manifest.run.ready && manifest.run.port === undefined) {
      context.addIssue({ code: 'custom', path: ['run', 'port'], message: 'is needed with health' });
    }
  });
export type Manifest = z.infer<typeof manifestSchema>;

export class ManifestError extends Error {}

export function parseManifest(json: string): Manifest {
  let raw: unknown;
  try {
    raw = JSON.parse(json);
  } catch {
    throw new ManifestError(`${MANIFEST_FILE} is not valid JSON.`);
  }
  const result = manifestSchema.safeParse(raw);
  if (!result.success) {
    throw new ManifestError(`${MANIFEST_FILE} is not valid:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

/** Fills the placeholders the schema has checked. */
export function fill(value: string, values: ReadonlyMap<string, string>): string {
  return value.replace(PLACEHOLDER, (whole, name: string) => values.get(name) ?? whole);
}

/** Whether the app keeps its data in the folder Hangar gives it. */
export const usesDataFolder = (manifest: Manifest) =>
  [...manifest.run.args, ...Object.values(manifest.run.env)].some((v) => v.includes('{data}'));

/** Whether a release asset is the one `asset` names. */
export function matchesAsset(asset: string, name: string): boolean {
  const [before = '', after = ''] = asset.split('*');
  return (
    name.length > before.length + after.length && name.startsWith(before) && name.endsWith(after)
  );
}
