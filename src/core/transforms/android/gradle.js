'use strict';

const { upsertBlock, removeBlock } = require('../../utils/marker');

/* Escape a JS string for embedding inside a Groovy double-quoted literal. */
function groovyString(value) {
  return String(value).replace(/\\/g, '\\\\').replace(/"/g, '\\"');
}

/* A buildConfigField string value must itself be a quoted Groovy expression. */
function buildConfigFieldValue(raw) {
  const s = String(raw);
  // If the author already wrapped it (e.g. '"https://..."'), pass through.
  if (/^".*"$/.test(s)) return `"\\"${groovyString(s.slice(1, -1))}\\""`;
  return `"\\"${groovyString(s)}\\""`;
}

/**
 * Render the 3rd argument of `buildConfigField "<type>", "<name>", <expr>`.
 * The arg is always a Groovy string whose *contents* are the literal Java code:
 *   String  -> "\"value\""      (quoted)
 *   char    -> "'c'"            (single-quoted)
 *   int/long/double/float/boolean -> "value"  (bare literal)
 */
function buildConfigFieldExpr(type, value) {
  const t = String(type || 'String');
  if (t === 'String') return buildConfigFieldValue(value);
  if (t === 'char') return `"'${groovyString(value)}'"`;
  return `"${groovyString(value)}"`;
}

function indentLines(text, pad) {
  return text
    .split('\n')
    .map((l) => (l.length ? pad + l : l))
    .join('\n');
}

/** Split a resValue key "string/app_name" → { type, name }. */
function parseResValueKey(key) {
  const idx = key.indexOf('/');
  if (idx === -1) return { type: 'string', name: key };
  return { type: key.slice(0, idx), name: key.slice(idx + 1) };
}

/**
 * Render a single `<flavor> { ... }` Groovy block.
 */
function renderFlavor(config, flavor) {
  const dim = config.app.android.flavorDimensions;
  const a = flavor.android;
  const lines = [`${flavor.id} {`, `    dimension "${dim}"`];

  if (a.applicationId) {
    lines.push(`    applicationId "${groovyString(a.applicationId)}"`);
  }
  if (a.applicationIdSuffix) {
    lines.push(`    applicationIdSuffix "${groovyString(a.applicationIdSuffix)}"`);
  }
  if (a.versionNameSuffix) {
    lines.push(`    versionNameSuffix "${groovyString(a.versionNameSuffix)}"`);
  }

  // manifestPlaceholders = [k: "v", ...]
  const ph = Object.entries(a.manifestPlaceholders || {});
  if (ph.length) {
    const entries = ph
      .map(([k, v]) => `${k}: "${groovyString(v)}"`)
      .join(', ');
    lines.push(`    manifestPlaceholders = [${entries}]`);
  }

  // resValues: default app_name from app.name, then global app-level, then
  // per-flavor (later entries win on key collision).
  const resValues = {
    'string/app_name': flavor.app.name,
    ...(config.app.android.resValues || {}),
    ...(a.resValues || {}),
  };
  for (const [key, value] of Object.entries(resValues)) {
    const { type, name } = parseResValueKey(key);
    lines.push(
      `    resValue "${type}", "${name}", "${groovyString(value)}"`
    );
  }

  // buildConfigField: auto FLAVOR + global app-level + per-flavor (flavor wins).
  if (config.app.android.buildConfigField) {
    lines.push(
      `    buildConfigField "String", "FLAVOR", "\\"${flavor.id}\\""`
    );
  }
  const fields = {
    ...(config.app.android.buildConfigFields || {}),
    ...(a.buildConfigFields || {}),
  };
  for (const [key, field] of Object.entries(fields)) {
    lines.push(
      `    buildConfigField "${field.type}", "${key}", ${buildConfigFieldExpr(field.type, field.value)}`
    );
  }

  // customConfig: arbitrary `key value` lines injected verbatim (escape-hatch).
  for (const [key, value] of Object.entries(a.customConfig || {})) {
    lines.push(`    ${key} ${value}`);
  }

  lines.push('}');
  return lines.join('\n');
}

/**
 * Build the body that lives inside the managed marker block (no `android {}`
 * wrapper — the block is injected *inside* the existing `android { }`).
 */
function renderFlavorsBody(config) {
  const dim = config.app.android.flavorDimensions;
  const parts = [];

  // AGP 8 requires buildConfig to be enabled explicitly (spec §6.1 / §12).
  if (config.app.android.buildConfigField) {
    parts.push('buildFeatures {\n    buildConfig true\n}');
  }

  parts.push(`flavorDimensions "${dim}"`);

  const flavorBlocks = config.flavorIds
    .map((id) => indentLines(renderFlavor(config, config.flavors[id]), '    '))
    .join('\n');

  parts.push(`productFlavors {\n${flavorBlocks}\n}`);

  return parts.join('\n\n');
}

/**
 * Index just past the closing `}` of the `defaultConfig { ... }` block, or -1.
 * Brace-matched so nested blocks (ndk {}, vectorDrawables {}, ...) are handled.
 */
function defaultConfigEnd(src) {
  const m = /defaultConfig\s*\{/.exec(src);
  if (!m) return -1;
  let depth = 0;
  for (let i = m.index + m[0].length - 1; i < src.length; i++) {
    if (src[i] === '{') depth++;
    else if (src[i] === '}' && --depth === 0) return i + 1;
  }
  return -1;
}

/**
 * Read the base `applicationId` from the `defaultConfig { }` block (falls back
 * to the first `applicationId` anywhere). Used to compute the launch id of a
 * flavor that only sets `applicationIdSuffix` (so `--app-id` can be passed to
 * `expo run:android`).
 */
function readDefaultApplicationId(contents) {
  const dc = /defaultConfig\s*\{/.exec(contents);
  if (dc) {
    const end = defaultConfigEnd(contents);
    const region = contents.slice(dc.index, end === -1 ? contents.length : end);
    const m = /applicationId\s+["']([^"']+)["']/.exec(region);
    if (m) return m[1];
  }
  const any = /applicationId\s+["']([^"']+)["']/.exec(contents);
  return any ? any[1] : null;
}

/** Index just past the opening `{` of the top-level `android {`. */
function androidBraceEnd(src) {
  const m = /(^|\n)([ \t]*android\s*\{)/.exec(src);
  if (!m) {
    throw new Error(
      'Could not find a top-level `android { }` block in build.gradle. ' +
        'Is this android/app/build.gradle of a React Native project?'
    );
  }
  return m.index + m[0].length;
}

/**
 * Inject (or regenerate) the productFlavors marker block *inside* the top-level
 * `android { }` block of an app/build.gradle (Groovy). Pure function.
 *
 * The block is placed *after* `defaultConfig { }` on purpose: Expo CLI's
 * `getApplicationIdAsync` reads the FIRST `applicationId` in build.gradle to
 * figure out the app's package. If a flavor's `applicationId` appears before
 * `defaultConfig`'s, Expo mistakes it for the base package and launches the
 * wrong activity (`<flavorId>/.MainActivity` → class does not exist). We strip
 * any existing managed block first so re-running also *repositions* a block
 * that an older version injected at the top.
 *
 * @param {string} contents  current build.gradle contents
 * @param {object} config    normalized config
 * @returns {string} new contents
 */
function injectProductFlavors(contents, config) {
  const body = renderFlavorsBody(config);

  // Strip any prior block + collapse leftover blank lines so the pre-insert
  // state is canonical (keeps the operation idempotent across repositioning).
  const stripped = removeBlock(contents, '//').replace(/\n{3,}/g, '\n\n');

  return upsertBlock(stripped, body, {
    comment: '//',
    indent: '    ', // nest inside the top-level `android { }`
    insert(src, block) {
      const dc = defaultConfigEnd(src);
      const anchor = dc !== -1 ? dc : androidBraceEnd(src);
      // Re-derive head/tail by trimming so the result is identical regardless
      // of how much whitespace the strip left behind (idempotency).
      const head = src.slice(0, anchor).replace(/\s*$/, '');
      const tail = src.slice(anchor).replace(/^\n+/, '');
      return `${head}\n\n${block}\n\n${tail}`;
    },
  });
}

module.exports = {
  injectProductFlavors,
  renderFlavorsBody,
  renderFlavor,
  groovyString,
  buildConfigFieldExpr,
  readDefaultApplicationId,
};
