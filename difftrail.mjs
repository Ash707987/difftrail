#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { parseArgs } from 'node:util';

const usage = `DiffTrail — a review map for Git changes

Usage: difftrail [--staged | --base <ref>] [--format <format>] [--limit <n>]

  Default             Staged and unstaged changes against HEAD, plus untracked files
  --staged            Only changes staged for the next commit
  --base <ref>        Committed changes since HEAD diverged from <ref>
  --format <format>   text (default), markdown, or json
  --limit <n>         Maximum files per area in text and Markdown (default: 5)
  --help              Show this help
  --version           Show the version`;

function runGit(args, cwd, options = {}) {
  const result = spawnSync('git', args, {
    cwd,
    input: options.input,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    windowsHide: true,
  });
  if (result.error?.code === 'ENOENT') throw new Error('Git is required on PATH.');
  if (result.error) throw result.error;
  if (result.status === 0) return result.stdout;
  if (options.optional && result.status === 1) return null;
  throw new Error(result.stderr.trim() || `git ${args[0]} failed.`);
}

function parseNumstat(output) {
  const records = output.split('\0');
  const changes = [];
  for (let index = 0; index < records.length - 1; index += 1) {
    const match = /^(\d+|-)\t(\d+|-)\t([\s\S]*)$/.exec(records[index]);
    if (!match) throw new Error('Unexpected output from git diff --numstat.');
    const [, added, deleted, name] = match;
    const previousPath = name ? null : records[++index];
    const path = name || records[++index];
    if (!path) throw new Error('Missing path in git diff --numstat.');
    changes.push({
      path,
      previousPath,
      kind: added === '-' ? 'binary' : 'text',
      added: added === '-' ? null : Number(added),
      deleted: deleted === '-' ? null : Number(deleted),
    });
  }
  return changes;
}

const patterns = {
  migrations: /(?:^|\/)(?:migrations?|db\/migrate)\//i,
  workflows: /^\.github\/workflows\/|^\.gitlab-ci\.ya?ml$|^azure-pipelines\.ya?ml$/i,
  dependencies: /(?:^|\/)(?:package(?:-lock)?\.json|npm-shrinkwrap\.json|pnpm-lock\.yaml|yarn\.lock|bun\.lockb?|pyproject\.toml|requirements[^/]*\.txt|uv\.lock|poetry\.lock|Cargo\.(?:toml|lock)|go\.(?:mod|sum)|Gemfile(?:\.lock)?|composer\.(?:json|lock))$/i,
  tests: /(?:^|\/)(?:tests?|specs?|__tests__)\/|(?:\.test\.|\.spec\.|_test\.|\/test_)/i,
};

const labels = {
  migrations: 'Migrations',
  workflows: 'CI workflows',
  dependencies: 'Dependency files',
  tests: 'Test files',
};

const churn = (file) => file.added + file.deleted;
const comparePaths = (a, b) => (a < b ? -1 : Number(a > b));

function makeReport(mode, files) {
  const groups = new Map();
  const signals = Object.fromEntries(Object.keys(patterns).map((key) => [key, []]));
  const totals = { files: files.length, added: 0, deleted: 0, binary: 0, untracked: 0 };

  for (const file of files) {
    const slash = file.path.indexOf('/');
    const name = slash === -1 ? null : file.path.slice(0, slash);
    if (!groups.has(name)) groups.set(name, { name, changedLines: 0, files: [] });
    const group = groups.get(name);
    group.changedLines += churn(file);
    group.files.push(file);
    totals.added += file.added ?? 0;
    totals.deleted += file.deleted ?? 0;
    if (file.kind === 'binary') totals.binary += 1;
    if (file.kind === 'untracked') totals.untracked += 1;
    for (const [key, pattern] of Object.entries(patterns)) {
      if (pattern.test(file.path) || (file.previousPath && pattern.test(file.previousPath))) {
        signals[key].push(file.path);
      }
    }
  }

  const areas = [...groups.values()].sort((a, b) =>
    b.changedLines - a.changedLines || comparePaths(a.name ?? '', b.name ?? ''));
  for (const area of areas) {
    area.files.sort((a, b) => churn(b) - churn(a) || comparePaths(a.path, b.path));
  }
  for (const paths of Object.values(signals)) paths.sort(comparePaths);
  return { mode, totals, signals, areas };
}

// Escape controls and formatting characters even when a filename came from a trusted repo.
function printable(value) {
  return value.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (character) =>
    `\\u{${character.codePointAt(0).toString(16)}}`);
}

