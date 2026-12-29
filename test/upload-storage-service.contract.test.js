const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');

const uploadStoragePolicy = require('../MVC/services/uploadStoragePolicyService');
const uploadPathUtils = require('../MVC/utils/uploadPathUtils');
const settingService = require('../MVC/services/settingService');
const uploadStorageService = require('../MVC/services/uploadStorageService');
const { shouldServePublicUploadsFromRemoteOnly } = require('../MVC/utils/uploadPublicRoutePolicy');
const { installUploadModeTestIsolation } = require('./helpers/uploadModeTestIsolation');

installUploadModeTestIsolation(test);

const ORIGINAL_UPLOAD_MODE = process.env.UPLOAD_MODE;
const ORIGINAL_UPLOADS_PATH = process.env.UPLOADS_PATH;
const ORIGINAL_GATEWAY_BASE = process.env.RAILWAY_GATEWAY_BASE_URL;
const ORIGINAL_SHARED_KEY = process.env.FILE_GATEWAY_SHARED_KEY;

test.afterEach(() => {
  if (ORIGINAL_UPLOADS_PATH === undefined) delete process.env.UPLOADS_PATH;
  else process.env.UPLOADS_PATH = ORIGINAL_UPLOADS_PATH;
  if (ORIGINAL_UPLOAD_MODE === undefined) delete process.env.UPLOAD_MODE;
  else process.env.UPLOAD_MODE = ORIGINAL_UPLOAD_MODE;
  if (ORIGINAL_GATEWAY_BASE === undefined) delete process.env.RAILWAY_GATEWAY_BASE_URL;
  else process.env.RAILWAY_GATEWAY_BASE_URL = ORIGINAL_GATEWAY_BASE;
  if (ORIGINAL_SHARED_KEY === undefined) delete process.env.FILE_GATEWAY_SHARED_KEY;
  else process.env.FILE_GATEWAY_SHARED_KEY = ORIGINAL_SHARED_KEY;
});

test('Railway staging uses the machine override for both boot and file paths', (t) => {
  process.env.UPLOAD_MODE = 'railway_proxy';
  process.env.RAILWAY_GATEWAY_BASE_URL = 'https://example.test';
  process.env.FILE_GATEWAY_SHARED_KEY = 'test-key';
  t.mock.method(settingService, 'getValue', () => '/app/uploads');
  process.env.UPLOADS_PATH = ' test ';
  assert.equal(uploadStoragePolicy.validateUploadStorageAtBoot().ok, true);
  assert.equal(uploadStoragePolicy.resolveConfiguredUploadRootStrict(), path.resolve('test'));
  assert.equal(uploadPathUtils.getUploadRootAbsolute(), path.resolve('test'));
  assert.equal(uploadStoragePolicy.allowLocalUploadFallback(), false);
});

test('blank UPLOADS_PATH respects the saved root and a missing override fails strict boot', (t) => {
  process.env.UPLOAD_MODE = 'local';
  t.mock.method(settingService, 'getValue', () => __dirname);
  process.env.UPLOADS_PATH = '  ';
  assert.equal(uploadStoragePolicy.resolveConfiguredUploadRootStrict(), __dirname);
  assert.equal(uploadPathUtils.getUploadRootAbsolute(), __dirname);
  const missingRoot = path.join(__dirname, 'missing-upload-root');
  fs.rmSync(missingRoot, { recursive: true, force: true });
  process.env.UPLOADS_PATH = missingRoot;
  assert.throws(() => uploadStoragePolicy.validateUploadStorageAtBoot(), /UPLOADS_PATH is not usable/);
});

test('getStorageBackend maps railway_proxy to railway_gateway', () => {
  process.env.UPLOAD_MODE = 'railway_proxy';
  assert.equal(uploadStoragePolicy.getStorageBackend(), 'railway_gateway');
  delete process.env.UPLOAD_MODE;
  assert.equal(uploadStoragePolicy.getStorageBackend(), 'local');
});

