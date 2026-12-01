import { chapters, relationships } from './curriculum.js';
import {
  readProgress, saveProgress, emptyProgress, mergeProgress, parseProgress,
  exportProgress, updateTopic, updateExercise, GitHubSync, STORAGE_KEY, MAX_NOTE_LENGTH,
} from './progress.js';
import { renderGraph } from './graph.js';

const icons = {
  study: '<path d="M3 5c4-1 7 0 9 2 2-2 5-3 9-2v14c-4-1-7 0-9 2-2-2-5-3-9-2zM12 7v14"/>',
  graph: '<rect x="9" y="2" width="6" height="5" rx="1"/><rect x="2" y="17" width="6" height="5" rx="1"/><rect x="16" y="17" width="6" height="5" rx="1"/><path d="M12 7v5M5 17v-5h14v5"/>',
  notes: '<path d="M8 3h11a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM3 7h6M3 12h6M3 17h6M12 8h5m-5 4h5"/>',
  search: '<circle cx="11" cy="11" r="6"/><path d="m16 16 4 4"/>',
  check: '<path d="m5 12 4 4L19 6"/>',
  play: '<path d="m9 5 10 7-10 7z"/>',
  exercise: '<rect x="4" y="4" width="16" height="16" rx="3"/><path d="m8 12 3 3 5-6"/>',
  link: '<path d="M9 15l6-6m-7 4-2 2a3 3 0 0 0 4 4l3-3m3-5 2-2a3 3 0 0 0-4-4l-3 3"/>',
};
const icon = (name, size = 18) => `<svg width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${icons[name] || ''}</svg>`;
const escape = value => String(value ?? '').replace(/[&<>"']/g, char => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
}[char]));
const el = id => document.getElementById(id);
const topicList = chapters.flatMap(chapter => chapter.topics.map(topic => ({ ...topic, chapter })));
const byId = new Map(topicList.map(topic => [topic.id, topic]));
const tones = ['#3c7a60', '#aa673d', '#456d8c', '#745e93'];
const navigation = [['study', '学习路径'], ['graph', '知识图谱'], ['notes', '学习笔记']];

let progress;
try { progress = readProgress(); } catch { progress = emptyProgress(); }
let selected = byId.get(localSelection()) || initialTopic();
let activeView = 'study';
let search = '';
let syncClient = null;
let connectingClient = null;
let isSyncing = false;
let toastTimer;
let autosave = true;

function localSelection() {
  try { return localStorage.getItem('econometrics-study-last-topic'); }
  catch { return null; }
}

function current(topic) { return progress.topics[topic.id] || {}; }
function chapterCount(chapter) { return chapter.topics.filter(topic => current(topic).done).length; }
function completedCount() { return topicList.filter(topic => current(topic).done).length; }
function initialTopic() { return topicList.find(topic => !current(topic).done) || topicList[0]; }
function nextStudyTopic() {
  if (!current(selected).done) return selected;
  const last = topicList.indexOf(selected);
  return [...topicList.slice(last + 1), ...topicList.slice(0, last)].find(topic => !current(topic).done) || selected;
}

function flash(message) {
  el('toast').textContent = message;
  el('toast').classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el('toast').classList.remove('visible'), 2600);
}

function persist(next) {
  progress = next;
  try {
    progress = saveProgress(progress);
    autosave = true;
    el('local-state').classList.remove('error');
    el('local-state').innerHTML = '<i></i> 本机已保存';
  } catch {
    autosave = false;
    el('local-state').classList.add('error');
    el('local-state').innerHTML = '<i></i> 本机保存失败';
    flash('浏览器未能保存。请通过 GitHub 同步窗口导出进度。');
  }
}

function renderNavigation() {
  el('navigation').innerHTML = `<h2 class="rail-title">工作区</h2>${navigation.map(([id, label]) =>
    `<button type="button" class="nav-link" data-view="${id}" ${activeView === id ? 'aria-current="page"' : ''}>${icon(id)}${label}</button>`,
  ).join('')}`;
  el('chapter-rail').innerHTML = `<h2 class="rail-title">教材章节</h2>${chapters.map((chapter, i) => {
    const count = chapterCount(chapter);
    return `<button class="rail-chapter" type="button" data-chapter="${chapter.id}"
      aria-current="${selected.chapter.id === chapter.id && activeView === 'study'}" style="--tone:${tones[i]}">
      <span class="rail-chapter-row"><strong>Ch ${chapter.id} · ${escape(chapter.title)}</strong><small>${count}/${chapter.topics.length}</small></span>
      <span class="chapter-bar" aria-hidden="true"><span style="width:${count / chapter.topics.length * 100}%"></span></span>
      </button>`;
  }).join('')}`;
}

