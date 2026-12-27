# Publishing a beta

Use the GitHub Actions build for SSH publication. The local release helper is for an authenticated maintainer publishing a locally signed build. Each archive has its own SHA-256 checksum. Never swap an archive under an existing release.

## Local build and Homebrew tap

Use an Apple silicon Mac with the Bindy checkout beside the `homebrew-bindy` checkout. The release helper checks both branches, SSH remotes, the Git tag, demo and archive before publication. Set the beta version in the package manifest and lockfile, commit the source, and create the matching local tag.

```sh
npm ci
npm run check
npm run pages
npm run build:mac
npm run test:mac
node scripts/cask.cjs > ../homebrew-bindy/Casks/bindy.rb
```

Review and commit the generated cask in the tap. Run `node scripts/publish.mjs` for local checks. With GitHub CLI authenticated to the maintainer account and able to publish workflows, `node scripts/publish.mjs --publish` creates missing public repositories, pushes main and the tag, and creates a prerelease. It verifies the uploaded archive digest before pushing the tap. It requests an Actions deployment for Pages. Check CI and Demo in GitHub Actions, then verify the URL and test the tap from a clean account.

The default build uses an ad-hoc signature. To sign and notarize, set `BINDY_SIGN_IDENTITY` to a Developer ID Application identity and `BINDY_NOTARY_PROFILE` to the name of your local notarytool keychain profile before building. Verify with macOS on a clean machine. Update the beta caveats before publishing a notarized release.

## GitHub Actions build

Pushing a new beta tag triggers the release workflow. To rerun the workflow for an existing tag without a release, use `gh workflow run release.yml --ref vVERSION` on the published repository. The workflow runs tests, builds the ad-hoc package and publishes a prerelease with its matching `bindy.rb`. After verifying the downloaded archive checksum, copy **that release’s** cask to the tap and commit it. The app repository workflow has no credentials for the tap.

## Hosted demo

The [live demo](https://watsonryan.github.io/Bindy/) is served from the root of the `gh-pages` branch. Run `npm run pages` and publish only the generated `_site/index.html`, `icon.png` and `.nojekyll` there. Check the deployed HTML against the local build. If you switch the Pages source to GitHub Actions, use the Demo workflow instead.

## Visual assets

Run `node scripts/hero.cjs` with the installed Electron dependency, ImageMagick 7 and macOS iconutil. The demo uses scripted input. Inspect the GIF and icon before committing.
