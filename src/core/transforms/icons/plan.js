'use strict';

const path = require('path');
const { appiconName } = require('../../utils/naming');

/**
 * Per-flavor app icons (spec §8). This module is pure: it produces a list of
 * image "jobs" and text "writes" describing WHAT icons to materialize, but
 * performs no file I/O or image processing itself. The CLI / plugin executor
 * (src/cli/icons.js) runs the jobs with an image library.
 *
 * Approach (learned from the way native build systems consume per-flavor icons):
 *   • Android — drop resized launcher icons into the flavor's resource source
 *     set (`android/app/src/<flavor>/res/...`). Gradle merges these over
 *     `src/main/res`, so each variant ships its own icon with no gradle edits.
 *     We emit BOTH the legacy bitmaps (`mipmap-<density>/ic_launcher.png` for
 *     API < 26) AND an adaptive icon (`mipmap-anydpi-v26/ic_launcher.xml` +
 *     foreground/background layers) so the override also wins on API 26+ — the
 *     default RN/Expo template ships an adaptive icon that would otherwise mask
 *     out a bitmap-only override.
 *   • iOS — write an `AppIcon-<flavor>.appiconset` (single 1024² universal
 *     image, the modern Xcode format) into the existing asset catalog. The
 *     flavor's xcconfig selects it via ASSETCATALOG_COMPILER_APPICON_NAME.
 */

// Legacy square launcher icon sizes (px) per density bucket.
const LEGACY_SIZES = Object.freeze({
  'mipmap-mdpi': 48,
  'mipmap-hdpi': 72,
  'mipmap-xhdpi': 96,
  'mipmap-xxhdpi': 144,
  'mipmap-xxxhdpi': 192,
});

// Adaptive icon layer canvas sizes (px) — 108dp per density bucket.
const ADAPTIVE_SIZES = Object.freeze({
  'mipmap-mdpi': 108,
  'mipmap-hdpi': 162,
  'mipmap-xhdpi': 216,
  'mipmap-xxhdpi': 324,
  'mipmap-xxxhdpi': 432,
});

// Fraction of the adaptive canvas the foreground art occupies. The outer ~33%
// is reserved for the system mask / parallax, so the art sits in the safe zone.
const ADAPTIVE_FOREGROUND_RATIO = 0.66;

const IOS_ICON_PX = 1024;

/** Adaptive `ic_launcher.xml` referencing generated foreground/background. */
function adaptiveXml(hasMonochrome) {
  return (
    '<?xml version="1.0" encoding="utf-8"?>\n' +
    '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n' +
    '    <background android:drawable="@mipmap/ic_launcher_background"/>\n' +
    '    <foreground android:drawable="@mipmap/ic_launcher_foreground"/>\n' +
    (hasMonochrome
      ? '    <monochrome android:drawable="@mipmap/ic_launcher_monochrome"/>\n'
      : '') +
    '</adaptive-icon>\n'
  );
}

/** Default adaptive XML (no monochrome layer). */
const ADAPTIVE_XML = adaptiveXml(false);

/** Is a string an inline hex color (vs an image path)? */
function isHexColor(s) {
  return typeof s === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(s.trim());
}

/** Contents.json for a single-size (1024²) universal iOS app-icon set. */
function iosContentsJson() {
  return (
    JSON.stringify(
      {
        images: [
          {
            filename: 'icon-1024.png',
            idiom: 'universal',
            platform: 'ios',
            size: '1024x1024',
          },
        ],
        info: { author: 'react-native-flavor', version: 1 },
      },
      null,
      2
    ) + '\n'
  );
}

/**
 * Plan icon generation for every flavor that declares one.
 *
 * Job ops (consumed by the executor):
 *   - { op:'cover',   source, dest, size }            full-bleed square resize
 *   - { op:'contain', source, dest, canvas, inner }   art centered on a
 *                                                      transparent canvas
 *   - { op:'solid',   dest, size, color }             solid color square
 *
 * @param {object} config      normalized config
 * @param {object} paths       resolved paths (needs androidSrc, iosAssetsDir)
 * @param {string} configRoot  dir flavor-relative icon paths resolve against
 * @param {Set<string>|string[]} [platforms]  subset of ['android','ios']
 * @returns {{ jobs:Array, writes:Array<{path,contents}>, warnings:string[] }}
 */