function renderOverview() {
  const done = completedCount();
  const target = nextStudyTopic();
  const percent = Math.round(done * 100 / topicList.length);
  const full = done === topicList.length;
  el('overview').innerHTML = `<section class="hero" aria-labelledby="home-title">
    <div class="hero-copy">
      <div class="hero-eyebrow">ECO 6231 · CHAPTERS 4–7</div>
      <h1 id="home-title">计量经济学复习台</h1>
      <p>${full ? '四章均已勾选完成。' : `继续学习 <strong>${escape(target.id)} · ${escape(target.title)}</strong>`}</p>
      <div class="hero-actions">
        <button type="button" class="button hero-action" data-topic="${escape(target.id)}">${icon('study', 17)} ${full ? '回顾当前小节' : '继续学习'}</button>
        <button type="button" class="button secondary" data-view="graph">${icon('graph', 17)} 知识图谱</button>
      </div>
    </div>
    <div class="ring-wrap"><div class="ring" style="--angle:${percent * 3.6}deg" role="progressbar"
      aria-label="教材学习完成率" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${percent}">
      <div class="ring-content"><strong>${percent}%</strong><span>${done} / ${topicList.length} 节</span></div>
    </div></div>
  </section>`;
}

function renderIndex() {
  const list = el('topic-list');
  if (!list) return;
  const query = search.trim().toLowerCase();
  const results = query
    ? topicList.filter(topic => [topic.id, topic.title, topic.english, topic.summary, ...topic.concepts]
      .some(value => String(value).toLowerCase().includes(query)))
    : selected.chapter.topics.map(topic => byId.get(topic.id));
  list.innerHTML = results.length ? results.map(topic => {
    const done = current(topic).done;
    const sub = topic.id.split('.').length === 3;
    return `<li><button type="button" class="topic-link ${done ? 'is-done' : ''} ${sub ? 'subsection' : ''}"
      data-topic="${escape(topic.id)}" aria-current="${topic.id === selected.id}">
      <span class="id">${escape(topic.id)}</span><span>${escape(topic.title)}</span>
      <span class="topic-indicator" aria-label="${done ? '已完成' : '待完成'}">${done ? icon('check', 12) : ''}</span>
    </button></li>`;
  }).join('') : '<li class="no-results">没有匹配的小节。试试 “HAC” 或 “6.3”。</li>';
  const info = el('index-info');
  info.textContent = query ? `匹配到 ${results.length} 节` : `教材 ${selected.chapter.pages} · ${chapterCount(selected.chapter)} / ${selected.chapter.topics.length} 节完成`;
}

function chapterTabs() {
  return `<div class="chapter-tabs" aria-label="切换教材章节">${chapters.map(chapter => `<button type="button"
    class="chapter-tab" data-chapter="${chapter.id}" aria-pressed="${chapter.id === selected.chapter.id}">
    Chapter ${chapter.id}<small>${escape(chapter.title)}</small></button>`).join('')}</div>`;
}

function playableUrl(raw) {
  try {
    const url = new URL(raw);
    return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
  } catch { return ''; }
}

function videoCard(video) {
  const url = playableUrl(video.url);
  const timing = [video.range, video.duration && `全长 ${video.duration}`].filter(Boolean).join(' · ');
  const body = `<span class="video-mark">${icon('play', 19)}</span><span><strong>${escape(video.title)}</strong>
    <span class="info">${escape(timing)}</span>${video.evidence ? `<span class="evidence">${escape(video.evidence)}</span>` : ''}</span>`;
  return url ? `<a class="video" href="${escape(url)}" target="_blank" rel="noopener noreferrer">${body}</a>` : `<div class="video">${body}</div>`;
}

function topicButton(id) {
  const topic = byId.get(id);
  return topic ? `<button type="button" class="trail-link" data-topic="${escape(id)}">${escape(id)} ${escape(topic.title)}</button>` : '';
}

