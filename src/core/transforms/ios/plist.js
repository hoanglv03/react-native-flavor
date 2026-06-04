'use strict';

/**
 * Patch Info.plist so the display name + flavor resolve from xcconfig at build
 * time (spec §7.4):
 *   CFBundleDisplayName = $(DISPLAY_NAME)
 *   Flavor             = $(FLAVOR)      <- read by the native bridge
 *
 * Two entry points:
 *  - `setPlistKeys(obj)`     mutate a parsed plist object (Expo withInfoPlist)
 *  - `patchPlistXml(string)` regex-patch raw Info.plist XML (CLI bare mode)
 */

const KEYS = {
  CFBundleDisplayName: '$(DISPLAY_NAME)',
  Flavor: '$(FLAVOR)',
};

function setPlistKeys(plistObj) {
  return { ...plistObj, ...KEYS };
}

function upsertPlistKey(xml, key, value) {
  const keyRe = new RegExp(
    `(<key>${key}</key>\\s*)<string>[^<]*</string>`,
    'm'
  );
  if (keyRe.test(xml)) {
    return xml.replace(keyRe, `$1<string>${value}</string>`);
  }
  // Insert before the closing </dict> of the root dictionary.
  const lastDict = xml.lastIndexOf('</dict>');
  if (lastDict === -1) return xml;
  const insertion = `\t<key>${key}</key>\n\t<string>${value}</string>\n`;
  return xml.slice(0, lastDict) + insertion + xml.slice(lastDict);
}

function patchPlistXml(xml) {
  let out = xml;
  for (const [key, value] of Object.entries(KEYS)) {
    out = upsertPlistKey(out, key, value);
  }
  return out;
}

module.exports = { setPlistKeys, patchPlistXml, KEYS };
