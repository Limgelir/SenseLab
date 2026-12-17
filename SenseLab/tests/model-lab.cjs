// Optional UI regression. Isolated context, no network access or user profile, no application writes.
const assert=require('node:assert/strict');
const {chromium}=require('playwright');
const {resolve}=require('node:path');
const {pathToFileURL}=require('node:url');
const {readFileSync}=require('node:fs');
const here=path=>resolve(__dirname,'..',path);
const read=path=>JSON.parse(readFileSync(here(path),'utf8'));
async function main(){
  const browser=await chromium.launch({headless:true,...(process.env.SENSELAB_TEST_BROWSER?
    {executablePath:process.env.SENSELAB_TEST_BROWSER}:process.platform==='win32'?{channel:'msedge'}:{})});
  try{
    const page=await browser.newPage({viewport:{width:1280,height:880},offline:true}),issues=[];
    page.setDefaultTimeout(4000);
    page.on('pageerror',e=>issues.push(e.message));
    page.on('console',e=>{if(e.type()==='error')issues.push(e.text())});
    await page.route(/^https?:/i,r=>{issues.push('network');return r.abort()});
    await page.goto(pathToFileURL(here('docs/3.4-词义实验室.html')).href);
    const get=selector=>page.locator(selector);
    const txt=selector=>get(selector).innerText();
    const click=selector=>get(selector).click();
    const panel=p=>click('[data-panel="'+p+'"]');
    const sample=i=>click('[data-case="'+i+'"]');
    const shot=async name=>{
      if(process.argv.includes('--preview'))await page.screenshot({path:here('data/batches/corpus/.cache/'+name+'.png'),fullPage:true});
    };
    const fits=async()=>assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),'horizontal overflow');
    assert.equal(await get('#word option').count(),60);
    assert.equal(await txt('#result'),'兴趣');
    await fits();
    await sample(1);assert.equal(await txt('#result'),'利息');
    await sample(2);assert.equal(await txt('#result'),'暂不判断');
    assert.equal(await get('#marked em').count(),0);
    await sample(3);assert.equal(await txt('#result'),'兴趣');
    for(const [s,a] of [['My cousins showed interest in jazz music.','兴趣'],
      ['The bank charged interest on the loan yesterday.','利息'],
      ['They acted in the public interest yesterday.','暂不判断'],
      ['Interest in interest rates has grown.','暂不判断'],
      ['<img src=x onerror=alert(1)>','暂不判断']]){
      await get('#text').fill(s);
      assert.equal(await txt('#result'),'等待判断');
      await click('.primary');assert.equal(await txt('#result'),a);
      assert.equal(await get('#marked img').count(),0);
      if(a==='兴趣'){assert.deepEqual(await get('#marked em').allTextContents(),['in','music']);await shot('model-home')}
    }
    const cases=read('data/fixtures/3.4/swift-cases.v1.json').rows;
    const outputs=await page.evaluate(rows=>rows.map(r=>predict(r.input.sentence,r.input.word)),cases);
    assert.deepEqual(outputs,cases.map(r=>r.expected));
    await panel('judge');assert.ok(await get('#diagnosis').isHidden());
    await click('[data-id="assume.suppose"]');
    assert.equal(await txt('#judgement'),'回答正确');
    assert.match(await txt('#diagnosis'),/承担.*隐藏/);
    assert.ok(await get('#choices button').first().isDisabled());await shot('model-grade');
    await click('#reset');assert.equal(await txt('#judgement'),'等待作答');
    await click('[data-id="assume.accept"]');assert.equal(await txt('#judgement'),'回答有误');
    await get('#question').selectOption('1');
    await click('[data-id="assume.suppose"]');assert.match(await txt('#diagnosis'),/可显示线索/);
    await get('#question').selectOption('2');
    await click('[data-id="interest.money"]');assert.equal(await txt('#judgement'),'回答正确');
    assert.match(await txt('#hintRule'),/未达到验证集/);
    await panel('metrics');assert.match(await txt('#overview'),/80\.83%/);assert.match(await txt('#overview'),/90\.10%/);
    assert.match(await txt('#levels'),/128.*16.*56/);await shot('model-stats');
    await get('#reportword').selectOption('account');assert.match(await txt('#hintStatus'),/允许/);
    for(const width of [390,320]){
      await page.setViewportSize({width,height:844});
      await fits();await panel('judge');await fits();
      await panel('live');await get('#word').selectOption('acknowledge');await fits();
      await sample(1);await fits();
      if(width===390)await shot('model-phone');
      await panel('metrics');await fits();
    }
    assert.deepEqual(issues,[]);
    console.log('PASS · offline UI, 197 vectors, edits, abstentions, marking, metrics, desktop/390/320, zero network requests or page errors');
  }finally{await browser.close()}
}
main().catch(e=>{console.error(e);process.exitCode=1});
