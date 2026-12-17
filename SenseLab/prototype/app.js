// Inline module assembled with flow.mjs. One file can be opened directly from a Windows folder.
const $ = selector => document.querySelector(selector);
const pack = JSON.parse($('#pack').textContent);
const initial = lookup(pack, pack.route.start);
const profiles = ['A', 'B', 'C'];
const learners = Object.fromEntries(profiles.map(k => [k, newLearner(pack)]));
const page = $('#screen'), controls = $('#proctor'), tabs = $('#tabs'), modal = $('#overlay');
const label = sense => pack.senses.find(s => s.id === sense).label;
const html = text => String(text).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
const plain = str => str.replace(/[.!?]$/, '');
const glyphs = {
  today: '<rect x="3" y="5" width="18" height="16" rx="4"/><path d="M7 3v4m10-4v4M3 10h18m-12 5 2 2 4-4"/>',
  scan: '<path d="M8 3H5Q3 3 3 5v3m13-5h3q2 0 2 2v3M3 16v3q0 2 2 2h3m8 0h3q2 0 2-2v-3M7 9h10M7 13h10m-10 4h6"/>',
  review: '<path d="M3 4q5-1 9 2 4-3 9-2v15q-5-1-9 2-4-3-9-2zM12 6v15"/>',
  cards: '<rect x="6" y="5" width="14" height="16" rx="3"/><path d="M3 16V5q0-3 3-3h10m-6 9h6m-6 4h4"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  redo: '<path d="M4 11a8 8 0 1 1 1 6M4 5v6h6"/>',
  check: '<path d="m5 12 4.8 5L19 7"/>',
  back: '<path d="m15 5-7 7 7 7"/>',
  next: '<path d="m9 5 7 7-7 7"/>',
  arrow: '<path d="M4 12h16m-6-6 6 6-6 6"/>',
  close: '<path d="M6 6l12 12M6 18 18 6"/>',
  info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5m0-9v.5"/>',
  leaf: '<path d="M5 18C-1 5 16 7 19 3c3 11-3 18-12 16m-4 2L15 10"/>',
  marker: '<path d="m14 5 5 5M4 15 16 3q1-1 2 0l3 3q1 1 0 2L9 20l-6 1zM4 15l5 5"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/>',
  route: '<circle cx="6" cy="5" r="2.5"/><circle cx="18" cy="19" r="2.5"/><path d="M9 5h8q3 0 3 3.5T17 12H7q-3 0-3 3.5T7 19h8"/>',
  flag: '<path d="M5 21V4c5-4 9 4 15 0v10c-6 4-10-4-15 0"/>',
  light: '<path d="M9 18q0-2-2-4a7 7 0 1 1 10 0q-2 2-2 4zm1 3h4"/>'
};
const icon = key => `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24">${glyphs[key]}</svg>`;
const btn = (action, value, content, css = '', props = '') =>
  `<button type="button" data-action="${action}" data-value="${value}" class="${css}" ${props}>${content}</button>`;
const primary = (action, text, props = '') => btn(action, '', text, 'primary', props);
const slot = content => `<div class="end">${content}</div>`;
const topBar = (name, right = '', action = 'home') => `<header class="subhead">
  ${btn(action, '', icon('back'), 'circle', 'aria-label="返回"')}<h2>${name}</h2><span>${right}</span></header>`;
const hk = { timeZone: 'Asia/Hong_Kong', month: 'long', day: 'numeric' };
const dateText = (dt, weekday = false) => new Intl.DateTimeFormat('zh-CN',
  weekday ? { ...hk, weekday: 'long' } : hk).format(new Date(dt));
const keyNames = { contrast: '对照练习', guided: '引导练习', transfer: '换句检验', today: '今天再练', tomorrow: '明天复习' };
const why = {
  contrast: '先用另一句话对照这两种意思。',
  guided: '保留这次得分，再试一句带提示的题。',
  transfer: '换掉原来的线索，再独立判断一次。',
  today: '先看解析，今天再用新句巩固一次。',
  tomorrow: '你在新句里找到了依据，明天再来试试。'
};
const active = () => learners[profile];
const pending = l => l.round && !l.history.at(-1)?.result.reviewAt;
const complete = l => Boolean(l.history.at(-1)?.result.reviewAt);
const single = l => l.screen === 'solo';
let profile = 'A';
let timer;
function notify(message) {
  clearTimeout(timer);
  $('#notice').textContent = message;
  timer = setTimeout(() => $('#notice').textContent = '', 1900);
}
function profileBtn() {
  return btn('profile', '', profile, 'avatar', 'aria-label="切换体验档案"');
}

