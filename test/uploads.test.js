const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createServer } = require('node:http');
const { Writable } = require('node:stream');
const { multipartPosts } = require('../lib/uploads');

// Exercise storage failures through a real multipart parser and HTTP request.
// The production integration suite covers authorization and real GridFS writes.
async function failingUpload(openUploadStream) {
  const deleted = [];
  const bucket = { openUploadStream, delete: async (id) => { deleted.push(id); } };
  const handler = multipartPosts(() => bucket);
  const server = createServer((req, res) => {
    req.is = () => true;
    res.status = (code) => { res.statusCode = code; return res; };
    res.json = (data) => { res.setHeader('Content-Type', 'application/json'); res.end(JSON.stringify(data)); };
    handler(req, res, () => res.status(500).json({ error: 'unexpected success' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    const form = new FormData();
    form.append('post', JSON.stringify({ media: [{ id: 'audio', type: 'audio/mpeg', upload: 'audio' }] }));
    form.append('audio', new Blob([Buffer.alloc(1024 * 1024)], { type: 'audio/mpeg' }), 'recording.mp3');
    const response = await fetch(`http://127.0.0.1:${server.address().port}`, { method: 'POST', body: form, signal: AbortSignal.timeout(3000) });
    return { status: response.status, body: await response.json(), deleted };
  } finally { await new Promise((resolve) => server.close(resolve)); }
}

test('storage failure during streaming returns promptly and cleans the allocated file', async () => {
  const result = await failingUpload(() => {
    const stream = new Writable({ write(chunk, encoding, callback) { callback(new Error('storage disconnected')); } });
    stream.id = 'allocated-file';
    return stream;
  });
  assert.equal(result.status, 503);
  assert.deepEqual(result.deleted, ['allocated-file']);
  assert.match(result.body.error, /could not store/);
});

test('opening an unavailable storage stream fails without crashing the parser', async () => {
  const result = await failingUpload(() => { throw new Error('unavailable'); });
  assert.equal(result.status, 503);
  assert.deepEqual(result.deleted, []);
});
