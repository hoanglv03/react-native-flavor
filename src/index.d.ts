/**
 * Type declarations for react-native-flavor.
 * The implementation is plain JavaScript; these types describe the public API.
 */

export type Platform = 'android' | 'ios';
export type RuntimeBackend = 'native-module' | 'react-native-config';

/** A buildConfigField: shorthand string (typed `String`) or explicit type. */
export type BuildConfigField =
  | string
  | { type: 'String' | 'int' | 'long' | 'double' | 'float' | 'boolean' | 'char'; value: string | number | boolean };

/** An xcconfig variable: shorthand string or `{ value, target }` (mode-scoped). */
export type IosVariable =
  | string
  | { value: string; target?: 'debug' | 'profile' | 'release' };

/** An xcconfig `#include`: bare path or `{ value, target, optional }`. */
export type IosInclude =
  | string
  | { value: string; target?: 'debug' | 'profile' | 'release'; optional?: boolean };

/** Explicit adaptive-icon layers (Android API 26+ / themed icon API 33+). */
export interface AdaptiveIcon {
  /** Foreground layer image (authored at full 108dp canvas). */
  foreground: string;
  /** Background: a hex color (e.g. '#0A84FF') or an image path. */
  background?: string;
  /** Optional monochrome layer for Android 13+ themed icons. */
  monochrome?: string;
}

export interface FlavorAndroid {
  applicationId?: string;
  applicationIdSuffix?: string;
  versionNameSuffix?: string;
  manifestPlaceholders?: Record<string, string>;
  buildConfigFields?: Record<string, BuildConfigField>;
  resValues?: Record<string, string>;
  /** Arbitrary `key value` lines injected verbatim into the productFlavor block. */
  customConfig?: Record<string, string | number>;
  firebase?: { config: string } | null;
  /** Path to a square source icon (resized into per-flavor launcher icons). */
  icon?: string | null;
  /** Explicit adaptive-icon layers (overrides icon-derived adaptive layers). */
  adaptiveIcon?: AdaptiveIcon | null;
  /** Adaptive-icon (API 26+) background color, e.g. '#0A84FF'. Default '#FFFFFF'. */
  iconBackground?: string;
}

export interface FlavorIos {
  bundleId?: string;
  variables?: Record<string, IosVariable>;
  /** Extra Xcode build settings merged into the flavor's build configurations. */
  buildSettings?: Record<string, string>;
  /** Custom xcconfig `#include` directives. */
  includes?: IosInclude[];
  firebase?: { config: string } | null;
  /** Path to a square source icon (resized into AppIcon-<flavor>.appiconset). */
  icon?: string | null;
}

export interface Flavor {
  id: string;
  app: { name?: string };
  android: FlavorAndroid;
  ios: FlavorIos;
}

export interface FlavorConfig {
  app: {
    android: {
      flavorDimensions: string;
      buildConfigField: boolean;
      resValues: Record<string, string>;
      buildConfigFields: Record<string, { type: string; value: string }>;
    };
    ios: {
      buildConfigurations: string[];
      projectName: string | null;
      buildSettings: Record<string, string>;
      includes: { value: string; target: string | null; optional: boolean }[];
    };
  };
  runtime: RuntimeBackend;
  flavors: Record<string, Flavor>;
  flavorIds: string[];
  __source?: string;
}

export interface LoadOptions {
  root?: string;
  config?: string;
}

export interface GenerateOptions extends LoadOptions {
  dryRun?: boolean;
  force?: boolean;
  platforms?: Platform[];
  processors?: string[];
  verbose?: boolean;
  logger?: unknown;
}

export interface FileChange {
  action: 'create' | 'update' | 'modify';
  path: string;
  changed: boolean;
  note?: string;
}

export function loadFlavorConfig(options?: LoadOptions): FlavorConfig;
export function generate(options?: GenerateOptions): Promise<FileChange[]>;

// ── Config & validation ─────────────────────────────────────────────────────

/** Thrown by the config loader/validator on any config problem. */
export class ConfigError extends Error {}

/** First existing config file (`flavors.yaml` → `flavors.yml` → `flavors.json`), or null. */
export function discoverConfigPath(root: string): string | null;
/** Fill defaults and canonicalize a raw (parsed YAML/JSON) config object. */
export function normalizeConfig(raw: Record<string, unknown>): FlavorConfig;
/** Validate a normalized config; throws ConfigError, returns the config otherwise. */
export function validateConfig(config: FlavorConfig): FlavorConfig;

