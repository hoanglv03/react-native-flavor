'use strict';

const path = require('path');
const core = require('../core');
const fs = require('../core/utils/fs');
const { createIO } = require('./io');
const { applyXcodeProject } = require('./iosProject');
const { applyIcons } = require('./icons');

/** Resolve the iOS project / scheme base name with sensible fallbacks. */
function resolveProjectName(config, paths, root) {
  if (config.app.ios.projectName) return config.app.ios.projectName;
  if (paths.iosProjectName) return paths.iosProjectName;
  // Fall back to package.json name (sanitized) — used for scripts/schemes only.
  const pkgPath = path.join(root, 'package.json');
  if (fs.exists(pkgPath)) {
    try {
      const name = JSON.parse(fs.read(pkgPath)).name;
      if (name) return String(name).replace(/[^A-Za-z0-9]/g, '');
    } catch {
      /* ignore */
    }
  }
  return 'App';
}

/**
 * Build the ordered processor registry. Each entry: { id, platform, run(ctx) }.
 * `platform` drives the --platforms filter; 'common' always runs.
 */
function buildRegistry() {
  return [
    {
      id: 'android:gradle',
      platform: 'android',
      run(ctx) {
        const cur = ctx.io.read(ctx.paths.androidAppGradle);
        if (cur == null) {
          ctx.logger.warn('android/app/build.gradle not found — skipping.');
          return;
        }
        const next = core.injectProductFlavors(cur, ctx.config);
        ctx.io.writeText(ctx.paths.androidAppGradle, next);
      },
    },
    {
      id: 'android:manifest',
      platform: 'android',
      run(ctx) {
        const cur = ctx.io.read(ctx.paths.androidManifest);
        if (cur == null) return;
        ctx.io.writeText(ctx.paths.androidManifest, core.ensureAppLabel(cur));
      },
    },
    {
      id: 'android:firebase',
      platform: 'android',
      run(ctx) {
        const plan = core.planAndroidSourceSets(
          ctx.config,
          ctx.paths,
          ctx.configRoot
        );
        plan.copies.forEach((c) => ctx.io.copy(c.from, c.to, c.reason));
        plan.warnings.forEach((w) => ctx.logger.warn(w));
      },
    },
    {
      id: 'native:bridge',
      platform: 'common',
      run(ctx) {
        const plan = core.planBridge(ctx.config, ctx.paths);
        ctx.bridge = plan;
        for (const w of plan.writes) {
          const isAndroid = w.path.includes(`${path.sep}android${path.sep}`);
          if (isAndroid && !ctx.platforms.has('android')) continue;
          if (!isAndroid && !ctx.platforms.has('ios')) continue;
          ctx.io.writeText(w.path, w.contents);
        }
        // Best-effort Android registration.
        if (ctx.platforms.has('android')) registerAndroidPackage(ctx);
      },
    },
    {
      id: 'ios:xcconfig',
      platform: 'ios',
      run(ctx) {
        const { files, map } = core.generateXcconfigs(
          ctx.config,
          ctx.projectName
        );
        ctx.xcconfigMap = map;
        for (const [name, contents] of Object.entries(files)) {
          ctx.io.writeText(path.join(ctx.paths.xcconfigDir, name), contents);
        }
      },
    },
    {
      id: 'ios:buildConfigs',
      platform: 'ios',
      run(ctx) {
        if (!ctx.xcconfigMap) {
          const { map } = core.generateXcconfigs(ctx.config, ctx.projectName);
          ctx.xcconfigMap = map;
        }
        // Firebase plists are copied here so the Run Script phase finds them.
        core
          .planFirebasePlists(ctx.config, ctx.paths, ctx.configRoot)
          .forEach((c) => ctx.io.copy(c.from, c.to, c.reason));

        const res = applyXcodeProject({
          paths: ctx.paths,
          config: ctx.config,
          xcconfigMap: ctx.xcconfigMap,
          force: ctx.force,
          dryRun: ctx.dryRun,
          logger: ctx.logger,
        });
        if (res.applied && res.changed && ctx.paths.pbxproj) {
          ctx.io.note('modify', ctx.paths.pbxproj, 'build configs + bridge + firebase');
        }
      },
    },
    {
      id: 'ios:schemes',
      platform: 'ios',
      run(ctx) {
        if (!ctx.paths.xcschemesDir) {
          ctx.logger.warn('No .xcodeproj — skipping scheme generation.');
          return;
        }
        const targetUuid = readFirstTargetUuid(ctx);
        const files = core.generateSchemes(ctx.config, {
          projectName: ctx.projectName,
          targetUuid: targetUuid || ctx.projectName,
          targetName: ctx.projectName,
          productName: ctx.projectName,
        });
        for (const [name, contents] of Object.entries(files)) {
          ctx.io.writeText(path.join(ctx.paths.xcschemesDir, name), contents);
        }
      },
    },
    {
      id: 'ios:plist',
      platform: 'ios',
      run(ctx) {
        if (!ctx.paths.infoPlist) return;
        const cur = ctx.io.read(ctx.paths.infoPlist);
        if (cur == null) return;
        ctx.io.writeText(ctx.paths.infoPlist, core.patchPlistXml(cur));
      },
    },
    {
      id: 'ios:podfile',
      platform: 'ios',
      run(ctx) {
        const cur = ctx.io.read(ctx.paths.podfile);
        if (cur == null) {
          ctx.logger.warn('ios/Podfile not found — skipping pod config mapping.');
          return;
        }
        const next = core.injectPodfileConfigs(cur, ctx.config, ctx.projectName);
        ctx.io.writeText(ctx.paths.podfile, next);
      },
    },
    {
      id: 'icons',
      platform: 'common',
      async run(ctx) {
        const plan = core.planIcons(
          ctx.config,
          ctx.paths,
          ctx.configRoot,
          Array.from(ctx.platforms)
        );
        if (!plan.jobs.length && !plan.writes.length) return;
        await applyIcons(plan, ctx.io, ctx.logger, ctx.paths.root);
      },
    },
    {
      id: 'js:flavors',
      platform: 'common',
      run(ctx) {
        ctx.io.writeText(ctx.paths.flavorsOut, core.generateFlavorsTs(ctx.config));
      },
    },
    {
      id: 'scripts:package',
      platform: 'common',
      run(ctx) {
        const cur = ctx.io.read(ctx.paths.packageJson);
        if (cur == null) return;
        const pkg = JSON.parse(cur);
        // Base applicationId lets suffix-only flavors get a correct `--app-id`.
        let baseApplicationId = null;
        const gradle = ctx.io.read(ctx.paths.androidAppGradle);
        if (gradle) baseApplicationId = core.readDefaultApplicationId(gradle);
        const next = core.injectScripts(pkg, ctx.config, ctx.projectName, {
          baseApplicationId,
        });
        ctx.io.writeText(
          ctx.paths.packageJson,
          JSON.stringify(next, null, 2) + '\n'
        );
      },
    },
    {
      id: 'ide:vscode',
      platform: 'common',
      run(ctx) {
        const cur = ctx.io.read(ctx.paths.vscodeLaunch);
        const existing = cur ? safeJson(cur) : null;
        const next = core.mergeLaunchJson(existing, ctx.config, ctx.projectName);
        ctx.io.writeText(
          ctx.paths.vscodeLaunch,
          JSON.stringify(next, null, 2) + '\n'
        );
      },
    },
  ];
}