function homeView(l) {
  const done = complete(l);
  const startButton = pending(l) ? primary('resume', icon('arrow') + '继续本轮练习') :
    done ? primary('review', icon('review') + '查看复习安排') : primary('read', icon('scan') + '试一张样图');
  const when = done ? keyNames[l.history.at(-1).result.reason] : pending(l) ? '进行中' : '暂无安排';
  const listEntry = (action, glyph, title, subtitle) =>
    btn(action, '', `<span class="tile">${icon(glyph)}</span><strong>${title}</strong>
    <small>${subtitle}</small>${icon('next')}`, 'entry');
  return `<header class="home-heading"><div><div class="date">${dateText(Date.now(), true)}</div>
    <h1>今天</h1></div>${profileBtn()}</header>
    <article class="landscape">
      ${$('#scene').innerHTML}
      <div><span>${icon('leaf')}四级阅读</span><h2 lang="en">${pack.word}</h2></div>
    </article>
    <div class="intro"><h3>${done ? '这一轮练完了' : '同一个词，换句话还认得吗？'}</h3>
      <p>${done ? why[l.history.at(-1).result.reason] : '选出词义，点出句中帮你判断的词。'}</p></div>
    ${startButton}
    <div class="home-list">${listEntry('library', 'cards', '单句练习', pack.questions.length + ' 个例句')}
    ${listEntry('review', 'clock', '复习安排', when)}</div>`;
}

function renderTabs(l) {
  const selected = l.screen === 'review' ? 'review' : l.screen === 'read' ? 'read' : 'home';
  tabs.hidden = !['home', 'read', 'review'].includes(l.screen);
  tabs.innerHTML = tabs.hidden ? '' : [['home', 'today', '今天'], ['read', 'scan', '读图'], ['review', 'review', '复习']]
    .map(([action, image, title]) => btn(action, '', icon(image) + title, '', action === selected ? 'aria-current="page"' : '')).join('');
}

function readView(l) {
  return `${topBar('读图校对', profileBtn())}
   <div class="row sub"><strong>内置样图</strong>
     <div class="segmented">${['原图','增强'].map((v,i) => btn('enhance', i, v, '', `aria-pressed="${l.enhanced === !!i}"`)).join('')}</div></div>
   <div class="paper ${l.enhanced ? 'enhanced' : ''}">
    <div>READING <span>01</span></div>
    <p lang="en">${initial.sentence}</p>
    <i></i><i></i><i></i>
   </div>
   <div class="row sub"><label for="ocr">校对原句</label>${btn('restore', '', '恢复原句', 'textbutton')}</div>
   <textarea id="ocr" lang="en" rows="2" spellcheck="false" maxlength="240" aria-describedby="match">${html(l.text)}</textarea>
   <p id="match" role="status"></p>
   ${slot(primary('begin', (complete(l) ? '查看本轮结果' : l.round ? '继续本轮练习' : '开始辨析') + icon('arrow'), 'id="begin"'))}`;
}

function checkText(l) {
  const ok = normalize(l.text) === normalize(initial.sentence);
  $('#match').className = ok ? 'note' : 'note warning';
  $('#match').textContent = ok ? '样图文字已预填，本轮只对照这句原文。' :
    (!l.text.trim() ? '原句不能为空。请恢复原句。' : '与样图原句不一致，不能沿用这道题的答案。请校对或恢复原句。');
  $('#begin').disabled = !ok;
}

function libraryView() {
  return `${topBar('单句练习')}<p class="note">任选一句，单独试答。这里的练习不改变本轮记录。</p>
    <div class="library">${pack.questions.map(q => btn('sample', q.id, `<span class="qid">${q.id}</span>
      <span lang="en">${html(q.sentence)}</span>${icon('next')}`, 'sample')).join('')}</div>`;
}

