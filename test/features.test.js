'use strict';

/**
 * Tests for the parity features added to match flutter_flavorizr:
 *   Android — customConfig, typed buildConfigField, global resValues /
 *             buildConfigFields, explicit adaptiveIcon layers.
 *   iOS     — Profile (3-mode) layout, per-target variables, custom includes,
 *             global + per-flavor buildSettings.
 */

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const xcode = require('xcode');

const { normalizeConfig } = require('../src/core/config/defaults');
const { validateConfig } = require('../src/core/config/validate');
const { injectProductFlavors } = require('../src/core/transforms/android/gradle');
const { generateXcconfigs } = require('../src/core/transforms/ios/xcconfig');
const { injectPodfileConfigs } = require('../src/core/transforms/ios/podfile');
const { generateSchemes, schemeConfigsFor } = require('../src/core/transforms/ios/schemes');
const { applyIosBuildConfigs } = require('../src/core/transforms/ios/pbxproj');
const { planIcons } = require('../src/core/transforms/icons/plan');
const { generateFlavorsTs } = require('../src/core/transforms/js/flavors');
const { mergeLaunchJson } = require('../src/core/transforms/ide/vscode');

const FIXTURE = path.join(__dirname, 'fixtures', 'minimal.pbxproj');

function build(flavors, app) {
  return validateConfig(
    normalizeConfig({
      app: app || { android: { flavorDimensions: 'env' } },
      flavors,
    })
  );
}

function baseFlavors(extra) {
  return {
    production: { app: { name: 'MyApp' }, android: { applicationId: 'com.a' }, ios: { bundleId: 'com.a' } },
    uat: {
      app: { name: 'MyApp (uat)' },
      android: { applicationId: 'com.a.uat' },
      ios: { bundleId: 'com.a.uat' },
      ...extra,
    },
  };
}

function loadProject() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'rnf-feat-'));
  const dest = path.join(tmp, 'project.pbxproj');
  fs.copyFileSync(FIXTURE, dest);
  const p = xcode.project(dest);
  p.parseSync();
  return p;
}

function buildConfigsByName(project, name) {
  const b = project.hash.project.objects.XCBuildConfiguration;
  return Object.keys(b)
    .filter((k) => !k.endsWith('_comment'))
    .map((k) => b[k])
    .filter((e) => e.name === name);
}

/* ----------------------------- Android ----------------------------- */

test('android.customConfig is injected verbatim into the productFlavor block', () => {
  const cfg = build(
    baseFlavors({
      android: {
        applicationId: 'com.a.uat',
        customConfig: { versionCode: 42, signingConfig: 'signingConfigs.release' },
      },
    })
  );
  const out = injectProductFlavors('android {\n    namespace "x"\n}\n', cfg);
  assert.match(out, /versionCode 42/);
  assert.match(out, /signingConfig signingConfigs\.release/);
});

test('typed buildConfigField emits the right Groovy expression per type', () => {
  const cfg = build(
    baseFlavors({
      android: {
        applicationId: 'com.a.uat',
        buildConfigFields: {
          API: 'https://uat.example.com', // shorthand → String
          MAX_RETRIES: { type: 'int', value: 5 },
          FEATURE_X: { type: 'boolean', value: true },
          GRADE: { type: 'char', value: 'A' },
        },
      },
    })
  );
  const out = injectProductFlavors('android {\n}\n', cfg);
  assert.match(out, /buildConfigField "String", "API", "\\"https:\/\/uat\.example\.com\\""/);
  assert.match(out, /buildConfigField "int", "MAX_RETRIES", "5"/);
  assert.match(out, /buildConfigField "boolean", "FEATURE_X", "true"/);
  assert.match(out, /buildConfigField "char", "GRADE", "'A'"/);
});

test('global app.android.resValues + buildConfigFields apply to every flavor (flavor wins)', () => {
  const cfg = build(baseFlavors(), {
    android: {
      flavorDimensions: 'env',
      resValues: { 'string/brand': 'Acme' },
      buildConfigFields: { SENTRY_DSN: 'https://global.dsn' },
    },
  });
  const out = injectProductFlavors('android {\n}\n', cfg);
  // global resValue appears in BOTH flavor blocks
  assert.strictEqual((out.match(/resValue "string", "brand", "Acme"/g) || []).length, 2);
  assert.strictEqual((out.match(/buildConfigField "String", "SENTRY_DSN"/g) || []).length, 2);
});

test('per-flavor resValue overrides the global one', () => {
  const cfg = build(
    baseFlavors({
      android: { applicationId: 'com.a.uat', resValues: { 'string/brand': 'AcmeUAT' } },
    }),
    {
      android: { flavorDimensions: 'env', resValues: { 'string/brand': 'Acme' } },
    }
  );
  const out = injectProductFlavors('android {\n}\n', cfg);
  assert.match(out, /resValue "string", "brand", "AcmeUAT"/);
  assert.match(out, /resValue "string", "brand", "Acme"/); // production keeps global
});