function renderLesson() {
  const topic = selected;
  const i = topicList.indexOf(topic);
  const previous = topicList[i - 1];
  const next = topicList[i + 1];
  const tracked = current(topic);
  const related = [...new Set(relationships
    .filter(edge => edge.from === topic.id)
    .map(edge => edge.to)
    .filter(id => byId.has(id) && !topic.prerequisites.includes(id)))];
  const heading = (type, title) => `<h3 class="section-title">${icon(type)} ${title}</h3>`;
  return `<article class="panel lesson" id="lesson" tabindex="-1" aria-labelledby="topic-title">
    <div class="lesson-head">
      <div>
        <div class="lesson-meta"><span class="section-id">${escape(topic.id)}</span>
          <span>教材 ${escape(topic.pages)}</span><span aria-hidden="true">·</span><span>约 ${escape(topic.minutes)} 分钟</span></div>
        <h2 id="topic-title">${escape(topic.title)}</h2><span class="english">${escape(topic.english)}</span>
      </div>
      <button type="button" class="button complete" data-action="complete" aria-pressed="${Boolean(tracked.done)}">
        ${icon('check', 16)} <span>${tracked.done ? '已完成' : '标记完成'}</span>
      </button>
    </div>
    <p class="lesson-summary">${escape(topic.summary)}</p>
    <div>${heading('study', '要学什么')}
      <ul class="concepts">${topic.concepts.map(concept => `<li>${escape(concept)}</li>`).join('')}</ul>
      ${topic.formulas.length ? `<div class="formulas">${topic.formulas.map(formula => `<div class="math">${escape(formula)}</div>`).join('')}</div>` : ''}
    </div>
    <section class="lesson-section">${heading('play', '教学视频')}
      <div class="video-list">${topic.videos.length ? topic.videos.map(videoCard).join('') : '<p>暂无已核实的视频，可结合教材与本节练习。</p>'}</div>
    </section>
    <section class="lesson-section">${heading('exercise', '随堂练习')}
      ${topic.exercises.map((exercise, index) => `<div class="exercise">
        <label class="check-label"><input type="checkbox" data-exercise="${index}" ${tracked.exercises?.[index]?.done ? 'checked' : ''}><span>${escape(exercise.prompt)}</span></label>
        ${exercise.hint ? `<details><summary>查看提示</summary><p>${escape(exercise.hint)}</p></details>` : ''}
      </div>`).join('')}
    </section>
    <section class="lesson-section">
      <div class="note-label">${heading('notes', '我的笔记')}<span class="subtle" id="note-status">${autosave ? '自动保存到本机' : '本机保存失败'}</span></div>
      <label class="skip" for="topic-note">${escape(topic.title)}学习笔记</label>
      <textarea class="note" id="topic-note" aria-label="${escape(topic.title)}学习笔记" maxlength="${MAX_NOTE_LENGTH}" placeholder="记录定理的假设、卡住的推导，或者下次要复习的题…">${escape(tracked.note)}</textarea>
    </section>
    ${topic.prerequisites.length || related.length ? `<section class="lesson-section">${heading('graph', '相联系的章节')}
      <div class="links-inline">${[...new Set([...topic.prerequisites, ...related])].map(topicButton).join('')}</div>
    </section>` : ''}
    <div class="lesson-footer">${previous ? `<button type="button" class="button" data-topic="${previous.id}">上一节 · ${previous.id}</button>` : '<span></span>'}
      ${next ? `<button type="button" class="button primary" data-topic="${next.id}">下一节 · ${next.id}</button>` : ''}</div>
  </article>`;
}

function renderStudy() {
  el('workspace').innerHTML = `${chapterTabs()}<div class="study-grid">
    <aside class="panel index-panel" aria-labelledby="index-title">
      <div class="index-header"><h2 id="index-title">Chapter ${selected.chapter.id} · ${escape(selected.chapter.title)}</h2>
        <p id="index-info"></p>
        <label class="search">${icon('search', 17)}
          <input type="search" id="topic-search" aria-label="搜索章节知识点" placeholder="搜索章节或知识点" value="${escape(search)}">
        </label>
      </div>
      <ol class="topic-list" id="topic-list" aria-label="小节列表"></ol>
    </aside>
    ${renderLesson()}
  </div>`;
  renderIndex();
}

