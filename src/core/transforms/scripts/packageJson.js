'use strict';

const {
  variantName,
  schemeName,
  gradleTaskSuffix,
  buildConfigName,
} = require('../../utils/naming');

/**
 * Inject convenience run scripts into package.json (spec §9.2). Idempotent:
 * only adds keys it owns (android:<id> / ios:<id> / flavor) and overwrites
 * those, leaving the user's other scripts untouched.
 *
 * @returns {object} a new package.json object (does not mutate input)
 */
function injectScripts(pkg, config, projectName, opts = {}) {
  const scripts = { ...(pkg.scripts || {}) };
  const baseApplicationId = opts.baseApplicationId || null;

  for (const id of config.flavorIds) {
    const flavor = config.flavors[id];
    // `expo run:android` launches the package id from app.json (the BASE id) by
    // default — for a flavor with its own id it would try to open the wrong
    // (uninstalled) app. `--app-id` points the launch at the flavor's real id:
    //   • explicit applicationId  → use it directly
    //   • applicationIdSuffix      → base applicationId + suffix (needs the base)
    let appId = flavor.android.applicationId;
    if (!appId && flavor.android.applicationIdSuffix && baseApplicationId) {
      appId = baseApplicationId + flavor.android.applicationIdSuffix;
    }
    let androidCmd = `expo run:android --variant ${variantName(id, 'debug')}`;
    if (appId) androidCmd += ` --app-id ${appId}`;
    scripts[`android:${id}`] = androidCmd;
    // The flavor's build configuration (Debug-<id>) must be passed explicitly —
    // `--configuration Debug` would override the scheme and build the base app.
    scripts[`ios:${id}`] = `expo run:ios --scheme ${schemeName(projectName, id)} --configuration ${buildConfigName('Debug', id)}`;
  }
  scripts.flavor = 'react-native-flavor';

  return { ...pkg, scripts };
}

/** Human-readable summary of release build commands (printed by the CLI). */
function releaseHints(config, projectName) {
  return config.flavorIds.map((id) => ({
    flavor: id,
    androidApk: `cd android && ./gradlew assemble${gradleTaskSuffix(id, 'release')}`,
    androidAab: `cd android && ./gradlew bundle${gradleTaskSuffix(id, 'release')}`,
    iosArchive: `xcodebuild -scheme ${schemeName(projectName, id)} -configuration Release archive`,
  }));
}

module.exports = { injectScripts, releaseHints };
