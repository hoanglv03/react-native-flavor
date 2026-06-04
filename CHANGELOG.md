# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.1.0] - 2026-06-04

### Added

- Initial release.
- Single `flavors.yaml` / `flavors.json` config file driving all platforms.
- **Android**: `productFlavors` generation (applicationId/suffix, versionNameSuffix,
  manifestPlaceholders, typed `buildConfigFields`, `resValues`, `customConfig`),
  per-flavor source sets, and app label handling.
- **iOS**: per-flavor schemes, xcconfig generation (variables with debug/profile/release
  targets, custom `#include`s), pbxproj build configurations, Podfile config mapping,
  Info.plist patching, and extra `buildSettings`.
- **Icons**: per-flavor launcher icons — Android adaptive icons (foreground/background/
  monochrome layers) and iOS `AppIcon-<flavor>.appiconset` asset catalogs.
- **Firebase**: per-flavor `google-services.json` (Android) and `GoogleService-Info.plist`
  copy-in run script (iOS).
- **Runtime JS layer**: generated `src/flavors.ts` with `Flavor.current` and
  `Flavor.config.variables`, backed by a generated native bridge (`RNFlavor`) or
  `react-native-config`.
- **Two generation modes**: bare CLI (`react-native-flavor` / `rn-flavor`) and an Expo
  config plugin (`withFlavors` via `app.plugin.js`) for CNG/prebuild workflows.
- **CLI**: `--dry-run`, `--force`, platform/processor filtering, verbose logging;
  idempotent re-runs via managed markers.
- **IDE/scripts**: VS Code `launch.json` merge and per-flavor npm scripts injection.
- Programmatic API (`loadFlavorConfig`, `generate`, and low-level transforms).

[0.1.0]: https://github.com/hoanglv03/react-native-flavor/releases/tag/v0.1.0