/** Well-known project paths the pipeline operates on (best-effort detection). */
export interface ProjectPaths {
  root: string;
  packageJson: string;
  // Android
  androidRoot: string;
  androidAppGradle: string;
  androidManifest: string;
  androidSrc: string;
  // iOS
  iosRoot: string;
  xcodeproj: string | null;
  xcodeprojCandidates: string[];
  pbxproj: string | null;
  iosProjectName: string | null;
  iosTargetDir: string | null;
  infoPlist: string | null;
  iosAssetsDir: string | null;
  podfile: string;
  xcconfigDir: string;
  xcschemesDir: string | null;
  // JS runtime / bridge / IDE / bookkeeping
  flavorsOut: string;
  bridgeDir: string;
  vscodeLaunch: string;
  lockfile: string;
}
export function resolveProjectPaths(
  root: string,
  options?: { projectName?: string }
): ProjectPaths;

// ── Utility namespaces ──────────────────────────────────────────────────────

/** How to materialize an iOS base build configuration (Debug/Profile/Release). */
export interface IosConfigDescriptor {
  name: string;
  cloneFrom: string;
  podMode: 'debug' | 'release';
}

/** Naming helpers mapping a flavor id to native artifact names. */
export declare const naming: {
  cap(s: string): string;
  /** e.g. ('uat','debug') -> 'uatDebug' */
  variantName(flavorId: string, buildType: string): string;
  /** e.g. ('uat','release') -> 'UatRelease' (for assemble&#42;/bundle&#42; tasks) */
  gradleTaskSuffix(flavorId: string, buildType: string): string;
  /** e.g. ('MyApp','uat') -> 'MyApp-uat' */
  schemeName(projectName: string, flavorId: string): string;
  /** e.g. ('Debug','uat') -> 'Debug-uat' */
  buildConfigName(baseConfig: string, flavorId: string): string;
  /** e.g. 'uat' -> 'AppIcon-uat' */
  appiconName(flavorId: string): string;
  resolveIosConfigs(names: string[]): IosConfigDescriptor[];
};

/** Idempotent marker-block injection for text files (build.gradle, Podfile, …). */
export declare const marker: {
  START: string;
  END: string;
  wrap(body: string, opts?: { comment?: string; note?: string }): string;
  hasBlock(source: string, comment?: string): boolean;
  upsertBlock(
    source: string,
    body: string,
    options?: {
      comment?: string;
      note?: string;
      indent?: string;
      insert?: (src: string, block: string) => string;
    }
  ): string;
  removeBlock(source: string, comment?: string): string;
  blockRegex(comment: string): RegExp;
};

// ── File-operation plans (executed by the CLI/plugin, transforms stay pure) ──

export interface FileWrite {
  path: string;
  contents: string;
}
export interface FileCopy {
  from: string;
  to: string;
  reason: string;
}

export function injectProductFlavors(contents: string, config: FlavorConfig): string;
/** Default `applicationId` from `android/app/build.gradle` contents, or null. */
export function readDefaultApplicationId(contents: string): string | null;
export function ensureAppLabel(contents: string): string;
/** Plan per-flavor Android source-set files (e.g. google-services.json copies). */
export function planAndroidSourceSets(
  config: FlavorConfig,
  paths: ProjectPaths,
  configRoot: string
): { writes: FileWrite[]; copies: FileCopy[]; warnings: string[] };
export function generateXcconfigs(
  config: FlavorConfig,
  projectName: string
): { files: Record<string, string>; map: unknown[] };
export function applyIosBuildConfigs(
  project: unknown,
  config: FlavorConfig,
  xcconfigMap: unknown[],
  opts?: { force?: boolean }
): { added: string[]; skipped: string[] };
export function generateSchemes(
  config: FlavorConfig,
  opts: Record<string, unknown>
): Record<string, string>;
/** Generate a single shared .xcscheme XML document for one flavor. */
export function generateScheme(opts: {
  projectName: string;
  flavorId: string;
  targetUuid: string;
  targetName?: string;
  productName?: string;
  debugConfig?: string;
  releaseConfig?: string;
  profileConfig?: string;
}): string;
export function setPlistKeys<T extends object>(plistObj: T): T;
export function patchPlistXml(xml: string): string;
export function injectPodfileConfigs(
  contents: string,
  config: FlavorConfig,
  projectName: string
): string;
/** Plan per-flavor GoogleService-Info.plist copies into ios/flavors/firebase/<id>/. */
export function planFirebasePlists(
  config: FlavorConfig,
  paths: ProjectPaths,
  configRoot: string
): FileCopy[];
/** Shell snippet for the Run Script phase copying the right plist, or null if no flavor uses Firebase. */
export function renderFirebaseRunScript(config: FlavorConfig): string | null;
export function generateFlavorsTs(config: FlavorConfig): string;

