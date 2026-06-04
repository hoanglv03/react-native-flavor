'use strict';

const DEFAULTS = Object.freeze({
  flavorDimension: 'flavor-type', // spec §4 default
  buildConfigField: true, // generate BuildConfig.FLAVOR
  iosBuildConfigurations: ['Debug', 'Release'],
  runtime: 'native-module', // 'native-module' | 'react-native-config'
  iconBackground: '#FFFFFF', // adaptive-icon background when none is given
});

// Names that collide with Android buildTypes / source sets (spec §12).
const RESERVED_FLAVOR_IDS = Object.freeze([
  'debug',
  'release',
  'main',
  'androidtest',
  'test',
  'profile',
]);

/**
 * Normalize a buildConfigField map to the canonical `{ type, value }` shape.
 * Accepts the shorthand `KEY: "value"` (typed as `String`) or the explicit
 * object form `KEY: { type, value }` (spec parity with flutter_flavorizr's
 * BuildConfigField — supports `String`/`int`/`long`/`double`/`float`/`boolean`/`char`).
 */
function normBuildConfigFields(map) {
  const out = {};
  for (const [k, v] of Object.entries(map || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && 'value' in v) {
      out[k] = { type: v.type || 'String', value: String(v.value) };
    } else {
      out[k] = { type: 'String', value: String(v) };
    }
  }
  return out;
}

/**
 * Normalize an xcconfig variable map to `{ value, target }`. Accepts the
 * shorthand `KEY: "value"` (applies to every build mode) or the object form
 * `KEY: { value, target }` where `target` ∈ debug|profile|release limits the
 * variable to a single mode (flutter_flavorizr's Variable.target).
 */
function normVariables(map) {
  const out = {};
  for (const [k, v] of Object.entries(map || {})) {
    if (v && typeof v === 'object' && !Array.isArray(v) && 'value' in v) {
      out[k] = { value: String(v.value), target: v.target || null };
    } else {
      out[k] = { value: String(v), target: null };
    }
  }
  return out;
}

/**
 * Normalize an xcconfig `#include` list. Accepts a bare string path or the
 * object form `{ value, target, optional }` (flutter_flavorizr's Include).
 */
function normIncludes(arr) {
  if (!Array.isArray(arr)) return [];
  return arr.map((inc) =>
    typeof inc === 'string'
      ? { value: inc, target: null, optional: false }
      : { value: inc.value, target: inc.target || null, optional: !!inc.optional }
  );
}

/**
 * Normalize an adaptive-icon block. Returns null unless an explicit
 * `foreground` layer is given. `background` may be a hex color or an image
 * path; `monochrome` (Android 13+ themed icon) is optional.
 */
function normAdaptiveIcon(ai) {
  if (!ai || typeof ai !== 'object' || !ai.foreground) return null;
  return {
    foreground: ai.foreground,
    background: ai.background || null,
    monochrome: ai.monochrome || null,
  };
}

/**
 * Normalize a raw parsed config into a fully-defaulted shape the pipeline can
 * consume without repeated `?.` / `||` guards.
 */
function normalizeConfig(raw) {
  const app = raw.app || {};
  const appAndroid = app.android || {};
  const appIos = app.ios || {};

  const flavors = {};
  for (const [id, f] of Object.entries(raw.flavors || {})) {
    const flavor = f || {};
    // `icon` may be set once at the flavor level (applies to both platforms) or
    // overridden per-platform under android/ios.
    const sharedIcon = typeof flavor.icon === 'string' ? flavor.icon : null;
    flavors[id] = {
      id,
      app: { name: (flavor.app && flavor.app.name) || undefined },
      android: {
        applicationId: flavor.android && flavor.android.applicationId,
        applicationIdSuffix:
          flavor.android && flavor.android.applicationIdSuffix,
        versionNameSuffix:
          (flavor.android && flavor.android.versionNameSuffix) || undefined,
        manifestPlaceholders:
          (flavor.android && flavor.android.manifestPlaceholders) || {},
        buildConfigFields: normBuildConfigFields(
          flavor.android && flavor.android.buildConfigFields
        ),
        resValues: (flavor.android && flavor.android.resValues) || {},
        // Arbitrary key/value lines injected verbatim into the productFlavor
        // block (versionCode, signingConfig, dimension overrides, …) — the
        // generic escape-hatch matching flutter_flavorizr's `customConfig`.
        customConfig: (flavor.android && flavor.android.customConfig) || {},
        firebase: (flavor.android && flavor.android.firebase) || null,
        icon: (flavor.android && flavor.android.icon) || sharedIcon,
        // Explicit adaptive-icon layers (foreground/background/monochrome).
        adaptiveIcon: normAdaptiveIcon(flavor.android && flavor.android.adaptiveIcon),
        // Adaptive-icon (API 26+) background color. Defaults to white so the
        // foreground is never masked against a transparent layer.
        iconBackground:
          (flavor.android && flavor.android.iconBackground) ||
          DEFAULTS.iconBackground,
      },
      ios: {
        bundleId: flavor.ios && flavor.ios.bundleId,
        variables: normVariables(flavor.ios && flavor.ios.variables),
        // Extra Xcode build settings merged into the flavor's build configs
        // (project + target level), e.g. DEVELOPMENT_TEAM, OTHER_SWIFT_FLAGS.
        buildSettings: (flavor.ios && flavor.ios.buildSettings) || {},
        // Custom xcconfig `#include` directives (with optional target/optional).
        includes: normIncludes(flavor.ios && flavor.ios.includes),
        firebase: (flavor.ios && flavor.ios.firebase) || null,
        icon: (flavor.ios && flavor.ios.icon) || sharedIcon,
      },
    };
  }

  return {
    app: {
      android: {
        flavorDimensions:
          appAndroid.flavorDimensions || DEFAULTS.flavorDimension,
        buildConfigField:
          appAndroid.buildConfigField != null
            ? appAndroid.buildConfigField
            : DEFAULTS.buildConfigField,
        // Global resValues / buildConfigFields applied to every flavor
        // (per-flavor entries win on key collision).
        resValues: appAndroid.resValues || {},
        buildConfigFields: normBuildConfigFields(appAndroid.buildConfigFields),
      },
      ios: {
        buildConfigurations:
          appIos.buildConfigurations || DEFAULTS.iosBuildConfigurations.slice(),
        projectName: appIos.projectName || null, // optional override
        // Global Xcode build settings + xcconfig includes for every flavor.
        buildSettings: appIos.buildSettings || {},
        includes: normIncludes(appIos.includes),
      },
    },
    runtime: raw.runtime || DEFAULTS.runtime,
    flavors,
    flavorIds: Object.keys(flavors),
  };
}

module.exports = {
  DEFAULTS,
  RESERVED_FLAVOR_IDS,
  normalizeConfig,
  normBuildConfigFields,
  normVariables,
  normIncludes,
  normAdaptiveIcon,
};