/* ------------------------------- iOS ------------------------------- */

test('Profile (3-mode) layout: xcconfig map, files, podfile and scheme', () => {
  const cfg = build(baseFlavors(), {
    ios: { buildConfigurations: ['Debug', 'Profile', 'Release'] },
  });

  const { files, map } = generateXcconfigs(cfg, 'MyApp');
  assert.strictEqual(map.length, 6); // 2 flavors × 3 modes
  // Profile wrapper exists and pulls the *release* Pods xcconfig.
  assert.ok(files['uat.profile.xcconfig']);
  assert.match(files['uat.profile.xcconfig'], /Pods-MyApp\.release\.xcconfig/);
  // Profile clones from Release (no Profile base in RN/Expo pbxproj).
  const profItem = map.find((m) => m.configName === 'Profile-uat');
  assert.strictEqual(profItem.cloneFrom, 'Release');

  // Podfile maps Profile-<flavor> to :release.
  const pod = injectPodfileConfigs("target 'MyApp' do\nend\n", cfg, 'MyApp');
  assert.match(pod, /'Profile-uat' => :release/);

  // Scheme's Profile action targets the Profile config.
  const sc = schemeConfigsFor(cfg, 'uat');
  assert.strictEqual(sc.profileConfig, 'Profile-uat');
  const schemes = generateSchemes(cfg, { projectName: 'MyApp', targetUuid: 'X' });
  assert.match(schemes['MyApp-uat.xcscheme'], /<ProfileAction\s+buildConfiguration = "Profile-uat"/);
});

test('default layout keeps Debug/Release only and scheme Profile falls back to Release', () => {
  const cfg = build(baseFlavors());
  const { map } = generateXcconfigs(cfg, 'MyApp');
  assert.strictEqual(map.length, 4);
  assert.strictEqual(schemeConfigsFor(cfg, 'uat').profileConfig, 'Release-uat');
});

test('per-target ios.variables land only in the matching mode wrapper', () => {
  const cfg = build(
    baseFlavors({
      ios: {
        bundleId: 'com.a.uat',
        variables: {
          BOTH: 'always',
          ONLY_DEBUG: { value: 'dbg', target: 'debug' },
        },
      },
    })
  );
  const { files } = generateXcconfigs(cfg, 'MyApp');
  // untargeted → common file
  assert.match(files['uat.xcconfig'], /BOTH = always/);
  assert.ok(!/ONLY_DEBUG/.test(files['uat.xcconfig']));
  // targeted → only the debug wrapper
  assert.match(files['uat.debug.xcconfig'], /ONLY_DEBUG = dbg/);
  assert.ok(!/ONLY_DEBUG/.test(files['uat.release.xcconfig']));
});

