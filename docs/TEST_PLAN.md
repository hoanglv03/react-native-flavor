# react-native-flavor — Test Plan

Kế hoạch kiểm thử **đầy đủ tính năng** của package (v0.1.0). Mục tiêu: xác minh
từng feature ở 3 tầng — **static** (file sinh ra đúng), **build** (Android/iOS
compile + cài được), **runtime** (JS đọc đúng flavor) — ở cả 2 chế độ
**bare CLI** và **Expo config plugin (CNG)**.

> Quy ước: ✅ = pass khi… | 🔁 = test idempotency | ⛔ = test phải báo lỗi.

---

## 0. Chuẩn bị môi trường

### 0.1 Yêu cầu

| Thứ | Bản |
|---|---|
| Node | ≥ 18 |
| Xcode | ≥ 15 (cần simulator iOS) — máy macOS |
| Android Studio / SDK | có 1 emulator hoặc thiết bị |
| CocoaPods | mới nhất (`pod --version`) |
| `jimp-compact` | cần để test icon (`npm i -D jimp-compact` trong app test) |

### 0.2 Tạo app test sạch

> ⚠️ **Vị trí:** tạo sandbox **cùng cấp (sibling)** với package, KHÔNG đặt bên
> trong `react-native-flavor/`. Nếu lồng vào trong package sẽ làm bẩn nó
> (`node_modules/`, `ios/`, `android/`, git lồng nhau) và dễ gây nhầm tooling.
>
> ```
> ~/Documents/Projects/
> ├── react-native-flavor/      ← package (giữ sạch)
> └── rnflavor-sandbox/         ← app test (cài package vào đây)
> ```

```bash
cd ~/Documents/Projects           # ra NGOÀI package
# App Expo CLI mới (có thư mục ios/android sau prebuild)
npx create-expo-app@latest rnflavor-sandbox
cd rnflavor-sandbox
npx expo prebuild --clean          # sinh ios/ + android/

# Cài package đang dev từ sibling vào sandbox
npm install ../react-native-flavor
npm i -D jimp-compact
```

> Ghi lại `applicationId`/`bundleId` gốc trong `android/app/build.gradle` và
> `ios/<App>/Info.plist` để so sánh sau.

### 0.3 Unit test của chính package (chạy trước, nhanh)

```bash
cd /Users/hoanglv/Documents/Projects/react-native-flavor
node --test "test/*.test.js"
```
✅ 39/39 pass. Đây là smoke test logic thuần trước khi build thật.

---

## 1. Config mẫu — chạm MỌI feature

Tạo `flavors.yaml` ở root app test. File này cố tình bật mọi tính năng để 1 lần
generate kiểm được tất cả.

```yaml
app:
  android:
    flavorDimensions: "env"
    buildConfigField: true                 # BuildConfig.FLAVOR
    resValues:                             # GLOBAL resValue
      string/brand: "Acme"
    buildConfigFields:                     # GLOBAL buildConfigField
      SENTRY_DSN: "https://global.dsn"
  ios:
    buildConfigurations: [Debug, Profile, Release]   # 3-mode (test Profile)
    buildSettings:                         # GLOBAL build settings
      DEVELOPMENT_TEAM: "TEST123TEAM"
    includes:                              # GLOBAL xcconfig include
      - "Global.xcconfig"
    # projectName: "rnflavorsandbox"       # mở nếu ios/ có >1 .xcodeproj

flavors:
  production:
    app: { name: "Acme" }
    icon: "flavor-assets/prod.png"         # shared icon (cả 2 nền tảng)
    android:
      applicationId: "com.acme.app"
      buildConfigFields:
        API_BASE_URL: "https://api.acme.com"
        MAX_RETRIES: { type: int, value: 5 }      # typed int
        ENABLE_BETA: { type: boolean, value: false }
      resValues:
        string/build_env: "production"
      customConfig:                        # verbatim escape-hatch
        versionCode: 100
    ios:
      bundleId: "com.acme.app"
      variables:
        API_BASE_URL: "https://api.acme.com"

  uat:
    app: { name: "Acme (UAT)" }
    android:
      applicationId: "com.acme.app.uat"
      versionNameSuffix: "-uat"
      manifestPlaceholders:
        deepLinkScheme: "acmeuat"
      buildConfigFields:
        API_BASE_URL: "https://uat.acme.com"
        GRADE: { type: char, value: "B" }         # typed char
      resValues:
        string/build_env: "uat"
        string/brand: "Acme UAT"           # override GLOBAL resValue
      customConfig:
        versionCode: 101
      # explicit adaptive icon (foreground + color bg + monochrome)
      adaptiveIcon:
        foreground: "flavor-assets/uat-fg.png"
        background: "#F5A623"
        monochrome: "flavor-assets/uat-mono.png"
      firebase:
        config: "flavor-assets/firebase/uat/google-services.json"
    ios:
      bundleId: "com.acme.app.uat"
      icon: "flavor-assets/uat-ios.png"    # iOS-only icon override
      buildSettings:
        OTHER_SWIFT_FLAGS: "-DUAT"         # per-flavor build setting
      variables:
        API_BASE_URL: "https://uat.acme.com"
        DEBUG_ONLY: { value: "yes", target: debug }   # per-target variable
      includes:
        - { value: "UatRelease.xcconfig", target: release, optional: true }
      firebase:
        config: "flavor-assets/firebase/uat/GoogleService-Info.plist"

  stag:
    app: { name: "Acme (Stag)" }
    android: { applicationIdSuffix: ".stag" }        # suffix thay vì full id
    ios:     { bundleId: "com.acme.app.stag" }
```

