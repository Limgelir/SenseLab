import { join } from 'node:path';
import { inflateSync,crc32 } from 'node:zlib';
import { readJson,tokens } from './catalog.mjs';
import { verifiedBytes } from './corpus-access.mjs';
import { ensure } from './practice-core.mjs';

// Decode just the fixed, 8-bit, non-interlaced RGB fixture format. No OCR is simulated here.
function inspect(bytes){
  ensure(bytes.subarray(0,8).toString('hex')==='89504e470d0a1a0a','PNG 文件头不符');
  const chunks=[];
  let w,h;
  for(let pos=8;pos<bytes.length;){
    const n=bytes.readUInt32BE(pos),kind=bytes.toString('ascii',pos+4,pos+8);
    const data=bytes.subarray(pos+8,pos+8+n);
    ensure(crc32(bytes.subarray(pos+4,pos+8+n))===bytes.readUInt32BE(pos+8+n),'块校验失败');
    if(kind==='IHDR'){
      w=data.readUInt32BE(0);h=data.readUInt32BE(4);
      ensure(w===1600 && h===400 && data.subarray(8).toString('hex')==='0802000000','PNG 规格改变');
    }
    if(kind==='IDAT')chunks.push(data);
    pos+=12+n;
  }
  const stride=w*3,buffer=inflateSync(Buffer.concat(chunks),{maxOutputLength:(stride+1)*h});
  ensure(buffer.length===(stride+1)*h,'PNG 行长不符');
  const out=new Uint8Array(stride*h);
  let min=255,max=0,left=w,right=-1,top=h,bottom=-1,ink=0;
  for(let y=0;y<h;y++){
    const start=y*(stride+1),filter=buffer[start];
    ensure(filter<=4,'未知滤镜');
    for(let i=0;i<stride;i++){
      const k=y*stride+i;
      const a=i>=3?out[k-3]:0,b=y?out[k-stride]:0,c=y&&i>=3?out[k-stride-3]:0;
      const da=Math.abs(b-c),db=Math.abs(a-c),dc=Math.abs(a+b-2*c);
      const p=da<=db&&da<=dc?a:db<=dc?b:c;
      out[k]=buffer[start+i+1]+[0,a,b,Math.floor((a+b)/2),p][filter];
      if(i%3!==2)continue;
      const v=out[k];
      ensure(v===out[k-1]&&v===out[k-2],'非灰度样图');
      min=Math.min(v,min);max=Math.max(v,max);
      if(v<248){
        const x=(i-2)/3;
        left=Math.min(left,x);right=Math.max(right,x);top=Math.min(top,y);bottom=Math.max(bottom,y);ink++;
      }
    }
  }
  return {min,max,ink,box:ink?[left,top,right,bottom]:null};
}

export function checkSamples(root){
  const dir=join(root,'samples'),meta=readJson(join(dir,'manifest.v1.json'));
  const v2=readJson(join(root,'packs','practice.v2.manifest.json')),id=v2.legacyMap.Q101;
  const q=readJson(join(root,'packs','practice.v2.json')).find(q=>q.questionId===id);
  ensure(meta.version===1 && !meta.visionTested && meta.legacy==='Q101' && id===meta.questionId &&
    q.sentence===meta.afterCorrection && q.wordId===meta.target && q.targetIndex===meta.targetIndex &&
    tokens(q.sentence)[meta.targetIndex]===meta.target && meta.width===1600&&meta.height===400,'校对目标与 Q101 不一致');
  const expected=['normal.png','low-contrast.png','blank.png'];
  ensure(meta.images.length===3,'样图缺额');
  const results=meta.images.map((item,i)=>{
    ensure(item.file===expected[i] && !!item.action,'样图文件不符');
    const info=inspect(verifiedBytes(join(dir,item.file),item.sha256));
    ensure(info.min===[31,218,248][i]&&info.max===248 && item.gray.join() === [info.min,info.max].join(),'灰度范围异常');
    if(i===2)ensure(info.ink===0,'空白图含文字像素');
    else ensure(info.ink>5000 && info.box[0]>30 && info.box[2]<1570 && info.box[1]>20 && info.box[3]<380,'正文缺失或截断');
    return {file:item.file,...info};
  });
  ensure(results[0].box.every((v,i)=>Math.abs(v-results[1].box[i])<=2),'样图正文未对齐');
  return results;
}
