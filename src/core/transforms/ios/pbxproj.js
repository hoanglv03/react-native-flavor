'use strict';

/**
 * Add per-flavor build configurations to a parsed Xcode project (spec §7.2).
 *
 * Operates on a project object from the `xcode` npm package
 * (`xcode.project(pbxprojPath).parseSync()`), so the exact same routine powers
 * both the CLI (bare mode) and the Expo config plugin (`withXcodeProject`).
 *
 * For each base configuration (Debug/Release) × each flavor it clones the base
 * XCBuildConfiguration at both project and target level, names it
 * `<Base>-<flavor>`, and points its `baseConfigurationReference` at the
 * flavor's mode-specific .xcconfig (created by transforms/ios/xcconfig.js).
 *
 * Idempotent: configurations that already exist by name are skipped unless
 * `force` is set, in which case they are rebuilt.
 */

const { buildConfigName, appiconName } = require('../../utils/naming');

function objects(project) {
  return project.hash.project.objects;
}

function section(project, isa) {
  const objs = objects(project);
  if (!objs[isa]) objs[isa] = {};
  return objs[isa];
}

/** Strip the `_comment` shadow keys the `xcode` lib stores alongside entries. */
function realEntries(sectionObj) {
  return Object.keys(sectionObj)
    .filter((k) => !k.endsWith('_comment'))
    .map((uuid) => ({ uuid, value: sectionObj[uuid] }));
}

function findConfigInList(project, listUuid, name) {
  const list = section(project, 'XCConfigurationList')[listUuid];
  if (!list) return null;
  const builds = section(project, 'XCBuildConfiguration');
  for (const ref of list.buildConfigurations || []) {
    if (builds[ref.value] && builds[ref.value].name === name) {
      return { uuid: ref.value, entry: builds[ref.value] };
    }
  }
  return null;
}

/** Create (or reuse) a PBXFileReference for a flavor xcconfig file. */
function ensureXcconfigFileRef(project, fileName, groupUuid) {
  const refs = section(project, 'PBXFileReference');
  const relPath = `flavors/${fileName}`;
  for (const { uuid, value } of realEntries(refs)) {
    if (value.path === relPath || value.path === `"${relPath}"`) return uuid;
  }
  const uuid = project.generateUuid();
  refs[uuid] = {
    isa: 'PBXFileReference',
    lastKnownFileType: 'text.xcconfig',
    path: `"${relPath}"`,
    sourceTree: 'SOURCE_ROOT',
  };
  refs[`${uuid}_comment`] = fileName;
  if (groupUuid) {
    const group = section(project, 'PBXGroup')[groupUuid];
    if (group) group.children.push({ value: uuid, comment: fileName });
  }
  return uuid;
}

/** Ensure a "Flavor" PBXGroup exists under the main group; return its uuid. */
function ensureFlavorGroup(project) {
  const groups = section(project, 'PBXGroup');
  for (const { uuid, value } of realEntries(groups)) {
    if (value.name === 'Flavor' || value.name === '"Flavor"') return uuid;
  }
  const uuid = project.generateUuid();
  groups[uuid] = {
    isa: 'PBXGroup',
    children: [],
    name: 'Flavor',
    path: 'flavors',
    sourceTree: '"<group>"',
  };
  groups[`${uuid}_comment`] = 'Flavor';

  // Attach to the project's main group.
  const proj = project.getFirstProject().firstProject;
  const mainGroup = section(project, 'PBXGroup')[proj.mainGroup];
  if (mainGroup) mainGroup.children.push({ value: uuid, comment: 'Flavor' });
  return uuid;
}

function cloneBuildSettings(settings) {
  return JSON.parse(JSON.stringify(settings || {}));
}

function addClonedConfig(project, listUuid, baseName, configName, fileRefUuid, force, overrides) {
  const existing = findConfigInList(project, listUuid, configName);
  if (existing && !force) return false;

  const base = findConfigInList(project, listUuid, baseName);
  if (!base) {
    throw new Error(
      `Base configuration "${baseName}" not found in configuration list ${listUuid}.`
    );
  }

  const builds = section(project, 'XCBuildConfiguration');
  const list = section(project, 'XCConfigurationList')[listUuid];

  let uuid;
  if (existing) {
    uuid = existing.uuid; // rebuild in place
  } else {
    uuid = project.generateUuid();
    list.buildConfigurations.push({ value: uuid, comment: configName });
  }

  const refs = section(project, 'PBXFileReference');
  // Settings set directly on the target/project build config WIN over values
  // coming from the .xcconfig (baseConfigurationReference). PRODUCT_BUNDLE_IDENTIFIER
  // in particular is almost always set explicitly on the RN/Expo target, so it
  // must be overridden here or every flavor keeps the base bundle id.
  const buildSettings = {
    ...cloneBuildSettings(base.entry.buildSettings),
    ...(overrides || {}),
  };
  builds[uuid] = {
    isa: 'XCBuildConfiguration',
    baseConfigurationReference: fileRefUuid,
    baseConfigurationReference_comment:
      (refs[`${fileRefUuid}_comment`]) || undefined,
    buildSettings,
    name: configName,
  };
  builds[`${uuid}_comment`] = configName;
  return true;
}

/**
 * @param {object} project        parsed `xcode` project
 * @param {object} config         normalized config
 * @param {Array}  xcconfigMap    from generateXcconfigs().map
 * @param {object} [opts]
 * @param {boolean} [opts.force]
 * @returns {{ added: string[], skipped: string[] }}
 */