Tạo asset giữ chỗ để icon/firebase không bị skip:

```bash
mkdir -p flavor-assets/firebase/uat
# 4 file PNG vuông ≥1024 (prod.png, uat-fg.png, uat-mono.png, uat-ios.png)
# 2 file firebase placeholder (nội dung gì cũng được khi chỉ test copy)
touch flavor-assets/firebase/uat/google-services.json
touch flavor-assets/firebase/uat/GoogleService-Info.plist
# tạo include giả để #include không vỡ build (tuỳ chọn)
```

---

## 2. Chế độ A — Bare CLI

### 2.1 Dry-run trước (không ghi gì)

```bash
npx react-native-flavor --dry-run --verbose
```
- ✅ In ra danh sách file *would change*, **không** đụng đĩa.
- ✅ Log `3 flavor(s): production, uat, stag`.

### 2.2 Generate thật

```bash
npx react-native-flavor
cd ios && pod install && cd ..      # build config mới cần Pods
```
✅ Báo các file đã đổi; sinh `.rn-flavor/lockfile.json`.

### 2.3 🔁 Idempotency

```bash
npx react-native-flavor          # chạy lần 2
```
✅ "Already up to date — nothing changed." (hoặc 0 file changed). Mở
`android/app/build.gradle` xác nhận **chỉ 1** block `react-native-flavor:start`.

---

## 3. Kiểm tra STATIC (file sinh ra)

### 3.1 Android — `android/app/build.gradle`
- ✅ Có đúng **1** marker block, nằm **sau** `defaultConfig { }`.
- ✅ `flavorDimensions "env"` + `productFlavors { production / uat / stag }`.
- ✅ `buildFeatures { buildConfig true }` (vì `buildConfigField: true`).
- ✅ `production`: `applicationId "com.acme.app"`, `versionCode 100`,
  `buildConfigField "int", "MAX_RETRIES", "5"`,
  `buildConfigField "boolean", "ENABLE_BETA", "false"`,
  `buildConfigField "String", "SENTRY_DSN", ...` (global), `resValue ... "brand", "Acme"`.
- ✅ `uat`: `versionNameSuffix "-uat"`, `manifestPlaceholders = [deepLinkScheme: "acmeuat"]`,
  `buildConfigField "char", "GRADE", "'B'"`, `resValue ... "brand", "Acme UAT"` (override),
  `resValue ... "build_env", "uat"`, `versionCode 101`.
- ✅ `stag`: `applicationIdSuffix ".stag"` (không có `applicationId`).
- ✅ Mọi flavor có `buildConfigField "String", "FLAVOR", "\"<id>\""`.

### 3.2 Android — bridge + manifest + firebase
- ✅ `AndroidManifest.xml` `<application android:label="@string/app_name">`.
- ✅ `android/app/src/main/java/com/rnflavor/RNFlavorModule.kt` + `RNFlavorPackage.kt`.
- ✅ `MainApplication.kt` có `add(RNFlavorPackage())` + import (best-effort).
- ✅ `android/app/src/uat/google-services.json` (copy từ flavor-assets).

