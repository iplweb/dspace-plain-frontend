// multipart/form-data, both ways, streamed:
//
//   - parseMultipart(stream, contentType, limits) reads a browser's upload part
//     by part. Fields come as strings; a file comes as an async iterable of
//     Buffers that must be read (or skipped) before the next part. Nothing is
//     kept in memory beyond the current chunk, so a 2 GB file costs a few KB.
//   - encodeMultipart(parts) builds a body for fetch() (an async iterable) from
//     fields and file streams, e.g. to send an upload on to DSpace.
//
// Together they let a plugin pass a file from the browser to DSpace without
// writing it to disk or holding it in memory:
//
//   for await (const part of ctx.readMultipart()) {
//     if (part.filename) await ctx.api.upload(path, [{ name: 'file', ...part }]);
//   }

import { randomBytes } from 'node:crypto';

/** Malformed or too large upload; status is the HTTP status to answer with. */
export class MultipartError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

export const DEFAULT_LIMITS = {
  fileBytes: 512 * 1024 * 1024, // per file (DSpace's default spring.servlet.multipart.max-file-size)
  fieldBytes: 1024 * 1024, // all non-file fields together
  parts: 1000,
  headerBytes: 16 * 1024, // headers of one part
  preambleBytes: 16 * 1024, // before the first boundary (browsers send none)
};

/** The boundary of a multipart Content-Type, or null. */
export function boundaryOf(contentType) {
  const m = /^multipart\/form-data\b.*?;\s*boundary=(?:"([^"]+)"|([^\s;]+))/i.exec(contentType ?? '');
  const boundary = m ? (m[1] ?? m[2]) : null;
  return boundary && boundary.length <= 70 ? boundary : null; // RFC 2046: 1 to 70 characters
}

/** Parses the headers of one part: { name, filename, type }. */
function partHeaders(text) {
  const out = { name: null, filename: null, type: null };
  for (const line of text.split('\r\n')) {
    const i = line.indexOf(':');
    if (i < 0) {
      continue;
    }
    const key = line.slice(0, i).trim().toLowerCase();
    const value = line.slice(i + 1).trim();
    if (key === 'content-disposition') {
      for (const [, k, quoted, bare] of value.matchAll(/;\s*([\w*]+)=(?:"((?:[^"\\]|\\.)*)"|([^;]*))/g)) {
        // only \" is an escape: old browsers send Windows paths with bare backslashes
        const v = quoted !== undefined ? quoted.replace(/\\"/g, '"') : bare.trim();
        if (k === 'name') {
          out.name = v;
        } else if (k === 'filename' && out.filename === null) {
          out.filename = v;
        } else if (k === 'filename*') {
          // RFC 5987: UTF-8''name%20with%20spaces
          const m = /^[\w-]+'[^']*'(.*)$/.exec(v);
          out.filename = m ? decodeURIComponent(m[1]) : v;
        }
      }
    } else if (key === 'content-type') {
      out.type = value;
    }
  }
  // browsers send only the base name, but old IE sent the whole path
  if (out.filename) {
    out.filename = out.filename.split(/[\\/]/).pop();
  }
  return out;
}

/**
 * Reads a multipart/form-data body part by part.
 * @param {AsyncIterable<Buffer>} stream  e.g. the incoming request
 * @param {string} contentType            its Content-Type header (with the boundary)
 * @param {Partial<typeof DEFAULT_LIMITS>} [limits]
 * @returns {AsyncGenerator<{name: string, value: string} |
 *   {name: string, filename: string, type: string, stream: AsyncIterable<Buffer>, skip(): Promise<void>}>}
 */