function safeJson(s) {
  try {
    return JSON.parse(s);
  } catch {
    return null;
  }
}

function readFirstTargetUuid(ctx) {
  if (!ctx.paths.pbxproj || !fs.exists(ctx.paths.pbxproj)) return null;
  try {
    const xcode = require('xcode');
    const project = xcode.project(ctx.paths.pbxproj);
    project.parseSync();
    return project.getFirstTarget().uuid;
  } catch {
    return null;
  }
}

function registerAndroidPackage(ctx) {
  const mainApp = fs.firstExisting([
    findMainApplication(ctx.paths.androidRoot, 'MainApplication.kt'),
    findMainApplication(ctx.paths.androidRoot, 'MainApplication.java'),
  ].filter(Boolean));
  if (!mainApp) {
    ctx.logger.warn(
      'MainApplication not found — register RNFlavorPackage() manually in getPackages().'
    );
    return;
  }
  const cur = fs.read(mainApp);
  const patched = core.patchMainApplication(cur, mainApp.endsWith('.kt'));
  if (patched == null) {
    ctx.logger.warn(
      `Could not auto-register RNFlavorPackage in ${path.basename(mainApp)}. ` +
        'Add `packages.add(RNFlavorPackage())` manually.'
    );
    return;
  }
  ctx.io.writeText(mainApp, patched);
}

function findMainApplication(androidRoot, filename) {
  const base = path.join(androidRoot, 'app', 'src', 'main');
  if (!fs.exists(base)) return null;
  // BFS for the file under java/.
  const stack = [path.join(base, 'java')];
  while (stack.length) {
    const dir = stack.pop();
    if (!fs.exists(dir)) continue;
    for (const name of require('fs').readdirSync(dir)) {
      const full = path.join(dir, name);
      const stat = require('fs').statSync(full);
      if (stat.isDirectory()) stack.push(full);
      else if (name === filename) return full;
    }
  }
  return null;
}

