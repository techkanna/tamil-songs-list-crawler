const fs = require('fs/promises');
const path = require('path');

function printUsageAndExit() {
  const usage = [
    'Usage: node group-by-slug.js --in <mp3-urls.json> [--out grouped.json] [--by filename|parent|segment|regex|query] [--segment-index N] [--regex PATTERN] [--regex-group 1] [--query NAME] [--case-sensitive] [--categories-songs --ignore-prefix <urlOrPath>]',
    '',
    'Examples:',
    '  node group-by-slug.js --in mp3-urls.json',
    '  node group-by-slug.js --in mp3-urls.json --by parent --out grouped-by-parent.json',
    '  node group-by-slug.js --in mp3-urls.json --by segment --segment-index 2',
    "  node group-by-slug.js --in mp3-urls.json --by regex --regex '^(.*?)-\\d+$' --regex-group 1",
    '  node group-by-slug.js --in mp3-urls.json --by query --query track',
    '  node group-by-slug.js --in mp3-urls.json --categories-songs --ignore-prefix http://www.friendstamilmp3.in/songs2 --out categories-songs.json',
  ].join('\n');
  console.error(usage);
  process.exit(1);
}

function parseArgs(argv) {
  const args = {
    inputPath: undefined,
    outputPath: undefined,
    by: 'filename', // filename | parent | segment | regex | query
    segmentIndex: undefined,
    regex: undefined,
    regexGroup: 1,
    queryName: undefined,
    caseSensitive: false,
    categoriesSongs: false,
    ignorePrefix: undefined,
  };
  for (let i = 2; i < argv.length; i += 1) {
    const token = argv[i];
    const next = argv[i + 1];
    switch (token) {
      case '--in':
      case '--input':
        args.inputPath = next; i += 1; break;
      case '--out':
      case '--output':
        args.outputPath = next; i += 1; break;
      case '--by':
        args.by = String(next || '').toLowerCase(); i += 1; break;
      case '--segment-index':
        args.segmentIndex = Number(next); i += 1; break;
      case '--regex':
        args.regex = next; i += 1; break;
      case '--regex-group':
        args.regexGroup = Number(next); i += 1; break;
      case '--query':
        args.queryName = next; i += 1; break;
      case '--case-sensitive':
        args.caseSensitive = true; break;
      case '--categories-songs':
        args.categoriesSongs = true; break;
      case '--ignore-prefix':
        args.ignorePrefix = next; i += 1; break;
      case '--help':
      case '-h':
        printUsageAndExit();
        break;
      default:
        if (!args.inputPath && !token.startsWith('--')) {
          args.inputPath = token;
        } else {
          console.error(`Unknown argument: ${token}`);
          printUsageAndExit();
        }
    }
  }
  if (!args.inputPath) printUsageAndExit();
  if (!['filename', 'parent', 'segment', 'regex', 'query'].includes(args.by)) args.by = 'filename';
  if (args.by === 'segment' && (!Number.isFinite(args.segmentIndex) || args.segmentIndex < 0)) {
    console.error('When --by segment, you must pass a non-negative --segment-index.');
    process.exit(1);
  }
  if (args.by === 'regex' && !args.regex) {
    console.error('When --by regex, you must pass --regex PATTERN and optional --regex-group.');
    process.exit(1);
  }
  if (args.by === 'query' && !args.queryName) {
    console.error('When --by query, you must pass --query NAME.');
    process.exit(1);
  }
  if (args.categoriesSongs && !args.ignorePrefix) {
    console.error('When --categories-songs, you must pass --ignore-prefix <urlOrPath> to strip the common prefix.');
    process.exit(1);
  }
  return args;
}

function defaultOutputPath(inputPath, by) {
  const base = path.basename(inputPath, path.extname(inputPath));
  const now = new Date();
  const yyyy = String(now.getFullYear());
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const HH = String(now.getHours()).padStart(2, '0');
  const MM = String(now.getMinutes()).padStart(2, '0');
  const SS = String(now.getSeconds()).padStart(2, '0');
  const stamp = `${yyyy}${mm}${dd}-${HH}${MM}${SS}`;
  return `${base}-grouped-by-${by}-${stamp}.json`;
}

function slugify(input, caseSensitive) {
  let s = String(input || '');
  try { s = decodeURIComponent(s); } catch {}
  if (!caseSensitive) s = s.toLowerCase();
  s = s.replace(/[^a-z0-9]+/gi, '-');
  s = s.replace(/-+/g, '-');
  s = s.replace(/^-|-$/g, '');
  return s || 'unknown';
}

function getFilenameStem(url) {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    const last = parts.length ? parts[parts.length - 1] : '';
    const noExt = last.replace(/\.[a-z0-9]+$/i, '');
    return noExt || last || url;
  } catch {
    const pathname = url.split('?')[0];
    const last = pathname.split('/').filter(Boolean).pop() || '';
    return last.replace(/\.[a-z0-9]+$/i, '') || last || url;
  }
}

function getParentDir(url) {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    return parts.length >= 2 ? parts[parts.length - 2] : '';
  } catch {
    const parts = url.split('?')[0].split('/').filter(Boolean);
    return parts.length >= 2 ? parts[parts.length - 2] : '';
  }
}

function getSegment(url, idx) {
  try {
    const u = new URL(url);
    const parts = u.pathname.split('/').filter(Boolean);
    return parts[idx] || '';
  } catch {
    const parts = url.split('?')[0].split('/').filter(Boolean);
    return parts[idx] || '';
  }
}

