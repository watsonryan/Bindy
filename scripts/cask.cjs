'use strict';
// Generate the tap entry from the exact archive uploaded to the release.
const { releaseInfo } = require('./release-info.cjs');
const path = require('node:path');
const { version } = require('../package.json');
const {sha,feed} = releaseInfo(path.resolve(__dirname,'../dist'),version,'arm64');
const caveat = feed ? 'This beta is Developer ID signed and Apple notarized. Use Homebrew to keep this installation current.' :
  'This beta is ad-hoc signed and has no Apple notarization.\n    If macOS blocks it, keep system protections enabled and use the source build.';
process.stdout.write(`cask "bindy" do
  version "${version}"
  sha256 "${sha}"

  url "https://github.com/watsonryan/Bindy/releases/download/v#{version}/Bindy-#{version}-mac-arm64.zip"
  name "Bindy"
  desc "Desktop paperclip for Codex and Claude Code"
  homepage "https://github.com/watsonryan/Bindy"

  depends_on arch: :arm64
  depends_on macos: :ventura

  app "Bindy.app"
  binary "#{appdir}/Bindy.app/Contents/Resources/app/bin/bindyctl"

  caveats <<~EOS
    ${caveat}
    Use Bindy Settings to install hooks, then review them in /hooks in your CLI.
    Disable Open at login and remove your hooks in Settings before uninstalling.
  EOS
end
`);
