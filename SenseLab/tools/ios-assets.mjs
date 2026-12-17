import {readFileSync, writeFileSync, mkdirSync, readdirSync} from 'node:fs';
import {join,resolve,dirname} from 'node:path';
import {fileURLToPath} from 'node:url';
import assert from 'node:assert/strict';
import {deflateSync,crc32} from 'node:zlib';
import {bundled,compileBundle} from '../server/src/pack-v2.mjs';
import {json,digest} from './practice-core.mjs';

export const root=fileURLToPath(new URL('../',import.meta.url));
// Render an opaque, single-size iOS icon: a sun over a ridge that opens like a book.
function icon() {
  const chunk=(name,bytes)=>{
    const out=Buffer.alloc(bytes.length+12);
    out.writeUInt32BE(bytes.length);out.write(name,4);bytes.copy(out,8);
    out.writeUInt32BE(crc32(out.subarray(4,-4)),out.length-4);
    return out;
  };
  const N=1024,header=Buffer.alloc(13);
  header.writeUInt32BE(N);header.writeUInt32BE(N,4);header[8]=8;header[9]=2;
  const pixels=Buffer.alloc(N*(N*3+1));
  for(let y=0;y<N;y++) for(let x=0;x<N;x++){
    const d=Math.abs(x-512), ridge=501-d*.55, edge=837-d*.4;
    let rgb=[17,83+Math.floor(18*x/N),69+Math.floor(18*y/N)];
    if ((x-580)**2+(y-298)**2<111**2) rgb=[255,177,102];
    if (d<372&&y>ridge+44*Math.sin(x/104)&&y<edge) rgb=[136,189,158];
    if(d<363&&y>ridge+158+27*Math.cos(x/71)&&y<edge) rgb=[201,224,202];
    if(d<363&&y>ridge+212+20*Math.cos(x/91)&&y<edge) rgb=[252,249,226];
    if(d<12&&y>501&&y<edge) rgb=[17,83,69];
    pixels.set(rgb,y*(N*3+1)+1+x*3);
  }
  return Buffer.concat([Buffer.from('89504e470d0a1a0a','hex'),chunk('IHDR',header),chunk('IDAT',deflateSync(pixels)),chunk('IEND',Buffer.alloc(0))]);
}
export function assets(dir=root,write=false){
  const read=p=>readFileSync(join(dir,'data',p));
  const r=bundled();
  compileBundle(r);
  const data={'words.v1.json':json(r.catalog),'practice.v2.json':json(r.rows),'release.json':json(r.manifest)};
  for(const name of ['model.json','settings.json']) data[name]=json(JSON.parse(read('models/v1/'+name)));
  for (const name of ['normal','low-contrast','blank']) data[name+'.png']=read('samples/'+name+'.png');
  const checks=Object.fromEntries(Object.entries(data).map(([k,v])=>[k,digest(v)]));
  const freeze=JSON.parse(read('models/v1/freeze.json'));
  assert.equal(checks['model.json'],freeze.modelSha256);
  assert.equal(checks['settings.json'],freeze.settingsSha256);
  for(const entry of JSON.parse(read('samples/manifest.v1.json')).images)assert.equal(checks[entry.file],entry.sha256);
  data['checksums.json']=json(checks);
  const tests={'swift-cases.v1.json':read('fixtures/3.4/swift-cases.v1.json'),'paths.v2.json':read('fixtures/3.5/paths.v2.json'),
    'http.v2.json':read('fixtures/3.5/http.v2.json')};
  function output(sub,files){
    const folder=join(dir,'ios',sub);
    if(write) mkdirSync(folder,{recursive:true});
    for(const [file,bytes] of Object.entries(files)){
      const path=join(folder,file);
      if(write) writeFileSync(path,bytes);
      assert.equal(digest(readFileSync(path)),digest(bytes),'资源内容不符 '+path);
    }
    assert.deepEqual(readdirSync(folder).sort(),Object.keys(files).sort(),'非白名单内容 '+sub);
  }
  output('SenseLab/Resources',data);
  output('SenseLabTests/Fixtures',tests);
  const info={author:'xcode',version:1};
  const catalog=join(dir,'ios/SenseLab/Assets.xcassets');
  const base=json({info});
  if(write){mkdirSync(catalog,{recursive:true});writeFileSync(join(catalog,'Contents.json'),base)}
  assert.equal(readFileSync(join(catalog,'Contents.json'),'utf8'),base);
  const appicon=join(catalog,'AppIcon.appiconset','AppIcon.png');
  const expectedIcon=icon();
  if(write) {mkdirSync(dirname(appicon),{recursive:true});writeFileSync(appicon,expectedIcon);}
  const bytes=readFileSync(appicon);
  assert.equal(bytes.readUInt32BE(16),1024);assert.equal(bytes.readUInt32BE(20),1024);assert.equal(bytes[25],2);
  output('SenseLab/Assets.xcassets/AppIcon.appiconset',{'AppIcon.png':expectedIcon,
    'Contents.json':json({images:[{filename:'AppIcon.png',idiom:'universal',platform:'ios',size:'1024x1024'}],info})});
  return {runtime:Object.keys(data),fixtures:Object.keys(tests)};
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url)){
  console.log(assets(root,process.argv.includes('--build')));
}