function sentenceView(q, state) {
  const scored = Boolean(state.record), words = tokens(q.sentence);
  const trail = q.sentence.match(/[.!?]$/)?.[0] ?? '';
  const text = words.map((w,i) => {
    const printed = html(w) + (i === words.length - 1 ? trail : '');
    if (i === q.targetIndex) return `<strong class="target">${printed}</strong>`;
    const mine = state.draft.cueIndices.includes(i);
    if (!scored) return btn('cue', i, printed, 'token', `aria-label="${html(w)}" aria-pressed="${mine}"`);
    const ref = q.cueIndices.includes(i);
    return `<span class="token ${mine ? 'my' : ''} ${ref ? 'ref' : ''}">${printed}</span>`;
  }).join(' ');
  return `<div class="sentence" lang="en">${text}</div>`;
}
function feedback(q, rec) {
  const r = rec.result;
  const verdict = !r.correct ? '再看一次语境' : r.cueMatched ? '词义和依据都对了' : '词义正确，再看依据';
  const matches = wordsAt(q, q.cueIndices);
  return `<div class="key"><span class="my">我的依据</span><span class="ref">参考线索</span></div>
    <div class="feedback">
      <h3 class="${r.correct ? 'yes' : 'no'}">${icon(r.correct ? 'check' : 'light')}${verdict}</h3>
      <p>你选了「${label(rec.req.chosenSense)}」　正确词义为「${label(q.correctSense)}」</p>
      <div class="references">参考线索　<b lang="en">${matches}</b></div>
      <p>${q.explanation}</p><p class="translation">${q.translation}</p>
    </div>`;
}

function wordsAt(q, indices) {
  const words = tokens(q.sentence);
  return indices.map(i => words[i]).join(' / ') || '我说不准';
}

function practiceView(l) {
  const solo = single(l);
  const state = solo ? l.solo : l.round;
  const q = lookup(pack, state.id), record = state.record;
  const draft = state.draft;
  const title = solo ? '单句练习' : '第 ' + (l.history.length + (record ? 0 : 1)) + ' 题';
  const prompt = record ? '对照原句' : '点选 1～2 个词作为判断依据';
  const view = `${topBar(title, `<span class="qid">${q.id}</span>`, solo ? 'library' : 'home')}
    <div class="question-top">${icon('marker')}<span>${prompt}</span></div>
    ${sentenceView(q,state)}`;
  if (record) {
    return view + feedback(q,record) +
      slot((solo ? '' : `<p class="later">${why[record.result.reason]}</p>`) +
        primary(solo ? 'library' : 'next', solo ? '返回例句' :
          record.result.nextQuestionId ? '换一句试试 ' + icon('arrow') : '查看复习安排 ' + icon('arrow')));
  }
  return view + `<div class="row cue-count">
    <span>已选 ${draft.cueIndices.length} / 2</span>
    ${btn('unsure', '', '我说不准', 'unsure', `aria-pressed="${draft.unsure}"`)}</div>
    ${q.hint ? `<div class="tip">${icon('light')}${q.hint}</div>` : ''}
    <h3 class="ask">这里的 <em lang="en">${pack.word}</em> 是什么意思？</h3>
    <div class="choices">${state.order.map(id => btn('sense', id, `${label(id)}<span>${icon('check')}</span>`,
      'option', `aria-pressed="${draft.chosenSense === id}"`)).join('')}</div>
    ${slot(primary('submit', '确认判断', canSubmit(pack, q, draft) ? '' : 'disabled'))}`;
}

