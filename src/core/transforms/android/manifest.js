'use strict';

/**
 * Ensure the <application> label points at @string/app_name so each flavor's
 * resValue/strings.xml controls the visible name (spec §6.3). Pure function on
 * the manifest XML string.
 *
 * Conservative: only rewrites the `android:label` of the <application> tag;
 * leaves activity labels and everything else untouched.
 */
function ensureAppLabel(contents) {
  // Find the opening <application ...> tag (may span multiple lines).
  const appTagRe = /<application\b[^>]*>/m;
  const match = contents.match(appTagRe);
  if (!match) return contents;

  let tag = match[0];

  if (/android:label\s*=/.test(tag)) {
    if (/android:label\s*=\s*"@string\/app_name"/.test(tag)) {
      return contents; // already correct
    }
    tag = tag.replace(
      /android:label\s*=\s*"[^"]*"/,
      'android:label="@string/app_name"'
    );
  } else {
    // Inject the attribute right after `<application`.
    tag = tag.replace(/<application\b/, '<application android:label="@string/app_name"');
  }

  return contents.replace(appTagRe, tag);
}

module.exports = { ensureAppLabel };
