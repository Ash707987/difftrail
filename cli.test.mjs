import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../difftrail.mjs', import.meta.url));

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'difftrail-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', args, { cwd: root, stdio: 'pipe' });
  const write = (name, contents) => {
    const file = join(root, name);
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, contents);
  };
  const run = (...args) => spawnSync(process.execPath, [cli, ...args], {
    cwd: root, encoding: 'utf8',
  });
  const report = (...args) => {
    const result = run('--format', 'json', ...args);
    assert.equal(result.status, 0, result.stderr);
    return JSON.parse(result.stdout);
  };
  git('init', '--initial-branch=main');
  git('config', 'user.email', 'test@example.invalid');
  git('config', 'user.name', 'DiffTrail Test');
  git('config', 'commit.gpgSign', 'false');
  git('config', 'core.autocrlf', 'false');
  return { root, git, write, run, report };
}

test('combines staged, unstaged and untracked entries from any subdirectory', (t) => {
  const { root, git, write, report } = fixture(t);
  write('.gitignore', '*.tmp\n');
  write('src/feature.js', 'before\n');
  git('add', '.');
  git('commit', '-m', 'baseline');
  write('src/feature.js', 'staged\n');
  git('add', 'src/feature.js');
  write('src/feature.js', 'staged\nworking\n');
  write('db/migrations/004.sql', 'SELECT 1;\n');
  write('ignored.tmp', 'ignored');

  const nested = spawnSync(process.execPath, [cli, '--format', 'json'], {
    cwd: join(root, 'src'), encoding: 'utf8',
  });
  assert.equal(nested.status, 0, nested.stderr);
  const working = JSON.parse(nested.stdout);
  assert.deepEqual(working.totals, { files: 2, added: 2, deleted: 1, binary: 0, untracked: 1 });
  assert.deepEqual(working.signals.migrations, ['db/migrations/004.sql']);
  assert.equal(working.areas[0].name, 'src');
  assert.deepEqual(report('--staged').totals, { files: 1, added: 1, deleted: 1, binary: 0, untracked: 0 });
});

test('reports a clean unborn branch and then staged and untracked additions', (t) => {
  const { git, write, report, run } = fixture(t);
  assert.equal(report().totals.files, 0);
  assert.match(run().stdout, /No changes in this scope/);
  write('hello.txt', 'hello\n');
  write('other.txt', 'untracked\n');
  git('add', 'hello.txt');
  assert.equal(report().totals.files, 2);
  assert.equal(report().totals.added, 1);
  assert.equal(report('--staged').totals.files, 1);
});

test('compares a branch with the merge base and preserves renames and binary files', (t) => {
  const { git, write, report } = fixture(t);
  write('old name.txt', 'existing\n');
  git('add', '.');
  git('commit', '-m', 'baseline');
  git('branch', 'feature');
  write('main-only.txt', 'main\n');
  git('add', '.');
  git('commit', '-m', 'advance main');
  git('switch', 'feature');
  git('mv', 'old name.txt', 'new name.txt');
  write('image.bin', Buffer.from([0, 255, 2, 3]));
  git('add', '.');
  git('commit', '-m', 'feature change');
  write('untracked.txt', 'skip\n');

  const { totals, areas } = report('--base', 'main');
  assert.deepEqual(totals, { files: 2, added: 0, deleted: 0, binary: 1, untracked: 0 });
  assert.deepEqual(areas[0].files[1], {
    path: 'new name.txt', previousPath: 'old name.txt', kind: 'text', added: 0, deleted: 0,
  });
});

test('bounds human output, preserves JSON, and safely renders Markdown paths', (t) => {
  const { write, run, report } = fixture(t);
  write('src/a`sub.txt', 'a\n');
  write('src/b.txt', 'b\n');
  const result = run('--format', 'markdown', '--limit', '1');
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /\x60\x60 src\/a\x60sub\.txt \x60\x60/);
  assert.match(result.stdout, /1 more/);
  assert.doesNotMatch(result.stdout, /src\/b\.txt/);
  assert.equal(report('--limit', '1').areas[0].files.length, 2);
});

test('reports invalid arguments and invalid refs as failures', (t) => {
  const { run } = fixture(t);
  for (const args of [['--staged', '--base', 'main'], ['--limit', '0'], ['--format', 'yaml'], ['--base', 'missing']]) {
    const result = run(...args);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /^difftrail: /);
  }
});
