'use strict';

/**
 * Naming helpers that map a flavor id to native artifact names.
 * Kept pure and centralized so CLI, plugin and generators agree (spec §3).
 */

/** Capitalize first letter (for Gradle variant names: uat -> Uat). */
function cap(s) {
  return s ? s.charAt(0).toUpperCase() + s.slice(1) : s;
}

/** Android build variant, e.g. ('uat','debug') -> 'uatDebug'. */
function variantName(flavorId, buildType) {
  return `${flavorId}${cap(buildType)}`;
}

/** Gradle task suffix, e.g. ('uat','release') -> 'UatRelease' for assemble*. */
function gradleTaskSuffix(flavorId, buildType) {
  return `${cap(flavorId)}${cap(buildType)}`;
}

/** iOS scheme name, e.g. ('MyApp','uat') -> 'MyApp-uat'. */
function schemeName(projectName, flavorId) {
  return `${projectName}-${flavorId}`;
}

/** iOS build configuration name, e.g. ('Debug','uat') -> 'Debug-uat'. */
function buildConfigName(baseConfig, flavorId) {
  return `${baseConfig}-${flavorId}`;
}

/** iOS asset-catalog app-icon set name, e.g. 'uat' -> 'AppIcon-uat'. */
function appiconName(flavorId) {
  return `AppIcon-${flavorId}`;
}

/**
 * Resolve the configured iOS base configurations into descriptors that say how
 * to materialize each one. RN/Expo projects ship only `Debug`/`Release` build
 * configurations, so a `Profile` config (flutter_flavorizr always emits one)
 * has no base to clone — we clone it from `Release` instead. This lets a
 * project opt into the 3-mode Flutter layout by listing
 * `buildConfigurations: [Debug, Profile, Release]` without a pre-existing
 * `Profile` config in the pbxproj.
 *
 *   { name, cloneFrom, podMode }
 *     name      configuration name as it appears in Xcode (`Profile`)
 *     cloneFrom existing base config to clone settings from (`Release`)
 *     podMode   CocoaPods build type ('debug' | 'release')
 */
function resolveIosConfigs(names) {
  return (names || []).map((name) => {
    const lower = String(name).toLowerCase();
    if (lower === 'debug') return { name, cloneFrom: 'Debug', podMode: 'debug' };
    if (lower === 'release') return { name, cloneFrom: 'Release', podMode: 'release' };
    if (lower === 'profile') return { name, cloneFrom: 'Release', podMode: 'release' };
    // Unknown custom mode: assume a same-named base exists; pick pod type by
    // whether the name looks debug-ish.
    const isDebug = lower.includes('debug');
    return { name, cloneFrom: name, podMode: isDebug ? 'debug' : 'release' };
  });
}

module.exports = {
  cap,
  variantName,
  gradleTaskSuffix,
  schemeName,
  buildConfigName,
  appiconName,
  resolveIosConfigs,
};
