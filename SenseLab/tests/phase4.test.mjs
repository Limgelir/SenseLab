import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempDisposableSync,cpSync,readFileSync,writeFileSync,readdirSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import {Script} from 'node:vm';
import {root,assets} from '../tools/ios-assets.mjs';
import {project} from '../tools/xcode.mjs';
import {allowed,handoffFiles,check,plan} from '../tools/check-handoff.mjs';
import {preview} from '../tools/build-ios-preview.mjs';

const bytes=file=>readFileSync(join(root,file));
const read=file=>bytes(file).toString();
const data=file=>JSON.parse(read(file));
const app='ios/SenseLab/',rs=app+'Resources/',tests='ios/SenseLabTests/Fixtures/';
const xcode='ios/SenseLab.xcodeproj/';
function clean(t){
  const dir=mkdtempDisposableSync(join(tmpdir(),'phase4-'));
  t.after(()=>dir.remove());
  for(const item of ['ios','data/models/v1','data/fixtures/3.4','data/fixtures/3.5','data/samples'])
    cpSync(join(root,item),join(dir.path,item),{recursive:true,filter:p=>!p.endsWith('.cache')&&!p.endsWith('xcuserdata')});
  return dir.path;
}
test('App 只携带 8 份内容及摘要，资源各自能通过 SHA-256 核对',()=>{
  const hashes=data(rs+'checksums.json');
  assert.deepEqual(Object.keys(hashes).sort(),['blank.png','low-contrast.png','model.json','normal.png','practice.v2.json','release.json','settings.json','words.v1.json']);
  for(const [path,hex] of Object.entries(hashes))assert.equal(createHash('sha256').update(bytes(rs+path)).digest('hex'),hex);
  const {runtime,fixtures}=assets();
  assert.equal(runtime.length,9);assert.equal(fixtures.length,3);
  assert.ok(fixtures.every(p=>!runtime.includes(p)));
});
test('正式题库与移动副本 60 词、120 义、九组配额和原六题映射逐一对应',()=>{
  const release=data(rs+'release.json'),words=data(rs+'words.v1.json').words,qs=data(rs+'practice.v2.json');
  assert.equal(words.length,60);assert.equal(qs.length,1800);
  const grid=new Map();
  for(const w of words){
    assert.equal(w.senses.length,2);
    for(const s of w.senses)for(const level of ['Q1','Q2','Q3']){
      const rows=qs.filter(q=>q.correctSense===s.id&&q.questionLevel===level);
      assert.equal(rows.length,5);
      const key=w.wordLevel+level;
      grid.set(key,(grid.get(key)??0)+rows.length);
    }
  }
  assert.equal(grid.size,9);assert.ok([...grid.values()].every(n=>n===200));
  for(const q of data('data/packs/interest.v1.json').questions){
    const current=qs.find(r=>r.questionId===release.legacyMap[q.id]);
    assert.equal(current.sentence,q.sentence);
    assert.equal(current.correctSense,q.correctSense);
  }
});
test('Swift 测试专用对照值与模型、HTTP 请求、两份档案顺序一致',()=>{
  const suite=data(tests+'swift-cases.v1.json'),paths=data(tests+'paths.v2.json');
  assert.equal(suite.tolerance,1e-6);assert.equal(new Set(suite.rows.map(r=>r.id)).size,197);
  assert.deepEqual(paths.profiles.map(p=>p.profileId),['MIX','SPACED']);
  for(const p of paths.profiles)assert.deepEqual(p.steps.map(s=>s.expected.ackSequence),[1,2,3,4,5,6]);
  assert.deepEqual(data(tests+'http.v2.json').submit.request,paths.profiles[0].steps[0].request);
});
test('工程对象引用完整，App、单测和命令行入口分别隔离',()=>{
  const pbx=read(xcode+'project.pbxproj');
  const ids=new Set([...pbx.matchAll(/^\s*([0-9A-F]{24}) = \{\s+isa = /gm)].map(m=>m[1]));
  const result=project();
  assert.equal(ids.size,result.objects);
  for(const [ref] of pbx.matchAll(/\b[0-9A-F]{24}\b/g))assert.ok(ids.has(ref),ref);
  assert.deepEqual(result.targets,[{name:'SenseLab',sources:16,resources:10},{name:'SenseLabTests',sources:2,resources:3}]);
  assert.doesNotMatch(pbx,/Runner\.swift|training\.json|sealed|xcuserdata/);
  assert.match(pbx,/COMPRESS_PNG_FILES = NO/);
  const scheme=read(xcode+'xcshareddata/xcschemes/SenseLab.xcscheme');
  assert.match(scheme,/TestableReference skipped="NO"/);
  for(const [,id] of scheme.matchAll(/BlueprintIdentifier="(\w+)"/g))assert.ok(ids.has(id));
});
test('资源副本被改动或掺入训练语料时拒绝交接',t=>{
  const dir=clean(t);
  const path=join(dir,rs,'settings.json');
  writeFileSync(path,'{}');assert.throws(()=>assets(dir),/资源内容不符/);
  writeFileSync(path,bytes(rs+'settings.json'));
  writeFileSync(join(dir,rs,'train.json'),'[]');
  assert.throws(()=>assets(dir),/非白名单/);
});
test('工程可重建，Scheme 被改或 Swift 源码未加入目标会失败',t=>{
  const dir=clean(t),scheme=join(dir,xcode,'xcshareddata/xcschemes/SenseLab.xcscheme');
  writeFileSync(scheme,'<Scheme/>');assert.throws(()=>project(dir),/Scheme/);
  project(dir,true);
  assert.equal(readFileSync(scheme,'utf8'),read(xcode+'xcshareddata/xcschemes/SenseLab.xcscheme'));
  writeFileSync(join(dir,app,'NotInTarget.swift'),'// new view');
  assert.throws(()=>project(dir),/工程/);
});
test('白名单排除缓存、档案、签名和目录穿越，不依赖开发机状态',()=>{
  for(const path of ['$db','data/.cache/file.json','server/var/demo.sqlite','tools/../data/extra.txt',
   'data/.env','ios/xcuserdata/state.plist','ios/key.p12','ios/DerivedData/state.json','server/test/no.sqlite-wal',
   'ios/../.git/config','server/secrets.json','C:/tests/a.swift','tools/private-key.json','data/key.pem'])assert.equal(allowed(path),false,path);
  const paths=handoffFiles();
  for(const p of [plan,'SenseLab/README.md','SenseLab/ios/Checks/Runner.swift','SenseLab/data/corpus/v1/sealed/test.json'])assert.ok(paths.includes(p),p);
  assert.ok(paths.every(p=>!p.includes('\\')));
  for(const dir of ['tests','tools','server/test'])for(const f of readdirSync(join(root,dir)).filter(n=>/\.(mjs|cjs)$/.test(n)))assert.ok(paths.includes('SenseLab/'+dir+'/'+f),f);
});
test('体验页可重建，使用完整题库和同一推断代码，仅本地运行',()=>{
  const page=read('docs/4-青岚书房体验.html');
  assert.ok(page===preview());
  const js=page.split('<script>')[1].split('</script>')[0];
  assert.doesNotThrow(()=>new Script(js));
  assert.doesNotMatch(js,/fetch\(|new WebSocket|XMLHttpRequest|\.sendBeacon\(/);
  assert.match(page,/default-src 'none'/);
  assert.ok(data(rs+'practice.v2.json').every(q=>page.includes(q.questionId)));
});
test('正式题与导入文本隔离，演示 HTTP 仅绑定本机，网络数据不含图片或原句',()=>{
  const types=read(app+'Domain/StudyTypes.swift');
  const request=types.split('struct Attempt:')[1].split('struct Grade:')[0];
  assert.doesNotMatch(request,/text|sentence|image|picture|Data\b|result|score/i);
  assert.match(read(app+'StudySession.swift'),/127\.0\.0\.1:8787\/v2\//);
  assert.match(read(app+'Services/Sync.swift'),/url\.host == "127\.0\.0\.1"/);
  assert.doesNotMatch(read(app+'Features/Reader.swift'),/UserDefaults|write\(to:|URLSession/);
  assert.match(read(app+'Features/Reader.swift'),/sampleID\(builtIn:builtIn,text:draft\.text,position:i\)/);
});
test('交接文件大小写、计划书引用、冻结参数、规则版本及 11 项 XCTest 定义齐全',()=>{
  const result=check();
  assert.equal(result.pack,2);assert.equal(result.model,'1.0.0');assert.equal(result.rule,'1.0.0');
  assert.equal(result.testsDefined,11);
});
