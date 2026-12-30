'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const graph = require('../MVC/services/microsoftMailService');

function writeHeaderlessBase64(targetPath, pemPath, beginMarker) {
  const pem = fs.readFileSync(pemPath, 'utf8');
  const body = pem
    .replace(new RegExp(`-----BEGIN ${beginMarker}-----`), '')
    .replace(new RegExp(`-----END ${beginMarker}-----`), '')
    .replace(/\s+/g, '');
  fs.writeFileSync(targetPath, body, 'utf8');
}

function volumePair(t, { headerlessCert = false, headerlessKey = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ms-mail-volume-'));
  const folder = path.join(root, 'aminapp');
  fs.mkdirSync(folder, { recursive: true });
  const certPem = path.join(folder, 'full.crt.pem');
  const keyPem = path.join(folder, 'full.key.pem');
  execFileSync('openssl', ['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '10',
    '-keyout', keyPem, '-out', certPem, '-subj', '/CN=mail-volume-test']);
  const certificatePath = path.join(folder, 'aminapp.crt');
  const privateKeyPath = path.join(folder, 'aminapp.key');
  if (headerlessCert) writeHeaderlessBase64(certificatePath, certPem, 'CERTIFICATE');
  else fs.copyFileSync(certPem, certificatePath);
  if (headerlessKey) writeHeaderlessBase64(privateKeyPath, keyPem, 'PRIVATE KEY');
  else fs.copyFileSync(keyPem, privateKeyPath);
  const prevRoot = process.env.MICROSOFT_MAIL_VOLUME_ROOT;
  process.env.MICROSOFT_MAIL_VOLUME_ROOT = root;
  t.after(() => {
    if (prevRoot === undefined) delete process.env.MICROSOFT_MAIL_VOLUME_ROOT;
    else process.env.MICROSOFT_MAIL_VOLUME_ROOT = prevRoot;
    fs.rmSync(root, { recursive: true, force: true });
  });
  return { root, certificatePath, privateKeyPath };
}

test('decodeMailFile accepts PEM, headerless Base64 DER, and PEM with BOM', () => {
  const pem = '-----BEGIN CERTIFICATE-----\nQUJD\n-----END CERTIFICATE-----\n';
  const bom = Buffer.from('\uFEFF' + pem, 'utf8');
  assert.match(graph.decodeMailFile(bom, 'certificate').toString('utf8'), /BEGIN CERTIFICATE/);
  const der = Buffer.from('MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEA', 'base64');
  const decoded = graph.decodeMailFile(Buffer.from(der.toString('base64'), 'utf8'), 'certificate');
  assert.equal(decoded[0], 0x30);
});

test('decodeMailFile accepts UTF-16 PEM and PEM embedded after Bag Attributes text', () => {
  const pem = '-----BEGIN CERTIFICATE-----\nQUJD\n-----END CERTIFICATE-----\n';
  const utf16 = Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(pem, 'utf16le')]);
  assert.match(graph.decodeMailFile(utf16, 'certificate').toString('utf8'), /BEGIN CERTIFICATE/);
  const utf16NoBom = Buffer.from(pem, 'utf16le');
  assert.match(graph.decodeMailFile(utf16NoBom, 'certificate').toString('utf8'), /BEGIN CERTIFICATE/);
  const withJunk = 'Bag Attributes\n    localKeyID: 01\n' + pem;
  assert.match(graph.decodeMailFile(Buffer.from(withJunk, 'utf8'), 'certificate').toString('utf8'), /BEGIN CERTIFICATE/);
});

test('validateOnServer accepts volume pair with headerless private key', async (t) => {
  volumePair(t, { headerlessKey: true });
  const info = await graph.validateOnServer('ORG_01', 'volume:aminapp');
  assert.ok(Number(info.days) >= 1);
  assert.match(info.thumbprint, /^[A-F0-9]{64}$/i);
});

test('validateOnServer accepts volume pair with headerless certificate and key', async (t) => {
  volumePair(t, { headerlessCert: true, headerlessKey: true });
  const info = await graph.validateOnServer('ORG_02', 'volume:aminapp');
  assert.ok(Number(info.days) >= 1);
});