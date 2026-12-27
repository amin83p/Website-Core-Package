const test = require('node:test');
const assert = require('node:assert/strict');

const { Writable } = require('node:stream');
const {
  streamUploadFromGateway,
  buildPublicGatewayUploadUrlFromRequest,
  shouldRedirectRemoteUploadRead,
  isBrowserStreamableMediaPath,
  mimeTypeForUploadRelativePath
} = require('../MVC/services/uploadGatewayStreamService');

const ORIGINAL_GATEWAY_BASE = process.env.RAILWAY_GATEWAY_BASE_URL;
const ORIGINAL_READ_MODE = process.env.UPLOAD_REMOTE_READ_MODE;

test.afterEach(() => {
  if (ORIGINAL_GATEWAY_BASE === undefined) delete process.env.RAILWAY_GATEWAY_BASE_URL;
  else process.env.RAILWAY_GATEWAY_BASE_URL = ORIGINAL_GATEWAY_BASE;
  if (ORIGINAL_READ_MODE === undefined) delete process.env.UPLOAD_REMOTE_READ_MODE;
  else process.env.UPLOAD_REMOTE_READ_MODE = ORIGINAL_READ_MODE;
});

test('buildPublicGatewayUploadUrlFromRequest maps /uploads paths to gateway host', () => {
  process.env.RAILWAY_GATEWAY_BASE_URL = 'https://equportal.app/';
  const url = buildPublicGatewayUploadUrlFromRequest({
    originalUrl: '/uploads/ORG_900000/school/books/BK1/cover/cover%20photo.jpg'
  });
  assert.equal(
    url,
    'https://equportal.app/uploads/ORG_900000/school/books/BK1/cover/cover%20photo.jpg'
  );
});

test('isBrowserStreamableMediaPath detects mp3 for same-origin streaming', () => {
  assert.equal(isBrowserStreamableMediaPath('ORG_900000/misc/ChristmasMusic.mp3'), true);
  assert.equal(isBrowserStreamableMediaPath('GLOBAL/logo/Logo1.png'), false);
  assert.equal(mimeTypeForUploadRelativePath('ORG_900000/misc/ChristmasMusic.mp3'), 'audio/mpeg');
  assert.equal(mimeTypeForUploadRelativePath('GLOBAL/logo/Logo1.jfif'), 'image/jpeg');
  assert.equal(mimeTypeForUploadRelativePath('GLOBAL/logo/Logo1.png'), 'image/png');
});

test('shouldRedirectRemoteUploadRead defaults to redirect unless proxy mode is set', () => {
  delete process.env.UPLOAD_REMOTE_READ_MODE;
  assert.equal(shouldRedirectRemoteUploadRead(), true);
  process.env.UPLOAD_REMOTE_READ_MODE = 'proxy';
  assert.equal(shouldRedirectRemoteUploadRead(), false);
});

function imageProxy(t, respond) {
  const mode = process.env.UPLOAD_MODE;
  t.after(() => {
    if (mode === undefined) delete process.env.UPLOAD_MODE;
    else process.env.UPLOAD_MODE = mode;
  });
  process.env.UPLOAD_MODE = 'railway_proxy';
  process.env.RAILWAY_GATEWAY_BASE_URL = 'https://images.example.org';
  process.env.UPLOAD_REMOTE_READ_MODE = 'proxy';
  return t.mock.method(global, 'fetch', respond);
}

function responseSink() {
  const headers = new Map();
  const chunks = [];
  const res = new Writable({
    write(chunk, _, callback) { chunks.push(chunk); callback(); }
  });
  res.headers = headers;
  res.setHeader = (key, value) => headers.set(key, value);
  res.status = code => { res.statusCode = code; return res; };
  res.send = body => res.end(body);
  res.bytes = () => Buffer.concat(chunks);
  return res;
}

test('image proxy streams the public static file, preserving encoded filenames without query parameters', async t => {
  const content = Buffer.from([255, 216, 255, 217]);
  const fetchImage = imageProxy(t, async () => new Response(content, { headers: { 'Content-Type': 'image/jpeg' } }));
  const res = responseSink();
  await streamUploadFromGateway({
    originalUrl: '/uploads/ORG_123/misc/public-pages/Test%20Image%2C%20A.jpg?v=4',
    headers: { host: 'localhost', cookie: 'local' }
  }, res);
  assert.equal(fetchImage.mock.callCount(), 1);
  const [url, options] = fetchImage.mock.calls[0].arguments;
  assert.equal(url, 'https://images.example.org/uploads/ORG_123/misc/public-pages/Test%20Image%2C%20A.jpg');
  assert.equal(options.redirect, 'manual');
  assert.equal(options.headers.cookie, undefined);
  assert.equal(res.headers.get('Content-Type'), 'image/jpeg');
  assert.deepEqual(res.bytes(), content);
});

test('temporary throttling retries once, while missing files, redirects and HTML are never cached as images', async t => {
  const statuses = [429, 200, 404, 307, 200, 429];
  const fetchImage = imageProxy(t, async () => {
    const status = statuses.shift();
    const image = statuses.length === 4;
    return new Response(image ? 'photo' : 'unavailable', {
      status, headers: { 'Content-Type': image ? 'image/webp' : 'text/html', 'Retry-After': statuses.length ? '0' : '90' }
    });
  });
  const req = { originalUrl: '/uploads/GLOBAL/misc/aboutPage/Method_0.webp' };
  const res = responseSink();
  await streamUploadFromGateway(req, res);
  assert.equal(res.bytes().toString(), 'photo');
  assert.equal(fetchImage.mock.callCount(), 2);
  for (const expected of [404, 502, 502, 429]) {
    const error = responseSink();
    await streamUploadFromGateway(req, error);
    assert.equal(error.statusCode, expected);
    assert.equal(error.headers.get('Cache-Control'), 'no-store');
  }
  assert.equal(fetchImage.mock.callCount(), 6);
});