### 3.3 Android — icons (source set per flavor)
- ✅ `android/app/src/production/res/mipmap-*/ic_launcher.png` (+ `_round`) ở 5 mật độ.
- ✅ `production` adaptive (derive từ 1 icon): `ic_launcher_foreground.png` (contain) +
  `ic_launcher_background.png` (solid `#FFFFFF`) + `mipmap-anydpi-v26/ic_launcher.xml`
  **không** có `<monochrome>`.
- ✅ `uat` adaptive (explicit): `ic_launcher_foreground.png` (full-bleed),
  `ic_launcher_background.png` (solid `#F5A623`), `ic_launcher_monochrome.png`, và
  `ic_launcher.xml` **có** `<monochrome ... ic_launcher_monochrome>`.
- ✅ `stag` không có icon → không sinh file icon (dùng icon gốc).

### 3.4 iOS — xcconfig (`ios/flavors/`)
- ✅ Mỗi flavor: `<id>.xcconfig` (common) + `<id>.debug/profile/release.xcconfig` (3 mode).
- ✅ `uat.xcconfig`: `PRODUCT_BUNDLE_IDENTIFIER = com.acme.app.uat`,
  `DISPLAY_NAME = Acme (UAT)`, `FLAVOR = uat`, `API_BASE_URL = https:/$()/uat.acme.com`
  (escape `//`), `ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon-uat`.
- ✅ `uat.debug.xcconfig`: include `Pods-….debug.xcconfig`, `#include "uat.xcconfig"`,
  `#include "Global.xcconfig"` (global), và `DEBUG_ONLY = yes` (per-target debug).
- ✅ `uat.release.xcconfig`: **không** có `DEBUG_ONLY`; **có**
  `#include? "UatRelease.xcconfig"` (optional + target release).
- ✅ `uat.profile.xcconfig`: include `Pods-….release.xcconfig` (Profile→release).

### 3.5 iOS — pbxproj (mở Xcode hoặc grep)
- ✅ Build configs cho mỗi flavor: `Debug-/Profile-/Release-<flavor>` (project + target).
- ✅ `Debug-uat.buildSettings`: `PRODUCT_BUNDLE_IDENTIFIER = com.acme.app.uat`,
  `DEVELOPMENT_TEAM = TEST123TEAM` (global), `OTHER_SWIFT_FLAGS = -DUAT` (flavor),
  `ASSETCATALOG_COMPILER_APPICON_NAME = AppIcon-uat`.
- ✅ `Profile-uat` tồn tại và **clone từ Release** (có bundle id đúng).
- ✅ `RNFlavor.m` trong Sources build phase, path `SOURCE_ROOT` `<App>/RNFlavor.m`.
- ✅ Build phase `react-native-flavor: Copy Firebase config` (vì uat có firebase iOS).

### 3.6 iOS — schemes / plist / podfile / icons
- ✅ `ios/<App>.xcodeproj/xcshareddata/xcschemes/<App>-<flavor>.xcscheme` cho mỗi flavor.
- ✅ `<App>-uat.xcscheme`: Run/Test/Analyze → `Debug-uat`, **Profile → `Profile-uat`**,
  Archive → `Release-uat`.
- ✅ `Info.plist`: `CFBundleDisplayName = $(DISPLAY_NAME)`, `Flavor = $(FLAVOR)`.
- ✅ `Podfile` có block `project '<App>', { 'Debug-uat' => :debug, 'Profile-uat' => :release, ... }`.
- ✅ `ios/<App>/Images.xcassets/AppIcon-uat.appiconset/` (icon-1024.png + Contents.json);
  `production` dùng `prod.png`, `stag` không có set.

### 3.7 JS / DX
- ✅ `src/flavors.ts`: `FLAVORS = ['production','uat','stag']`, `CONFIG` có `name/bundleId/variables`.
  `variables` của production chứa `API_BASE_URL`, `MAX_RETRIES`, `ENABLE_BETA`, `SENTRY_DSN`.
- ✅ `package.json` scripts: `android:production/uat/stag`, `ios:production/uat/stag`, `flavor`.
- ✅ `.vscode/launch.json`: 2 entry/flavor, `type: "node-terminal"` chạy
  `npm run android:<id>` / `npm run ios:<id>` (built-in VS Code, không cần
  extension React Native Tools).

