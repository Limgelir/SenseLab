// Read-only handoff gate. All service writes go to an isolated in-memory database.
import assert from 'node:assert/strict';
import {readFileSync,readdirSync,lstatSync} from 'node:fs';
import {resolve,join,dirname,relative,sep} from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {project} from './xcode.mjs';
import {root} from './ios-assets.mjs';
import {preview} from './build-ios-preview.mjs';
import {replay} from './replay.mjs';
import {replayV2} from './replay-v2.mjs';
import {start} from '../server/src/http.mjs';

export const plan='词境-项目计划书.md';
const read=file=>readFileSync(join(root,file),'utf8');
const data=file=>JSON.parse(read(file));
export function allowed(path){
  if(typeof path!=='string'||path.includes('..')||/[\\:\x00-\x1f$]/.test(path)||
      /(^|\/)(?:\.|xcuserdata|DerivedData|var\/|node_modules|secrets?|credentials?|private[-_]?key)/i.test(path))return false;
  if(['README.md','词境-交互原型.html'].includes(path))return true;
  return /^(?:data|docs|prototype|tools|tests|ios|server\/(?:public|test|src|migrations))\/[\p{L}\p{N}_. -]+(?:\/[\p{L}\p{N}_. -]+)*\.(?:json|png|txt|md|svg|mjs|js|cjs|css|html|sql|swift|plist|pbxproj|xcscheme|ps1)$/u.test(path);
}
export function handoffFiles(){
  const list=data('tools/handoff-files.json');
  const seen=new Set();
  for(const path of list){
    assert.ok(allowed(path),'不允许交接 '+path);
    const key=path.normalize('NFC').toLowerCase();
    assert.ok(!seen.has(key),'文件名冲突 '+path);seen.add(key);
    let parent=root;
    for(const part of path.split('/')){
      assert.ok(readdirSync(parent).includes(part),'缺少文件或大小写不一致 '+path);
      parent=join(parent,part);
      assert.ok(!lstatSync(parent).isSymbolicLink(),'不允许链接 '+path);
    }
    assert.ok(lstatSync(parent).isFile(),path);
  }
  const paths=[plan,'SenseLab/.gitignore',...list.map(p=>'SenseLab/'+p)];
  for(const p of paths.slice(0,2))assert.ok(lstatSync(resolve(root,'..',p)).isFile(),p);
  return paths;
}
export function check(){
  const files=handoffFiles(),included=new Set(files);
  for(const from of files.filter(f=>f.endsWith('.md'))){
    const path=resolve(root,'..',from);
    const doc=readFileSync(path,'utf8');
    for(const [,href] of doc.matchAll(/\]\(([^)\s]+)\)/gu)){
      if(/^(?:https?:|#)/.test(href))continue;
      const target=relative(resolve(root,'..'),resolve(dirname(path),decodeURIComponent(href.split('#')[0]))).split(sep).join('/');
      assert.ok(included.has(target)||files.some(f=>f.startsWith(target+'/')),'文档未附带 '+from+' → '+target);
    }
  }
  const {targets,objects}=project();
  const xcode=read('ios/SenseLab.xcodeproj/project.pbxproj');
  assert.doesNotMatch(xcode,/DEVELOPMENT_TEAM|[A-Z]:\\|\/Users\/|\/home\/|sourceTree = "<absolute>"|PBXShellScriptBuildPhase/);
  for(const name of ['SenseLab','SenseLabTests']){
    for(const file of readdirSync(join(root,'ios',name),{recursive:true,withFileTypes:true})){
      if(!file.isFile()||file.name.startsWith('.'))continue;
      const from=relative(root,join(file.parentPath,file.name)).split(sep).join('/');
      assert.ok(included.has('SenseLab/'+from),'未交接 '+from);
    }
  }
  const manifest=data('ios/SenseLab/Resources/release.json');
  const checks=data('ios/SenseLab/Resources/checksums.json');
  const fixtures=data('ios/SenseLabTests/Fixtures/paths.v2.json');
  const cases=data('ios/SenseLabTests/Fixtures/swift-cases.v1.json');
  assert.equal(manifest.catalogSha256,checks['words.v1.json']);
  assert.equal(manifest.packSha256,checks['practice.v2.json']);
  assert.equal(manifest.modelFreezeSha256,cases.freezeSha256);
  assert.equal(manifest.modelVersion,cases.modelVersion);
  for(const key of ['ruleVersion','packVersion','packSha256','apiVersion'])assert.equal(manifest[key],fixtures[key]);
  assert.equal(cases.rows.length,197);
  assert.equal(fixtures.profiles.flatMap(f=>f.steps).length,12);
  assert.ok(read('docs/4-青岚书房体验.html')===preview(),'请重新生成体验页');
  const count=read('ios/SenseLabTests/SenseLabTests.swift').match(/\bfunc test\w+\(/g).length;
  assert.equal(count,11);
  assert.match(read('ios/SenseLab/Info.plist'),/NSAllowsLocalNetworking/);
  assert.doesNotMatch(read('ios/SenseLab/Info.plist'),/NSAllowsArbitraryLoads/);
  return {files:files.length,targets,objects,testsDefined:count,pack:manifest.packVersion,model:manifest.modelVersion,rule:manifest.ruleVersion};
}

function exec(...args){
  const r=spawnSync(process.execPath,args,{cwd:root,stdio:'inherit',windowsHide:true});
  if(r.error)throw r.error;
  assert.equal(r.status,0,'检查未通过 '+args.join(' '));
}
async function full(){
  for(const name of ['practice','corpus','prepare','evaluate','cases-v2'])exec('tools/'+name+'.mjs','--check');
  const tests=['tests','server/test'].flatMap(d=>readdirSync(join(root,d)).filter(f=>f.endsWith('.test.mjs')).sort().map(f=>d+'/'+f));
  exec('--test','--test-reporter=spec',...tests);
  const service=await start({filename:':memory:',demo:true});
  try{
    const port=Number(new URL(service.url).port);
    for(const [run,n] of [[replay,8],[replayV2,6]]){
      assert.equal((await run({port})).saved,n);
      const duplicate=await run({port,log:()=>{}});
      assert.equal(duplicate.saved,0);
      assert.equal(duplicate.duplicates,n);
      assert.equal(duplicate.total,n);
    }
  }finally{await service.close()}
  console.log('PASS 全部命令行检查及 v1、v2 独立回放与重复提交');
}
if(process.argv[1]&&fileURLToPath(import.meta.url)===resolve(process.argv[1])){
  const flag=process.argv[2];
  assert.ok(process.argv.length<=3&&[undefined,'--full','--files','--browser'].includes(flag),'用法 node tools/check-handoff.mjs [--full | --files | --browser]');
  if(flag==='--files'){
    console.log(JSON.stringify(handoffFiles()).replace(/[^\x20-\x7e]/g,c=>'\\u'+c.charCodeAt(0).toString(16).padStart(4,'0')));
  }else{
    console.log('PASS 工程、样图、题库、版本、交接清单及本地文档链接',check());
    if(flag==='--full')await full();
    if(flag==='--browser'){
      const suites=readdirSync(join(root,'tests')).filter(f=>f.endsWith('.cjs')).sort();
      for(const suite of suites)exec('tests/'+suite);
      console.log('PASS 浏览器回归',suites.length);
    }
  }
}
