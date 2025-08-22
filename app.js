const { fetch } = require('undici');
const cheerio = require('cheerio');
const fs = require('fs/promises');
const fsSync = require('fs');

function printUsageAndExit() {
  const usage = [
    'Usage: node app.js --url <startUrl> [--max-depth 2] [--concurrency 8] [--page-limit 200] [--timeout-ms 15000] [--external] [--out result.json] [--stream]',
    '',
    'Examples:',
    '  node app.js --url https://example.com',
    '  node app.js --url https://example.com --max-depth 2 --concurrency 10 --page-limit 100',
    '  node app.js --url https://example.com --external --out crawl.json',
    '  node app.js --url https://example.com --stream --out crawl.ndjson',
  ].join('\n');
  console.error(usage);
  process.exit(1);
}

function parseArgs(argv) {
  const args = {
    url: undefined,
    maxDepth: Infinity,
    concurrency: 8,
    pageLimit: Infinity,
    timeoutMs: 15000,
    allowExternal: true,
    outputPath: undefined,
    stream: false,
  };
  for (let i = 2; i < argv.length; i += 1) {
    const token = argv[i];
    const next = argv[i + 1];
    switch (token) {
      case '--url':
        args.url = next;
        i += 1;
        break;
      case '--max-depth':
        args.maxDepth = Number(next);
        i += 1;
        break;
      case '--concurrency':
        args.concurrency = Number(next);
        i += 1;
        break;
      case '--page-limit':
        args.pageLimit = Number(next);
        i += 1;
        break;
      case '--timeout-ms':
        args.timeoutMs = Number(next);
        i += 1;
        break;
      case '--out':
      case '--output':
        args.outputPath = next;
        i += 1;
        break;
      case '--external':
        args.allowExternal = true;
        break;
      case '--stream':
        args.stream = true;
        break;
      case '--help':
      case '-h':
        printUsageAndExit();
        break;
      default:
        // Support positional first arg as URL
        if (!args.url && /^https?:\/\//i.test(token)) {
          args.url = token;
        } else {
          console.error(`Unknown argument: ${token}`);
          printUsageAndExit();
        }
    }
  }
  if (!args.url) {
    printUsageAndExit();
  }
  if (!Number.isFinite(args.maxDepth) || args.maxDepth < 0) args.maxDepth = 2;
  if (!Number.isFinite(args.concurrency) || args.concurrency < 1) args.concurrency = 8;
  if (!Number.isFinite(args.pageLimit) || args.pageLimit < 1) args.pageLimit = 200;
  if (!Number.isFinite(args.timeoutMs) || args.timeoutMs < 1) args.timeoutMs = 15000;
  return args;
}

class Semaphore {
  constructor(maxActive) {
    this.maxActive = maxActive;
    this.activeCount = 0;
    this.queue = [];
  }
  acquire() {
    if (this.activeCount < this.maxActive) {
      this.activeCount += 1;
      return Promise.resolve();
    }
    return new Promise((resolve) => this.queue.push(resolve));
  }
  release() {
    this.activeCount -= 1;
    const next = this.queue.shift();
    if (next) {
      this.activeCount += 1;
      next();
    }
  }
  async withPermit(fn) {
    await this.acquire();
    try {
      return await fn();
    } finally {
      this.release();
    }
  }
}

function normalizeUrl(raw, base) {
  let url;
  try {
    url = base ? new URL(raw, base) : new URL(raw);
  } catch {
    return null;
  }
  url.hash = '';
  // Normalize trailing slash: keep root '/', drop trailing slash for non-root
  if (url.pathname.length > 1 && url.pathname.endsWith('/')) {
    url.pathname = url.pathname.slice(0, -1);
  }
  return url.toString();
}

async function fetchHtml(url, timeoutMs) {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        'user-agent': 'SimpleCrawler/1.0 (+https://github.com/nodejs)'
      }
    });
    if (!res.ok) {
      return { ok: false, status: res.status, html: null, contentType: res.headers.get('content-type') || '' };
    }
    const contentType = res.headers.get('content-type') || '';
    if (!contentType.toLowerCase().includes('text/html')) {
      return { ok: false, status: res.status, html: null, contentType };
    }
    const html = await res.text();
    return { ok: true, status: res.status, html, contentType };
  } catch (err) {
    return { ok: false, status: 0, html: null, contentType: '', error: err };
  } finally {
    clearTimeout(timeout);
  }
}