---

## 4. Build & RUN — Android

Cho từng flavor (`production`, `uat`, `stag`):

```bash
npm run android:uat        # = expo run:android --variant uatDebug --app-id com.acme.app.uat
```
- ✅ Build thành công, app cài & mở.
- ✅ **App name** trên launcher = `Acme (UAT)`.
- ✅ **Icon** = icon uat (adaptive, nền cam `#F5A623`).
- ✅ Cài song song: `production` + `uat` + `stag` cùng tồn tại trên 1 máy (id khác nhau).
- ✅ `stag` có package `com.acme.app.stag` (suffix).

Release/AAB (spot-check 1 flavor):
```bash
cd android && ./gradlew assembleUatRelease   # hoặc bundleUatRelease
```
✅ Tạo APK/AAB không lỗi.

---

## 5. Build & RUN — iOS

```bash
npm run ios:uat            # = expo run:ios --scheme Acme-uat --configuration Debug-uat
```
- ✅ Build thành công, app mở trên simulator.
- ✅ **Display name** = `Acme (UAT)`; **icon** = uat.
- ✅ Cài song song production/uat/stag (bundle id khác nhau).
- ✅ (Có firebase) `GoogleService-Info.plist` của uat được copy vào `.app` khi config `*-uat`.

Profile/Archive (spot-check):
- Mở Xcode → chọn scheme `Acme-uat` → **Product ▸ Profile** → ✅ dùng config `Profile-uat`.
- **Product ▸ Archive** → ✅ dùng `Release-uat`.

---

## 6. Kiểm tra RUNTIME (JS đọc flavor)

Tạm thêm vào màn hình chính:

```tsx
import { Flavor } from './src/flavors';
// ...
<Text>flavor = {Flavor.current}</Text>
<Text>api = {Flavor.config.variables.API_BASE_URL}</Text>
<Text>isUat = {String(Flavor.is('uat'))}</Text>
```

Chạy lần lượt từng flavor (Android & iOS):
- ✅ `Flavor.current` khớp flavor đang build (`uat`, `production`, `stag`).
- ✅ `Flavor.config.variables.API_BASE_URL` đúng URL theo flavor.
- ✅ `Flavor.is('uat')` đúng true/false.
- ✅ Android đọc qua `BuildConfig.FLAVOR`; iOS đọc qua Info.plist `Flavor` — cả 2 ra giống nhau.

> Nếu Android trả rỗng: kiểm tra `RNFlavorPackage()` đã được add trong `MainApplication`.

---

## 7. CLI flags

| Lệnh | ✅ Kỳ vọng |
|---|---|
| `npx react-native-flavor --help` | In help. |
| `npx react-native-flavor --version` | In version `0.1.0`. |
| `npx react-native-flavor --platforms android` | Chỉ chạy processor android + common; iOS bỏ qua. |
| `npx react-native-flavor --platforms ios` | Ngược lại. |
| `npx react-native-flavor -p android:gradle,js:flavors` | Chỉ chạy 2 processor đó. |
| `npx react-native-flavor --force` | Rebuild cả block/pbxproj config dù đã tồn tại. |
| `npx react-native-flavor -c custom/flavors.json` | Đọc config từ path chỉ định. |
| `npx react-native-flavor --dry-run` | Không ghi đĩa. |

Thêm: kiểm `flavors.yml`, `flavors.json`, và block `reactNativeFlavor` trong
`package.json` đều được auto-discover (đổi tên file lần lượt để test).

---

## 8. Validation (phải BÁO LỖI) ⛔

Sửa config tạm để kiểm mỗi rule (exit code ≠ 0, message rõ ràng):

| Tình huống | ⛔ Kỳ vọng |
|---|---|
| flavor id `Debug` / `release` / `profile` | "reserved" |
| flavor id `My App` (có hoa/space) | "must match [a-z][a-z0-9]*" |
| thiếu `app.name` | "missing required field `app.name`" |
| thiếu cả `applicationId` lẫn `applicationIdSuffix` | báo thiếu |
| có **cả** `applicationId` và `applicationIdSuffix` | "pick one" |
| thiếu `ios.bundleId` | báo thiếu |
| 2 flavor trùng `applicationId` | "Duplicate android.applicationId" |
| 2 flavor trùng `ios.bundleId` | "Duplicate ios.bundleId" |
| không có config file | hướng dẫn tạo `flavors.yaml` |