function renderNotes() {
  const entries = topicList.filter(topic => current(topic).note?.trim()).sort((a,b) => {
    const date = value => typeof value === 'number' ? value : Date.parse(value) || 0;
    return date(current(b).noteAt) - date(current(a).noteAt);
  });
  el('workspace').innerHTML = `<section class="panel full-panel" aria-labelledby="notes-title">
    <div class="view-intro"><h2 id="notes-title">学习笔记</h2><p>${entries.length} 节已有笔记。打开小节可继续编辑。</p></div>
    ${entries.length ? `<ol class="notes-list">${entries.map(topic => `<li class="note-entry">
      <button type="button" data-topic="${topic.id}">${icon('notes',16)} ${escape(topic.id)} · ${escape(topic.title)}</button>
      <p class="note-preview">${escape(current(topic).note)}</p></li>`).join('')}</ol>`
      : '<div class="empty-notes"><p>还没有学习笔记。</p><button type="button" class="button primary" data-topic="' + selected.id + '">去当前小节记笔记</button></div>'}
  </section>`;
}

function render() {
  renderNavigation();
  renderOverview();
  if (activeView === 'study') renderStudy();
  if (activeView === 'notes') renderNotes();
  if (activeView === 'graph') {
    el('workspace').innerHTML = '<section class="panel full-panel" id="graph-panel" aria-label="知识图谱"></section>';
    renderGraph(el('graph-panel'), { chapters, relationships, state: progress, selected: selected.id, onSelect: id => selectTopic(id, true) });
  }
}

function routeHash(value) {
  const hash = value ? '#' + value : '';
  if (location.hash !== hash) history.replaceState(null, '', hash || location.pathname + location.search);
}

function selectTopic(id, scroll = false) {
  const topic = byId.get(id);
  if (!topic) return;
  selected = topic;
  search = '';
  activeView = 'study';
  try { localStorage.setItem('econometrics-study-last-topic', topic.id); } catch {}
  routeHash(id);
  render();
  if (scroll) {
    const lesson = el('lesson');
    lesson.focus({ preventScroll: true });
    if (matchMedia('(max-width: 780px)').matches || lesson.getBoundingClientRect().top < 75) {
      lesson.scrollIntoView({ block: 'start' });
    }
  }
}

function changeView(view) {
  if (!navigation.some(([id]) => id === view)) return;
  activeView = view;
  routeHash(view === 'study' ? selected.id : view);
  render();
}

function applyHash() {
  const hash = location.hash.slice(1);
  if (byId.has(hash)) selectTopic(hash);
  else if (['graph', 'notes'].includes(hash)) changeView(hash);
  else if (hash === 'study') selectTopic(selected.id);
  else if (!hash) selectTopic(selected.id);
  else render();
}

const dialog = el('sync-dialog');
function syncStatus(message, isError = false) {
  el('sync-status').textContent = message;
  el('sync-status').classList.toggle('error', isError);
}
function syncView(repo = '') {
  el('sync-form').hidden = !!syncClient;
  el('sync-connected').hidden = !syncClient;
  if (repo) el('repo-connected').textContent = repo;
  el('github-button').textContent = syncClient ? 'GitHub 已连接' : 'GitHub 同步';
}
function redactedError(error) {
  return String(error?.message || '同步暂时失败。请检查连接后重试。')
    .replace(/github_pat_[\w_]+|gh[pousr]_[\w_]+/g, '［令牌已隐藏］').slice(0, 420);
}
function toggleSyncBusy(busy) {
  isSyncing = busy;
  for (const button of dialog.querySelectorAll('[data-action="push"],[data-action="pull"],[data-action="disconnect"],#connect-button')) button.disabled = busy;
}
function closeSync() { dialog.close(); }
dialog.addEventListener('close', () => { el('github-token').value = ''; });
el('sync-form').addEventListener('submit', async event => {
  event.preventDefault();
  if (isSyncing) return;
  const repoText = el('repo').value.trim();
  const input = el('github-token');
  const [owner, repo, extra] = repoText.split('/');
  if (!owner || !repo || extra !== undefined) return syncStatus('请填写 github 用户名/仓库名。', true);
  toggleSyncBusy(true);
  syncStatus('正在检查仓库摘要与访问权限…');
  let candidate;
  try {
    candidate = new GitHubSync({ token: input.value.trim(), owner, repo });
    connectingClient = candidate;
    input.value = '';
    const remote = await candidate.connect();
    if (candidate !== connectingClient) return;
    syncClient = candidate;
    syncView(`${remote.owner}/${remote.repo} · ${remote.branch}`);
    syncStatus('已连接。选择拉取或上传来同步。');
  } catch (error) {
    candidate?.disconnect();
    syncStatus(redactedError(error), true);
  } finally {
    connectingClient = null;
    input.value = '';
    toggleSyncBusy(false);
  }
});

