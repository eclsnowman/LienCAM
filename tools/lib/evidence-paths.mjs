// Immutable test inputs live in fixtures; capture output is local run data.
import { mkdirSync, realpathSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { URL as NodeURL, fileURLToPath, pathToFileURL } from 'node:url';

const root = process.cwd();
const physicalRoot = realpathSync(root);
const within = (base, file) => {
  const rel = relative(base, file);
  return rel !== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel) ? rel : null;
};

function mapped(value, output) {
  const url = value instanceof NodeURL;
  const buffer = Buffer.isBuffer(value);
  const text = url ? fileURLToPath(value) : buffer ? value.toString() : value;
  if (typeof text !== 'string') return value;
  const absolute = resolve(text);
  const rel = within(root, absolute) ?? within(physicalRoot, absolute);
  if (rel === null) return value;
  const slash = rel.replaceAll('\\', '/');
  const legacy = 'src/tests/evidence';
  const fixture = 'src/tests/fixtures';
  const scratch = '.test-scratch/src/tests/evidence';
  const prefix = [legacy, ...(output ? [fixture, scratch] : [])]
    .find(p => slash === p || slash.startsWith(`${p}/`));
  if (!prefix) return value;
  const target = join(root, output ? scratch : fixture, slash.slice(prefix.length));
  if (output) mkdirSync(dirname(target), { recursive: true });
  let result = isAbsolute(text) ? target : relative(root, target);
  if (text.includes('/') && !text.includes('\\')) result = result.replaceAll('\\', '/');
  return url ? pathToFileURL(target) : buffer ? Buffer.from(result) : result;
}

/** Resolve legacy paths embedded in an input receipt without editing its provenance. */
export const fixturePath = value => mapped(value, false);

/** Route explicit captures, including legacy CLI output overrides, outside tracked inputs. */
export const runEvidencePath = value => mapped(value, true);
