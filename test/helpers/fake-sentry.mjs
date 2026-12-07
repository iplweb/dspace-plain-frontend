// A fake Sentry/GlitchTip envelope endpoint for tests: records every
// envelope POSTed to /api/<project>/envelope/ (headers, envelope header,
// item header, event). respond(fn) changes the answer (e.g. 429).

import http from 'node:http';

export async function fakeSentry() {
  const received = [];
  let respond = () => ({ status: 200 });
  const waiters = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const text = Buffer.concat(chunks).toString('utf8');
    const lines = text.split('\n');
    const record = {
      method: req.method,
      path: req.url,
      headers: req.headers,
      text,
      envelope: JSON.parse(lines[0]),
      item: JSON.parse(lines[1]),
      event: JSON.parse(lines[2]),
    };
    received.push(record);
    const answer = respond(record);
    res.writeHead(answer.status, { 'Content-Type': 'application/json', ...answer.headers });
    res.end(JSON.stringify({ id: record.event.event_id }));
    for (const waiter of waiters.splice(0)) {
      waiter();
    }
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const port = server.address().port;
  return {
    received,
    dsn: `http://publickey123@127.0.0.1:${port}/7`,
    respond(fn) {
      respond = fn;
    },
    /** Resolves when `count` envelopes have arrived (or after timeoutMs). */
    async waitFor(count, timeoutMs = 2000) {
      const deadline = Date.now() + timeoutMs;
      while (received.length < count && Date.now() < deadline) {
        await new Promise((r) => {
          waiters.push(r);
          setTimeout(r, 50);
        });
      }
      return received.length >= count;
    },
    close: () => new Promise((r) => {
      server.closeAllConnections();
      server.close(r);
    }),
  };
}
