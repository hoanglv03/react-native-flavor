'use strict';

const fs = require('../core/utils/fs');
const {
  applyIosBuildConfigs,
  ensureBridgeSources,
} = require('../core/transforms/ios/pbxproj');
const { renderFirebaseRunScript } = require('../core/index');

/**
 * All `project.pbxproj` mutations in one open→mutate→save cycle (build configs,
 * bridge source files, Firebase copy phase). Uses the `xcode` npm package.
 * Returns a summary; never throws past the runner (degrades with warnings).
 */
function applyXcodeProject({ paths, config, xcconfigMap, force, dryRun, logger }) {
  if (!paths.pbxproj || !fs.exists(paths.pbxproj)) {
    logger.warn('No ios/*.xcodeproj found — skipping iOS project mutations. ' +
      'Run `expo prebuild -p ios` first (or use the config plugin).');
    return { applied: false };
  }

  let xcode;
  try {
    xcode = require('xcode');
  } catch {
    logger.warn('The `xcode` package is not installed — skipping iOS project mutations.');
    return { applied: false };
  }

  const project = xcode.project(paths.pbxproj);
  project.parseSync();

  // 1. Build configurations (Debug-<flavor> / Release-<flavor>).
  const { added, skipped } = applyIosBuildConfigs(project, config, xcconfigMap, {
    force,
  });
  logger.detail(
    `iOS build configs — added: ${added.length}, kept: ${skipped.length}`
  );

  // 2. Bridge source files (RNFlavor.m/.h) → target Sources.
  addBridgeSources(project, paths, logger);

  // 3. Firebase copy Run Script phase (if any flavor declares an iOS plist).
  addFirebasePhase(project, config, logger);

  // Write only when the serialized project actually differs (idempotent on
  // disk — `xcode` reformats, but re-serializing our own output is stable).
  const out = project.writeSync();
  const prev = fs.readIfExists(paths.pbxproj);
  const changed = prev !== out;
  if (changed && !dryRun) fs.write(paths.pbxproj, out);
  return { applied: true, changed, added, skipped };
}

function addBridgeSources(project, paths, logger) {
  if (!paths.iosProjectName) return;
  try {
    ensureBridgeSources(project, paths.iosProjectName);
  } catch (e) {
    logger.warn(`Could not auto-add RNFlavor sources to the iOS target: ${e.message}`);
  }
}

function shellPhaseExists(project, name) {
  const phases = project.hash.project.objects.PBXShellScriptBuildPhase || {};
  return Object.keys(phases)
    .filter((k) => !k.endsWith('_comment'))
    .some((uuid) => String(phases[uuid].name || '').replace(/"/g, '') === name);
}

function addFirebasePhase(project, config, logger) {
  const script = renderFirebaseRunScript(config);
  if (!script) return;
  const name = 'react-native-flavor: Copy Firebase config';
  if (shellPhaseExists(project, name)) return;
  try {
    const targetUuid = project.getFirstTarget().uuid;
    project.addBuildPhase([], 'PBXShellScriptBuildPhase', name, targetUuid, {
      shellPath: '/bin/sh',
      shellScript: script,
    });
  } catch (e) {
    logger.warn(`Could not add Firebase Run Script phase: ${e.message}`);
  }
}

module.exports = { applyXcodeProject };
