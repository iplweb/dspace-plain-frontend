// The GROBID client: one PDF to /api/processHeaderDocument, the TEI header back.
//
//   POST {GROBID_URL}/api/processHeaderDocument   multipart: input=<the PDF>, consolidateHeader=<0-3>
//   Accept: application/xml                        -> 200 TEI XML
//                                                  -> 204 no header found
//                                                  -> 503 every GROBID thread busy (retry later)
//
// The file is sent as "document.pdf" whatever the user called it, from memory
// (nothing is written to disk). Errors are returned as { error: kind } for the
// page to explain, never thrown, except programming errors.

import { TeiError, extractTei, isEmptyHeader } from './tei.mjs';

/** The first bytes of every PDF; readers accept some junk before it, so look in the first KB. */
export const PDF_MAGIC = Buffer.from('%PDF-');

export function looksLikePdf(buffer) {
  return Buffer.isBuffer(buffer) && buffer.subarray(0, 1024).indexOf(PDF_MAGIC) >= 0;
}

const MAX_TEI_BYTES = 4 * 1024 * 1024;

/** Reads a response body up to max bytes; null when it is longer. */
async function readCapped(res, max) {
  const chunks = [];
  let size = 0;
  for await (const chunk of res.body ?? []) {
    size += chunk.length;
    if (size > max) {
      return null; // leaving the loop cancels the stream
    }
    chunks.push(Buffer.from(chunk));
  }
  return Buffer.concat(chunks);
}

/**
 * Sends a PDF to GROBID.
 * @param {object} settings  grobidSettings()
 * @param {Buffer} pdf
 * @returns {Promise<{ header?: import('./tei.mjs').TeiHeader, error?: 'off'|'unavailable'|'timeout'|'busy'|'empty'|'failed', status?: number, ms: number }>}
 */
export async function processHeader(settings, pdf, { fetchImpl = fetch } = {}) {
  const started = Date.now();
  const done = (out) => ({ ...out, ms: Date.now() - started });
  if (!settings.url) {
    return done({ error: 'off' });
  }
  const body = new FormData();
  body.append('input', new Blob([pdf], { type: 'application/pdf' }), 'document.pdf');
  body.append('consolidateHeader', settings.consolidate);
  let res;
  try {
    res = await fetchImpl(`${settings.url}/api/processHeaderDocument`, {
      method: 'POST',
      body,
      headers: { Accept: 'application/xml' },
      signal: AbortSignal.timeout(settings.timeoutMs),
      redirect: 'error',
    });
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      console.warn(`iplweb-grobid: no answer from ${settings.url} within ${settings.timeoutMs} ms`);
      return done({ error: 'timeout' });
    }
    if (error instanceof TypeError) {
      // fetch failed: refused, DNS, reset, TLS
      console.warn(`iplweb-grobid: ${settings.url} is unavailable: ${error.cause?.code ?? error.cause?.message ?? error.message}`);
      return done({ error: 'unavailable' });
    }
    throw error;
  }
  if (res.status === 204) {
    return done({ error: 'empty', status: 204 });
  }
  if (res.status === 503) {
    await res.body?.cancel();
    return done({ error: 'busy', status: 503 });
  }
  let raw;
  try {
    raw = await readCapped(res, MAX_TEI_BYTES);
  } catch (error) {
    if (error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      return done({ error: 'timeout' });
    }
    if (error instanceof TypeError) {
      return done({ error: 'unavailable' });
    }
    throw error;
  }
  if (res.status !== 200 || raw === null) {
    console.warn(`iplweb-grobid: HTTP ${res.status} from GROBID${raw ? `: ${raw.toString('utf8').slice(0, 300)}` : ' (answer too large)'}`);
    return done({ error: 'failed', status: res.status });
  }
  try {
    const header = extractTei(raw);
    return done(isEmptyHeader(header) ? { error: 'empty', status: 200, header } : { header, status: 200 });
  } catch (error) {
    if (error instanceof TeiError) {
      console.warn(`iplweb-grobid: unreadable TEI from GROBID: ${error.message}`);
      return done({ error: 'failed', status: 200 });
    }
    throw error;
  }
}

/** Is GROBID there? GET /api/isalive (for the warning at start). */
export async function isAlive(settings, { fetchImpl = fetch, timeoutMs = 5000 } = {}) {
  try {
    const res = await fetchImpl(`${settings.url}/api/isalive`, { signal: AbortSignal.timeout(timeoutMs) });
    await res.body?.cancel();
    return { ok: res.ok, status: res.status };
  } catch (error) {
    if (error instanceof TypeError || error?.name === 'TimeoutError' || error?.name === 'AbortError') {
      return { ok: false, reason: error.cause?.code ?? error.name ?? error.message };
    }
    throw error;
  }
}