function reviewView(l) {
  const last = l.history.at(-1);
  const done = complete(l);
  const retry = last?.result.reason === 'today';
  const correct = l.history.filter(x => x.result.correct).length;
  const heading = topBar('复习安排', profileBtn());
  if (!last) return heading + `<div class="empty"><div>${icon('review')}</div><h3>还没有作答记录</h3>
    <p>完成一轮练习后，可以回看判断依据和复习时间。</p></div>` +
    slot(primary(pending(l) ? 'resume' : 'read', pending(l) ? '继续本轮练习' : '试一张样图'));
  return heading + `<article class="summary">
     <small>${done ? '本轮目标' : '练习进度'}　/　${pack.word}${done ? '　' + label(last.result.targetSense) : ''}</small>
     <h3>${done ? (retry ? '今天再练' : '明天复习') : '练习进行中'}</h3>
     <p>${done ? (dateText(last.result.reviewAt) + (retry ? '　随时可练' : '　09:00') ) : '完成换句检验后安排复习'}</p>
     <div>词义答对 ${correct} / ${l.history.length} 题</div>
   </article>
   <h3 class="record-title">回看本轮</h3>
   <div class="records">${l.history.map(({req,result},i) => {
     const q=lookup(pack,req.questionId);
     return `<details><summary><span class="qid">${q.id}</span><span>${label(req.chosenSense)}${result.correct ? '　' : ' → ' + label(q.correctSense)}</span>
       <small class="${result.correct ? 'yes' : 'no'}">${!result.correct ? '词义混淆' : result.cueMatched ? '有依据' : '依据待确认'}</small>${icon('next')}</summary>
       <p lang="en">${q.sentence}</p><p>我的依据　${wordsAt(q,req.cueIndices)}</p>
       <p>参考线索　${wordsAt(q,q.cueIndices)}</p><p>${q.explanation}</p></details>`;
    }).join('')}</div>
    ${slot(done ? (retry ? btn('retry', '', '用新句再练一次', 'primary') : primary('home', '回到今天')) : primary('resume', '继续本轮练习'))}`;
}

function selection() {
  return `<div class="row"><strong>体验档案</strong>${btn('reset', '', icon('redo') + '重置当前', 'reset')}</div>
  <div class="people">${profiles.map(k => btn('switch', k, '学生 ' + k, '', `aria-pressed="${profile === k}"`)).join('')}</div>`;
}
function trail(l) {
  const line = (title, note, state) => `<li class="${state}"><span class="mark">${state==='past' ? icon('check') : ''}</span>
    <div><b>${title}</b><p>${note}</p></div></li>`;
  let steps = '';
  if (!l.history.length) {
    const begun = !!l.round;
    steps += line('读图校对','从今天的样图里读出一句英文。',begun ? 'past' : 'current');
    steps += line('选择词义和依据','点选原句中的关键词，提交你的判断。',begun ? 'current' : '');
    steps += line('换句检验','根据刚才的选择，换个语境再试一次。','');
  } else {
    steps += l.history.map(({req,result}) => line(req.questionId+'　'+label(req.chosenSense)+' · '+
      (!result.correct ? '词义混淆' : result.cueMatched ? '有依据' : '依据待确认'),
      '所选依据　'+wordsAt(lookup(pack,req.questionId),req.cueIndices),'past')).join('');
    const result = l.history.at(-1).result;
    steps += line((result.nextQuestionId || '本轮完成')+'　'+keyNames[result.reason], why[result.reason],'current');
  }
  return `<div class="track"><div class="row"><strong>本轮轨迹</strong><small>已提交 ${l.history.length} 题</small></div>
    <ol>${steps}</ol>
    ${btn('compare', '', icon('route') + '对比三份记录' + icon('arrow'), 'compare')}</div>`;
}
function panel(l) {
  controls.innerHTML = selection() + trail(l);
}

