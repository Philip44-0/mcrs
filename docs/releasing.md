# Releasing MCRS

A release is a GitHub release with a ready-to-run package: the repository's files plus the app
already built. Restaurant PCs install it without Git or a build step and update to the next one with
`update-mcrs.cmd` ([deployment guide](deployment.md), section 9).

## How a release is made

Pushing a tag `vX.Y.Z` starts the workflow [`.github/workflows/release.yml`](../.github/workflows/release.yml):

1. It checks that the tag matches `version` in `package.json` and that
   `docs/release-notes/vX.Y.Z.md` exists; otherwise it stops before anything is built.
2. It runs every check of CI: lint, typecheck, format, build, `npm test`, `npm run test:removal`.
3. `node tools/package.mjs` builds the package into `release/`:
   - `mcrs-vX.Y.Z.tar.gz`, which the updater installs,
   - `mcrs-vX.Y.Z.zip`, for unpacking by hand on Windows,
   - `SHA256SUMS`, which the updater checks every download against.

   The package holds the tracked files (without `.github`), the built app
   (`apps/client/dist/client/browser`) and `.mcrs-release-files`, the list of its files. The updater
   uses that list to remove files a later release no longer has.

4. `node tools/smoke-release.mjs` unpacks the `.tar.gz` into an empty folder, installs the production
   dependencies only (`npm ci --omit=dev`), starts MCRS and checks that the API answers and the app is
   served.
5. Only then is the GitHub release published, with the release notes (their links point at the files
   of the tag) and the three files.

## Steps

1. On a branch, set the version and write the notes:

   ```
   npm version 1.1.0 --no-git-tag-version
   ```

   This changes `package.json` and `package-lock.json`. Then add `docs/release-notes/v1.1.0.md`: what
   is new, what changed, and **whether the database changes** (going back to an older version then
   needs the backup; the deployment guide refers to this).

2. Pull request, CI green, merge into `main`.
3. Tag the merge commit on `main` and push the tag:

   ```
   git checkout main
   git pull
   git tag v1.1.0
   git push origin v1.1.0
   ```

4. Watch the run under Actions › Release. When it is green, the release is on the releases page and
   `update-mcrs.cmd --check` on a PC reports it.

A failed run publishes nothing. Fix the problem on `main`, then move the tag to the fixed commit
(`git tag -f v1.1.0 <commit>`, `git push -f origin v1.1.0`) or use the next patch version.

## Trying the package locally

```
npm run build
node tools/package.mjs
node tools/smoke-release.mjs release/mcrs-v<version>.tar.gz
```

The updater can install a package file directly, also into a test copy of an installation:
`node tools/update.mjs --from release/mcrs-v<version>.tar.gz`. It refuses a Git checkout, so run it
inside an unpacked package, not in the repository.

## Versions

`MAJOR.MINOR.PATCH`: a new minor version for new features or modules, a patch version for fixes, a
new major version when an update needs more than `update-mcrs.cmd` (for example a manual step). The
module versions in `module.json` are separate: change a module's version whenever the module
changes, so phones with an older app see the mismatch screen.
