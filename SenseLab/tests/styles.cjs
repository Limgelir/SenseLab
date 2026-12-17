const {chromium}=require('playwright');
const {pathToFileURL}=require('node:url');
const {resolve}=require('node:path');
const assert=require('node:assert/strict');
(async()=>{
 const browser=await chromium.launch({headless:true,...(process.platform==='win32'?{channel:'msedge'}:{})});
 try {
  const page=await browser.newPage({viewport:{width:1210,height:830}});
  const issues=[];
  page.on('pageerror',e=>issues.push(e.message));
  page.on('request',r=>{if(!r.url().startsWith('file:')) issues.push(r.url())});
  await page.goto(pathToFileURL(resolve(__dirname,'../docs/4-界面风格对比.html')).href);
  assert.deepEqual(issues,[]);
  for(const width of [1210,393,320]) {
   await page.setViewportSize({width,height:830});
   for (const [i,name] of ['今天','做题','讲解'].entries()) {
    await page.getByRole('button',{name,exact:true}).click();
    assert.equal(await page.locator('.phone').count(),3);
    assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth));
    if(width===1210 && process.argv.includes('--shots')) await page.screenshot({path:resolve(__dirname,'../docs/preview/styles-'+i+'.png'), fullPage:true});
   }
  }
  assert.deepEqual(issues,[]);
  console.log('PASS 3 styles × 3 screens × 3 widths');
 }finally{await browser.close()}
})().catch(e=>{console.error(e);process.exitCode=1})