function openDialog(type) {
  let body, title;
  if (type === 'profile') {
    title = '体验档案';
    body = selection() + trail(active()) + '<p class="scope">交互原型使用预填文字与人工线索，刷新后重置。</p>';
  } else if (type === 'compare') {
    title = '三份练习记录';
    body = profiles.map(k => {
      const l = learners[k], last = l.history.at(-1);
      const ids = l.history.map(x=>x.req.questionId);
      if (last?.result.nextQuestionId) ids.push(last.result.nextQuestionId);
      return `<section class="compare-row"><div class="row"><strong>学生 ${k}</strong>
        <small>${last ? '已提交 '+l.history.length+' 题' : '未提交'}</small></div>
        <p>${ids.join(' → ') || '暂无练习记录'}</p>
        ${last ? `<small>${complete(l) ? '复习安排' : '下一步'}　${keyNames[last.result.reason]}</small>` : ''}
      </section>`;
    }).join('') + '<p class="note">进行中的路径末尾包含已安排的下一题。单句练习不计入这里。</p>';
  } else {
    title = '重置学生 ' + profile + ' 的练习？';
    body = `<p class="note">本档案将回到起点，另外两份记录保留。</p>
      <div class="dialog-actions">${btn('dismiss','','取消','secondary')}${primary('confirm-reset','确认重置')}</div>`;
  }
  modal.innerHTML = `<div class="row"><h2 id="modalTitle">${title}</h2>
    ${btn('dismiss','',icon('close'),'circle','aria-label="关闭"')}</div>${body}`;
  if (!modal.open) modal.showModal();
}

function render(keep = false) {
  const l = active(), prev = page.scrollTop;
  const focus = keep ? document.activeElement : null;
  const view = {home:homeView, read:readView, practice:practiceView, solo:practiceView, review:reviewView, library:libraryView};
  page.innerHTML = `<section class="view ${l.screen}">${view[l.screen](l)}</section>`;
  renderTabs(l);
  panel(l);
  if (l.screen === 'read') checkText(l);
  if (!keep) {
    notify('');
    page.focus({preventScroll:true});
  } else if (focus?.dataset.action) {
    const replacement = [...page.querySelectorAll('button')].find(b =>
      b.dataset.action === focus.dataset.action && b.dataset.value === focus.dataset.value);
    replacement?.focus({preventScroll:true});
  }
  page.scrollTop = keep ? prev : 0;
}

function go(screen) {
  active().screen = screen;
  render();
}

document.addEventListener('input', e => {
  if (e.target.id !== 'ocr') return;
  active().text = e.target.value;
  checkText(active());
});
document.addEventListener('click', e => {
  const b = e.target.closest('button[data-action]');
  if (!b || b.disabled || !document.contains(b)) return;
  const { action, value } = b.dataset;
  const l = active();
  const s = single(l) ? l.solo : l.round;
  if (['profile','compare','reset'].includes(action)) return openDialog(action);
  if (action === 'dismiss') return modal.close();
  if (action === 'confirm-reset' || action === 'switch') {
    if (action === 'confirm-reset') learners[profile] = newLearner(pack);
    else profile = value;
    modal.close();
    return render();
  }
  if (['read','review','library','home'].includes(action)) return go(action);
  if (action === 'resume') return go('practice');
  if (action === 'enhance') {
    l.enhanced = !!Number(value);
    return render(true);
  }
  if (action === 'restore') {
    l.text = initial.sentence;
    return render(true);
  }
  if (action === 'begin') {
    if (normalize(l.text) !== normalize(initial.sentence)) return;
    if (complete(l)) return go('review');
    l.round ??= questionState(initial.id, pack);
    return go('practice');
  }
  if (action === 'sample' || action === 'retry') {
    l.solo = questionState(action === 'retry' ? pack.route.retry : value, pack);
    return go('solo');
  }
  if (action === 'next' && s?.record) {
    if (!s.record.result.nextQuestionId) return go('review');
    l.round = questionState(s.record.result.nextQuestionId, pack);
    return go('practice');
  }
  if (!s || s.record) return;
  if (action === 'sense') s.draft.chosenSense = value;
  if (action === 'unsure') {
    s.draft.unsure = !s.draft.unsure;
    s.draft.cueIndices = [];
  }
  if (action === 'cue') {
    const next = cueToggle(s.draft, Number(value));
    if (s.draft === next) return notify('最多选两个词，点已选词可取消');
    s.draft = next;
  }
  if (action === 'submit') {
    if (!submit(pack, l, single(l), new Date().toISOString())) return;
    render();
    // The feedback CTA occupies the same spot. Avoid activating it with a second tap.
    const nextAction = page.querySelector('.end .primary');
    nextAction.disabled = true;
    setTimeout(() => { nextAction.disabled = false; }, 360);
    return;
  }
  render(true);
});
render();
