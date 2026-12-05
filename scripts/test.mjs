import { spawnSync } from 'node:child_process';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import ts from 'typescript';

const rootDir = process.cwd();
const tmpDir = path.join(rootDir, '.tmp-test');
await mkdir(tmpDir, { recursive: true });
await writeFile(path.join(tmpDir, 'package.json'), '{"type":"commonjs"}', 'utf8');

try {
  const files = [
    path.join(rootDir, 'src', 'engine', '__tests__', 'node-builtins.d.ts'),
    path.join(rootDir, 'src', 'engine', 'types.ts'),
    path.join(rootDir, 'src', 'engine', 'urlRiskEngine.ts'),
    path.join(rootDir, 'src', 'engine', 'htmlStaticAuditor.ts'),
    path.join(rootDir, 'src', 'engine', 'cookieAdvisor.ts'),
    path.join(rootDir, 'src', 'engine', 'downloadAuditor.ts'),
    path.join(rootDir, 'src', 'data', 'sandboxSites.ts'),
    path.join(rootDir, 'src', 'engine', 'agentPipeline.ts'),
    path.join(rootDir, 'src', 'engine', 'screenAdvisor.ts'),
    path.join(rootDir, 'src', 'utils', 'storage.ts'),
    path.join(rootDir, 'src', 'engine', '__tests__', 'phishguard.test.ts'),
  ];

  const program = ts.createProgram(files, {
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.CommonJS,
    moduleResolution: ts.ModuleResolutionKind.Node10,
    esModuleInterop: true,
    strict: true,
    outDir: tmpDir,
    rootDir: path.join(rootDir, 'src'),
  });

  const emitResult = program.emit();
  const diagnostics = ts.getPreEmitDiagnostics(program).concat(emitResult.diagnostics);
  if (diagnostics.length > 0) {
    for (const d of diagnostics) {
      console.error(ts.flattenDiagnosticMessageText(d.messageText, '\n'));
    }
    process.exitCode = 1;
  } else {
    const testFile = path.join(tmpDir, 'engine', '__tests__', 'phishguard.test.js');
    const result = spawnSync(process.execPath, ['--test', testFile], { stdio: 'inherit' });
    process.exitCode = result.status ?? 1;
  }
} finally {
  await rm(tmpDir, { recursive: true, force: true });
}
