const test = require('node:test');
const assert = require('node:assert');
const https = require('https');
const fs = require('fs');
const { EventEmitter, PassThrough } = require('stream');

require.cache[require.resolve('./db')] = {
  id: require.resolve('./db'), filename: require.resolve('./db'), loaded: true,
  exports: { getSetting: () => '' },
};
const { isAllowedGiphyUrl, downloadToTemp, MAX_REDIRECTS, MAX_BYTES } = require('./gifClient');

function stubHttps(handler) {
  const original = https.get;
  const requested = [];
  const destroyed = [];
  https.get = (url, cb) => {
    requested.push(url);
    const req = new EventEmitter();
    req.setTimeout = () => req;
    req.destroy = (e) => { destroyed.push(url); if (e) req.emit('error', e); };
    setImmediate(() => cb(handler(url)));
    return req;
  };
  return { requested, destroyed, restore: () => { https.get = original; } };
}

function response(statusCode, headers = {}, body = null) {
  const res = new PassThrough();
  res.statusCode = statusCode;
  res.headers = headers;
  setImmediate(() => res.end(body));
  return res;
}

test('only https GIPHY hosts are allowed', () => {
  assert.ok(isAllowedGiphyUrl('https://media.giphy.com/media/x/giphy.gif'));
  assert.ok(isAllowedGiphyUrl('https://api.giphy.com/v1/gifs/search'));
  assert.ok(!isAllowedGiphyUrl('http://media.giphy.com/x.gif'));
  assert.ok(!isAllowedGiphyUrl('http://127.0.0.1:8080/'));
  assert.ok(!isAllowedGiphyUrl('https://169.254.169.254/latest/meta-data'));
  assert.ok(!isAllowedGiphyUrl('https://evilgiphy.com/x.gif'));
  assert.ok(!isAllowedGiphyUrl('https://media.giphy.com.evil.com/x.gif'));
  assert.ok(!isAllowedGiphyUrl('https://user@media.giphy.com/x.gif'));
  assert.ok(!isAllowedGiphyUrl('https://media.giphy.com:8443/x.gif'));
  assert.ok(!isAllowedGiphyUrl('not a url'));
});

test('redirect to http://127.0.0.1 is rejected without requesting it', async () => {
  const s = stubHttps(() => response(302, { location: 'http://127.0.0.1:8080/' }));
  try {
    await assert.rejects(downloadToTemp('https://media.giphy.com/a.gif'), /Blocked/);
    assert.deepStrictEqual(s.requested, ['https://media.giphy.com/a.gif']);
  } finally { s.restore(); }
});

test('a chain of 5 redirects is rejected', async () => {
  let n = 0;
  const s = stubHttps(() => response(302, { location: `https://media.giphy.com/r${++n}.gif` }));
  try {
    await assert.rejects(downloadToTemp('https://media.giphy.com/start.gif'), /Too many/);
    assert.strictEqual(s.requested.length, MAX_REDIRECTS + 1);
  } finally { s.restore(); }
});

test('downloads larger than the limit are aborted and removed', async () => {
  const before = new Set(fs.readdirSync(require('os').tmpdir()));
  const s = stubHttps(() => {
    const res = new PassThrough();
    res.statusCode = 200;
    res.headers = {};
    const chunk = Buffer.alloc(1024 * 1024);
    let sent = 0;
    const push = () => {
      while (sent <= MAX_BYTES && res.write(chunk)) sent += chunk.length;
      if (sent <= MAX_BYTES) res.once('drain', () => { sent += chunk.length; push(); });
    };
    setImmediate(push);
    return res;
  });
  try {
    await assert.rejects(downloadToTemp('https://media.giphy.com/big.gif'), /too large/);
    await new Promise(r => setTimeout(r, 50));
    const leftover = fs.readdirSync(require('os').tmpdir())
      .filter(f => f.startsWith('stuntcock_gif_') && !before.has(f));
    assert.deepStrictEqual(leftover, []);
  } finally { s.restore(); }
});

test('a declared oversized GIF is rejected without reading the body', async () => {
  const s = stubHttps(() => response(200, { 'content-length': String(MAX_BYTES + 1) }));
  try {
    await assert.rejects(downloadToTemp('https://media.giphy.com/huge.gif'), /too large/);
    assert.deepStrictEqual(s.destroyed, ['https://media.giphy.com/huge.gif']);
  } finally { s.restore(); }
});

test('a normal GIF downloads to a temp file', async () => {
  const s = stubHttps(() => response(200, { 'content-length': '3' }, Buffer.from('GIF')));
  try {
    const p = await downloadToTemp('https://media.giphy.com/ok.gif');
    assert.strictEqual(fs.readFileSync(p, 'utf8'), 'GIF');
    fs.unlinkSync(p);
  } finally { s.restore(); }
});