function applyIosBuildConfigs(project, config, xcconfigMap, opts = {}) {
  const force = !!opts.force;
  const added = [];
  const skipped = [];

  const groupUuid = ensureFlavorGroup(project);

  const proj = project.getFirstProject().firstProject;
  const projListUuid = proj.buildConfigurationList;
  const target = project.getFirstTarget().firstTarget;
  const targetListUuid = target.buildConfigurationList;

  // Global Xcode build settings applied to every flavor config.
  const globalBuildSettings = (config.app.ios && config.app.ios.buildSettings) || {};

  for (const item of xcconfigMap) {
    const configName = item.configName || buildConfigName(item.baseConfig, item.flavorId);
    // The base config to clone settings from. For a `Profile` mode (which has
    // no base in the RN/Expo pbxproj) this is `Release` (set by resolveIosConfigs).
    const cloneFrom = item.cloneFrom || item.baseConfig;
    const fileRefUuid = ensureXcconfigFileRef(project, item.file, groupUuid);
    const flavor = config.flavors[item.flavorId];
    // These must live in the target's buildSettings, not just the .xcconfig:
    // the RN/Expo template hard-codes PRODUCT_BUNDLE_IDENTIFIER and
    // ASSETCATALOG_COMPILER_APPICON_NAME in the target build settings, which
    // WIN over baseConfigurationReference — so an .xcconfig-only value is
    // silently ignored (every flavor ends up the same app / same icon).
    // Custom build settings (global, then per-flavor) are applied first so the
    // bundle id / app icon below always win.
    const overrides = {
      ...globalBuildSettings,
      ...((flavor && flavor.ios.buildSettings) || {}),
    };
    if (flavor && flavor.ios.bundleId) {
      overrides.PRODUCT_BUNDLE_IDENTIFIER = flavor.ios.bundleId;
    }
    if (flavor && flavor.ios.icon) {
      overrides.ASSETCATALOG_COMPILER_APPICON_NAME = appiconName(item.flavorId);
    }

    const a = addClonedConfig(
      project,
      projListUuid,
      cloneFrom,
      configName,
      fileRefUuid,
      force,
      overrides
    );
    const b = addClonedConfig(
      project,
      targetListUuid,
      cloneFrom,
      configName,
      fileRefUuid,
      force,
      overrides
    );

    if (a || b) added.push(configName);
    else skipped.push(configName);
  }

  return { added, skipped };
}

function findRefByBasename(project, basename) {
  const refs = section(project, 'PBXFileReference');
  for (const { uuid, value } of realEntries(refs)) {
    if (String(value.path || '').replace(/"/g, '').endsWith('/' + basename) ||
        String(value.path || '').replace(/"/g, '') === basename) {
      return uuid;
    }
  }
  return null;
}

/**
 * Add (or repair) the RNFlavor bridge source files in the Xcode project.
 *
 * The file references are pinned to `SOURCE_ROOT` with an explicit
 * `<ProjectName>/RNFlavor.x` path so they resolve to ios/<ProjectName>/ on every
 * project layout — `addSourceFile`'s default is group-relative and resolves to
 * the wrong directory when the app PBXGroup has no `path` (the common Expo/RN
 * layout), which caused "Build input file cannot be found: ios/RNFlavor.m".
 *
 * Idempotent and self-healing: a previously mis-added ref is corrected in place.
 *
 * @param {object} project      parsed `xcode` project
 * @param {string} projectName  app target / folder name (e.g. "MyApp")
 */
function ensureBridgeSources(project, projectName) {
  if (!projectName) return;
  const mainGroup = project.getFirstProject().firstProject.mainGroup;

  // --- RNFlavor.m: must live in the Sources build phase ---
  const relM = `${projectName}/RNFlavor.m`;
  let mUuid = findRefByBasename(project, 'RNFlavor.m');
  if (!mUuid) {
    try {
      project.addSourceFile(relM, {}, mainGroup);
    } catch (e) {
      /* fall through to manual pinning below */
    }
    mUuid = findRefByBasename(project, 'RNFlavor.m');
  }
  if (mUuid) {
    const ref = section(project, 'PBXFileReference')[mUuid];
    ref.path = `"${relM}"`;
    ref.sourceTree = 'SOURCE_ROOT';
    delete ref.name;
    section(project, 'PBXFileReference')[`${mUuid}_comment`] = 'RNFlavor.m';
  }

  // --- RNFlavor.h: only needs a file reference (no build phase) ---
  const relH = `${projectName}/RNFlavor.h`;
  let hUuid = findRefByBasename(project, 'RNFlavor.h');
  if (!hUuid) {
    hUuid = project.generateUuid();
    const refs = section(project, 'PBXFileReference');
    refs[hUuid] = {
      isa: 'PBXFileReference',
      lastKnownFileType: 'sourcecode.c.h',
      path: `"${relH}"`,
      sourceTree: 'SOURCE_ROOT',
    };
    refs[`${hUuid}_comment`] = 'RNFlavor.h';
    const group = section(project, 'PBXGroup')[mainGroup];
    if (group) group.children.push({ value: hUuid, comment: 'RNFlavor.h' });
  } else {
    const ref = section(project, 'PBXFileReference')[hUuid];
    ref.path = `"${relH}"`;
    ref.sourceTree = 'SOURCE_ROOT';
    delete ref.name;
  }
}

module.exports = {
  applyIosBuildConfigs,
  ensureBridgeSources,
  ensureFlavorGroup,
  ensureXcconfigFileRef,
  findConfigInList,
};
