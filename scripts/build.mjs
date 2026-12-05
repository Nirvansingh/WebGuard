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

  console.log(`Built website (${webMods} modules) and Chrome extension into dist/ and dist/extension/`);
} finally {
  await rm(tmpDir, { recursive: true, force: true });
}