test('assertRailwayGatewayReady throws when URL or shared key missing', () => {
  process.env.UPLOAD_MODE = 'railway_proxy';
  delete process.env.RAILWAY_GATEWAY_BASE_URL;
  delete process.env.FILE_GATEWAY_SHARED_KEY;
  assert.throws(() => uploadStoragePolicy.assertRailwayGatewayReady(), /RAILWAY_GATEWAY_BASE_URL/);

  process.env.RAILWAY_GATEWAY_BASE_URL = 'https://example.test/';
  assert.throws(() => uploadStoragePolicy.assertRailwayGatewayReady(), /FILE_GATEWAY_SHARED_KEY/);
});

test('normalizeReference rejects bare disk paths in railway_proxy mode', () => {
  process.env.UPLOAD_MODE = 'railway_proxy';
  process.env.RAILWAY_GATEWAY_BASE_URL = 'https://example.test/';
  process.env.FILE_GATEWAY_SHARED_KEY = 'test-key';
  assert.throws(
    () => uploadStorageService.normalizeReference('C:\\temp\\not-uploads.docx'),
    /must be an \/uploads\/ URL/
  );
});

test('allowLocalUploadFallback is false in railway_proxy mode', () => {
  process.env.UPLOAD_MODE = 'railway_proxy';
  assert.equal(uploadStoragePolicy.allowLocalUploadFallback(), false);
  assert.equal(uploadStoragePolicy.preferRemoteUploadReads(), true);
  delete process.env.UPLOAD_MODE;
  assert.equal(uploadStoragePolicy.allowLocalUploadFallback(), true);
  assert.equal(uploadStoragePolicy.preferRemoteUploadReads(), false);
});

test('preferRemoteUploadReads is true for s3 mode', () => {
  process.env.UPLOAD_MODE = 's3';
  assert.equal(uploadStoragePolicy.getStorageBackend(), 's3');
  assert.equal(uploadStoragePolicy.preferRemoteUploadReads(), true);
  assert.equal(uploadStoragePolicy.allowLocalUploadFallback(), false);
  assert.throws(() => uploadStoragePolicy.assertS3BackendReady(), /not configured yet/);
});

test('getStorageBackend maps azure_blob to azure_blob', () => {
  process.env.UPLOAD_MODE = 'azure_blob';
  assert.equal(uploadStoragePolicy.getStorageBackend(), 'azure_blob');
  assert.equal(uploadStoragePolicy.isAzureBlobBackend(), true);
  assert.equal(uploadStoragePolicy.preferRemoteUploadReads(), true);
  delete process.env.UPLOAD_MODE;
});

test('assertAzureBlobReady throws when credentials or container missing', () => {
  process.env.UPLOAD_MODE = 'azure_blob';
  delete process.env.AZURE_STORAGE_CONNECTION_STRING;
  delete process.env.AZURE_STORAGE_ACCOUNT;
  delete process.env.AZURE_STORAGE_ACCOUNT_KEY;
  assert.throws(() => uploadStoragePolicy.assertAzureBlobReady(), /credentials/i);
  process.env.AZURE_STORAGE_CONNECTION_STRING = 'UseDevelopmentStorage=true';
});

test('normalizeReference rejects bare disk paths in azure_blob mode', () => {
  process.env.UPLOAD_MODE = 'azure_blob';
  process.env.AZURE_STORAGE_CONNECTION_STRING = 'UseDevelopmentStorage=true';
  assert.throws(
    () => uploadStorageService.normalizeReference('C:\\temp\\not-uploads.docx'),
    /must be an \/uploads\/ URL/
  );
});

test('supportsGatewayOrgBackup is railway only', () => {
  process.env.UPLOAD_MODE = 'railway_proxy';
  assert.equal(uploadStoragePolicy.supportsGatewayOrgBackup(), true);
  process.env.UPLOAD_MODE = 'azure_blob';
  assert.equal(uploadStoragePolicy.supportsGatewayOrgBackup(), false);
  delete process.env.UPLOAD_MODE;
});