function extractLinksAndTitle(html, baseUrl) {
  const $ = cheerio.load(html);
  const title = ($('title').first().text() || '').trim() || null;
  const links = [];
  // Anchor tags
  $('a[href]').each((_, el) => {
    const href = $(el).attr('href');
    const normalized = normalizeUrl(href, baseUrl);
    if (normalized) links.push(normalized);
  });
  // Media sources
  $('audio[src], source[src]').each((_, el) => {
    const src = $(el).attr('src');
    const normalized = normalizeUrl(src, baseUrl);
    if (normalized) links.push(normalized);
  });
  // Fallback: scan raw HTML for URL-like .mp3 references (including in scripts)
  const mp3Pattern = /(https?:\/\/[^\s"'<>]+?\.mp3(?:\?[^\s"'<>]*)?)|((?:\.\.?\/|\/)?[^\s"'<>]*?\.mp3(?:\?[^\s"'<>]*)?)/gi;
  let m;
  while ((m = mp3Pattern.exec(html)) !== null) {
    const raw = m[1] || m[2];
    const normalized = normalizeUrl(raw, baseUrl);
    if (normalized) links.push(normalized);
  }
  return { title, links };
}

function isSameOrigin(urlA, urlB) {
  try {
    const a = new URL(urlA);
    const b = new URL(urlB);
    return a.origin === b.origin;
  } catch {
    return false;
  }
}

async function crawlSite(startUrl, options) {
  const { maxDepth, pageLimit, concurrency, timeoutMs, allowExternal, onRecord } = options;
  const semaphore = new Semaphore(concurrency);
  const visited = new Set();
  let pagesCrawled = 0;

  async function crawlNode(url, depth) {
    if (pagesCrawled >= pageLimit) {
      return { url, title: null, children: [] };
    }
    pagesCrawled += 1;

    const res = await semaphore.withPermit(() => fetchHtml(url, timeoutMs));
    const ok = !!(res && res.ok && res.html);
    const contentType = res && res.contentType ? res.contentType : '';
    if (typeof onRecord === 'function') {
      try {
        await onRecord({ url, depth, ok, status: res ? res.status : 0, contentType });
      } catch {}
    }
    if (!ok) {
      return { url, title: null, children: [] };
    }

    const { links } = extractLinksAndTitle(res.html, url);
    const filtered = [];
    for (const link of links) {
      if (!/^https?:\/\//i.test(link)) continue;
      if (!allowExternal && !isSameOrigin(startUrl, link)) continue;
      if (visited.has(link)) continue;
      visited.add(link);
      filtered.push(link);
      if (visited.size >= pageLimit) break;
    }

    if (depth >= maxDepth || filtered.length === 0) {
      return { url, children: [] };
    }

    const childPromises = filtered.map((childUrl) => crawlNode(childUrl, depth + 1));
    if (typeof onRecord === 'function') {
      await Promise.all(childPromises);
      return { url, children: [] };
    } else {
      const children = await Promise.all(childPromises);
      return { url, children };
    }
  }

  const normalizedStart = normalizeUrl(startUrl);
  if (!normalizedStart) {
    throw new Error('Invalid start URL');
  }
  visited.add(normalizedStart);
  return crawlNode(normalizedStart, 0);
}

async function main() {
  const args = parseArgs(process.argv);
  console.log("args",args);
  let outputPath = args.outputPath;
  if (!outputPath) {
    const u = new URL(args.url);
    const hostSafe = u.hostname.replace(/[^a-z0-9.-]/gi, '_');
    const now = new Date();
    const yyyy = String(now.getFullYear());
    const mm = String(now.getMonth() + 1).padStart(2, '0');
    const dd = String(now.getDate()).padStart(2, '0');
    const HH = String(now.getHours()).padStart(2, '0');
    const MM = String(now.getMinutes()).padStart(2, '0');
    const SS = String(now.getSeconds()).padStart(2, '0');
    const stamp = `${yyyy}${mm}${dd}-${HH}${MM}${SS}`;
    outputPath = args.stream ? `crawl-${hostSafe}-${stamp}.ndjson` : `crawl-${hostSafe}-${stamp}.json`;
  }

  if (args.stream) {
    const stream = fsSync.createWriteStream(outputPath, { encoding: 'utf8' });
    await crawlSite(args.url, {
      maxDepth: args.maxDepth,
      pageLimit: args.pageLimit,
      concurrency: args.concurrency,
      timeoutMs: args.timeoutMs,
      allowExternal: args.allowExternal,
      onRecord: async (record) => {
        stream.write(JSON.stringify(record) + '\n');
      },
    });
    await new Promise((resolve) => stream.end(resolve));
    console.log(`Saved stream crawl to ${outputPath}`);
  } else {
    const tree = await crawlSite(args.url, {
      maxDepth: args.maxDepth,
      pageLimit: args.pageLimit,
      concurrency: args.concurrency,
      timeoutMs: args.timeoutMs,
      allowExternal: args.allowExternal,
    });
    await fs.writeFile(outputPath, JSON.stringify(tree, null, 2), 'utf8');
    console.log(`Saved crawl to ${outputPath}`);
  }
}

if (require.main === module) {
  main().catch((err) => {
    console.error(err && err.stack ? err.stack : String(err));
    process.exit(1);
  });
}

module.exports = { crawlSite };


