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

### Signed macOS updates

The default build uses an ad-hoc signature and publishes no update feed. To enable native updates, set `BINDY_SIGN_IDENTITY` to a Developer ID Application identity and `BINDY_NOTARY_PROFILE` to the name of your local notarytool keychain profile before running the build above. Keep the signing identity consistent across releases. Signing alone leaves native updates off.

After signature and staple verification the build writes `dist/updates/<ZIP SHA-256>/Bindy-mac-arm64.json`. The directory ties the feed to one exact archive. Ignore leftover feeds from earlier builds. **test:mac** reads the app’s update flag, validates the notarization ticket for enabled builds and checks the feed version, architecture-specific URL, size, date and checksum. Test the signed app on a clean Mac and verify an update from the previous signed build before announcing availability.

Generate the cask and run the local checks above against that same ZIP. The local publisher chooses the signing notes, includes the matching JSON by its basename, and checks the uploaded feed digest before pushing the tap. The generated cask recommends Homebrew upgrades for tap installs. The helper targets Apple silicon. An Intel build uses `Bindy-mac-x64.json` and needs separate distribution.

The tag workflow below builds an ad-hoc release. Coordinate the local publish so the signed release is created first. If an existing release has a different archive or feed, stop and use a new version.

## GitHub Actions build

Pushing a new beta tag triggers the release workflow. To rerun the workflow for an existing tag without a release, use `gh workflow run release.yml --ref vVERSION` on the published repository. The workflow runs tests, builds the ad-hoc package and publishes a prerelease with its matching `bindy.rb`. After verifying the downloaded archive checksum, copy **that release’s** cask to the tap and commit it. The app repository workflow has no credentials for the tap.

## Hosted demo

The [live demo](https://watsonryan.github.io/Bindy/) is served from the root of the `gh-pages` branch. Run `npm run pages` and publish only the generated `_site/index.html`, `icon.png` and `.nojekyll` there. Check the deployed HTML against the local build. If you switch the Pages source to GitHub Actions, use the Demo workflow instead.

## Visual assets

Run `node scripts/hero.cjs` with the installed Electron dependency, ImageMagick 7 and macOS iconutil. The demo uses scripted input. Inspect the GIF and icon before committing.