function render(report, format, limit) {
  if (format === 'json') return JSON.stringify(report, null, 2);
  const markdown = format === 'markdown';
  const pathLabel = (value) => {
    const safe = printable(value);
    if (!markdown) return safe;
    const longest = Math.max(0, ...[...safe.matchAll(/`+/g)].map(([run]) => run.length));
    const fence = '`'.repeat(longest + 1);
    return `${fence} ${safe} ${fence}`;
  };
  const { totals, signals, areas, mode } = report;
  const title = `DiffTrail · ${markdown ? pathLabel(mode) : printable(mode)}`;
  const lines = [markdown ? `## ${title}` : title, ''];
  if (!totals.files) return [...lines, 'No changes in this scope.'].join('\n');
  const extras = [];
  if (totals.binary) extras.push(`${totals.binary} binary`);
  if (totals.untracked) extras.push(`${totals.untracked} untracked`);
  lines.push(`${totals.files} ${totals.files === 1 ? 'file' : 'files'} · +${totals.added} −${totals.deleted}${extras.map((extra) => ` · ${extra}`).join('')}`);
  for (const [key, paths] of Object.entries(signals)) {
    if (!paths.length) continue;
    const names = paths.slice(0, limit).map(pathLabel).join(', ');
    const remaining = paths.length > limit ? ` (+${paths.length - limit} more)` : '';
    lines.push(`${markdown ? '- ' : ''}${labels[key]} (${paths.length}) · ${names}${remaining}`);
  }
  for (const area of areas) {
    const title = `${area.name === null ? '(root)' : pathLabel(area.name + '/')} · ${area.files.length} ${area.files.length === 1 ? 'file' : 'files'}`;
    lines.push('', markdown ? `### ${title}` : title);
    for (const file of area.files.slice(0, limit)) {
      const stats = file.kind === 'text' ? `+${file.added} −${file.deleted}` : file.kind;
      const name = pathLabel(file.path);
      const origin = file.previousPath ? `${pathLabel(file.previousPath)} → ` : '';
      lines.push(`${markdown ? '- ' : '  '}${origin}${name} · ${stats}`);
    }
    if (area.files.length > limit) {
      lines.push(`${markdown ? '- ' : '  '}… ${area.files.length - limit} more`);
    }
  }
  return lines.join('\n');
}

function main() {
  const { values } = parseArgs({
    options: {
      staged: { type: 'boolean' },
      base: { type: 'string' },
      format: { type: 'string', default: 'text' },
      limit: { type: 'string', default: '5' },
      help: { type: 'boolean', short: 'h' },
      version: { type: 'boolean', short: 'v' },
    },
  });
  if (values.help) return console.log(usage);
  if (values.version) return console.log('0.1.0');
  if (values.staged && values.base !== undefined) {
    throw new Error('Choose either --staged or --base.');
  }
  if (!['text', 'markdown', 'json'].includes(values.format)) {
    throw new Error('Choose text, markdown, or json for --format.');
  }
  const limit = Number(values.limit);
  if (!/^\d+$/.test(values.limit) || !Number.isSafeInteger(limit) || limit < 1) {
    throw new Error('--limit requires a positive integer.');
  }

  const root = runGit(['rev-parse', '--show-toplevel']).replace(/\r?\n$/, '');
  const diffArgs = ['diff', '--no-ext-diff', '--no-textconv', '--find-renames', '--numstat', '-z'];
  let mode = 'working tree';
  if (values.staged) {
    mode = 'staged';
    diffArgs.push('--cached');
  } else if (values.base !== undefined) {
    const base = runGit(['rev-parse', '--verify', '--end-of-options', `${values.base}^{commit}`], root).trim();
    const fork = runGit(['merge-base', base, 'HEAD'], root).trim();
    mode = `since ${values.base}`;
    diffArgs.push(fork, 'HEAD');
  } else {
    const head = runGit(['rev-parse', '--verify', '--quiet', 'HEAD'], root, { optional: true });
    const emptyTree = () => runGit(['hash-object', '-t', 'tree', '--stdin'], root, { input: '' });
    diffArgs.push((head ?? emptyTree()).trim());
  }

  const files = parseNumstat(runGit([...diffArgs, '--'], root));
  if (mode === 'working tree') {
    const tracked = new Set(files.map((file) => file.path));
    const untracked = runGit(['ls-files', '--others', '--exclude-standard', '-z'], root)
      .split('\0').filter((path) => path && !tracked.has(path));
    for (const path of untracked) {
      files.push({ path, previousPath: null, kind: 'untracked', added: null, deleted: null });
    }
  }
  console.log(render(makeReport(mode, files), values.format, limit));
}

try {
  main();
} catch (error) {
  console.error(`difftrail: ${printable(error.message).replaceAll('\\u{a}', '\n')}`);
  process.exitCode = 1;
}
