const fs = require('fs/promises');
const path = require('path');

function printUsageAndExit() {
  const usage = [
    'Usage: node extract-mp3.js --in <crawl.json> [--out mp3-urls.json] [--format json|txt]',
    '',
    'Examples:',
    '  node extract-mp3.js --in crawl-site.json',
    '  node extract-mp3.js --in crawl-site.json --out mp3-urls.json',
    '  node extract-mp3.js --in crawl-site.json --out mp3-urls.txt --format txt',
  ].join('\n');
  console.error(usage);
  process.exit(1);
}

function parseArgs(argv) {
  const args = {
    inputPath: undefined,
    outputPath: undefined,
    format: 'json', // 'json' | 'txt'
  };
  for (let i = 2; i < argv.length; i += 1) {
    const token = argv[i];
    const next = argv[i + 1];
    switch (token) {
      case '--in':
      case '--input':
        args.inputPath = next;
        i += 1;
        break;
      case '--out':
      case '--output':
        args.outputPath = next;
        i += 1;
        break;
      case '--format':
        args.format = String(next || '').toLowerCase();
        i += 1;
        break;
      case '--help':
      case '-h':
        printUsageAndExit();
        break;
      default:
        // tolerate positional first arg as input path
        if (!args.inputPath && !token.startsWith('--')) {
          args.inputPath = token;
        } else {
          console.error(`Unknown argument: ${token}`);
          printUsageAndExit();
        }
    }
  }
  if (!args.inputPath) {
    printUsageAndExit();
  }
  if (args.format !== 'json' && args.format !== 'txt') {
    args.format = 'json';
  }
  return args;
}

function defaultOutputPath(inputPath, format) {
  const base = path.basename(inputPath, path.extname(inputPath));
  const now = new Date();
  const yyyy = String(now.getFullYear());
  const mm = String(now.getMonth() + 1).padStart(2, '0');
  const dd = String(now.getDate()).padStart(2, '0');
  const HH = String(now.getHours()).padStart(2, '0');
  const MM = String(now.getMinutes()).padStart(2, '0');
  const SS = String(now.getSeconds()).padStart(2, '0');
  const stamp = `${yyyy}${mm}${dd}-${HH}${MM}${SS}`;
  const ext = format === 'txt' ? '.txt' : '.json';
  return `${base}-mp3-${stamp}${ext}`;
}

function isMp3Url(url) {
  return /\.mp3(?:[?#].*)?$/i.test(url);
}

function collectMp3UrlsFromTree(root) {
  const urls = new Set();
  const stack = Array.isArray(root) ? [...root] : [root];
  while (stack.length > 0) {
    const node = stack.pop();
    if (!node || typeof node !== 'object') continue;
    const u = node.url;
    if (typeof u === 'string' && isMp3Url(u)) {
      urls.add(u);
    }
    const children = node.children;
    if (Array.isArray(children) && children.length > 0) {
      for (let i = 0; i < children.length; i += 1) {
        stack.push(children[i]);
      }
    }
  }
  return Array.from(urls);
}

async function main() {
  const args = parseArgs(process.argv);
  const inputPath = args.inputPath;
  const format = args.format;
  const outputPath = args.outputPath || defaultOutputPath(inputPath, format);

  const raw = await fs.readFile(inputPath, 'utf8');
  let json;
  try {
    json = JSON.parse(raw);
  } catch (err) {
    console.error(`Failed to parse JSON from ${inputPath}: ${err && err.message ? err.message : String(err)}`);
    process.exit(1);
  }

  const mp3Urls = collectMp3UrlsFromTree(json);

  if (format === 'txt') {
    const content = mp3Urls.join('\n') + (mp3Urls.length ? '\n' : '');
    await fs.writeFile(outputPath, content, 'utf8');
  } else {
    await fs.writeFile(outputPath, JSON.stringify(mp3Urls, null, 2), 'utf8');
  }
  console.log(`Saved ${mp3Urls.length} mp3 URLs to ${outputPath}`);
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err && err.stack ? err.stack : String(err));
    process.exit(1);
  });
}

module.exports = { collectMp3UrlsFromTree };


