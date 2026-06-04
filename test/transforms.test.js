'use strict';

const test = require('node:test');
const assert = require('node:assert');

const { normalizeConfig } = require('../src/core/config/defaults');
const { validateConfig, ConfigError } = require('../src/core/config/validate');
const { injectProductFlavors } = require('../src/core/transforms/android/gradle');
const { ensureAppLabel } = require('../src/core/transforms/android/manifest');
const { generateXcconfigs, escapeXcconfigValue } = require('../src/core/transforms/ios/xcconfig');
const { injectPodfileConfigs } = require('../src/core/transforms/ios/podfile');
const { patchPlistXml } = require('../src/core/transforms/ios/plist');
const { generateFlavorsTs } = require('../src/core/transforms/js/flavors');
const { injectScripts } = require('../src/core/transforms/scripts/packageJson');
const { patchMainApplication } = require('../src/core/transforms/native/bridge');
const { selectXcodeproject } = require('../src/core/utils/paths');
const fsNode = require('node:fs');
const os = require('node:os');
const pathNode = require('node:path');

function cfg(extra) {
  return validateConfig(
    normalizeConfig({
      app: { android: { flavorDimensions: 'env' } },
      flavors: {
        production: {
          app: { name: 'MyApp' },
          android: { applicationId: 'com.example.myapp' },
          ios: { bundleId: 'com.example.myapp' },
        },
        uat: {
          app: { name: 'MyApp (uat)' },
          android: { applicationId: 'com.example.myapp.uat' },
          ios: { bundleId: 'com.example.myapp.uat', variables: { API: 'a//b' } },
        },
        ...extra,
      },
    })
  );
}

test('validate rejects duplicate bundleId', () => {
  assert.throws(
    () =>
      validateConfig(
        normalizeConfig({
          flavors: {
            a: { app: { name: 'A' }, android: { applicationId: 'com.a' }, ios: { bundleId: 'dup' } },
            b: { app: { name: 'B' }, android: { applicationId: 'com.b' }, ios: { bundleId: 'dup' } },
          },
        })
      ),
    ConfigError
  );
});

test('validate rejects reserved flavor id', () => {
  assert.throws(
    () =>
      validateConfig(
        normalizeConfig({
          flavors: {
            release: { app: { name: 'R' }, android: { applicationId: 'com.r' }, ios: { bundleId: 'com.r' } },
          },
        })
      ),
    ConfigError
  );
});

