'use strict';

const path = require('path');
const fs = require('./fs');

/** List every *.xcodeproj directory inside ios/. */
function listXcodeprojects(iosRoot) {
  if (!fs.exists(iosRoot)) return [];
  return require('fs')
    .readdirSync(iosRoot)
    .filter((n) => n.endsWith('.xcodeproj'))
    .sort()
    .map((n) => path.join(iosRoot, n));
}

/** Best `target '<name>'` from a Podfile, if present (CocoaPods app target). */
function podfileTarget(iosRoot) {
  const podfile = path.join(iosRoot, 'Podfile');
  const contents = fs.readIfExists(podfile);
  if (!contents) return null;
  const m = contents.match(/^\s*target\s+['"]([^'"]+)['"]\s+do/m);
  return m ? m[1] : null;
}

/**
 * Pick the active .xcodeproj when a project has more than one (e.g. a stale
 * folder left over from a rename). Preference order:
 *   1. explicit `projectName` (config `app.ios.projectName` / Expo project name)
 *   2. the project matching the Podfile's app target
 *   3. the first one alphabetically (with everything else ignored)
 */
function selectXcodeproject(iosRoot, projectName) {
  const all = listXcodeprojects(iosRoot);
  if (!all.length) return { xcodeproj: null, candidates: all };

  if (projectName) {
    const wanted = path.join(iosRoot, `${projectName}.xcodeproj`);
    if (all.includes(wanted)) return { xcodeproj: wanted, candidates: all };
  }

  const target = podfileTarget(iosRoot);
  if (target) {
    const byTarget = path.join(iosRoot, `${target}.xcodeproj`);
    if (all.includes(byTarget)) return { xcodeproj: byTarget, candidates: all };
  }

  return { xcodeproj: all[0], candidates: all };
}

/**
 * Resolve the well-known project paths the pipeline operates on (spec §5.2).
 * Detection is best-effort and tolerant of missing native folders (a managed
 * Expo project may not have `ios/` / `android/` until `expo prebuild`).
 *
 * @param {string} root
 * @param {{ projectName?: string }} [options] preferred iOS project name
 */
function resolveProjectPaths(root, options = {}) {
  const androidRoot = path.join(root, 'android');
  const iosRoot = path.join(root, 'ios');

  const androidAppGradle =
    fs.firstExisting([
      path.join(androidRoot, 'app', 'build.gradle'),
      path.join(androidRoot, 'app', 'build.gradle.kts'),
    ]) || path.join(androidRoot, 'app', 'build.gradle');

  const androidManifest = path.join(
    androidRoot,
    'app',
    'src',
    'main',
    'AndroidManifest.xml'
  );
  const androidSrc = path.join(androidRoot, 'app', 'src');

  const { xcodeproj, candidates } = selectXcodeproject(
    iosRoot,
    options.projectName
  );
  const iosProjectName = xcodeproj
    ? path.basename(xcodeproj, '.xcodeproj')
    : null;
  const pbxproj = xcodeproj
    ? path.join(xcodeproj, 'project.pbxproj')
    : null;
  const iosTargetDir = iosProjectName
    ? path.join(iosRoot, iosProjectName)
    : null;
  const infoPlist = iosTargetDir
    ? path.join(iosTargetDir, 'Info.plist')
    : null;
  // Asset catalog: Expo prebuild uses Images.xcassets; some templates use
  // Assets.xcassets. Prefer whichever exists, else default to Images.xcassets.
  const iosAssetsDir = iosTargetDir
    ? fs.firstExisting([
        path.join(iosTargetDir, 'Images.xcassets'),
        path.join(iosTargetDir, 'Assets.xcassets'),
      ]) || path.join(iosTargetDir, 'Images.xcassets')
    : null;
  const xcschemesDir = xcodeproj
    ? path.join(xcodeproj, 'xcshareddata', 'xcschemes')
    : null;

  return {
    root,
    packageJson: path.join(root, 'package.json'),
    // Android
    androidRoot,
    androidAppGradle,
    androidManifest,
    androidSrc,
    // iOS
    iosRoot,
    xcodeproj,
    xcodeprojCandidates: candidates,
    pbxproj,
    iosProjectName,
    iosTargetDir,
    infoPlist,
    iosAssetsDir,
    podfile: path.join(iosRoot, 'Podfile'),
    xcconfigDir: path.join(iosRoot, 'flavors'),
    xcschemesDir,
    // JS runtime
    flavorsOut: path.join(root, 'src', 'flavors.ts'),
    // Native bridge module
    bridgeDir: path.join(root, 'modules', 'rn-flavor'),
    // IDE
    vscodeLaunch: path.join(root, '.vscode', 'launch.json'),
    // Bookkeeping
    lockfile: path.join(root, '.rn-flavor', 'lockfile.json'),
  };
}

module.exports = { resolveProjectPaths, selectXcodeproject, listXcodeprojects };