// ── Native bridge / scripts / IDE ───────────────────────────────────────────

/** Write plan for the generated RNFlavor native bridge sources. */
export function planBridge(
  config: FlavorConfig,
  paths: ProjectPaths
): {
  writes: FileWrite[];
  iosSources: { name: string; path: string }[];
  androidPackageClass: string;
};
/**
 * Best-effort: register RNFlavorPackage in MainApplication (Kotlin or Java).
 * Returns the patched contents, or null if no insertion point was found.
 */
export function patchMainApplication(contents: string, isKotlin: boolean): string | null;

/** Inject per-flavor npm run scripts (android:<id> / ios:<id> / flavor) into a package.json object. */
export function injectScripts<T extends { scripts?: Record<string, string> }>(
  pkg: T,
  config: FlavorConfig,
  projectName: string,
  opts?: { baseApplicationId?: string | null }
): T & { scripts: Record<string, string> };

export interface ReleaseHint {
  flavor: string;
  androidApk: string;
  androidAab: string;
  iosArchive: string;
}
/** Human-readable release build commands per flavor (printed by the CLI). */
export function releaseHints(config: FlavorConfig, projectName: string): ReleaseHint[];

/** Merge react-native-flavor-owned launch configs into a .vscode/launch.json object. */
export function mergeLaunchJson(
  existing: unknown,
  config: FlavorConfig,
  projectName?: string
): { version: string; configurations: unknown[] } & Record<string, unknown>;
export interface IconJob {
  op: 'cover' | 'contain' | 'solid';
  flavorId: string;
  source?: string;
  dest: string;
  size?: number;
  canvas?: number;
  inner?: number;
  color?: string;
}
export function planIcons(
  config: FlavorConfig,
  paths: Record<string, unknown>,
  configRoot: string,
  platforms?: Platform[]
): { jobs: IconJob[]; writes: { path: string; contents: string }[]; warnings: string[] };

// ── Grouped transform namespace (advanced; raw module objects) ──────────────

/**
 * Raw transform modules, grouped. The named exports above are the stable
 * surface; extra members on these modules are internal and may change.
 */
export declare const transforms: {
  gradle: {
    injectProductFlavors: typeof injectProductFlavors;
    readDefaultApplicationId: typeof readDefaultApplicationId;
  } & Record<string, unknown>;
  manifest: { ensureAppLabel: typeof ensureAppLabel } & Record<string, unknown>;
  androidSourceSets: {
    planSourceSets: typeof planAndroidSourceSets;
  } & Record<string, unknown>;
  xcconfig: { generateXcconfigs: typeof generateXcconfigs } & Record<string, unknown>;
  pbxproj: { applyIosBuildConfigs: typeof applyIosBuildConfigs } & Record<string, unknown>;
  schemes: {
    generateSchemes: typeof generateSchemes;
    generateScheme: typeof generateScheme;
  } & Record<string, unknown>;
  plist: {
    setPlistKeys: typeof setPlistKeys;
    patchPlistXml: typeof patchPlistXml;
  } & Record<string, unknown>;
  podfile: { injectPodfileConfigs: typeof injectPodfileConfigs } & Record<string, unknown>;
  iosFirebase: {
    planFirebasePlists: typeof planFirebasePlists;
    renderRunScript: typeof renderFirebaseRunScript;
  } & Record<string, unknown>;
  icons: { planIcons: typeof planIcons } & Record<string, unknown>;
  flavorsTs: { generateFlavorsTs: typeof generateFlavorsTs } & Record<string, unknown>;
  bridge: {
    planBridge: typeof planBridge;
    patchMainApplication: typeof patchMainApplication;
  } & Record<string, unknown>;
  packageScripts: {
    injectScripts: typeof injectScripts;
    releaseHints: typeof releaseHints;
  } & Record<string, unknown>;
  vscode: { mergeLaunchJson: typeof mergeLaunchJson } & Record<string, unknown>;
};

declare const _default: (config: any, props?: { config?: string }) => any;
export default _default;
