'use strict';

/**
 * Expo config plugin (CNG mode, spec §10). Re-applies the native flavor
 * configuration on every `expo prebuild`, so patches survive `--clean`.
 *
 * app.config.js:
 *   plugins: [['react-native-flavor', { config: 'flavors.yaml' }]]
 *
 * Shares all logic with the CLI through ./core (spec §10.3).
 */

const path = require('path');
const core = require('../core');
const fs = require('../core/utils/fs');
const { applyIcons } = require('../cli/icons');

/** Minimal io shim so the icon executor can run inside config-plugin mods. */
function fsIo() {
  return {
    writeText: (p, contents) => fs.write(p, contents),
    writeBinary: (p, buffer) => fs.writeBuffer(p, buffer),
  };
}

/** Console-backed logger shim for the icon executor. */
const pluginLogger = {
  warn: (m) => console.warn(`[react-native-flavor] ${m}`),
};

function loadPlugins() {
  // Required lazily so the package works as a plain CLI without expo present.
  // eslint-disable-next-line import/no-extraneous-dependencies
  return require('expo/config-plugins');
}

function loadConfig(projectRoot, props) {
  return core.loadFlavorConfig({
    root: projectRoot,
    config: props && props.config,
  });
}

function withFlavors(config, props = {}) {
  const cp = loadPlugins();
  const {
    withAppBuildGradle,
    withAndroidManifest,
    withInfoPlist,
    withXcodeProject,
    withDangerousMod,
    AndroidConfig,
  } = cp;

  // ---- Android: productFlavors ----
  config = withAppBuildGradle(config, (c) => {
    const fz = loadConfig(c.modRequest.projectRoot, props);
    c.modResults.contents = core.injectProductFlavors(
      c.modResults.contents,
      fz
    );
    return c;
  });

  // ---- Android: application label = @string/app_name ----
  config = withAndroidManifest(config, (c) => {
    try {
      const app = AndroidConfig.Manifest.getMainApplicationOrThrow(
        c.modResults
      );
      app.$['android:label'] = '@string/app_name';
    } catch {
      /* leave manifest untouched if structure is unexpected */
    }
    return c;
  });

  // ---- Android: firebase google-services.json + bridge sources + icons ----
  config = withDangerousMod(config, [
    'android',
    async (c) => {
      const fz = loadConfig(c.modRequest.projectRoot, props);
      const paths = core.resolveProjectPaths(c.modRequest.projectRoot);
      const configRoot = path.dirname(fz.__source);

      core
        .planAndroidSourceSets(fz, paths, configRoot)
        .copies.forEach((cp2) => {
          if (fs.exists(cp2.from)) fs.copy(cp2.from, cp2.to);
        });

      const bridge = core.planBridge(fz, paths);
      bridge.writes
        .filter((w) => w.path.includes(`${path.sep}android${path.sep}`))
        .forEach((w) => fs.write(w.path, w.contents));

      // Per-flavor launcher icons.
      const iconPlan = core.planIcons(fz, paths, configRoot, ['android']);
      await applyIcons(iconPlan, fsIo(), pluginLogger, c.modRequest.projectRoot);

      return c;
    },
  ]);

  // ---- Android: register RNFlavorPackage in MainApplication ----
  if (cp.withMainApplication) {
    config = cp.withMainApplication(config, (c) => {
      const isKotlin = c.modResults.language === 'kt';
      const patched = core.patchMainApplication(
        c.modResults.contents,
        isKotlin
      );
      if (patched != null) c.modResults.contents = patched;
      return c;
    });
  }

  // ---- iOS: Info.plist keys ----
  config = withInfoPlist(config, (c) => {
    c.modResults = core.setPlistKeys(c.modResults);
    return c;
  });

  // ---- iOS: xcconfig + schemes + firebase plists + podfile (file writes) ----
  config = withDangerousMod(config, [
    'ios',
    async (c) => {
      const fz = loadConfig(c.modRequest.projectRoot, props);
      const projectName = c.modRequest.projectName ||
        core.resolveProjectPaths(c.modRequest.projectRoot).iosProjectName ||
        config.name;
      const paths = core.resolveProjectPaths(c.modRequest.projectRoot, { projectName });
      const configRoot = path.dirname(fz.__source);

      // xcconfig
      const { files } = core.generateXcconfigs(fz, projectName);
      for (const [name, contents] of Object.entries(files)) {
        fs.write(path.join(paths.xcconfigDir, name), contents);
      }

      // schemes
      if (paths.xcschemesDir) {
        const schemeFiles = core.generateSchemes(fz, {
          projectName,
          targetUuid: projectName,
          targetName: projectName,
          productName: projectName,
        });
        for (const [name, contents] of Object.entries(schemeFiles)) {
          fs.write(path.join(paths.xcschemesDir, name), contents);
        }
      }

      // firebase plists
      core
        .planFirebasePlists(fz, paths, configRoot)
        .forEach((cp2) => {
          if (fs.exists(cp2.from)) fs.copy(cp2.from, cp2.to);
        });

      // bridge sources
      const bridge = core.planBridge(fz, paths);
      bridge.writes
        .filter((w) => !w.path.includes(`${path.sep}android${path.sep}`))
        .forEach((w) => fs.write(w.path, w.contents));

      // podfile
      const podfilePath = paths.podfile;
      if (fs.exists(podfilePath)) {
        const cur = fs.read(podfilePath);
        fs.write(
          podfilePath,
          core.injectPodfileConfigs(cur, fz, projectName)
        );
      }

      // per-flavor app icons (AppIcon-<flavor>.appiconset in the asset catalog)
      const iconPlan = core.planIcons(fz, paths, configRoot, ['ios']);
      await applyIcons(iconPlan, fsIo(), pluginLogger, c.modRequest.projectRoot);

      // js runtime (also generated here so CNG-only users get it)
      fs.write(paths.flavorsOut, core.generateFlavorsTs(fz));

      return c;
    },
  ]);

  // ---- iOS: build configurations + bridge target + firebase run script ----
  config = withXcodeProject(config, (c) => {
    const fz = loadConfig(c.modRequest.projectRoot, props);
    const projectName = c.modRequest.projectName;
    const { map } = core.generateXcconfigs(fz, projectName);
    core.applyIosBuildConfigs(c.modResults, fz, map, {});

    // Bridge source files.
    try {
      core.transforms.pbxproj.ensureBridgeSources(c.modResults, projectName);
    } catch {
      /* ignore — bridge is optional */
    }

    // Firebase run script.
    const script = core.renderFirebaseRunScript(fz);
    if (script) addFirebaseRunScript(c.modResults, script);

    return c;
  });

  return config;
}

function addFirebaseRunScript(project, script) {
  const name = 'react-native-flavor: Copy Firebase config';
  const phases = project.hash.project.objects.PBXShellScriptBuildPhase || {};
  const exists = Object.keys(phases)
    .filter((k) => !k.endsWith('_comment'))
    .some((u) => String(phases[u].name || '').replace(/"/g, '') === name);
  if (exists) return;
  try {
    project.addBuildPhase(
      [],
      'PBXShellScriptBuildPhase',
      name,
      project.getFirstTarget().uuid,
      { shellPath: '/bin/sh', shellScript: script }
    );
  } catch {
    /* ignore */
  }
}

module.exports = withFlavors;
module.exports.withFlavors = withFlavors;