async function synchronize(kind) {
  if (isSyncing || !syncClient) return;
  toggleSyncBusy(true);
  syncStatus(kind === 'push' ? '正在读取远端进度并合并上传…' : '正在拉取并合并进度…');
  try {
    const result = kind === 'push' ? await syncClient.push(progress) : await syncClient.pull();
    if (result?.state) {
      persist(mergeProgress(progress, result.state));
      render();
    }
    syncStatus(!result ? '仓库里还没有进度。首次同步可以选择“合并并上传”。'
      : kind === 'pull' ? '远端记录已与本机合并。'
      : result.unchanged ? '远端已包含当前进度。' : '进度已保存到私有仓库。');
  } catch (error) { syncStatus(redactedError(error), true); }
  finally { toggleSyncBusy(false); }
}

function downloadBackup() {
  const blob = new Blob([exportProgress(progress)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `econometrics-progress-${new Date().toISOString().slice(0,10)}.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  syncStatus('已导出本机进度。');
}

el('import-file').addEventListener('change', async event => {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    if (file.size > 2_000_000) throw new Error('备份文件超过 2 MB，请检查所选文件。');
    const state = parseProgress(await file.text());
    persist(mergeProgress(progress, state));
    render();
    syncStatus('备份已与本机记录合并。');
  } catch (error) { syncStatus(redactedError(error), true); }
  finally { event.target.value = ''; }
});

document.addEventListener('click', event => {
  const control = event.target.closest('button, a.brand');
  if (!control) return;
  const { view, chapter, topic, action } = control.dataset;
  if (view) return changeView(view);
  if (chapter) {
    const destination = chapters.find(item => item.id === Number(chapter));
    if (!destination) return;
    const section = destination.topics.find(item => !current(item).done) || destination.topics[0];
    return selectTopic(section.id);
  }
  if (topic) return selectTopic(topic, true);
  if (action === 'complete') {
    const done = !current(selected).done;
    persist(updateTopic(progress, selected.id, { done }));
    renderOverview();
    renderNavigation();
    renderIndex();
    control.setAttribute('aria-pressed', String(done));
    control.querySelector('span').textContent = done ? '已完成' : '标记完成';
    flash(done ? `已完成 ${selected.id} · ${selected.title}` : '已恢复为待完成');
  }
  if (action === 'sync') dialog.showModal();
  if (action === 'close-sync') closeSync();
  if (action === 'push' || action === 'pull') void synchronize(action);
  if (action === 'disconnect') {
    syncClient?.disconnect();
    syncClient = null;
    syncView();
    syncStatus('已断开。学习记录仍保存在本机。');
  }
  if (action === 'export') downloadBackup();
  if (action === 'import') el('import-file').click();
});

document.addEventListener('input', event => {
  if (event.target.id === 'topic-search') {
    search = event.target.value;
    renderIndex();
  }
  if (event.target.id === 'topic-note') {
    persist(updateTopic(progress, selected.id, { note: event.target.value }));
    el('note-status').textContent = autosave ? '已保存到本机' : '本机保存失败';
  }
});

document.addEventListener('change', event => {
  if (event.target.matches('input[data-exercise]')) {
    const index = Number(event.target.dataset.exercise);
    if (Number.isInteger(index) && index >= 0 && index < selected.exercises.length) {
      persist(updateExercise(progress, selected.id, index, event.target.checked));
    }
  }
});

window.addEventListener('hashchange', applyHash);
window.addEventListener('storage', event => {
  if (event.key !== STORAGE_KEY || !event.newValue) return;
  try {
    progress = mergeProgress(progress, parseProgress(event.newValue));
    if (document.activeElement?.id === 'topic-note') {
      if (document.activeElement.value !== current(selected).note) document.activeElement.value = current(selected).note || '';
      renderOverview();
      renderNavigation();
      renderIndex();
    } else render();
  } catch { /* A malformed backup in another tab does not replace this session. */ }
});
applyHash();
