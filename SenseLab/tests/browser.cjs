// Optional end-to-end regression for the local HTML prototype. No server or external site.
const { chromium } = require('playwright');
const { pathToFileURL } = require('node:url');
const { resolve } = require('node:path');
const { mkdirSync } = require('node:fs');
const assert = require('node:assert/strict');
const root = resolve(__dirname, '..');
const url = pathToFileURL(resolve(root, '词境-交互原型.html')).href;
const pack = require('../data/packs/interest.v1.json');
const paths = require('../data/fixtures/paths.v1.json');
const save = process.argv.includes('--shots');
const shots = resolve(root, 'docs/preview');

async function run() {
  const binary = process.env.SENSELAB_TEST_BROWSER;
  const browser = await chromium.launch({ headless: true, ...(binary ? {executablePath:binary} :
    process.platform === 'win32' ? {channel:'msedge'} : {}) });
  try {
    if (save) mkdirSync(shots, {recursive:true});
    const page = await browser.newPage({ viewport:{width:1366,height:900}, reducedMotion:'reduce', timezoneId:'Asia/Hong_Kong' });
    page.setDefaultTimeout(3500);
    const issues = [];
    page.on('pageerror', e=>issues.push(e.message));
    page.on('console', m=>{if(m.type()==='error') issues.push(m.text())});
    await page.route(/^https?:/, route => { issues.push('Unexpected remote request'); return route.abort(); });
    const by = (id, val, under='') => page.locator(under + '[data-action="' + id + '"]' + (val==null?'':'[data-value="'+val+'"]'));
    const act = (id,val,under) => by(id,val,under).click();
    const screen = page.locator('#screen');
    const text = async selector => page.locator(selector).innerText();
    const snap = name => save && page.screenshot({path:resolve(shots,name+'.png'),animations:'disabled'});
    const visible = async (selector) => assert.ok(await page.locator(selector).isVisible(),selector);
    const noOverflow = async (tag,checkHeight=false) => {
      const errors = await page.evaluate(checkHeight => {
        const bad = [];
        for (const selector of ['html','#screen','.view','.desk','.sentence','dialog[open]']) {
          const elem = document.querySelector(selector);
          if (elem && elem.scrollWidth > elem.clientWidth+1) bad.push(selector + ' horizontally overflows');
        }
        const screen = document.querySelector('#screen');
        if (checkHeight && screen.scrollHeight > screen.clientHeight+2)
          bad.push('top screen overflow ' + (screen.scrollHeight-screen.clientHeight) + 'px');
        return bad;
      },checkHeight);
      assert.deepEqual(errors,[],tag + ' ' + errors.join(', '));
    };
    const start = async () => {
      await act('read',null,'#screen '); await act('begin'); await visible('.practice');
    };
    const answer = async (sense,cues) => {
      await act('sense',sense);
      if(cues.length) for (const i of cues) await act('cue',i);
      else await act('unsure');
      await act('submit');
      await visible('.feedback');
    };
    const question = async id => assert.equal(await text('#screen .qid'),id);
    const checkProfile = async name => assert.equal(await text('.people [aria-pressed=true]'),'学生 '+name);
    await page.goto(url);
    await visible('.home');
    await snap('desktop');
    await noOverflow('desktop home',true);
    await page.setViewportSize({width:1280,height:720});
    await snap('laptop');
    await noOverflow('laptop home',true);
    await page.setViewportSize({width:1366,height:900});
    await act('read',null,'#screen ');
    const edit=page.locator('#ocr');
    await act('enhance','1'); await visible('.paper.enhanced');
    await act('enhance','0'); assert.equal(await page.locator('.enhanced').count(),0);
    for (const entry of ['', ' ', 'The bank charges interest on car loans.', '<h1>not a sentence</h1>']) {
      await edit.fill(entry); assert.ok(await by('begin').isDisabled()); await visible('#match.warning');
    }
    await edit.fill(' THE bank   charges interest on student loans! ');
    assert.ok(await by('begin').isEnabled());
    await act('restore'); assert.equal(await edit.inputValue(),pack.questions[0].sentence);
    console.log('PASS 01 read, enhance, correct and reject changes');
    await act('begin'); await question('Q101');
    assert.ok(await by('submit').isDisabled());
    assert.equal(await by('cue',3).count(),0);
    await act('sense','interest.money'); assert.ok(await by('submit').isDisabled());
    await act('cue',1); await act('cue',5); await act('cue',6);
    assert.equal(await by('cue',6).getAttribute('aria-pressed'),'false');
    assert.match(await text('#notice'),/最多/);
    await act('cue',1); await act('cue',6);
    await act('unsure');
    assert.equal(await page.locator('.token[aria-pressed=true]').count(),0);
    await act('cue',5);
    assert.equal(await by('unsure').getAttribute('aria-pressed'),'false');
    await act('home',null,'#screen '); await act('resume');
    assert.equal(await by('cue',5).getAttribute('aria-pressed'),'true');
    assert.equal(await page.locator('.feedback').count(),0);
    console.log('PASS 02 guard, cue limit, unsure, undo and resume');
    await page.reload();
    for (const {profileId,steps} of paths) {
      await act('switch',profileId); await checkProfile(profileId); await start();
      for (const {request:req,expected:res} of steps) {
        await question(req.questionId);
        assert.equal(await page.locator('.tip').count(), Number(req.hintUsed));
        await answer(req.chosenSense,req.cueIndices);
        assert.equal(await by('submit').count(),0);
        assert.match(await text('.feedback h3'),!res.correct ? /语境/ : res.cueMatched ? /都对/ : /正确，再看/);
        assert.match(await text('.track .row small'),new RegExp('已提交 '+req.sequence+' 题'));
        if (res.nextQuestionId) assert.match(await text('.track li.current'),new RegExp(res.nextQuestionId));
        if (profileId==='A' && req.sequence===1) {
          await page.locator('#screen .end button:enabled').waitFor();
          await snap('feedback');
          await act('switch','B'); await visible('.home'); await act('switch','A'); await visible('.feedback');
        }
        await act('next');
      }
      assert.match(await text('.summary h3'),/明天复习/);
      const count=steps.filter(x=>x.expected.correct).length;
      assert.match(await text('.summary div'),new RegExp(count+' / '+steps.length));
      await page.locator('.records summary').first().click();
      assert.match(await text('.records details[open]'),/参考线索/);
      console.log('PASS path '+profileId+' '+steps.map(s=>s.request.questionId).join(' → ')+' '+count+'/'+steps.length);
    }
    await act('compare');
    for(const [i, f] of paths.entries()) assert.equal(await page.locator('.compare-row p').nth(i).innerText(),f.steps.map(s=>s.request.questionId).join(' → '));
    await snap('compare');
    await act('dismiss');
    await act('switch','A'); await act('reset'); await page.getByRole('button',{name:'取消',exact:true}).click(); await visible('.summary');
    await act('reset'); await act('confirm-reset'); await visible('.home');
    await act('switch','C'); await visible('.summary'); await act('switch','A');
    await start(); await answer('interest.money',[1,6]); await act('next'); await question('Q103');
    await answer('interest.hobby',[1]); await act('next'); assert.match(await text('.summary h3'), /今天再练/);
    await act('retry'); await question('Q106'); await act('library',null,'#screen ');
    console.log('PASS 06 compare, profile isolation, A with B choices, same-day review');
    for (const q of pack.questions) {
      await act('sample',q.id); await question(q.id);
      await answer(q.correctSense,[q.cueIndices[0]]);
      assert.ok((await screen.innerText()).includes(q.translation));
      await act('library',null,'#screen .end ');
    }
    await act('home',null,'#screen '); await act('review',null,'#tabs ');
    assert.equal(await page.locator('.records details').count(),2);
    console.log('PASS 07 six independent practice questions do not affect round');
    await act('reset'); await act('confirm-reset'); await start();
    await answer('interest.money',[]); await act('next'); await question('Q104');
    await act('home',null,'#screen '); await act('library');
    await act('sample','Q105'); await answer('interest.hobby',[1]);
    await act('library',null,'#screen .end '); await act('home',null,'#screen ');
    await act('resume'); await question('Q104');
    assert.equal(await text('.track .row small'),'已提交 1 题');
    await page.reload(); await act('compare');
    assert.equal(await page.locator('.compare-row small').allTextContents().then(a=>a.filter(s=>s==='未提交').length),3);
    await act('dismiss');
    console.log('PASS 08 unsure, independent Q105 while guided round pending, refresh');
    for (const [width,height] of [[393,852],[320,568],[375,667]]) {
      await page.setViewportSize({width,height}); await page.reload();
      await visible('.home'); await noOverflow('mobile home '+width,width===393);
      if(width===393) await snap('today');
      await act('profile',null,'#screen '); await act('switch','C','dialog ');
      await act('review',null,'#tabs '); await visible('.empty');
      await act('read',null,'#screen '); await noOverflow('read '+width);
      if(width===393) await snap('read');
      await act('begin'); await act('cue',5); await act('sense','interest.money'); await noOverflow('choice '+width);
      if(width===393) await snap('question');
      await by('submit').dblclick(); await visible('.feedback');
      await page.locator('#screen .end button:enabled').waitFor(); await visible('.feedback');
      await noOverflow('result '+width);
      if(width===393) await snap('result');
      await act('next'); await question('Q104'); await noOverflow('guided '+width);
      await answer('interest.money',[0]); await act('next'); await question('Q103');
      await answer('interest.money',[1,2]); await act('next'); await noOverflow('summary '+width);
      assert.equal(await page.locator('.records details').count(),3);
      if(width===393) await snap('review');
      console.log('PASS mobile '+width+'×'+height+' full C round and double submit');
    }
    assert.deepEqual(issues,[]);
    console.log('PASS zero JS errors or external HTTP requests');
  } finally { await browser.close(); }
}
run().catch(e=>{console.error(e); process.exitCode=1});
