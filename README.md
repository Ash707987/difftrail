# DiffTrail

**Get your bearings before you open the diff.**

DiffTrail turns Git changes into a short review map. Areas with the most changed lines appear first, with separate callouts for migrations, CI workflows, dependencies, and tests. Run it after a coding agent finishes, before a commit, or while reviewing a branch.

```text
DiffTrail · working tree

4 files · +61 −12 · 1 untracked
Migrations (1) · db/migrations/004_add_labels.sql
Test files (1) · tests/labels.test.js

src/ · 1 file
  src/labels.js · +32 −12

db/ · 1 file
  db/migrations/004_add_labels.sql · +18 −0

tests/ · 1 file
  tests/labels.test.js · +11 −0

(root) · 1 file
  notes.md · untracked
```

## Run it

Requires Git and Node.js 20 or newer. Install the source from GitHub with npm:

```sh
npm install -g github:Ash707987/difftrail#v0.1.0
```

Run it anywhere inside a Git working tree:

```sh
difftrail                              # Working tree, including untracked files
difftrail --staged                     # What the next commit will contain
difftrail --base origin/main           # Changes since your branch diverged
difftrail --format markdown --limit 3  # Paste into a PR or handoff
difftrail --format json                # Complete report for scripts
```

You can also clone the repository and run `node /path/to/difftrail/difftrail.mjs` from the project you want to inspect.

## What the map shows

- **Working tree** compares tracked changes with `HEAD` and lists untracked files that Git would show. An empty repository works too.
- **Staged** compares the index with `HEAD`. **Base** compares the merge base of your chosen ref and `HEAD` with `HEAD`, so uncommitted edits stay out of a branch review.
- Renames detected by Git show both paths. Untracked and binary files appear without line counts. Path-based callouts reflect common naming conventions and can miss files that use a different layout.
- Text and Markdown show five files per area and per callout by default. JSON includes every entry with numeric line counts or `null` when unavailable. The CLI exits with 0 after a successful report and 1 on an input or Git error.

DiffTrail runs locally, has zero runtime dependencies, and needs no account or API key. It reads Git statistics and filenames without sending repository data anywhere.

## Develop

```sh
npm test
```

The test suite runs the CLI against temporary Git repositories. DiffTrail is licensed under the [MIT License](LICENSE).