function planIcons(config, paths, configRoot, platforms) {
  const want = new Set(
    platforms && platforms.length ? Array.from(platforms) : ['android', 'ios']
  );
  const jobs = [];
  const writes = [];
  const warnings = [];

  for (const id of config.flavorIds) {
    const flavor = config.flavors[id];

    // ---- Android ----
    const ai = flavor.android.adaptiveIcon;
    if (want.has('android') && (flavor.android.icon || ai)) {
      const resDir = path.join(paths.androidSrc, id, 'res');

      // Legacy bitmaps (API < 26) come from the single `icon`. With an explicit
      // adaptiveIcon but no `icon`, legacy buckets are left to the base app's
      // launcher (mirrors flutter_flavorizr — adaptive layers are independent).
      if (flavor.android.icon) {
        const source = path.resolve(configRoot, flavor.android.icon);
        for (const [bucket, size] of Object.entries(LEGACY_SIZES)) {
          const dir = path.join(resDir, bucket);
          jobs.push({ op: 'cover', flavorId: id, source, dest: path.join(dir, 'ic_launcher.png'), size });
          jobs.push({ op: 'cover', flavorId: id, source, dest: path.join(dir, 'ic_launcher_round.png'), size });
        }
      }

      if (ai) {
        // Explicit adaptive layers. The foreground is authored at full canvas
        // (already padded for the safe zone) so it is resized full-bleed.
        const fg = path.resolve(configRoot, ai.foreground);
        const bgColor = isHexColor(ai.background) ? ai.background : null;
        const bgImage =
          ai.background && !bgColor ? path.resolve(configRoot, ai.background) : null;
        const mono = ai.monochrome ? path.resolve(configRoot, ai.monochrome) : null;

        for (const [bucket, canvas] of Object.entries(ADAPTIVE_SIZES)) {
          const dir = path.join(resDir, bucket);
          jobs.push({ op: 'cover', flavorId: id, source: fg, dest: path.join(dir, 'ic_launcher_foreground.png'), size: canvas });
          if (bgImage) {
            jobs.push({ op: 'cover', flavorId: id, source: bgImage, dest: path.join(dir, 'ic_launcher_background.png'), size: canvas });
          } else {
            jobs.push({ op: 'solid', flavorId: id, dest: path.join(dir, 'ic_launcher_background.png'), size: canvas, color: bgColor || flavor.android.iconBackground });
          }
          if (mono) {
            jobs.push({ op: 'cover', flavorId: id, source: mono, dest: path.join(dir, 'ic_launcher_monochrome.png'), size: canvas });
          }
        }

        const anydpi = path.join(resDir, 'mipmap-anydpi-v26');
        const xml = adaptiveXml(!!mono);
        writes.push({ path: path.join(anydpi, 'ic_launcher.xml'), contents: xml });
        writes.push({ path: path.join(anydpi, 'ic_launcher_round.xml'), contents: xml });
      } else if (flavor.android.icon) {
        // Derive adaptive layers from the single icon: contain it in the safe
        // zone over a solid `iconBackground` fill.
        const source = path.resolve(configRoot, flavor.android.icon);
        for (const [bucket, canvas] of Object.entries(ADAPTIVE_SIZES)) {
          const dir = path.join(resDir, bucket);
          jobs.push({
            op: 'contain',
            flavorId: id,
            source,
            dest: path.join(dir, 'ic_launcher_foreground.png'),
            canvas,
            inner: Math.round(canvas * ADAPTIVE_FOREGROUND_RATIO),
          });
          jobs.push({
            op: 'solid',
            flavorId: id,
            dest: path.join(dir, 'ic_launcher_background.png'),
            size: canvas,
            color: flavor.android.iconBackground,
          });
        }

        const anydpi = path.join(resDir, 'mipmap-anydpi-v26');
        writes.push({ path: path.join(anydpi, 'ic_launcher.xml'), contents: ADAPTIVE_XML });
        writes.push({ path: path.join(anydpi, 'ic_launcher_round.xml'), contents: ADAPTIVE_XML });
      }
    }

    // ---- iOS ----
    if (want.has('ios') && flavor.ios.icon) {
      if (!paths.iosAssetsDir) {
        warnings.push(
          `iOS asset catalog not found — skipping icon for flavor "${id}". ` +
            'Run `expo prebuild` first.'
        );
      } else {
        const source = path.resolve(configRoot, flavor.ios.icon);
        const setDir = path.join(
          paths.iosAssetsDir,
          `${appiconName(id)}.appiconset`
        );
        jobs.push({
          op: 'cover',
          flavorId: id,
          source,
          dest: path.join(setDir, 'icon-1024.png'),
          size: IOS_ICON_PX,
        });
        writes.push({
          path: path.join(setDir, 'Contents.json'),
          contents: iosContentsJson(),
        });
      }
    }
  }

  return { jobs, writes, warnings };
}

module.exports = {
  planIcons,
  iosContentsJson,
  adaptiveXml,
  isHexColor,
  LEGACY_SIZES,
  ADAPTIVE_SIZES,
  ADAPTIVE_FOREGROUND_RATIO,
  ADAPTIVE_XML,
  IOS_ICON_PX,
};
