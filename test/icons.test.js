'use strict';

const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { normalizeConfig } = require('../src/core/config/defaults');
const { validateConfig } = require('../src/core/config/validate');
const { planIcons } = require('../src/core/transforms/icons/plan');
const { generateXcconfigs } = require('../src/core/transforms/ios/xcconfig');
const { colorToInt, loadJimp } = require('../src/cli/icons');

function cfg(withIcons) {
  const uat = {
    app: { name: 'MyApp (uat)' },
    android: { applicationId: 'com.a.uat' },
    ios: { bundleId: 'com.a.uat' },
  };
  const prod = {
    app: { name: 'MyApp' },
    android: { applicationId: 'com.a' },
    ios: { bundleId: 'com.a' },
  };
  if (withIcons) {
    uat.icon = 'assets/uat.png'; // shared shorthand → both platforms
    uat.android = { ...uat.android, iconBackground: '#0A84FF' };
  }
  return validateConfig(
    normalizeConfig({
      app: { android: { flavorDimensions: 'env' } },
      flavors: { production: prod, uat },
    })
  );
}

const PATHS = {
  androidSrc: '/proj/android/app/src',
  iosAssetsDir: '/proj/ios/MyApp/Images.xcassets',
  root: '/proj',
};

test('shared `icon` shorthand populates both android and ios', () => {
  const c = cfg(true);
  assert.strictEqual(c.flavors.uat.android.icon, 'assets/uat.png');
  assert.strictEqual(c.flavors.uat.ios.icon, 'assets/uat.png');
  assert.strictEqual(c.flavors.uat.android.iconBackground, '#0A84FF');
  // default background for flavors that don't override it
  assert.strictEqual(c.flavors.production.android.iconBackground, '#FFFFFF');
});

test('planIcons is empty when no flavor declares an icon', () => {
  const plan = planIcons(cfg(false), PATHS, '/proj');
  assert.strictEqual(plan.jobs.length, 0);
  assert.strictEqual(plan.writes.length, 0);
});

test('planIcons emits legacy + adaptive android icons and an iOS appiconset', () => {
  const plan = planIcons(cfg(true), PATHS, '/proj');

  // Android: 5 densities × (ic_launcher + round) legacy = 10 cover jobs,
  // plus 5 foreground (contain) + 5 background (solid) = 20 android jobs.
  const android = plan.jobs.filter((j) => j.dest.includes(`${path.sep}android${path.sep}`));
  assert.strictEqual(android.filter((j) => j.op === 'cover').length, 10);
  assert.strictEqual(android.filter((j) => j.op === 'contain').length, 5);
  assert.strictEqual(android.filter((j) => j.op === 'solid').length, 5);
  // background color threaded through
  assert.ok(android.filter((j) => j.op === 'solid').every((j) => j.color === '#0A84FF'));

  // adaptive xml writes
  assert.ok(
    plan.writes.some((w) => w.path.endsWith(path.join('mipmap-anydpi-v26', 'ic_launcher.xml')))
  );

  // iOS: one 1024 cover into AppIcon-uat.appiconset + Contents.json write
  const ios = plan.jobs.find((j) => j.dest.includes('AppIcon-uat.appiconset'));
  assert.ok(ios);
  assert.strictEqual(ios.size, 1024);
  assert.ok(
    plan.writes.some((w) => w.path.endsWith(path.join('AppIcon-uat.appiconset', 'Contents.json')))
  );

  // only the uat flavor has an icon → production produces none
  assert.ok(!plan.jobs.some((j) => j.flavorId === 'production'));
});

test('planIcons honors the platforms filter', () => {
  const a = planIcons(cfg(true), PATHS, '/proj', ['android']);
  assert.ok(a.jobs.every((j) => !j.dest.includes('appiconset')));
  const i = planIcons(cfg(true), PATHS, '/proj', ['ios']);
  assert.ok(i.jobs.every((j) => j.dest.includes('appiconset')));
});

test('xcconfig sets ASSETCATALOG_COMPILER_APPICON_NAME only when icon present', () => {
  const { files } = generateXcconfigs(cfg(true), 'MyApp');
  assert.match(files['uat.xcconfig'], /ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon-uat/);
  assert.ok(!/ASSETCATALOG_COMPILER_APPICON_NAME/.test(files['production.xcconfig']));
});

test('colorToInt parses hex colors to opaque UNSIGNED RGBA ints', () => {
  // Must be unsigned (no >>> 0 applied here) — a negative value crashes jimp
  // for colors whose red channel has the high bit set (#F5A623, #9B59B6).
  assert.strictEqual(colorToInt('#FFFFFF'), 0xffffffff);
  assert.strictEqual(colorToInt('#000000'), 0x000000ff);
  assert.strictEqual(colorToInt('#0A84FF'), 0x0a84ffff);
  assert.strictEqual(colorToInt('#F5A623'), 0xf5a623ff);
  assert.strictEqual(colorToInt('#9B59B6'), 0x9b59b6ff);
  assert.strictEqual(colorToInt('#FFF'), 0xffffffff); // shorthand
  assert.ok(colorToInt('#F5A623') > 0, 'unsigned (positive)');
});

test('solid op renders for high-red backgrounds (no signed-int crash)', async (t) => {
  const Jimp = loadJimp(process.cwd());
  if (!Jimp) return t.skip('jimp-compact not installed');
  const { applyIcons } = require('../src/cli/icons');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rnf-bg-'));
  const written = [];
  const io = { writeText: () => {}, writeBinary: (p, buf) => written.push({ p, buf }) };
  await applyIcons(
    {
      warnings: [],
      writes: [],
      jobs: [
        { op: 'solid', flavorId: 'uat', dest: path.join(dir, 'bg.png'), size: 64, color: '#F5A623' },
      ],
    },
    io,
    { warn: () => {} },
    process.cwd()
  );
  assert.strictEqual(written.length, 1, 'high-red background was generated');
});

// Integration: actually resize through jimp-compact and verify output sizes.
test('executor renders correctly-sized PNGs', async (t) => {
  const Jimp = loadJimp(process.cwd());
  if (!Jimp) return t.skip('jimp-compact not installed');

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rnf-icon-'));
  const src = path.join(dir, 'src.png');
  await new Promise((res, rej) =>
    new Jimp(256, 256, 0xff0000ff, (e, img) =>
      e ? rej(e) : img.write(src, (e2) => (e2 ? rej(e2) : res()))
    )
  );

  const { applyIcons } = require('../src/cli/icons');
  const written = [];
  const io = {
    writeText: () => {},
    writeBinary: (p, buf) => written.push({ p, buf }),
  };
  const plan = {
    warnings: [],
    writes: [],
    jobs: [
      { op: 'cover', flavorId: 'uat', source: src, dest: path.join(dir, 'leg.png'), size: 48 },
      { op: 'contain', flavorId: 'uat', source: src, dest: path.join(dir, 'fg.png'), canvas: 108, inner: 71 },
      { op: 'solid', flavorId: 'uat', dest: path.join(dir, 'bg.png'), size: 108, color: '#0A84FF' },
    ],
  };
  await applyIcons(plan, io, { warn: () => {} }, process.cwd());

  assert.strictEqual(written.length, 3);
  const leg = await Jimp.read(written.find((w) => w.p.endsWith('leg.png')).buf);
  assert.strictEqual(leg.getWidth(), 48);
  assert.strictEqual(leg.getHeight(), 48);
  const bg = await Jimp.read(written.find((w) => w.p.endsWith('bg.png')).buf);
  assert.strictEqual(bg.getWidth(), 108);
});