test('app.js serves public uploads from remote before local disk lookup', () => {
  const appSource = fs.readFileSync(path.join(process.cwd(), 'app.js'), 'utf8');
  const remoteIdx = appSource.indexOf('shouldServePublicUploadsFromRemoteOnly');
  const localIdx = appSource.indexOf('resolveExistingUploadDiskPath');
  assert.ok(remoteIdx > 0, 'app.js should use uploadPublicRoutePolicy');
  assert.ok(localIdx > remoteIdx, 'local disk resolve must come after remote-only branch');
});

test('MVC controllers do not resolve upload paths on disk directly', () => {
  const controllersDir = path.join(process.cwd(), 'MVC', 'controllers');
  const forbidden = /resolveExistingUploadDiskPath|readLocalUploadIfPresent/;
  const stack = [controllersDir];
  while (stack.length) {
    const dir = stack.pop();
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    entries.forEach((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) stack.push(full);
      else if (entry.name.endsWith('.js')) {
        const rel = path.relative(process.cwd(), full).split(path.sep).join('/');
        if (rel.includes('internal/fileGatewayController')) return;
        const content = fs.readFileSync(full, 'utf8');
        assert.equal(
          forbidden.test(content),
          false,
          `${rel} must not call low-level local upload disk helpers`
        );
      }
    });
  }
});

test('readLocalUploadIfPresent is only defined in fileGatewayClientService', () => {
  const gatewayPath = path.join(process.cwd(), 'MVC', 'services', 'fileGatewayClientService.js');
  const gatewaySource = fs.readFileSync(gatewayPath, 'utf8');
  assert.match(gatewaySource, /async function readLocalUploadIfPresent/);
  const servicesDir = path.join(process.cwd(), 'MVC', 'services');
  fs.readdirSync(servicesDir).forEach((name) => {
    if (!name.endsWith('.js') || name === 'fileGatewayClientService.js') return;
    const content = fs.readFileSync(path.join(servicesDir, name), 'utf8');
    assert.equal(
      content.includes('readLocalUploadIfPresent('),
      false,
      `MVC/services/${name} must not call readLocalUploadIfPresent`
    );
  });
});

test('shouldServePublicUploadsFromRemoteOnly tracks railway_proxy', () => {
  process.env.UPLOAD_MODE = 'railway_proxy';
  assert.equal(shouldServePublicUploadsFromRemoteOnly(), true);
  delete process.env.UPLOAD_MODE;
  assert.equal(shouldServePublicUploadsFromRemoteOnly(), false);
});

test('fileAssetStorage readBuffer rejects non-upload refs in railway_proxy mode', async () => {
  process.env.UPLOAD_MODE = 'railway_proxy';
  process.env.RAILWAY_GATEWAY_BASE_URL = 'https://example.test/';
  process.env.FILE_GATEWAY_SHARED_KEY = 'test-key';
  const fileAssetStorage = require('../MVC/services/fileAssetStorageService');
  await assert.rejects(
    () => fileAssetStorage.readBuffer('C:\\temp\\secret.docx'),
    /must be an \/uploads\/ URL/
  );
});

test('coreFilesService getStoredFileUrl does not mint URL from multer path in railway_proxy', () => {
  process.env.UPLOAD_MODE = 'railway_proxy';
  const coreFilesService = require('../MVC/services/coreFilesService');
  const url = coreFilesService.getStoredFileUrl({
    path: path.join(process.cwd(), 'uploads', 'GLOBAL', 'x.png')
  });
  assert.equal(url, '');
});

test('chat upload middleware mirrors through uploadStorageService like other multer routes', () => {
  const source = fs.readFileSync(
    path.join(__dirname, '..', 'MVC', 'middleware', 'chatUploadMiddleware.js'),
    'utf8'
  );
  assert.match(source, /uploadStorageService\.persistMulterUploads\(/);
  assert.match(source, /category:\s*'chat'/);
});
