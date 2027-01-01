import test from 'node:test';
import assert from 'node:assert/strict';
import { E2BSandboxProvider } from '../packages/builder-runtime/src/e2b-provider.js';
import type { Sandbox } from 'e2b';
import type { SandboxWorkspace } from '../packages/builder-runtime/src/provider-types.js';

const WORKSPACE = '/home/user/workspace';

test('[UNIT] tar 8.2.4 dynamic import works and is the security-patched version', async () => {
  const tar = await import('tar');
  assert.ok(tar, 'tar module should import');
  assert.ok(typeof (tar as any).create === 'function', 'tar.create should be available');

  // Verify the package version resolved to 8.2.4 (security patch for e2b)
  const pkg = await import('../node_modules/tar/package.json', { assert: { type: 'json' } });
  assert.equal((pkg as any).default.version, '8.2.4', 'tar should be resolved to 8.2.4 via package.json override');
});

test('[MOCKED] E2BSandboxProvider: writeFile → readFile → listFiles → runCommand with mocked Sandbox', async () => {
  const writtenFiles = new Map<string, string>();

  const mockSandbox = {
    sandboxId: 'sb-mock-123',
    commands: {
      run: async (cmd: string, _opts: any) => {
        // Mimic the pathlib resolution script: resolve arg relative to WORKSPACE
        const quotedParts = cmd.match(/'[^']+'/g) || [];
        const arg = quotedParts.length > 0 ? quotedParts[quotedParts.length - 1].slice(1, -1) : '.';
        const resolved = arg === '.' || arg === '' ? WORKSPACE : `${WORKSPACE}/${arg}`;
        if (cmd.includes('pathlib')) {
          return { exitCode: 0, stdout: `${resolved}\n`, stderr: '' };
        }
        if (cmd.includes('urllib.request')) {
          return { exitCode: 0, stdout: 'READY\n', stderr: '' };
        }
        return { exitCode: 0, stdout: 'ok', stderr: '' };
      }
    },
    files: {
      makeDir: async (_path: string) => {},
      write: async (_path: string, content: string) => {
        writtenFiles.set(_path, content);
      },
      getInfo: async (path: string) => {
        const content = writtenFiles.get(path);
        if (content === undefined) throw new Error('ENOENT');
        return { size: Buffer.byteLength(content), type: 'file' };
      },
      read: async (path: string, _opts: any) => {
        const content = writtenFiles.get(path);
        if (content === undefined) throw new Error('ENOENT');
        return Buffer.from(content);
      },
      list: async (_dir: string) => {
        return Array.from(writtenFiles.keys()).map(p => ({ name: p.split('/').pop()!, type: 'file' }));
      }
    },
    getHost: (_port: number) => '3000-sb-mock-123.cloudspaces.litng.ai',
    kill: async () => {}
  } as unknown as Sandbox;

  const provider = new E2BSandboxProvider();
  assert.equal(provider.isConfigured(), false);
  assert.equal(provider.name, 'e2b');

  // Inject the mock sandbox via workspace.raw so getSandbox returns it without calling import('e2b')
  const workspace: SandboxWorkspace = {
    id: 'sb-mock-123',
    provider: 'e2b',
    createdAt: Date.now(),
    expiresAt: Date.now() + 3600000,
    status: 'running',
    raw: mockSandbox
  };

  // writeFile
  const writeResult = await provider.writeFile(workspace, 'test.txt', 'hello e2b sandbox');
  assert.equal(writeResult.path, 'test.txt');
  assert.equal(writeResult.bytesWritten, Buffer.byteLength('hello e2b sandbox'));

  // readFile
  const readBytes = await provider.readFile(workspace, 'test.txt');
  assert.equal(Buffer.from(readBytes).toString('utf8'), 'hello e2b sandbox');

  // listFiles
  const files = await provider.listFiles(workspace, '.');
  assert.equal(files.length, 1);
  assert.equal(files[0].name, 'test.txt');

  // runCommand
  const cmdResult = await provider.runCommand(workspace, 'node --version');
  assert.equal(cmdResult.exitCode, 0);
  assert.equal(cmdResult.stdout, 'ok');
  assert.equal(cmdResult.provider, 'e2b');
});

test('[MOCKED] E2BSandboxProvider: path traversal is rejected via checked()', async () => {
  const mockSandbox = {
    sandboxId: 'sb-mock-456',
    commands: {
      run: async (_cmd: string, _opts: any) => {
        // Simulate the workspace path validation script rejecting an escape
        return { exitCode: 1, stdout: '', stderr: 'AssertionError' };
      }
    },
    files: {} as any,
    getHost: () => 'host',
    kill: async () => {}
  } as unknown as Sandbox;

  const provider = new E2BSandboxProvider();
  const workspace: SandboxWorkspace = {
    id: 'sb-mock-456',
    provider: 'e2b',
    createdAt: Date.now(),
    expiresAt: Date.now() + 3600000,
    status: 'running',
    raw: mockSandbox
  };

  await assert.rejects(
    () => provider.writeFile(workspace, '../../../etc/passwd', 'evil'),
    /without traversal are allowed/
  );
});
