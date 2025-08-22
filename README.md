# Node Website Crawler Toolkit

Crawl a website into a JSON tree or stream results as NDJSON, extract all .mp3 links, and group them by category/slug.

## Requirements
- Node.js 18+
- Windows/macOS/Linux supported

## Install
```bash
npm install
```

## 1) Crawler (app.js)
Crawls starting from a URL and either:
- writes the full site map as a JSON tree, or
- streams one JSON record per visited URL (NDJSON) as it crawls.

### Basic usage
```bash
node app.js --url https://example.com --out crawl.json
```

### Stream-as-you-go (NDJSON)
```bash
node app.js --url https://example.com --stream --out crawl.ndjson
```
Each line is a JSON object like:
```json
{ "url": "https://example.com", "depth": 0, "ok": true, "status": 200, "contentType": "text/html; charset=UTF-8" }
```

### Options
- --url <string>: Start URL (required)
- --max-depth <number>: Maximum crawl depth (default: 2)
- --concurrency <number>: Parallel fetches (default: 8)
- --page-limit <number>: Max unique pages to visit (default: 200)
- --timeout-ms <number>: Per-request timeout (default: 15000)
- --external: External domains currently allowed by default
- --out <path>: Output file path; auto-named if omitted
- --stream: Write one NDJSON record per URL as it’s processed

### Output (tree mode)
`crawl.json` contains a tree like:
```json
{
  "url": "https://example.com",
  "children": [
    { "url": "https://example.com/about", "children": [] }
  ]
}
```

## 2) Extract MP3 URLs (extract-mp3.js)
Reads a crawl JSON (tree) and writes a deduplicated list of .mp3 URLs.

### Usage
```bash
node extract-mp3.js --in crawl.json --out mp3-urls.json
# or plain text
node extract-mp3.js --in crawl.json --out mp3-urls.txt --format txt
```

### Output (JSON)
```json
[
  "https://example.com/audio/track1.mp3",
  "https://example.com/audio/track2.mp3"
]
```

## 3) Group URLs by slug/category (group-by-slug.js)
Groups a JSON array of URLs (e.g., from mp3-urls.json) in several ways.

### Common modes
- By filename stem (default):
```bash
node group-by-slug.js --in mp3-urls.json --out grouped-by-filename.json
```
- By parent directory:
```bash
node group-by-slug.js --in mp3-urls.json --by parent --out grouped-by-parent.json
```
- By path segment (0-based):
```bash
node group-by-slug.js --in mp3-urls.json --by segment --segment-index 2 --out grouped-by-seg2.json
```
- By regex capture group:
```bash
node group-by-slug.js --in mp3-urls.json --by regex --regex "^(.*?)-\\d+$" --regex-group 1 --out grouped-by-regex.json
```
- By query parameter value:
```bash
node group-by-slug.js --in mp3-urls.json --by query --query track --out grouped-by-query.json
```
- Optional: --case-sensitive to preserve case in slugs

### Special format: Categories with songs
If your URLs share a common prefix and the first segment after that is a category, you can output:
```json
[
  { "category": "wedding-songs", "songs": ["Velli%20Pani%20Mutrathil.mp3", "Vaitha%20Kann.mp3"] }
]
```
Run:
```bash
node group-by-slug.js --in mp3-urls.json \
  --categories-songs \
  --ignore-prefix http://www.friendstamilmp3.in/songs2 \
  --out categories-songs.json
```
- --ignore-prefix can be a full URL or just a path (e.g., /songs2). The script strips this common prefix, takes the next segment as category (slugified), and uses the filename (URL-encoded) as each entry in songs.

## Typical workflow
```bash
# 1) Crawl a site
node app.js --url https://example.com --out crawl.json

# 2) Extract .mp3 URLs
node extract-mp3.js --in crawl.json --out mp3-urls.json

# 3) Build category -> songs list (with a common path prefix)
node group-by-slug.js --in mp3-urls.json --categories-songs --ignore-prefix https://example.com/songs --out categories-songs.json
```

## Notes & Tips
- Respect robots.txt and the target site’s Terms of Service. Crawl responsibly.
- Tune --concurrency, --page-limit, and --max-depth to avoid overloading sites.
- Streaming mode (--stream) is the most memory-friendly for very large crawls.
- Output files are auto-named when --out is omitted: tree (.json) vs stream (.ndjson).

## License
For personal/educational use. Ensure you have permission to crawl and store content.
