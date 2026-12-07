// Multipart forms that start DSpace scripts: the fields and the files of the
// browser's post. Files go to a temporary directory first, because DSpace
// needs the "properties" part (built from all fields) and the files of one
// post may come in any order; they are then streamed to DSpace from disk
// and removed. Nothing is held in memory.

import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { pipeline } from 'node:stream/promises';

/**
 * Reads a multipart post (ctx.readMultipart checks Origin and _token).
 * @returns {Promise<{ fields: URLSearchParams, files: Map<string, {filename, type, size, path}>,
 *   open(name): object, cleanup(): Promise<void> }>}
 */
export async function readScriptForm(ctx) {
  const fields = new URLSearchParams();
  const files = new Map();
  let dir = null;
  const cleanup = async () => {
    if (dir) {
      await rm(dir, { recursive: true, force: true });
      dir = null;
    }
  };
  try {
    for await (const part of ctx.readMultipart()) {
      if (part.filename === undefined) {
        fields.append(part.name, part.value);
      } else if (part.filename) {
        dir ??= await mkdtemp(path.join(tmpdir(), 'plain-script-'));
        const file = path.join(dir, String(files.size));
        let size = 0;
        await pipeline(part.stream, async function* count(source) {
          for await (const chunk of source) {
            size += chunk.length;
            yield chunk;
          }
        }, createWriteStream(file));
        if (size > 0) {
          files.set(part.name, { filename: part.filename, type: part.type, size, path: file });
        }
      } else {
        await part.skip?.(); // an empty file input
      }
    }
  } catch (error) {
    await cleanup();
    throw error;
  }
  return {
    fields,
    files,
    /** A part for startScript() from a stored file. */
    open(name) {
      const f = files.get(name);
      return f ? { filename: f.filename, type: f.type, stream: createReadStream(f.path) } : null;
    },
    cleanup,
  };
}
