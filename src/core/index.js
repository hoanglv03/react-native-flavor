'use strict';

/**
 * react-native-flavor core — pure transforms + config, shared by the CLI (bare mode)
 * and the Expo config plugin (CNG mode). No file I/O happens here except the
 * config loader; everything else is string/object in → string/object out
 * (spec §10.3).
 */

const { loadFlavorConfig, discoverConfigPath } = require('./config/load');
const { normalizeConfig } = require('./config/defaults');
const { validateConfig, ConfigError } = require('./config/validate');
const { resolveProjectPaths } = require('./utils/paths');
const naming = require('./utils/naming');
const marker = require('./utils/marker');

// Android
const gradle = require('./transforms/android/gradle');
const manifest = require('./transforms/android/manifest');
const androidSourceSets = require('./transforms/android/sourceSets');

// iOS
const xcconfig = require('./transforms/ios/xcconfig');
const pbxproj = require('./transforms/ios/pbxproj');
const schemes = require('./transforms/ios/schemes');
const plist = require('./transforms/ios/plist');
const podfile = require('./transforms/ios/podfile');
const iosFirebase = require('./transforms/ios/firebase');

// Icons (cross-platform)
const icons = require('./transforms/icons/plan');

// JS / IDE / scripts / native
const flavorsTs = require('./transforms/js/flavors');
const bridge = require('./transforms/native/bridge');
const packageScripts = require('./transforms/scripts/packageJson');
const vscode = require('./transforms/ide/vscode');

module.exports = {
  // config
  loadFlavorConfig,
  discoverConfigPath,
  normalizeConfig,
  validateConfig,
  ConfigError,
  resolveProjectPaths,
  naming,
  marker,

  // android transforms
  injectProductFlavors: gradle.injectProductFlavors,
  readDefaultApplicationId: gradle.readDefaultApplicationId,
  ensureAppLabel: manifest.ensureAppLabel,
  planAndroidSourceSets: androidSourceSets.planSourceSets,

  // ios transforms
  generateXcconfigs: xcconfig.generateXcconfigs,
  applyIosBuildConfigs: pbxproj.applyIosBuildConfigs,
  generateSchemes: schemes.generateSchemes,
  generateScheme: schemes.generateScheme,
  setPlistKeys: plist.setPlistKeys,
  patchPlistXml: plist.patchPlistXml,
  injectPodfileConfigs: podfile.injectPodfileConfigs,
  planFirebasePlists: iosFirebase.planFirebasePlists,
  renderFirebaseRunScript: iosFirebase.renderRunScript,

  // icons
  planIcons: icons.planIcons,

  // js / native / scripts / ide
  generateFlavorsTs: flavorsTs.generateFlavorsTs,
  planBridge: bridge.planBridge,
  patchMainApplication: bridge.patchMainApplication,
  injectScripts: packageScripts.injectScripts,
  releaseHints: packageScripts.releaseHints,
  mergeLaunchJson: vscode.mergeLaunchJson,

  // grouped namespaces (advanced)
  transforms: {
    gradle,
    manifest,
    androidSourceSets,
    xcconfig,
    pbxproj,
    schemes,
    plist,
    podfile,
    iosFirebase,
    icons,
    flavorsTs,
    bridge,
    packageScripts,
    vscode,
  },
};