function getQueryValue(url, name) {
  try {
    const u = new URL(url);
    return u.searchParams.get(name) || '';
  } catch {
    const q = url.split('?')[1] || '';
    for (const pair of q.split('&')) {
      const [k, v] = pair.split('=');
      if (k === name) return decodeURIComponent(v || '');
    }
    return '';
  }
}

function getRegexGroup(url, pattern, groupIdx) {
  const re = new RegExp(pattern);
  const m = re.exec(url);
  return (m && m[groupIdx] != null) ? m[groupIdx] : '';
}

function extractSlug(url, args) {
  switch (args.by) {
    case 'parent':
      return slugify(getParentDir(url), args.caseSensitive);
    case 'segment':
      return slugify(getSegment(url, args.segmentIndex), args.caseSensitive);
    case 'regex':
      return slugify(getRegexGroup(url, args.regex, Number(args.regexGroup) || 1), args.caseSensitive);
    case 'query':
      return slugify(getQueryValue(url, args.queryName), args.caseSensitive);
    case 'filename':
    default:
      return slugify(getFilenameStem(url), args.caseSensitive);
  }
}

function normalizeIgnorePrefix(ignorePrefix) {
  if (!ignorePrefix) return undefined;
  try {
    if (/^https?:\/\//i.test(ignorePrefix)) {
      const u = new URL(ignorePrefix);
      let p = u.pathname || '/';
      if (!p.startsWith('/')) p = '/' + p;
      if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
      return p;
    }
  } catch {}
  let p = ignorePrefix;
  if (!p.startsWith('/')) p = '/' + p;
  if (p.length > 1 && p.endsWith('/')) p = p.slice(0, -1);
  return p;
}

function stripPrefixFromPathname(pathname, prefixPath) {
  if (!prefixPath) return null;
  if (!pathname.startsWith('/')) pathname = '/' + pathname;
  if (pathname === prefixPath) return '';
  if (pathname.startsWith(prefixPath + '/')) return pathname.slice(prefixPath.length + 1);
  return null;
}

function buildCategoriesSongs(urls, args) {
  const prefixPath = normalizeIgnorePrefix(args.ignorePrefix);
  const groups = Object.create(null);
  for (let i = 0; i < urls.length; i += 1) {
    const url = urls[i];
    if (typeof url !== 'string') continue;
    let pathname;
    try {
      const u = new URL(url);
      pathname = u.pathname || '';
    } catch {
      pathname = url.split('?')[0];
    }
    const remainder = stripPrefixFromPathname(pathname, prefixPath);
    if (remainder == null) {
      // skip URLs that do not match the common prefix
      continue;
    }
    const parts = remainder.split('/').filter(Boolean);
    if (parts.length < 2) continue; // need at least category and filename
    const categoryRaw = parts[0];
    const filenameRaw = parts[parts.length - 1];
    let categoryDecoded = '';
    try { categoryDecoded = decodeURIComponent(categoryRaw); } catch { categoryDecoded = categoryRaw; }
    const category = slugify(categoryDecoded, args.caseSensitive);
    if (!groups[category]) groups[category] = [];
    const arr = groups[category];
    if (!arr.includes(filenameRaw)) arr.push(filenameRaw);
  }
  const result = Object.keys(groups).sort().map((key) => ({ category: key, songs: groups[key] }));
  return result;
}

async function main() {
  const args = parseArgs(process.argv);
  const inputPath = args.inputPath;
  const outputPath = args.outputPath || (args.categoriesSongs ? (() => {
    const base = path.basename(inputPath, path.extname(inputPath));
    const now = new Date();
    const yyyy = String(now.getFullYear());
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const HH = String(now.getHours()).padStart(2, '0');
    const MM = String(now.getMinutes()).padStart(2, '0');
    const SS = String(now.getSeconds()).padStart(2, '0');
    const stamp = `${yyyy}${mm}${dd}-${HH}${MM}${SS}`;
    return `${base}-categories-songs-${stamp}.json`;
  })() : defaultOutputPath(inputPath, args.by));

  const raw = await fs.readFile(inputPath, 'utf8');
  let urls;
  try {
    urls = JSON.parse(raw);
  } catch (err) {
    console.error(`Failed to parse JSON array from ${inputPath}: ${err && err.message ? err.message : String(err)}`);
    process.exit(1);
  }
  if (!Array.isArray(urls)) {
    console.error(`Input file must be a JSON array of URLs. Got: ${typeof urls}`);
    process.exit(1);
  }

  if (args.categoriesSongs) {
    const result = buildCategoriesSongs(urls, args);
    await fs.writeFile(outputPath, JSON.stringify(result, null, 2), 'utf8');
    console.log(`Saved ${result.length} categories to ${outputPath}`);
  } else {
    const groups = Object.create(null);
    for (let i = 0; i < urls.length; i += 1) {
      const url = urls[i];
      if (typeof url !== 'string') continue;
      const key = extractSlug(url, args);
      if (!groups[key]) groups[key] = [];
      const arr = groups[key];
      if (arr.length === 0 || arr[arr.length - 1] !== url) {
        if (!arr.includes(url)) arr.push(url);
      }
    }
    await fs.writeFile(outputPath, JSON.stringify(groups, null, 2), 'utf8');
    console.log(`Saved groups (${Object.keys(groups).length}) to ${outputPath}`);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err && err.stack ? err.stack : String(err));
    process.exit(1);
  });
}

module.exports = { extractSlug };