/**
 * Run the pipeline (bare mode).
 *
 * @param {object} opts
 * @param {object} opts.config       normalized+validated config
 * @param {string} opts.root         project root
 * @param {string} opts.configRoot   dir flavor-relative paths resolve against
 * @param {object} opts.logger
 * @param {boolean} [opts.dryRun]
 * @param {boolean} [opts.force]
 * @param {string[]} [opts.platforms] subset of ['android','ios']
 * @param {string[]} [opts.processors] subset of processor ids
 */
async function run(opts) {
  const { config, root, configRoot, logger } = opts;
  const platforms = new Set(opts.platforms && opts.platforms.length
    ? opts.platforms
    : ['android', 'ios']);

  const paths = core.resolveProjectPaths(root, {
    projectName: config.app.ios.projectName || undefined,
  });
  const projectName = resolveProjectName(config, paths, root);
  const io = createIO({ root, dryRun: !!opts.dryRun, logger });

  // Warn on ambiguous iOS projects (e.g. a stale .xcodeproj left after a rename).
  if (paths.xcodeprojCandidates && paths.xcodeprojCandidates.length > 1) {
    const names = paths.xcodeprojCandidates
      .map((p) => require('path').basename(p))
      .join(', ');
    logger.warn(
      `Multiple .xcodeproj found (${names}); using "${paths.iosProjectName}.xcodeproj". ` +
        'Set `app.ios.projectName` in your config to override.'
    );
  }

  const ctx = {
    config,
    paths,
    configRoot,
    projectName,
    logger,
    io,
    platforms,
    force: !!opts.force,
    dryRun: !!opts.dryRun,
  };

  let registry = buildRegistry();

  // --processors subset.
  if (opts.processors && opts.processors.length) {
    const want = new Set(opts.processors);
    registry = registry.filter((p) => want.has(p.id));
  }

  // --platforms filter.
  registry = registry.filter(
    (p) => p.platform === 'common' || platforms.has(p.platform)
  );

  logger.info(
    `${logger.colors.bold('react-native-flavor')} — ${config.flavorIds.length} flavor(s): ` +
      config.flavorIds.join(', ')
  );
  if (opts.dryRun) logger.info(logger.colors.yellow('dry-run: no files will be written'));

  for (const proc of registry) {
    logger.step(proc.id);
    try {
      await proc.run(ctx);
    } catch (e) {
      logger.error(`[${proc.id}] ${e.message}`);
      if (logger.verbose) logger.error(e.stack);
    }
  }

  // Lockfile (orphan tracking, spec §11.4).
  if (!opts.dryRun) {
    writeLockfile(paths, config, io.changes);
  }

  report(ctx, projectName);
  return io.changes;
}

function writeLockfile(paths, config, changes) {
  const crypto = require('crypto');
  const hash = crypto
    .createHash('sha256')
    .update(JSON.stringify({ flavors: config.flavors, app: config.app }))
    .digest('hex')
    .slice(0, 16);
  const data = {
    version: 1,
    configHash: hash,
    flavors: config.flavorIds,
    generatedFiles: changes.filter((c) => c.changed).map((c) => c.path),
  };
  fs.write(paths.lockfile, JSON.stringify(data, null, 2) + '\n');
}

function report(ctx, projectName) {
  const { io, logger } = ctx;
  const changed = io.changes.filter((c) => c.changed);
  logger.info('');
  if (!changed.length) {
    logger.success('Already up to date — nothing changed.');
  } else {
    logger.success(`${changed.length} file(s) ${ctx.dryRun ? 'would change' : 'changed'}:`);
    for (const c of changed) logger.info(`  ${c.action.padEnd(7)} ${c.path}`);
  }

  logger.info('');
  logger.info(logger.colors.bold('Next steps:'));
  if (ctx.platforms.has('ios')) {
    logger.info('  iOS:     cd ios && pod install   (new build configs need Pods)');
  }
  logger.info('  Run:     ' + logger.colors.cyan(`npm run android:${ctx.config.flavorIds[0]}`));
  logger.info(
    '           ' +
      logger.colors.cyan(`npm run ios:${ctx.config.flavorIds[0]}`)
  );
  if (ctx.bridge && ctx.platforms.has('android')) {
    logger.info(
      logger.colors.dim(
        '  (If Android flavor is undefined at runtime, verify RNFlavorPackage is registered.)'
      )
    );
  }
}

module.exports = { run, buildRegistry, resolveProjectName };
