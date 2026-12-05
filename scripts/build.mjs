import { copyFile, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';
import ts from 'typescript';

const rootDir = process.cwd();
const srcDir = path.join(rootDir, 'src');
const tmpDir = path.join(rootDir, '.tmp-build');
const distDir = path.join(rootDir, 'dist');
const assetsDir = path.join(distDir, 'assets');
const extDistDir = path.join(distDir, 'extension');

const crcTable = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    table[i] = c >>> 0;
  }
  return table;
})();

function crc32(buf) {
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createStoreZip(entries) {
  const localParts = [];
  const centralParts = [];
  let offset = 0;

  for (const { name, data } of entries) {
    const nameBuf = Buffer.from(name, 'utf8');
    const crc = crc32(data);
    const size = data.length;

    const localHeader = Buffer.alloc(30);
    localHeader.writeUInt32LE(0x04034b50, 0);
    localHeader.writeUInt16LE(20, 4);
    localHeader.writeUInt16LE(0, 6);
    localHeader.writeUInt16LE(0, 8); // store (no compression)
    localHeader.writeUInt16LE(0, 10);
    localHeader.writeUInt16LE(0, 12);
    localHeader.writeUInt32LE(crc, 14);
    localHeader.writeUInt32LE(size, 18);
    localHeader.writeUInt32LE(size, 22);
    localHeader.writeUInt16LE(nameBuf.length, 26);
    localHeader.writeUInt16LE(0, 28);

    localParts.push(localHeader, nameBuf, data);

    const centralHeader = Buffer.alloc(46);
    centralHeader.writeUInt32LE(0x02014b50, 0);
    centralHeader.writeUInt16LE(20, 4);
    centralHeader.writeUInt16LE(20, 6);
    centralHeader.writeUInt16LE(0, 8);
    centralHeader.writeUInt16LE(0, 10);
    centralHeader.writeUInt16LE(0, 12);
    centralHeader.writeUInt16LE(0, 14);
    centralHeader.writeUInt32LE(crc, 16);
    centralHeader.writeUInt32LE(size, 20);
    centralHeader.writeUInt32LE(size, 24);
    centralHeader.writeUInt16LE(nameBuf.length, 28);
    centralHeader.writeUInt16LE(0, 30);
    centralHeader.writeUInt16LE(0, 32);
    centralHeader.writeUInt16LE(0, 34);
    centralHeader.writeUInt16LE(0, 36);
    centralHeader.writeUInt32LE(0, 38);
    centralHeader.writeUInt32LE(offset, 42);

    centralParts.push(centralHeader, nameBuf);
    offset += localHeader.length + nameBuf.length + size;
  }

  const centralDir = Buffer.concat(centralParts);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(0, 4);
  eocd.writeUInt16LE(0, 6);
  eocd.writeUInt16LE(entries.length, 8);
  eocd.writeUInt16LE(entries.length, 10);
  eocd.writeUInt32LE(centralDir.length, 12);
  eocd.writeUInt32LE(offset, 16);
  eocd.writeUInt16LE(0, 20);

  return Buffer.concat([...localParts, centralDir, eocd]);
}

function collectAllTsFiles(dir) {
  return ts.sys.readDirectory(dir, ['.ts', '.tsx', '.d.ts'], ['__tests__'], []);
}

function findStaticRequires(code, filePath) {
  const sf = ts.createSourceFile(filePath, code, ts.ScriptTarget.ES2022, true);
  const deps = [];
  function visit(node) {
    if (
      ts.isCallExpression(node) &&
      ts.isIdentifier(node.expression) &&
      node.expression.text === 'require' &&
      node.arguments.length === 1 &&
      ts.isStringLiteral(node.arguments[0])
    ) {
      deps.push(node.arguments[0].text);
    }
    ts.forEachChild(node, visit);
  }
  visit(sf);
  return deps;
}

async function bundleEntry(entryAbs, outFile) {
  const moduleIds = new Map();
  const modules = [];

  async function processModule(absPath) {
    const canonical = path.resolve(absPath);
    if (moduleIds.has(canonical)) return moduleIds.get(canonical);

    const id = modules.length;
    moduleIds.set(canonical, id);
    const slot = { id, canonical, code: '', deps: {} };
    modules.push(slot);

    if (canonical.endsWith('.css')) {
      slot.code = 'module.exports = {};';
      return id;
    }

    let rawCode = await readFile(canonical, 'utf8');
    rawCode = rawCode.replaceAll('process.env.NODE_ENV', '"production"');

    const req = createRequire(canonical);
    const specifiers = findStaticRequires(rawCode, canonical);

    for (const spec of specifiers) {
      if (spec.endsWith('.css')) {
        const cssTarget = path.resolve(path.dirname(canonical), spec);
        slot.deps[spec] = await processModule(cssTarget);
        continue;
      }
      const resolved = req.resolve(spec);
      slot.deps[spec] = await processModule(resolved);
    }

    slot.code = rawCode;
    return id;
  }

  const entryId = await processModule(entryAbs);
  const moduleEntries = modules
    .map((m) => {
      const depsJson = JSON.stringify(m.deps);
      return `${m.id}: [function(require, module, exports) {\n${m.code}\n}, ${depsJson}]`;
    })
    .join(',\n');

  const bundle = `/* MaaAI Bundle */
(function(modules) {
  var process = { env: { NODE_ENV: "production" } };
  var cache = {};
  function require(id) {
    if (cache[id]) return cache[id].exports;
    var entry = modules[id];
    if (!entry) throw new Error("Module not found: " + id);
    var fn = entry[0];
    var map = entry[1];
    var module = { exports: {} };
    cache[id] = module;
    function localRequire(spec) {
      var nextId = map[spec];
      if (nextId === undefined) throw new Error("Unresolved specifier: " + spec);
      return require(nextId);
    }
    fn(localRequire, module, module.exports);
    return module.exports;
  }
  require(${entryId});
})({
${moduleEntries}
});
`;

  await writeFile(outFile, bundle, 'utf8');
  return modules.length;
}

await rm(tmpDir, { recursive: true, force: true });
await mkdir(tmpDir, { recursive: true });
await mkdir(assetsDir, { recursive: true });
await mkdir(extDistDir, { recursive: true });

try {
  const allFiles = collectAllTsFiles(srcDir);
  const program = ts.createProgram(allFiles, {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    jsx: ts.JsxEmit.ReactJSX,
    esModuleInterop: true,
    strict: true,
    skipLibCheck: true,
    outDir: tmpDir,
    rootDir: srcDir,
  });

  const emitResult = program.emit();
  const diagnostics = ts.getPreEmitDiagnostics(program).concat(emitResult.diagnostics);
  if (diagnostics.length > 0) {
    for (const d of diagnostics) {
      console.error(ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    }
    process.exit(1);
  }

  // 1. Build Website Showcase
  const webMods = await bundleEntry(
    path.resolve(tmpDir, 'main.js'),
    path.join(assetsDir, 'app.js'),
  );
  await copyFile(path.join(srcDir, 'index.css'), path.join(assetsDir, 'app.css'));

  const siteHtml = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <meta
      http-equiv="Content-Security-Policy"
      content="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; media-src 'self' mediastream:; connect-src 'self' https://generativelanguage.googleapis.com; object-src 'none'; base-uri 'none'; form-action 'none';"
    />
    <title>MaaAI — Quiet Chrome Link, Cookie & Download Guard</title>
    <link rel="icon" type="image/svg+xml" href="/icon.svg" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <link rel="stylesheet" href="/assets/app.css" />
  </head>
  <body>
    <div id="root"></div>
    <script src="/assets/app.js"></script>
  </body>
</html>
`;
  await writeFile(path.join(distDir, 'index.html'), siteHtml, 'utf8');

  // 2. Build Chrome Extension (dist/extension)
  const extEntries = ['background', 'content', 'popup', 'warning', 'download-guard'];
  for (const name of extEntries) {
    await bundleEntry(
      path.resolve(tmpDir, 'extension', `${name}.js`),
      path.join(extDistDir, `${name}.js`),
    );
  }
  await copyFile(
    path.join(srcDir, 'extension', 'manifest.json'),
    path.join(extDistDir, 'manifest.json'),
  );
  await copyFile(
    path.join(srcDir, 'extension', 'ext.css'),
    path.join(extDistDir, 'ext.css'),
  );

  const popupHtml = `<!doctype html>
<html lang="en"><head><meta charset="UTF-8" /><title>MaaAI</title><link rel="stylesheet" href="ext.css" /></head>
<body><div class="ext-card">
  <div class="row-between"><h2>MaaAI</h2><span id="status-badge" class="pill pill-safe">Checking</span></div>
  <div id="site-url" class="muted"></div>
  <div class="box"><strong id="verdict-text">Inspecting...</strong><div id="cookie-note" class="muted"></div></div>
  <ul id="reasons-list"></ul>
  <label class="row-between"><span class="muted">Ask before every download</span><input id="mode-toggle" type="checkbox" /></label>
  <div class="box">
    <div class="muted">Backend API URL</div>
    <div class="row-between" style="margin-top:6px;">
      <input id="api-base-input" type="text" style="flex:1;padding:5px 7px;border:1px solid #d4d4d8;border-radius:6px;font-size:12px;" />
      <button id="api-save-btn" type="button">Save</button>
    </div>
  </div>
</div><script src="popup.js"></script></body></html>`;

  const warningHtml = `<!doctype html>
<html lang="en"><head><meta charset="UTF-8" /><title>Blocked by MaaAI</title><link rel="stylesheet" href="ext.css" /></head>
<body><main class="page-card">
  <h1>Hold on — this link looks unsafe</h1>
  <p class="muted">MaaAI stopped this page before it could load.</p>
  <div id="blocked-url" class="box"></div>
  <ul id="warning-reasons"></ul>
  <div class="btn-row">
    <button id="go-back-btn" class="primary" type="button">Go Back to Safety</button>
    <button id="proceed-btn" class="danger-outline" type="button">Proceed Anyway</button>
  </div>
</main><script src="warning.js"></script></body></html>`;

  const dlGuardHtml = `<!doctype html>
<html lang="en"><head><meta charset="UTF-8" /><title>Download Paused — MaaAI</title><link rel="stylesheet" href="ext.css" /></head>
<body><main class="page-card">
  <h1>Pause before downloading?</h1>
  <div class="box"><div><strong id="dl-filename"></strong></div><div id="dl-mime" class="muted"></div><div id="dl-source" class="muted"></div></div>
  <ul id="dl-reasons"></ul>
  <div class="btn-row">
    <button id="cancel-dl-btn" class="primary" type="button">Cancel &amp; Delete (Safe)</button>
    <button id="resume-dl-btn" class="danger-outline" type="button">Keep &amp; Resume</button>
  </div>
</main><script src="download-guard.js"></script></body></html>`;

  await writeFile(path.join(extDistDir, 'popup.html'), popupHtml, 'utf8');
  await writeFile(path.join(extDistDir, 'warning.html'), warningHtml, 'utf8');
  await writeFile(path.join(extDistDir, 'download-guard.html'), dlGuardHtml, 'utf8');

  // 3. Package dist/extension/ into downloadable dist/maaai-chrome-extension.zip
  const extFiles = [
    'manifest.json',
    'background.js',
    'content.js',
    'popup.html',
    'popup.js',
    'warning.html',
    'warning.js',
    'download-guard.html',
    'download-guard.js',
    'ext.css',
  ];
  const zipEntries = await Promise.all(
    extFiles.map(async (fileName) => ({
      name: `maaai-extension/${fileName}`,
      data: await readFile(path.join(extDistDir, fileName)),
    })),
  );
  await writeFile(path.join(distDir, 'maaai-chrome-extension.zip'), createStoreZip(zipEntries));

  // 3b. Package desktop-bubble/ into downloadable dist/maaai-desktop-bubble.zip
  const desktopDir = path.join(rootDir, 'desktop-bubble');
  const desktopFiles = ['MaaAI-Desktop.ps1', 'Launch-MaaAI-Bubble.cmd', 'config.json', 'README.txt'];
  const desktopZipEntries = await Promise.all(
    desktopFiles.map(async (fileName) => ({
      name: `maaai-desktop-bubble/${fileName}`,
      data: await readFile(path.join(desktopDir, fileName)),
    })),
  );
  await writeFile(
    path.join(distDir, 'maaai-desktop-bubble.zip'),
    createStoreZip(desktopZipEntries),
  );

  // 4. Write Installable PWA App assets (manifest.webmanifest, icon.svg, sw.js)
  const iconSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128">
  <rect width="128" height="128" rx="28" fill="#18181b"/>
  <circle cx="42" cy="64" r="14" fill="#22c55e"/>
  <rect x="66" y="48" width="32" height="32" rx="16" fill="#faf9f6"/>
</svg>`;
  const webManifest = JSON.stringify(
    {
      name: 'MaaAI — Link, Cookie & Download Bodyguard',
      short_name: 'MaaAI',
      description: 'Quiet safety check before links open, cookies track, or files download.',
      start_url: '/',
      display: 'standalone',
      background_color: '#faf9f6',
      theme_color: '#18181b',
      icons: [
        {
          src: '/icon.svg',
          sizes: 'any',
          type: 'image/svg+xml',
          purpose: 'any maskable',
        },
      ],
    },
    null,
    2,
  );
  const swJs = `const CACHE_NAME = 'maaai-app-v1';
const APP_ASSETS = ['/', '/index.html', '/assets/app.js', '/assets/app.css', '/icon.svg', '/manifest.webmanifest'];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_ASSETS)).then(() => self.skipWaiting()),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) =>
      Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k))),
    ).then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (event.request.method !== 'GET' || url.pathname.startsWith('/api/')) return;
  event.respondWith(
    caches.match(event.request).then((cached) => cached || fetch(event.request)),
  );
});
`;

  await writeFile(path.join(distDir, 'icon.svg'), iconSvg, 'utf8');
  await writeFile(path.join(distDir, 'manifest.webmanifest'), webManifest, 'utf8');
  await writeFile(path.join(distDir, 'sw.js'), swJs, 'utf8');

  console.log(`Built website (${webMods} modules), PWA app, Chrome extension, and maaai-chrome-extension.zip`);
} finally {
  await rm(tmpDir, { recursive: true, force: true });
}