---

## 9. Chế độ B — Expo config plugin (CNG)

Trong `app.json`/`app.config.js`:
```jsonc
{ "expo": { "plugins": [["react-native-flavor", { "config": "flavors.yaml" }]] } }
```

```bash
npx expo prebuild --clean       # xoá ios/android rồi sinh lại
cd ios && pod install && cd ..
```

- ✅ Sau `--clean`, mọi patch native (productFlavors, build configs, schemes, xcconfig,
  bridge, firebase phase, icons, `src/flavors.ts`) **được áp lại** — tức là static check
  §3.1–§3.7 vẫn đạt (trừ `scripts:package` và `.vscode/launch.json` — 2 cái này
  **chỉ chạy ở bare CLI**, plugin không sinh; xác nhận đúng như vậy).
- ✅ Build/run §4–§6 lặp lại pass.
- 🔁 Chạy `expo prebuild --clean` lần nữa → kết quả y hệt (idempotent qua CNG).

---

## 10. Regenerate / thay đổi config

- Đổi `uat.app.name` → "Acme QA", chạy lại generator → ✅ chỉ `app_name`/`DISPLAY_NAME`
  đổi, không nhân đôi block.
- Thêm flavor `dev`, chạy lại → ✅ có thêm productFlavor/scheme/xcconfig/script cho `dev`.
- Xoá flavor `stag` khỏi config, chạy lại → kiểm `.rn-flavor/lockfile.json` ghi nhận
  (lưu ý: orphan cleanup tự động chưa làm — file cũ của `stag` có thể còn; dọn tay nếu cần).

---

## 11. Ma trận coverage (tick khi xong)

### Android
- [ ] flavorDimensions / productFlavors / FLAVOR buildConfigField
- [ ] applicationId / applicationIdSuffix (stag) / versionNameSuffix
- [ ] manifestPlaceholders
- [ ] buildConfigFields: String / int / boolean / char
- [ ] global resValues + per-flavor override
- [ ] global buildConfigFields
- [ ] customConfig (versionCode verbatim)
- [ ] firebase google-services.json copy
- [ ] icon (legacy mipmaps + adaptive derive)
- [ ] adaptiveIcon explicit (fg + color bg + monochrome XML)
- [ ] manifest app_name label
- [ ] bridge module + MainApplication registration

### iOS
- [ ] xcconfig common + per-mode wrappers (escape `//`)
- [ ] Debug/Release build configs (clone)
- [ ] Profile mode (clone từ Release, scheme ProfileAction, podfile :release)
- [ ] PRODUCT_BUNDLE_IDENTIFIER override trong buildSettings
- [ ] global buildSettings + per-flavor buildSettings
- [ ] global includes + per-flavor includes (optional + target)
- [ ] per-target variables (debug-only)
- [ ] schemes (Run/Test/Profile/Archive đúng config)
- [ ] Info.plist DISPLAY_NAME + Flavor
- [ ] podfile mapping
- [ ] firebase plist copy + Run Script phase
- [ ] icon AppIcon-<flavor>.appiconset + appicon override
- [ ] bridge RNFlavor.m/.h trong target

### Chung
- [ ] flavors.ts (current/config/is/configFor + variables merge)
- [ ] scripts:package
- [ ] ide:vscode
- [ ] CLI: dry-run / force / platforms / processors / config / help / version
- [ ] config discovery: yaml/yml/json/package.json
- [ ] validation (9 case ở §8)
- [ ] idempotency (bare + CNG)
- [ ] cài song song nhiều flavor trên 1 thiết bị
- [ ] runtime đọc đúng flavor trên cả Android & iOS

---

## 12. Ghi chú giới hạn đã biết (không phải bug)
- `react-native-config` runtime backend: chưa implement (chỉ `native-module`).
- React Native CLI (non-Expo): script sinh ra giả định lệnh Expo.
- IntelliJ/Android Studio run config: chưa sinh (chỉ VSCode).
- Plugin Expo không sinh `scripts:package` / `.vscode/launch.json`.
- Launch screen per-flavor & macOS/Huawei: ngoài phạm vi.
- Orphan cleanup khi xoá flavor: chưa tự động.
