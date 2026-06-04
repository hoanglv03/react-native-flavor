'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const xcode = require('xcode');

const {
  applyIosBuildConfigs,
  ensureBridgeSources,
} = require('../src/core/transforms/ios/pbxproj');
const { generateXcconfigs } = require('../src/core/transforms/ios/xcconfig');
const { normalizeConfig } = require('../src/core/config/defaults');
const { validateConfig } = require('../src/core/config/validate');

const FIXTURE = path.join(__dirname, 'fixtures', 'minimal.pbxproj');

function loadProject() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rnf-pbx-'));
  const dest = path.join(tmp, 'project.pbxproj');
  fs.copyFileSync(FIXTURE, dest);
  const project = xcode.project(dest);
  project.parseSync();
  return project;
}

function cfg() {
  return validateConfig(
    normalizeConfig({
      app: { android: { flavorDimensions: 'env' } },
      flavors: {
        production: { app: { name: 'MyApp' }, android: { applicationId: 'com.a' }, ios: { bundleId: 'com.a' } },
        uat: { app: { name: 'MyApp (uat)' }, android: { applicationId: 'com.a.uat' }, ios: { bundleId: 'com.a.uat' } },
      },
    })
  );
}

function refs(project) {
  const r = project.hash.project.objects.PBXFileReference;
  return Object.keys(r)
    .filter((k) => !k.endsWith('_comment'))
    .map((k) => ({ ...r[k], path: String(r[k].path || '').replace(/"/g, '') }));
}

test('applyIosBuildConfigs adds Debug/Release per flavor at project + target level', () => {
  const project = loadProject();
  const { map } = generateXcconfigs(cfg(), 'MyApp');
  const { added } = applyIosBuildConfigs(project, cfg(), map, {});
  assert.deepStrictEqual(added.sort(), [
    'Debug-production',
    'Debug-uat',
    'Release-production',
    'Release-uat',
  ]);
  // The per-flavor bundle id must be written into buildSettings so it wins
  // over the target's explicit PRODUCT_BUNDLE_IDENTIFIER (otherwise every
  // flavor installs as the same app).
  const b = project.hash.project.objects.XCBuildConfiguration;
  const uatConfigs = Object.keys(b)
    .filter((k) => !k.endsWith('_comment'))
    .map((k) => b[k])
    .filter((e) => e.name === 'Debug-uat');
  assert.ok(uatConfigs.length >= 1);
  assert.ok(
    uatConfigs.every((e) => e.buildSettings.PRODUCT_BUNDLE_IDENTIFIER === 'com.a.uat'),
    'Debug-uat bundle id overridden to com.a.uat'
  );

  // Re-parse the serialized output to ensure it's still valid.
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rnf-pbx2-'));
  const out = path.join(tmp, 'project.pbxproj');
  fs.writeFileSync(out, project.writeSync());
  const reparsed = xcode.project(out);
  assert.doesNotThrow(() => reparsed.parseSync());
});

test('per-flavor app icon is written into buildSettings (wins over template AppIcon)', () => {
  const iconCfg = validateConfig(
    normalizeConfig({
      app: { android: { flavorDimensions: 'env' } },
      flavors: {
        production: { app: { name: 'MyApp' }, android: { applicationId: 'com.a' }, ios: { bundleId: 'com.a' } },
        uat: {
          app: { name: 'MyApp (uat)' },
          icon: 'assets/uat.png',
          android: { applicationId: 'com.a.uat' },
          ios: { bundleId: 'com.a.uat' },
        },
      },
    })
  );
  const project = loadProject();
  const { map } = generateXcconfigs(iconCfg, 'MyApp');
  applyIosBuildConfigs(project, iconCfg, map, {});

  const b = project.hash.project.objects.XCBuildConfiguration;
  const byName = (name) =>
    Object.keys(b)
      .filter((k) => !k.endsWith('_comment'))
      .map((k) => b[k])
      .filter((e) => e.name === name);

  // uat HAS an icon → its configs must point at AppIcon-uat in buildSettings.
  const uat = byName('Debug-uat');
  assert.ok(uat.length >= 1);
  assert.ok(
    uat.every((e) => e.buildSettings.ASSETCATALOG_COMPILER_APPICON_NAME === 'AppIcon-uat'),
    'Debug-uat appicon overridden to AppIcon-uat'
  );

  // production has NO icon → no override, falls back to the template default.
  const prod = byName('Debug-production');
  assert.ok(
    prod.every((e) => e.buildSettings.ASSETCATALOG_COMPILER_APPICON_NAME === undefined),
    'production keeps the default app icon'
  );
});

test('ensureBridgeSources pins RNFlavor.m to SOURCE_ROOT/<project> (the build-input-file bug)', () => {
  const project = loadProject();
  ensureBridgeSources(project, 'MyApp');

  const m = refs(project).find((r) => r.path.endsWith('RNFlavor.m'));
  const h = refs(project).find((r) => r.path.endsWith('RNFlavor.h'));
  assert.ok(m, 'RNFlavor.m reference exists');
  assert.strictEqual(m.path, 'MyApp/RNFlavor.m');
  assert.strictEqual(m.sourceTree, 'SOURCE_ROOT');
  assert.strictEqual(h.path, 'MyApp/RNFlavor.h');
  assert.strictEqual(h.sourceTree, 'SOURCE_ROOT');

  // .m must be wired into the Sources build phase.
  const sources = project.pbxSourcesBuildPhaseObj(project.getFirstTarget().uuid);
  assert.ok(
    sources.files.some((f) => /RNFlavor\.m/.test(f.comment || '')),
    'RNFlavor.m is in the Sources build phase'
  );
});

test('ensureBridgeSources repairs a mis-added bare ref and is idempotent', () => {
  const project = loadProject();
  // Simulate the old broken behavior: a ref with a bare basename path.
  const uuid = project.generateUuid();
  project.hash.project.objects.PBXFileReference[uuid] = {
    isa: 'PBXFileReference',
    lastKnownFileType: 'sourcecode.c.objc',
    path: 'RNFlavor.m',
    sourceTree: '"<group>"',
  };

  ensureBridgeSources(project, 'MyApp');
  let m = refs(project).filter((r) => r.path.endsWith('RNFlavor.m'));
  assert.strictEqual(m.length, 1, 'no duplicate RNFlavor.m ref');
  assert.strictEqual(m[0].path, 'MyApp/RNFlavor.m');
  assert.strictEqual(m[0].sourceTree, 'SOURCE_ROOT');

  // Running again changes nothing about the ref.
  ensureBridgeSources(project, 'MyApp');
  m = refs(project).filter((r) => r.path.endsWith('RNFlavor.m'));
  assert.strictEqual(m.length, 1);
});