test('custom ios.includes (global + per-flavor, optional + target) render in wrappers', () => {
  const cfg = build(
    baseFlavors({
      ios: {
        bundleId: 'com.a.uat',
        includes: [
          { value: 'Custom.xcconfig', optional: true },
          { value: 'OnlyRelease.xcconfig', target: 'release' },
        ],
      },
    }),
    {
      ios: {
        buildConfigurations: ['Debug', 'Release'],
        includes: ['Global.xcconfig'],
      },
    }
  );
  const { files } = generateXcconfigs(cfg, 'MyApp');
  assert.match(files['uat.debug.xcconfig'], /#include "Global\.xcconfig"/);
  assert.match(files['uat.debug.xcconfig'], /#include\? "Custom\.xcconfig"/);
  assert.ok(!/OnlyRelease/.test(files['uat.debug.xcconfig']));
  assert.match(files['uat.release.xcconfig'], /#include "OnlyRelease\.xcconfig"/);
});

test('global + per-flavor ios.buildSettings flow into the cloned build configs', () => {
  const cfg = build(
    baseFlavors({
      ios: { bundleId: 'com.a.uat', buildSettings: { OTHER_SWIFT_FLAGS: '-DUAT' } },
    }),
    {
      ios: {
        buildConfigurations: ['Debug', 'Release'],
        buildSettings: { DEVELOPMENT_TEAM: 'TEAM123' },
      },
    }
  );
  const project = loadProject();
  const { map } = generateXcconfigs(cfg, 'MyApp');
  applyIosBuildConfigs(project, cfg, map, {});

  const uat = buildConfigsByName(project, 'Debug-uat');
  assert.ok(uat.length >= 1);
  assert.ok(uat.every((e) => e.buildSettings.DEVELOPMENT_TEAM === 'TEAM123'), 'global build setting applied');
  assert.ok(uat.every((e) => e.buildSettings.OTHER_SWIFT_FLAGS === '-DUAT'), 'flavor build setting applied');
  // bundle id still wins over any custom settings.
  assert.ok(uat.every((e) => e.buildSettings.PRODUCT_BUNDLE_IDENTIFIER === 'com.a.uat'));

  const prod = buildConfigsByName(project, 'Debug-production');
  assert.ok(prod.every((e) => e.buildSettings.DEVELOPMENT_TEAM === 'TEAM123'), 'global applies to all flavors');
});

test('Profile build config is cloned from Release in the pbxproj', () => {
  const cfg = build(baseFlavors(), {
    ios: { buildConfigurations: ['Debug', 'Profile', 'Release'] },
  });
  const project = loadProject();
  const { map } = generateXcconfigs(cfg, 'MyApp');
  const { added } = applyIosBuildConfigs(project, cfg, map, {});
  assert.ok(added.includes('Profile-uat'));
  const prof = buildConfigsByName(project, 'Profile-uat');
  assert.ok(prof.length >= 1);
  assert.ok(prof.every((e) => e.buildSettings.PRODUCT_BUNDLE_IDENTIFIER === 'com.a.uat'));
});

/* ------------------------------ Icons ------------------------------ */

const ICON_PATHS = { androidSrc: '/proj/android/app/src', iosAssetsDir: '/proj/ios/MyApp/Images.xcassets', root: '/proj' };

test('explicit adaptiveIcon layers (color background + monochrome)', () => {
  const cfg = build(
    baseFlavors({
      android: {
        applicationId: 'com.a.uat',
        adaptiveIcon: { foreground: 'a/fg.png', background: '#0A84FF', monochrome: 'a/mono.png' },
      },
    })
  );
  const plan = planIcons(cfg, ICON_PATHS, '/proj', ['android']);
  const j = plan.jobs.filter((x) => x.flavorId === 'uat');
  // 5 foreground (cover) + 5 monochrome (cover) = 10 cover; 5 background solid.
  assert.strictEqual(j.filter((x) => x.op === 'cover' && /ic_launcher_foreground/.test(x.dest)).length, 5);
  assert.strictEqual(j.filter((x) => x.op === 'cover' && /ic_launcher_monochrome/.test(x.dest)).length, 5);
  assert.strictEqual(j.filter((x) => x.op === 'solid').length, 5);
  assert.ok(j.filter((x) => x.op === 'solid').every((x) => x.color === '#0A84FF'));
  // XML carries the monochrome layer.
  assert.ok(plan.writes.some((w) => /ic_launcher\.xml$/.test(w.path) && /monochrome/.test(w.contents)));
});

test('adaptiveIcon with an image background uses cover (not solid)', () => {
  const cfg = build(
    baseFlavors({
      android: {
        applicationId: 'com.a.uat',
        adaptiveIcon: { foreground: 'a/fg.png', background: 'a/bg.png' },
      },
    })
  );
  const plan = planIcons(cfg, ICON_PATHS, '/proj', ['android']);
  const j = plan.jobs.filter((x) => x.flavorId === 'uat');
  assert.strictEqual(j.filter((x) => x.op === 'solid').length, 0, 'image bg → no solid fill');
  assert.strictEqual(j.filter((x) => x.op === 'cover' && /ic_launcher_background/.test(x.dest)).length, 5);
});

test('vscode launch.json uses node-terminal running the npm flavor scripts', () => {
  const cfg = build(baseFlavors());
  const out = mergeLaunchJson(null, cfg, 'MyApp');
  const a = out.configurations.find((c) => c.name === 'RN: uat (Android)');
  assert.strictEqual(a.type, 'node-terminal');
  assert.strictEqual(a.command, 'npm run android:uat');
  assert.strictEqual(a.request, 'launch');
  const i = out.configurations.find((c) => c.name === 'RN: uat (iOS)');
  assert.strictEqual(i.command, 'npm run ios:uat');
  // No fragile reactnative-type configs are emitted.
  assert.ok(out.configurations.every((c) => c.type !== 'reactnative'));
  // Re-run replaces owned configs (no duplication) and preserves user entries.
  const withUser = { configurations: [{ name: 'My own', type: 'node' }] };
  const merged = mergeLaunchJson(withUser, cfg, 'MyApp');
  assert.ok(merged.configurations.some((c) => c.name === 'My own'));
  assert.strictEqual(
    merged.configurations.filter((c) => c.name === 'RN: uat (Android)').length,
    1
  );
});

test('flavors.ts surfaces typed buildConfigFields + ios variables as runtime variables', () => {
  const cfg = build(
    baseFlavors({
      android: {
        applicationId: 'com.a.uat',
        buildConfigFields: { MAX: { type: 'int', value: 7 } },
      },
      ios: { bundleId: 'com.a.uat', variables: { REGION: 'eu', SECRET: { value: 's', target: 'debug' } } },
    })
  );
  const ts = generateFlavorsTs(cfg);
  assert.match(ts, /"MAX":"7"/);
  assert.match(ts, /"REGION":"eu"/);
  assert.match(ts, /"SECRET":"s"/);
});
