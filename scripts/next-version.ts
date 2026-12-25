/**
 * Sets package.json's version to the one to publish for this commit (src/core/self-update.ts),
 * and prints it. Reads Hangar's release tags, one per line, from standard input.
 *
 * Usage: gh api ... --jq '.[].tag_name' | node scripts/next-version.ts
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { z } from 'zod';
import { nextVersion } from '../src/core/self-update.ts';

const file = 'package.json';
const text = readFileSync(file, 'utf8');
const manifest = z.object({ version: z.string() }).parse(JSON.parse(text));
const tags = readFileSync(0, 'utf8').split(/\s+/);
const version = nextVersion(manifest.version, tags);
writeFileSync(file, text.replace(`"version": "${manifest.version}"`, `"version": "${version}"`));
console.log(version);
