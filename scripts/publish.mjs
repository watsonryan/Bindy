// Maintainer tool for the two local checkouts. No remote writes without --publish.
import {execFileSync} from 'node:child_process';
import {readFileSync, existsSync} from 'node:fs';
import {resolve} from 'node:path';
import {createRequire} from 'node:module';
const root=resolve(import.meta.dirname,'..'), tap=resolve(root,'../homebrew-bindy');
const require=createRequire(import.meta.url);
const {version}=require('../package.json');
const {releaseInfo}=require('./release-info.cjs');
const {feedName}=require('../src/updates.cjs');
const tag='v'+version;
const owner='watsonryan', app=owner+'/Bindy', formula=owner+'/homebrew-bindy';
const html=resolve(root,'dist/Bindy-Interactive.html');
const cask=resolve(tap,'Casks/bindy.rb');
const title='A desktop paperclip for Codex and Claude Code questions, approvals and Quick ask';
const run=(cmd,...args)=>execFileSync(cmd,args,{cwd:root,encoding:'utf8',stdio:['ignore','pipe','pipe']}).trim();
const gh=(...args)=>run('gh',...args);
const git=(folder,...args)=>run('git','-C',folder,...args);
function check(value,message) { if (!value) throw Error(message); }
function read(file) {return readFileSync(file,'utf8').trim();}
function remote(path) {
  try { return JSON.parse(gh('api',path)); }
  catch (err) { if (err.stderr?.includes('HTTP 404')) return null; throw err; }
}
function repo(name,description) {
  const current=remote('repos/'+name);
  if (!current) gh('repo','create',name,'--public','--description',description);
  else check(current.full_name===name && !current.private && !current.archived && !current.fork,
    'Check the existing GitHub repository '+name);
}
function publish() {
  check(!process.env.GH_HOST || process.env.GH_HOST==='github.com','Use github.com for this release.');
  check(/^v\d+\.\d+\.\d+-beta\.\d+$/.test(tag),'Expected a beta version.');
  for (const [dir,name] of [[root,app],[tap,formula]]) {
    check(git(dir,'remote','get-url','--push','origin')==='git@github.com:'+name+'.git','Unexpected remote for '+dir);
    check(git(dir,'branch','--show-current')==='main' && !git(dir,'status','--porcelain'),'Use a clean main branch in '+dir);
  }
  const {archive,file,sha,feed,feedSha}=releaseInfo(resolve(root,'dist'),version,'arm64');
  check(run(process.execPath,'scripts/cask.cjs')===read(cask),'Cask does not match this archive.');
  check(existsSync(html) && read(html).includes('Offline demo'),'Generate the demo first.');
  const commit=git(root,'rev-parse','HEAD');
  check(git(root,'rev-parse',tag+'^{commit}')===commit,'The local tag must point to the release commit.');
  console.log('Verified local release',tag,commit,sha);
  if (feed) console.log('Verified native update feed',feed,feedSha);
  if (process.argv.length===2) return;
  check(process.argv.length===3 && process.argv[2]==='--publish','Use --publish to publish.');
  check(gh('api','user','--jq','.login')===owner,'Sign in to GitHub as '+owner);
  repo(app,title);
  repo(formula,'Homebrew cask for Bindy on Apple silicon');
  git(root,'push','--atomic','origin','main','refs/tags/'+tag);
  const endpoint='repos/'+app;
  const releaseUrl=endpoint+'/releases/tags/'+tag;
  if (!remote(releaseUrl)) {
    const signing=feed ? 'Developer ID signed and Apple notarized. Supports in-app updates.' :
      'Ad-hoc signature only, no Apple notarization.';
    gh('release','create',tag,'--repo',app,'--verify-tag','--prerelease','--title','Bindy '+tag,
      '--notes','Apple silicon beta for macOS 13+. '+signing+' See the README for source and hook setup.',
      file,file+'.sha256',html,cask,...(feed?[feed]:[]));
  }
  const release=remote(releaseUrl);
  const zip=release?.assets.find(asset=>asset.name===archive);
  check(zip?.digest==='sha256:'+sha && zip.state==='uploaded','Check GitHub’s archive digest before publishing the cask.');
  const metadata=release.assets.find(asset=>asset.name===feedName('arm64'));
  check(feed ? metadata?.digest==='sha256:'+feedSha && metadata.state==='uploaded' : !metadata,
    'Check GitHub’s native update feed before publishing the cask.');
  git(tap,'push','origin','main');
  console.log('Published',release.html_url,'and the matching Homebrew tap.');
  const pages=remote(endpoint+'/pages');
  if (!pages) gh('api','-X','POST',endpoint+'/pages','-f','build_type=workflow');
  else check(pages.build_type==='workflow','Choose GitHub Actions as the Pages source.');
  gh('workflow','run','pages.yml','--repo',app,'--ref','main');
  const topics=['macos','electron','codex','codex-cli','claude-code','desktop','developer-tools','notifications','menu-bar','ai-assistant'];
  gh('repo','edit',app,'--homepage','https://watsonryan.github.io/Bindy/',...topics.flatMap(topic=>['--add-topic',topic]));
  console.log('Requested demo deployment. Check the Demo workflow for completion.');
}
try {publish();} catch (e) {
  console.error(e.stderr?.trim() || e.message);
  process.exitCode=1;
}
