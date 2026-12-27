'use strict';
// Generate the tap entry from the exact archive uploaded to the release.
const { createHash } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { version } = require('../package.json');
const name = 'Bindy-'+version+'-mac-arm64.zip';
const file = path.resolve(__dirname,'../dist',name);
const sha = createHash('sha256').update(fs.readFileSync(file)).digest('hex');
if (fs.readFileSync(file+'.sha256','utf8').trim() !== sha+'  '+name) throw Error('Release archive checksum mismatch.');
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
    This beta is ad-hoc signed and has no Apple notarization.
    If macOS blocks it, keep system protections enabled and use the source build.
    Use Bindy Settings to install hooks, then review them in /hooks in your CLI.
    Disable Open at login and remove your hooks in Settings before uninstalling.
  EOS
end
`);
