# Benchline

Benchline compares local executables. Keep measurements reproducible and make failures visible without interrupting later executions.

## Preserve the benchmark and user data

- Keep the renderer sandboxed. Validate IPC senders and inputs in the main process. Pass argument arrays literally. Importing, previewing and recovering edits must never run commands. Require an explicit run action.
- Keep checks outside timing. Retain failed samples and warmups in reports and exclude both from rankings. Preserve immutable run configurations when defaults or task overrides change.
- Recover interrupted writes and unfinished edits without replacing the saved task. Keep input on failure and check whether a write succeeded before retrying. Preserve tasks, overrides, history and outputs when resetting preferences. Confirm destructive operations or provide reliable undo. Test backup restoration with binary files and reject paths outside the workspace.
- Keep commands, arguments, paths, environment, output and credentials out of diagnostic logs. Require consent before any telemetry or crash transmission and honor withdrawal. Open feedback as a reviewable draft.
- Ask before automatic update checks. Require separate permission for background downloads and honor withdrawal. Keep manual checks available. Restoring a backup or resetting preferences must never grant permission. Background work must preserve focus, typing and selection.
- Keep the selected release channel separate from the running build. Activate a download only on an explicit update and restart. Verify platform, runtime, channel, version, signature and workspace compatibility. Preserve the last working build and its data until a trial opens the workspace. Never commit a private signing key or ship user data.
- Keep installer files separate from the workspace. Provide Windows setup, DEB and RPM packages for each Stable and Nightly version. Test installation, upgrades and removal with isolated data. Remove only Benchline-owned files. Keep user data by default and require a separate, confirmed choice to delete it. Never traverse links into other folders.

## Changes and verification

Establish the outcome and root cause. Trace execution and data paths through callers, dependencies, shared contracts, schemas and invariants. Check tests, configuration, builds, CI, deployment, documentation and project AI guidance. Read affected implementations, consumers and tests beyond the diff. Look for conflicting assumptions, broken invariants, regressions, unnecessary complexity, duplicate work and resource waste. Verify suspected problems with tests or measurements.

Make the smallest complete fix. Preserve unrelated behavior, repair introduced regressions and report unrelated findings separately. Broad refactors, redesigns, dependency migrations and incidental cleanup require explicit scope.

Check the README, documentation, examples, comments, contributor guidance, root and nested AGENTS.md files, equivalent AI instructions and project skills including scripts and references. Synchronize affected material in the same change. Fix stale links or conflicts at their source.

Extend behavioral tests across ordinary cases, boundaries, failures and integrations. Demonstrate that regression tests catch the original defect when feasible. Run the new tests, relevant existing suites and all required checks against the final changes. Follow the [README](README.md#build-from-source) for npm commands and packaged tests. Review the final diff against the impact analysis and inspect the staged diff for unrelated edits before committing. All required checks must pass. Never weaken assertions, skip failures or bypass checks. Report blockers and leave failing work uncommitted.

## Pull requests and reviews

Post only with authorization. Keep one concern per PR. Use a short Conventional Commit title. Open with the problem, then explain the fix and final behavior, material details, risks and actual validation. Rewrite stale descriptions. Attach before/after images for UI changes and short video for motion through supported PR uploads. Keep PR-only media out of source control and disclose missing evidence.

End agent-written PR bodies with the actual model and harness. Begin comments and review replies on the user’s behalf with that attribution and the known user or handle. Use honest identifiers and “the user” when needed. Never guess or leave placeholders.

Verify feedback against current source and diff. Reply with the specific fix and evidence or a reasoned dismissal. Distinguish false positives from valid out-of-scope suggestions. Resolve threads only after addressing or justifiably dismissing the concern. Avoid repetitive updates and claims of unrun tests.