export async function* parseMultipart(stream, contentType, limits = {}) {
  const max = { ...DEFAULT_LIMITS, ...limits };
  const boundary = boundaryOf(contentType);
  if (!boundary) {
    throw new MultipartError(400, 'Not a multipart/form-data request');
  }
  const source = stream[Symbol.asyncIterator]();
  let buf = Buffer.alloc(0);
  let ended = false;

  async function more() {
    if (ended) {
      return false;
    }
    const { value, done } = await source.next();
    if (done) {
      ended = true;
      return false;
    }
    const chunk = Buffer.isBuffer(value) ? value : Buffer.from(value);
    buf = buf.length ? Buffer.concat([buf, chunk]) : chunk;
    return true;
  }

  /** Yields the bytes up to `delimiter` and consumes the delimiter. */
  async function* until(delimiter) {
    for (;;) {
      const i = buf.indexOf(delimiter);
      if (i >= 0) {
        if (i > 0) {
          yield buf.subarray(0, i);
        }
        buf = buf.subarray(i + delimiter.length);
        return;
      }
      // keep a tail that may be the start of the delimiter
      const safe = buf.length - delimiter.length + 1;
      if (safe > 0) {
        yield buf.subarray(0, safe);
        buf = buf.subarray(safe);
      }
      if (!(await more())) {
        throw new MultipartError(400, 'Unexpected end of the upload');
      }
    }
  }

  async function need(n) {
    while (buf.length < n) {
      if (!(await more())) {
        throw new MultipartError(400, 'Unexpected end of the upload');
      }
    }
  }

  // preamble, then the first boundary
  let preamble = 0;
  for await (const chunk of until(Buffer.from(`--${boundary}`))) {
    preamble += chunk.length; // ignored, but not without end
    if (preamble > max.preambleBytes) {
      throw new MultipartError(400, 'No multipart boundary');
    }
  }
  const delimiter = Buffer.from(`\r\n--${boundary}`);
  let parts = 0;
  let fieldBytes = 0;
  for (;;) {
    await need(2);
    const after = buf.subarray(0, 2).toString('latin1');
    buf = buf.subarray(2);
    if (after === '--') {
      return; // closing boundary; the epilogue is ignored
    }
    if (after !== '\r\n') {
      throw new MultipartError(400, 'Malformed multipart boundary');
    }
    parts += 1;
    if (parts > max.parts) {
      throw new MultipartError(413, 'Too many parts');
    }
    let headerText = '';
    for await (const chunk of until(Buffer.from('\r\n\r\n'))) {
      headerText += chunk.toString('utf8');
      if (headerText.length > max.headerBytes) {
        throw new MultipartError(413, 'Part headers too large');
      }
    }
    const head = partHeaders(headerText);
    if (head.name === null) {
      throw new MultipartError(400, 'Part without a name');
    }
    const body = until(delimiter);
    if (head.filename === null) {
      const chunks = [];
      for await (const chunk of body) {
        fieldBytes += chunk.length;
        if (fieldBytes > max.fieldBytes) {
          throw new MultipartError(413, 'Form fields too large');
        }
        chunks.push(chunk); // views of buffers that are never written to
      }
      yield { name: head.name, value: Buffer.concat(chunks).toString('utf8') };
      continue;
    }
    let size = 0;
    // body.next() by hand: a consumer that stops reading (break) must not
    // close `body`, or the rest of the part could not be skipped
    const next = async () => {
      const { value, done } = await body.next();
      if (done) {
        return null;
      }
      size += value.length;
      if (size > max.fileBytes) {
        throw new MultipartError(413, 'File too large');
      }
      return value;
    };
    const fileStream = (async function* file() {
      for (let chunk = await next(); chunk; chunk = await next()) {
        yield chunk;
      }
    }());
    const part = {
      name: head.name,
      filename: head.filename,
      type: head.type || 'application/octet-stream',
      stream: fileStream,
      /** Bytes read so far. */
      get size() {
        return size;
      },
      /** Reads and drops the rest of the file. */
      async skip() {
        while (await next()) {
          // dropped
        }
      },
    };
    yield part;
    // the consumer did not read the whole file: drop the rest
    await part.skip();
  }
}

/**
 * A multipart/form-data body for fetch().
 * @param {Array<{name: string, value?: string|Buffer, type?: string} |
 *   {name: string, filename: string, type?: string, stream?: AsyncIterable<Uint8Array>, data?: string|Buffer}>} parts
 * @returns {{ body: AsyncIterable<Buffer>, contentType: string }}
 */
export function encodeMultipart(parts) {
  const boundary = `----plain${randomBytes(12).toString('hex')}`;
  const quote = (s) => String(s).replace(/[\r\n"]/g, (c) => ({ '\r': '%0D', '\n': '%0A', '"': '%22' }[c]));
  async function* body() {
    for (const part of parts) {
      let head = `--${boundary}\r\nContent-Disposition: form-data; name="${quote(part.name)}"`;
      if (part.filename !== undefined && part.filename !== null) {
        head += `; filename="${quote(part.filename)}"`;
        head += `\r\nContent-Type: ${part.type || 'application/octet-stream'}`;
      } else if (part.type) {
        head += `\r\nContent-Type: ${part.type}`;
      }
      yield Buffer.from(`${head}\r\n\r\n`, 'utf8');
      if (part.stream) {
        for await (const chunk of part.stream) {
          yield Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        }
      } else {
        const data = part.data ?? part.value ?? '';
        yield Buffer.isBuffer(data) ? data : Buffer.from(String(data), 'utf8');
      }
      yield Buffer.from('\r\n');
    }
    yield Buffer.from(`--${boundary}--\r\n`);
  }
  return { body: body(), contentType: `multipart/form-data; boundary=${boundary}` };
}
