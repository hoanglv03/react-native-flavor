'use strict';

const {
  schemeName,
  buildConfigName,
  resolveIosConfigs,
} = require('../../utils/naming');

/**
 * Decide which flavor build config drives each scheme action, honoring a
 * project that opts into a 3-mode (Debug/Profile/Release) layout:
 *   Run/Test/Analyze → the debug-type config
 *   Profile          → the `Profile` config if present, else the release one
 *   Archive          → the release-type config
 */
function schemeConfigsFor(config, flavorId) {
  const modes = resolveIosConfigs(
    (config && config.app && config.app.ios.buildConfigurations) || [
      'Debug',
      'Release',
    ]
  );
  const byName = (re) => modes.find((m) => re.test(m.name.toLowerCase()));
  const debug = byName(/debug/) || modes.find((m) => m.podMode === 'debug') || modes[0];
  const release =
    modes.find((m) => m.name.toLowerCase() === 'release') ||
    modes.find((m) => m.podMode === 'release') ||
    modes[modes.length - 1];
  const profile = byName(/profile/) || release;
  return {
    debugConfig: buildConfigName(debug.name, flavorId),
    releaseConfig: buildConfigName(release.name, flavorId),
    profileConfig: buildConfigName(profile.name, flavorId),
  };
}

/**
 * Generate a shared Xcode scheme (.xcscheme XML) for a flavor (spec §7.3):
 *   Run/Test/Analyze → Debug-<flavor>
 *   Profile/Archive  → Release-<flavor>
 *
 * Schemes live as XML files under
 *   ios/<Project>.xcodeproj/xcshareddata/xcschemes/<Project>-<flavor>.xcscheme
 * so they are generated directly rather than through the pbxproj.
 */
function buildableReference(p) {
  return (
    '      <BuildableReference\n' +
    '         BuildableIdentifier = "primary"\n' +
    `         BlueprintIdentifier = "${p.targetUuid}"\n` +
    `         BuildableName = "${p.productName}.app"\n` +
    `         BlueprintName = "${p.targetName}"\n` +
    `         ReferencedContainer = "container:${p.projectName}.xcodeproj">\n` +
    '      </BuildableReference>'
  );
}

function generateScheme(opts) {
  const {
    projectName,
    flavorId,
    targetUuid,
    targetName = projectName,
    productName = projectName,
    debugConfig,
    releaseConfig,
    profileConfig,
  } = opts;

  const debug = debugConfig || buildConfigName('Debug', flavorId);
  const release = releaseConfig || buildConfigName('Release', flavorId);
  const profile = profileConfig || release;
  const ref = buildableReference({
    targetUuid,
    targetName,
    productName,
    projectName,
  });

  return `<?xml version="1.0" encoding="UTF-8"?>
<Scheme
   LastUpgradeVersion = "1430"
   version = "1.7">
   <BuildAction
      parallelizeBuildables = "YES"
      buildImplicitDependencies = "YES">
      <BuildActionEntries>
         <BuildActionEntry
            buildForTesting = "YES"
            buildForRunning = "YES"
            buildForProfiling = "YES"
            buildForArchiving = "YES"
            buildForAnalyzing = "YES">
${ref}
         </BuildActionEntry>
      </BuildActionEntries>
   </BuildAction>
   <TestAction
      buildConfiguration = "${debug}"
      selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB"
      selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB"
      shouldUseLaunchSchemeArgsEnv = "YES">
   </TestAction>
   <LaunchAction
      buildConfiguration = "${debug}"
      selectedDebuggerIdentifier = "Xcode.DebuggerFoundation.Debugger.LLDB"
      selectedLauncherIdentifier = "Xcode.DebuggerFoundation.Launcher.LLDB"
      launchStyle = "0"
      useCustomWorkingDirectory = "NO"
      ignoresPersistentStateOnLaunch = "NO"
      debugDocumentVersioning = "YES"
      debugServiceExtension = "internal"
      allowLocationSimulation = "YES">
      <BuildableProductRunnable
         runnableDebuggingMode = "0">
${ref}
      </BuildableProductRunnable>
   </LaunchAction>
   <ProfileAction
      buildConfiguration = "${profile}"
      shouldUseLaunchSchemeArgsEnv = "YES"
      savedToolIdentifier = ""
      useCustomWorkingDirectory = "NO"
      debugDocumentVersioning = "YES">
      <BuildableProductRunnable
         runnableDebuggingMode = "0">
${ref}
      </BuildableProductRunnable>
   </ProfileAction>
   <AnalyzeAction
      buildConfiguration = "${debug}">
   </AnalyzeAction>
   <ArchiveAction
      buildConfiguration = "${release}"
      revealArchiveInOrganizer = "YES">
   </ArchiveAction>
</Scheme>
`;
}

/**
 * Generate every scheme keyed by filename (relative to the xcschemes dir).
 */
function generateSchemes(config, opts) {
  const files = {};
  for (const id of config.flavorIds) {
    const name = schemeName(opts.projectName, id) + '.xcscheme';
    files[name] = generateScheme({
      ...opts,
      flavorId: id,
      ...schemeConfigsFor(config, id),
    });
  }
  return files;
}

module.exports = {
  generateScheme,
  generateSchemes,
  buildableReference,
  schemeConfigsFor,
};