test('gradle injection is idempotent and nests inside android{}', () => {
  const src = 'apply plugin: "x"\n\nandroid {\n    namespace "y"\n}\n';
  const once = injectProductFlavors(src, cfg());
  const twice = injectProductFlavors(once, cfg());
  assert.strictEqual(once, twice, 'idempotent');
  assert.match(once, /productFlavors \{/);
  assert.match(once, /buildConfigField "String", "FLAVOR", "\\"uat\\""/);
  assert.match(once, /react-native-flavor:start[\s\S]*react-native-flavor:end/);
});

test('productFlavors block is placed AFTER defaultConfig (Expo reads base applicationId first)', () => {
  const src = [
    'android {',
    "    namespace 'com.anonymous.testapp'",
    '    defaultConfig {',
    "        applicationId 'com.anonymous.testapp'",
    '        minSdkVersion 24',
    '        vectorDrawables {',
    '            useSupportLibrary true',
    '        }',
    '    }',
    '    buildTypes {',
    '        debug {}',
    '    }',
    '}',
    '',
  ].join('\n');

  const once = injectProductFlavors(src, cfg());
  // The base applicationId must come before any flavor applicationId so Expo's
  // first-match regex resolves the real package, not a flavor's.
  const baseIdx = once.indexOf("applicationId 'com.anonymous.testapp'");
  const flavorIdx = once.indexOf('applicationId "com.example.myapp.uat"');
  const blockIdx = once.indexOf('react-native-flavor:start');
  assert.ok(baseIdx !== -1 && flavorIdx !== -1);
  assert.ok(baseIdx < blockIdx, 'marker block sits after defaultConfig');
  assert.ok(baseIdx < flavorIdx, 'base applicationId precedes flavor applicationId');
  // Still nested inside android { } and idempotent.
  assert.match(once, /productFlavors \{/);
  assert.strictEqual(injectProductFlavors(once, cfg()), once, 'idempotent');
});

test('reposition: a block injected at the TOP is moved below defaultConfig on re-run', () => {
  // Simulate an older version that inserted right after `android {`.
  const legacy = [
    'android {',
    '    // react-native-flavor:start (AUTO-GENERATED — do not edit by hand)',
    '    flavorDimensions "env"',
    '    productFlavors {',
    '        uat {',
    '            applicationId "com.example.myapp.uat"',
    '        }',
    '    }',
    '    // react-native-flavor:end',
    '    defaultConfig {',
    "        applicationId 'com.anonymous.testapp'",
    '    }',
    '}',
    '',
  ].join('\n');

  const fixed = injectProductFlavors(legacy, cfg());
  const baseIdx = fixed.indexOf("applicationId 'com.anonymous.testapp'");
  const blockIdx = fixed.indexOf('react-native-flavor:start');
  assert.ok(baseIdx < blockIdx, 'block repositioned below defaultConfig');
  // Exactly one managed block (no duplication).
  assert.strictEqual(fixed.match(/react-native-flavor:start/g).length, 1);
  assert.strictEqual(injectProductFlavors(fixed, cfg()), fixed, 'idempotent after repositioning');
});

test('manifest label rewritten to @string/app_name', () => {
  const out = ensureAppLabel('<application android:label="Hardcoded">x</application>');
  assert.match(out, /android:label="@string\/app_name"/);
  assert.strictEqual(ensureAppLabel(out), out, 'idempotent');
});

test('xcconfig escapes // and emits per-mode wrappers', () => {
  assert.strictEqual(escapeXcconfigValue('a//b'), 'a/$()/b');
  const { files, map } = generateXcconfigs(cfg(), 'MyApp');
  assert.ok(files['uat.xcconfig'].includes('API = a/$()/b'));
  assert.ok(files['uat.debug.xcconfig'].includes('Pods-MyApp.debug.xcconfig'));
  assert.strictEqual(map.length, 4); // 2 flavors x 2 base configs
});

test('podfile mapping is idempotent', () => {
  const pod = "target 'MyApp' do\nend\n";
  const once = injectPodfileConfigs(pod, cfg(), 'MyApp');
  assert.strictEqual(injectPodfileConfigs(once, cfg(), 'MyApp'), once);
  assert.match(once, /'Debug-uat' => :debug/);
});

test('plist patch is idempotent', () => {
  const plist = '<dict>\n\t<key>X</key>\n\t<string>y</string>\n</dict>';
  const once = patchPlistXml(plist);
  assert.strictEqual(patchPlistXml(once), once);
  assert.match(once, /<key>Flavor<\/key>\s*<string>\$\(FLAVOR\)<\/string>/);
});

test('flavors.ts lists all flavors', () => {
  const ts = generateFlavorsTs(cfg());
  assert.match(ts, /export const FLAVORS = \['production', 'uat'\]/);
  assert.match(ts, /import \{ NativeModules \}/);
});

test('MainApplication patch handles modern .apply { } template', () => {
  const kt = [
    'package com.example.myapp',
    'class MainApplication {',
    '  val packageList = PackageList(this).packages.apply {',
    '    // add(MyReactNativePackage())',
    '  }',
    '}',
  ].join('\n');
  const out = patchMainApplication(kt, true);
  assert.match(out, /\.apply \{\s*\n\s*add\(RNFlavorPackage\(\)\)/);
  assert.match(out, /import com\.rnflavor\.RNFlavorPackage/);
  assert.strictEqual(patchMainApplication(out, true), out, 'idempotent');
});

test('MainApplication patch handles older val packages template', () => {
  const kt = 'package x\nval packages = PackageList(this).packages\n';
  const out = patchMainApplication(kt, true);
  assert.match(out, /packages\.add\(RNFlavorPackage\(\)\)/);
});

test('selectXcodeproject prefers projectName then Podfile target', () => {
  const dir = fsNode.mkdtempSync(pathNode.join(os.tmpdir(), 'rnf-'));
  const ios = pathNode.join(dir, 'ios');
  fsNode.mkdirSync(pathNode.join(ios, 'Stale.xcodeproj'), { recursive: true });
  fsNode.mkdirSync(pathNode.join(ios, 'MyApp.xcodeproj'), { recursive: true });
  fsNode.writeFileSync(pathNode.join(ios, 'Podfile'), "target 'MyApp' do\nend\n");

  // explicit projectName wins
  assert.strictEqual(
    pathNode.basename(selectXcodeproject(ios, 'MyApp').xcodeproj),
    'MyApp.xcodeproj'
  );
  // no preference → Podfile target wins over alphabetical "Stale"
  assert.strictEqual(
    pathNode.basename(selectXcodeproject(ios).xcodeproj),
    'MyApp.xcodeproj'
  );
});

test('package scripts injected per flavor', () => {
  const pkg = injectScripts({ scripts: { start: 'expo start' } }, cfg(), 'MyApp');
  assert.strictEqual(pkg.scripts.start, 'expo start');
  assert.strictEqual(
    pkg.scripts['android:uat'],
    'expo run:android --variant uatDebug --app-id com.example.myapp.uat'
  );
  assert.strictEqual(
    pkg.scripts['ios:uat'],
    'expo run:ios --scheme MyApp-uat --configuration Debug-uat'
  );
});

test('suffix flavor gets a computed --app-id from the base applicationId', () => {
  const c = cfg({
    stag: {
      app: { name: 'MyApp (stag)' },
      android: { applicationIdSuffix: '.stag' },
      ios: { bundleId: 'com.example.myapp.stag' },
    },
  });
  // With the base id known → base + suffix.
  const withBase = injectScripts({ scripts: {} }, c, 'MyApp', {
    baseApplicationId: 'com.example.myapp',
  });
  assert.strictEqual(
    withBase.scripts['android:stag'],
    'expo run:android --variant stagDebug --app-id com.example.myapp.stag'
  );
  // Without a base id → no --app-id (can't compute it safely).
  const noBase = injectScripts({ scripts: {} }, c, 'MyApp');
  assert.strictEqual(
    noBase.scripts['android:stag'],
    'expo run:android --variant stagDebug'
  );
});

test('readDefaultApplicationId reads defaultConfig, not a flavor id', () => {
  const { readDefaultApplicationId } = require('../src/core/transforms/android/gradle');
  const gradle = [
    'android {',
    '    defaultConfig {',
    "        applicationId 'com.example.myapp'",
    '    }',
    '    productFlavors {',
    '        uat { applicationId "com.example.myapp.uat" }',
    '    }',
    '}',
  ].join('\n');
  assert.strictEqual(readDefaultApplicationId(gradle), 'com.example.myapp');
});
