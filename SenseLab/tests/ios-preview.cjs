const {chromium}=require('playwright');
const {pathToFileURL}=require('node:url');
const {resolve}=require('node:path');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.platform==='win32'?{channel:'msedge'}:{})});
 try{
  const page=await browser.newPage({viewport:{width:1110,height:900}}),issues=[];
  page.setDefaultTimeout(2500);
  page.on('pageerror',e=>{console.error(e);issues.push(e.message)});
  page.on('request',r=>{if(!r.url().startsWith('file:'))issues.push(r.url())});
  page.on('dialog',async d=>{if(d.type()!=='confirm')issues.push(d.message);await d.accept()});
  const item=id=>page.locator('[data-do="'+id+'"]');
  const tap=id=>id.startsWith('cue:')?page.locator('.token[data-do="'+id+'"]').click():item(id).first().click();
  const visible=async text=>assert.ok((await page.locator('#page').innerText()).includes(text),text);
  const check=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth&&document.querySelector('#page').scrollWidth<=document.querySelector('#page').clientWidth));
  const shot=async name=>{await check();if(process.argv.includes('--shots'))await page.screenshot({path:resolve(__dirname,'../docs/preview/studio-'+name+'.png')})};
  const sample=async()=>{await tap('sample');await tap('target:3');await tap('formal')};
  const answer=async (meaning,index)=>{await tap('choice:interest.'+meaning);await tap('cue:'+index);await tap('submit')};
  await page.goto(pathToFileURL(resolve(__dirname,'../docs/4-青岚书房体验.html')).href);
  assert.deepEqual(issues,[]);
  await shot('home');await sample();
  await tap('choice:interest.hobby');assert.ok(await item('submit').isDisabled());assert.ok(await item('cue:3').isDisabled());
  await tap('cue:5');await tap('cue:0');await tap('cue:2');await visible('2/2');await tap('cue:0');await shot('question');
  await tap('submit');await visible('对照另一义');await shot('feedback');
  assert.equal(await item('layer').count(),0,'interest 不应显示模型线索');
  await page.reload();await visible('接着练');await tap('go');await visible('music');await answer('hobby',3);await visible('换句独立判断');
  await tap('resume:interest');await visible('mortgage');await answer('money',1);await visible('09:00');await tap('review');await visible('作答记录 · 3');await visible('2 / 3');await shot('review');
  await tap('history:1');await visible('student');
  for(const width of [390,320]){
   await page.setViewportSize({width,height:780});
   await tap('home');await check();await tap('library');
   await page.locator('#words').selectOption('L3');await visible('20 个词');
   await page.locator('#questions').selectOption('Q1');
   await page.locator('#search').fill('interest');await visible('没有匹配');
   await page.locator('#search').fill('');await check();
   await page.locator('[data-do^="word:"]').first().click();await page.locator('[data-do^="start:"]').click();await visible('L3 / Q1');await check();
   await tap('read');await page.locator('#draft').fill('interest');await tap('target:0');await visible('无法判断');await check();
   await tap('sample');await page.locator('#draft').fill('The bank shows interest in <img src=x> music');await tap('target:3');await visible('不计分');
   assert.equal(await item('formal').count(),0);
   await tap('review');await visible('作答记录 · 3');await check();
  }
  await page.locator('#reset').click();await tap('library');await tap('word:charge');await tap('start:charge');
  await tap('choice:charge.battery');await tap('cue:3');await tap('submit');
  await tap('layer');await visible('显示题库依据');await tap('layer');
  await page.locator('#reset').click();await sample();await tap('choice:interest.money');await tap('unsure');await tap('submit');await visible('依据不足');
  await tap('resume:interest');await visible('Early');await answer('money',5);await tap('review');await visible('1 / 1');
  await page.locator('#reset').click();await sample();await answer('money',1);await visible('已找到依据');await tap('resume:interest');await answer('hobby',1);
  await tap('review');await tap('due:interest.money');await visible('到期复习');
  assert.deepEqual(issues,[]);
  console.log('PASS offline studio, 3 widths, 3 branches, hint exclusion, scoring, reviews, recall, filters, abstention and reset');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1});
