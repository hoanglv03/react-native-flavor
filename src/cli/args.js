'use strict';

/**
 * Tiny zero-dependency argv parser for the flags in spec §5.1.
 * Supports: --flag, --opt value, --opt=value, -f, -v.
 */
function parseArgs(argv) {
  const out = {
    config: null,
    processors: [],
    platforms: [],
    dryRun: false,
    force: false,
    verbose: false,
    help: false,
    version: false,
  };

  const list = (v) =>
    String(v)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);

  for (let i = 0; i < argv.length; i++) {
    let arg = argv[i];
    let inlineVal = null;
    const eq = arg.indexOf('=');
    if (arg.startsWith('--') && eq !== -1) {
      inlineVal = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    const next = () => (inlineVal != null ? inlineVal : argv[++i]);

    switch (arg) {
      case '--config':
      case '-c':
        out.config = next();
        break;
      case '--processors':
      case '-p':
        out.processors = list(next());
        break;
      case '--platforms':
        out.platforms = list(next());
        break;
      case '--dry-run':
        out.dryRun = true;
        break;
      case '--force':
      case '-f':
        out.force = true;
        break;
      case '--verbose':
      case '-v':
        out.verbose = true;
        break;
      case '--help':
      case '-h':
        out.help = true;
        break;
      case '--version':
      case '-V':
        out.version = true;
        break;
      default:
        // ignore unknown / positional
        break;
    }
  }
  return out;
}

const HELP = `react-native-flavor — generate React Native flavors (Expo CLI)

Usage:
  npx react-native-flavor [options]

Options:
  -c, --config <path>      Path to config (default: auto-detect flavors.yaml/json)
  -p, --processors <list>  Run only these processors (comma-separated)
                           e.g. android:gradle,js:flavors
      --platforms <list>   android,ios (default: both)
      --dry-run            Show what would change without writing
  -f, --force              Overwrite even when managed blocks already exist
  -v, --verbose            Verbose logging
  -h, --help               Show this help
  -V, --version            Print version

Processors (in order):
  android:gradle  android:manifest  android:firebase  native:bridge
  ios:xcconfig    ios:buildConfigs  ios:schemes  ios:plist  ios:podfile
  js:flavors      scripts:package   ide:vscode

Docs: https://www.npmjs.com/package/react-native-flavor
`;

module.exports = { parseArgs, HELP };
