const {chromium}=require('playwright');
const {mkdtempDisposableSync,mkdirSync}=require('node:fs');
const {join,resolve}=require('node:path');
const {tmpdir}=require('node:os');
const assert=require('node:assert/strict');
const {promisify}=require('node:util');
const exec=promisify(require('node:child_process').execFile);

async function main() {
  const {start}=await import('../server/src/http.mjs');
  const dir=mkdtempDisposableSync(join(tmpdir(),'senselab-multi-ui-'));
  const filename=join(dir.path,'mixed.sqlite');
  let browser,app;
  try {
    app=await start({filename,demo:true});
    const origin=app.url,port=new URL(origin).port;
    const replay=async(...args)=>(await exec(process.execPath,[resolve(__dirname,'../tools/replay-v2.mjs'),'--port',port,...args],
      {windowsHide:true,timeout:15000})).stdout;
    const executablePath=process.env.SENSELAB_TEST_BROWSER;
    browser=await chromium.launch({headless:true,...(executablePath?{executablePath}:process.platform==='win32'?{channel:'msedge'}:{})});
    const page=await browser.newPage({viewport:{width:1366,height:930},timezoneId:'UTC'});
    page.setDefaultTimeout(9000);
    const errors=[];
    page.on('pageerror',e=>errors.push(e.message));
    page.on('request',req=>{
      if(new URL(req.url()).origin!==origin || req.method()!=='GET') errors.push(req.url());
    });
    const expectText=(id,value)=>page.waitForFunction(([id,value])=>document.querySelector(id)?.textContent===value,[id,value]);
    const shot=async(name)=>{
      if (!process.argv.includes('--shots')) return;
      const folder=join(__dirname,'../docs/preview');
      mkdirSync(folder,{recursive:true});
      await page.screenshot({path:join(folder,name+'.png'),fullPage:true});
    };
    const contains=async(id,re)=>assert.match(await page.locator(id).innerText(),re);
    const widths=async()=>{
      for(const width of [1366,1024,790,393,320]) {
        await page.setViewportSize({width,height:910});
        assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth>innerWidth),false,'横向溢出 '+width);
      }
      await page.setViewportSize({width:1366,height:930});
    };
    await page.goto(origin+'/demo/v2',{waitUntil:'domcontentloaded'});
    await expectText('#connection','实时连接');
    await expectText('#score','0 / 0');
    await widths();
    assert.match(await replay('--first'),/新增 2 条，重复 0 条/);
    await expectText('#score','1 / 2');
    await contains('#queue',/待做对照题/);
    await contains('#queue',/待做提示题/);
    await contains('#queue',/P-a5dff4ca077ae5ed/);
    await shot('multi-first');
    await widths();
    console.log('PASS 两轮分流，准备停服');
    await app.close();app=null;
    await expectText('#connection','连接中断，正在重连');
    await expectText('#score','1 / 2');
    app=await start({filename,demo:true,port:Number(port)});
    await expectText('#connection','实时连接');
    console.log('PASS 重连后恢复，开始补交');
    assert.match(await replay(),/新增 4 条，重复 2 条/);
    await expectText('#score','5 / 6');
    await expectText('#replays','2 次');
    await expectText('#solo','4 / 5');
    await expectText('#transfer','2 / 2');
    await contains('#queue',/2026-12-13 09:00/);
    await contains('#queue',/2026-12-14 09:00/);
    await widths();
    await shot('multi-complete');
    const count=()=>page.locator('#events button').count();
    for(const [key,n] of [['byWordLevel',2],['byQuestionLevel',2],['byWord',2],['bySense',3]]) {
      await page.selectOption('#group',key);
      assert.equal(await page.locator('#bars button').count(),n);
      await page.locator('#bars button').first().click();
      assert.equal(await count(),3);
      await page.click('#reset');
      assert.equal(await count(),6);
    }
    await page.click('#mistakes button');
    assert.equal(await count(),1);
    await contains('#detail',/Her hobby is funded by interest from government bonds/);
    await contains('#detail',/我说不准.*bonds/);
    await contains('#detail',/选成「兴趣」/);
    await shot('multi-mistake');
    await page.click('#reset');
    await page.locator('#events button').first().click();
    await contains('#detail',/duties/);
    assert.match(await replay('--gap'),/SEQUENCE_GAP/);
    assert.match(await replay(),/新增 0 条，重复 6 条/);
    await expectText('#replays','8 次');
    assert.equal(await count(),6);
    await expectText('#score','5 / 6');
    await page.reload({waitUntil:'domcontentloaded'});
    await expectText('#score','5 / 6');
    await expectText('#replays','8 次');
    assert.deepEqual(errors,[]);
    console.log('PASS 多词观察台，双词切换、四维筛选、错题回查、香港日期、五档宽度、幂等重发、重启重连和刷新');
  } finally {
    await browser?.close();
    await app?.close();
    dir.remove();
  }
}
main().catch(e=>{console.error(e);process.exitCode=1;});
