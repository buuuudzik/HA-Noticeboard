import {homeAssistantLanguage,languages,resolveLanguage,translator} from './locale.js'
import {adjacentPage,curtainGap,deadlineStatus,drawMarks,markCenter,moveCurtain,nextMarkedPage,pageCurtains,taskLists,todayISO,tones,visibleNow} from './board.js'

let aboutVersion = '—'
void fetch('./api/version').then(async response => {
  if (!response.ok) return
  const {version} = await response.json()
  if (typeof version !== 'string' || !version) return
  aboutVersion = version
  for (const field of document.querySelectorAll('[data-app-version]')) field.textContent = version
}).catch(() => {})

const view = document.querySelector('#view')
const status = document.querySelector('#status')
const dialog = document.querySelector('#dialog')
const picker = document.querySelector('#files')
const camera = document.querySelector('#camera')
const accept = '.pdf,.txt,.doc,.docx,.xls,.xlsx,.jpg,.jpeg,.png,.gif,.webp,.heic,.heif,.avif'
picker.accept = accept
let curtainDrag
const marksColors = Object.keys(tones)
const markWeights = [.012,.020,.028,.040,.055]
const kinds = ['note','pdf','image','word','excel','text']
const escape = value => String(value ?? '').replace(/[&<>"']/g,char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'})[char])

const languageKey = 'noticeboard-language'
const clockKey = 'noticeboard-show-clock'
let showClock = true
let preference = 'auto'
try {
  showClock = localStorage.getItem(clockKey) !== 'off'
  const saved = localStorage.getItem(languageKey)
  if (Object.hasOwn(languages,saved)) preference = saved
} catch {}
let language = resolveLanguage(preference,homeAssistantLanguage())
let t = translator(language)

function syncLanguage() {
  const next = resolveLanguage(preference,homeAssistantLanguage())
  if (next === language) return false
  language = next
  t = translator(language)
  return true
}

let activeTab = 'now'
let state = {slots:[],tasks:[]}, ready = false, busy = false
let uploadSlot, viewer, stroke, dialogReturn, dialogScrollY
let marksColor = 'yellow', marksWidth = .028, currentDay = todayISO(), nowMinute = Math.floor(Date.now()/60000)

const slotBy = id => state.slots.find(slot => slot.id === id)
const taskBy = id => state.tasks.find(task => task.id === id)
const urlFor = (file,action,page = 1) => `./api/files/${file.id}/${action}?page=${page}`
const formatDate = value => new Intl.DateTimeFormat(language,{dateStyle:'medium',timeZone:'UTC'}).format(new Date(value+'T12:00:00Z'))
const isRaster = file => file && (file.kind === 'image' || file.pages)
const canMark = file => Boolean(isRaster(file))
const iconPaths = {
  board:'M3 4h18v16H3zM3 10h18M10 10v10',
  now:'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 1 1 18 0',
  tasks:'M5 5h14v16H5zM9 5V3h6v2M8 11l2 2 5-5m-7 9h8',
  guide:'M3 5h6a3 3 0 0 1 3 3v13a3 3 0 0 0-3-3H3zM21 5h-6a3 3 0 0 0-3 3v13a3 3 0 0 1 3-3h6z',
  settings:'M4 6h7m4 0h5M4 12h2m4 0h10M4 18h10m4 0h2M11 4v4m-5 2v4m8 2v4',
  plus:'M12 5v14M5 12h14',
  upload:'M12 16V4m-4 4 4-4 4 4M4 16v4h16v-4',
  camera:'M3 7h4l2-3h6l2 3h4v13H3zM15 13a3 3 0 1 1-6 0 3 3 0 1 1 6 0',
  image:'M3 4h18v16H3zM3 16l5-5 4 4 3-3 6 6M16 8h.01',
  document:'M5 3h9l5 5v13H5zM14 3v6h5M8 13h8m-8 4h8',
  excel:'M4 4h16v16H4zM4 9h16M4 14h16m-11-5v11m6-11v11',
  note:'M4 4h16v12l-4 4H4zM20 16h-4v4M8 8h8m-8 4h6',
  edit:'M4 16 15 5l4 4L8 20H4zM13 7l4 4',
  eye:'M2 12s4-6 10-6 10 6 10 6-4 6-10 6S2 12 2 12zM14 12a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  mark:'m4 15 10-10 5 5L9 20H4zm7-8 5 5M3 21h18',
  save:'M4 4h13l3 3v13H4zM8 4v6h8V4M8 20v-6h8v6',
  download:'M12 4v12m-4-4 4 4 4-4M4 17v3h16v-3',
  check:'m5 12 4 4L19 6',
  close:'m6 6 12 12M6 18 18 6',
  expand:'M9 3H3v6m12-6h6v6M3 15v6h6m12-6v6h-6',
  shrink:'M3 9h6V3m12 6h-6V3M3 15h6v6m12-6h-6v6',
  minus:'M5 12h14',
  left:'m15 6-6 6 6 6',
  right:'m9 6 6 6-6 6',
  trash:'M4 6h16M9 6V3h6v3m3 0-1 14H7L6 6',
  undo:'M9 5 4 10l5 5m-5-5h10a5 5 0 0 1 0 10h-2',
  coffee:'M4 5h13v9a4 4 0 0 1-4 4H8a4 4 0 0 1-4-4zM17 7h2a2 2 0 0 1 0 4h-2M3 21h16',
}
const actionIcons = {
  addSlot:'plus',addTask:'plus',upload:'upload',camera:'camera',
  editSlot:'edit',editTask:'edit',editNote:'edit',previewNote:'eye',startMarks:'mark',
  exportImage:'download',saveMarks:'save',saveScroll:'save',currentFile:'check',currentPage:'save',
  previewFullscreen:'expand',zoomReset:'shrink',expandPreview:'expand',exitPreview:'shrink',zoomIn:'plus',zoomOut:'minus',previousMark:'left',nextMark:'right',
  closeDialog:'close',previous:'left',next:'right',backToScroll:'left',
  clear:'trash',deleteSlot:'trash',deleteTask:'trash',removeFile:'trash',undoMark:'undo',eraseMarks:'trash',
}
const typeIcons = {note:'note',pdf:'document',image:'image',word:'document',excel:'excel',text:'document'}
const icon = name => iconPaths[name] ? `<svg class="icon" aria-hidden="true" viewBox="0 0 24 24"><path d="${iconPaths[name]}"></path></svg>` : ''
const button = (action,label,{id='',className='',disabled=false,title=''} = {}) =>
  `<button type="button" class="${className}" data-action="${action}" data-id="${id}" ${disabled?'disabled':''}
    ${title?`title="${escape(t(title))}"`:''}>${icon(actionIcons[action])}${escape(t(label))}</button>`
const iconButton = (action,label,{id='',className=''}={}) =>
  `<button type="button" class="${className}" data-action="${action}" data-id="${id}"
    aria-label="${escape(t(label))}" title="${escape(t(label))}">${icon(actionIcons[action])}</button>`
const actionLink = (url,label,className='secondary') =>
  `<a class="${className}" href="${escape(url)}" target="_blank" rel="noopener noreferrer">${icon('coffee')}${escape(t(label))}</a>`
const option = (value,label,selected) => `<option value="${value}" ${value===selected?'selected':''}>${escape(label)}</option>`
const field = (label,html) => `<label class="field"><span>${escape(t(label))}</span>${html}</label>`

function report(key,error = false) {
  status.textContent = key ? t(key) : ''
  status.hidden = !key
  status.classList.toggle('error',error)
}

async function request(path,{method='GET',data,body}={}) {
  const headers = method === 'GET' ? {} : {'X-Noticeboard-Request':'1'}
  if (data !== undefined) {
    headers['Content-Type'] = 'application/json'
    body = JSON.stringify(data)
  }
  const response = await fetch('./api/' + path,{method,headers,body,cache:'no-store'})
  const result = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(result.error ?? (response.status === 413 ? 'fileTooLarge' : 'requestFailed'))
  return result
}

async function refresh() {
  const next = await request('board')
  if (!ready || JSON.stringify(next) !== JSON.stringify(state)) {
    state = next
    ready = true
    render()
  }
}

async function change(path,method,data) {
  state = await request(path,{method,data})
  render()
}

function patchSlot(slot,action,fields={}) {
  return change('slots/'+slot.id,'PATCH',{action,revision:slot.revision,...fields})
}

function patchTask(task,action,fields={}) {
  return change('tasks/'+task.id,'PATCH',{action,revision:task.revision,...fields})
}

async function run(work,{silent=false}={}) {
  if (busy) return false
  busy = true
  try {
    await work()
    if (!silent) report('saved')
    return true
  } catch (error) {
    if (error.message === 'changed') await refresh().catch(() => {})
    const inside = dialog.open && dialog.querySelector('[data-dialog-error]')
    if (inside) {
      inside.classList.add('error')
      inside.textContent = t(error.message)
      inside.hidden = false
    } else report(error.message,true)
    return false
  } finally {busy = false}
}

function noticeMedia(file,page,{lazy=false,overlay=canMark(file),curtainHandles=false,highlight=false,showCurtains=true}={}) {
  const curtains=pageCurtains(file.pageCutoffs?.[page])
  return `<span class="media">
    <img alt="" ${lazy?'loading="lazy" decoding="async"':''} src="${urlFor(file,file.kind === 'image' ? 'image' : 'page',page)}">
    ${highlight && file.kind==='pdf' ? `<span class="pdf-highlights" data-highlights="${file.id}" data-page="${page}" aria-hidden="true"></span>` : ''}
    ${overlay ? '<canvas aria-hidden="true"></canvas>' : ''}
    ${(showCurtains ? ['top','bottom'] : []).map(edge=>{
      const position=curtains[edge]
      if (position===null && !curtainHandles) return ''
      const hidden=position===null?'hidden':''
      return `<span class="page-curtain" data-curtain="${edge}" data-curtain-position="${position ?? 0}" aria-hidden="true" ${hidden}></span>
        ${curtainHandles ? `<button type="button" class="curtain-handle" data-curtain-handle="${edge}"
          data-curtain-position="${position ?? 0}" role="slider" aria-orientation="vertical"
          aria-label="${escape(t(edge==='top'?'topCurtain':'bottomCurtain'))}"
          aria-valuemin="1" aria-valuemax="99" aria-valuenow="${position ?? 0}" ${hidden}><span aria-hidden="true">↕</span></button>` : ''}`
    }).join('')}
  </span>`
}

function paintSavedCurtains(root) {
  for (const element of root.querySelectorAll('[data-curtain-position]')) {
    element.style.setProperty('--curtain-position',Number(element.dataset.curtainPosition)+'%')
  }
}

let highlightRequests = Promise.resolve()

function paintPdfHighlights(root) {
  for (const layer of root.querySelectorAll('[data-highlights]')) {
    const img = layer.parentElement.querySelector('img')
    const load = () => {
      highlightRequests = highlightRequests.then(async () => {
        if (!layer.isConnected) return
        const {matches} = await request(`files/${layer.dataset.highlights}/highlights?page=${layer.dataset.page}`)
        if (!layer.isConnected) return
        layer.replaceChildren(...matches.map(bounds => {
          const mark = document.createElement('span')
          for (const [index, property] of ['left','top','width','height'].entries()) {
            mark.style[property] = bounds[index]*100+'%'
          }
          return mark
        }))
      }).catch(() => {})
    }
    if (img.complete && img.naturalWidth) load()
    else img.addEventListener('load',load,{once:true})
  }
}

const temporaryPages = new Map()

function previewPage(slot) {
  const draft = temporaryPages.get(slot.id)
  const file = slot.files.find(item => item.id===draft?.fileId)
  if (file && draft.currentFile===slot.currentFile && draft.currentPage===slot.currentPage && draft.page<=(file.pages ?? 1)) {
    return {file,page:draft.page,temporary:true}
  }
  temporaryPages.delete(slot.id)
  return currentPreview(slot)
}

function todayFragment(slot,file,page) {
  const {top,bottom} = pageCurtains(file.pageCutoffs?.[page])
  const cropped = (top ?? 0) < (bottom ?? 100) && (top !== null || bottom !== null)
  return `<div class="today-fragment" ${cropped ? 'data-crop' : ''}>
    ${noticeMedia(file,page,{showCurtains:false,highlight:state.highlightTerms?.length || slot.highlightTerms?.length})}
  </div>`
}

function todayNotice(slot) {
  const {file,page} = currentPreview(slot)
  const raster = isRaster(file)
  return `<article class="notice notice-${slot.kind} today-notice" data-today-slot="${slot.id}">
    <h2>${escape(slot.title)}</h2>
    ${raster ? `<button type="button" class="today-open" data-action="previewToday" data-id="${slot.id}"
      aria-label="${escape(t('preview')+' · '+slot.title)}" aria-haspopup="dialog"></button>` : ''}
    ${slot.note ? `<div class="note-text">${escape(slot.note)}</div>` : ''}
    ${file ? raster ? todayFragment(slot,file,page) : '<div class="text-preview" data-text-preview></div>' : ''}
  </article>`
}

function openTodayPreview(slot) {
  const {file,page} = currentPreview(slot)
  if (!isRaster(file)) return
  openDialog('preview',`<div class="today-fullscreen"><div class="today-pan">
    ${todayFragment(slot,file,page)}</div></div>`,true,true)
  dialog.querySelector('#dialog-title').textContent = slot.title
  const fragment = dialog.querySelector('.today-fragment')
  const img = fragment.querySelector('img')
  fitTodayFragment(fragment,img,file,page)
  attachCanvas(img,fragment.querySelector('canvas'),file.strokes ?? [])
  const surface = dialog.querySelector('.today-pan')
  let zoom = 1
  bindPinch(surface,img,{
    target:fragment,
    getZoom:()=>zoom,
    applyZoom:(scale,center,anchor)=>{
      zoom = Math.min(5,Math.max(1,scale))
      surface.style.setProperty('--today-zoom',zoom)
      const bounds = fragment.getBoundingClientRect()
      const frame = surface.getBoundingClientRect()
      surface.scrollLeft += bounds.left-frame.left+bounds.width*center[0]-anchor[0]
      surface.scrollTop += bounds.top-frame.top+bounds.height*center[1]-anchor[1]
    },
  })
}

function currentPreview(slot) {
  return {file:slot.files.find(item=>item.id===slot.currentFile),page:slot.currentPage}
}

function swipePreview(slot,direction) {
  const {file,page}=previewPage(slot)
  const next=adjacentPage(slot.files,file.id,page,direction)
  if (!next) return
  if (next.file.id===slot.currentFile && next.page===slot.currentPage) temporaryPages.delete(slot.id)
  else temporaryPages.set(slot.id,{fileId:next.file.id,page:next.page,currentFile:slot.currentFile,currentPage:slot.currentPage})
  render()
}

function notice(slot) {
  const {file,page,temporary} = previewPage(slot)
  const hasContent = Boolean(slot.note || file)
  return `<article class="notice notice-${slot.kind}${slot.outdated ? ' outdated' : ''}" data-slot="${slot.id}">
    <header class="notice-head">
      <div><p class="type-label">${icon(typeIcons[slot.kind])}${escape(t(slot.kind))}</p><h2>${escape(slot.title)}</h2></div>
      <div class="notice-head-actions">
      ${slot.note ? iconButton('previewNote','notePreview',{id:slot.id}) : ''}
      <details class="slot-menu"><summary class="add-file" title="${escape(t('addFile'))}" aria-label="${escape(t('addFile'))}">${icon('plus')}</summary>
        <div class="menu-items">
          ${button('upload','upload',{id:slot.id})}
          ${button('camera','camera',{id:slot.id})}
        </div>
      </details>
      <details class="slot-menu"><summary title="${escape(t('editSlot'))}" aria-label="${escape(t('editSlot'))}">⋯</summary>
        <div class="menu-items">
          ${button('editSlot','editSlot',{id:slot.id})}
          ${button('editNote','noteEdit',{id:slot.id})}
          ${temporary ? button('savePreviewPage','setCurrentPage',{id:slot.id}) : ''}
          ${hasContent ? button('outdated',slot.outdated ? 'markCurrent' : 'markOutdated',{id:slot.id}) : ''}
          ${hasContent ? button('clear','clear',{id:slot.id}) : ''}
          ${button('deleteSlot','deletePlace',{id:slot.id,className:'danger'})}
        </div>
      </details></div>
    </header>
    ${slot.outdated ? `<p class="outdated-label">${escape(t('outdated'))}</p>` : ''}
    ${slot.note ? `<div class="note-text">${escape(slot.note)}</div>` : ''}
    ${file ? `<div class="notice-preview-frame"><button type="button" class="notice-preview" ${file.kind==='pdf'?'data-swipe-pdf':''} data-action="preview" data-id="${slot.id}" aria-label="${escape(t('preview')+' · '+file.name)}">
      ${isRaster(file) ? noticeMedia(file,page,{highlight:(state.highlightTerms?.length || slot.highlightTerms?.length)}) : '<span class="text-preview" data-text-preview></span>'}
      <span class="file-caption"><span>${escape(file.name)}</span>
        ${slot.files.length>1 ? `<small>${slot.files.length} PDF</small>` : ''}
        ${file.pages ? `<small>${escape(t('page'))} ${page} / ${file.pages}</small>` : ''}</span>
    </button>${isRaster(file) ? iconButton('previewFullscreen','expandPreview',{id:slot.id,className:'preview-corner'}) : ''}</div>` : ''}
    ${!hasContent ? `<div class="drop-area"><strong>${escape(t('emptySlot'))}</strong><span>${escape(t('drop'))}</span></div>` : ''}
  </article>`
}

function deadlineNotice(timing) {
  if (timing.late) return t('overdue')
  if (!timing.today && !timing.startNow) return ''
  return (timing.startNow ? t(timing.tight?'startTaskLate':'startTaskNow')+' · ' : '')+
    t('timeLeft')+' '+Math.floor(timing.minutes/60)+' h '+(timing.minutes%60)+' min'
}

function updateTaskClocks() {
  const now=new Date()
  for (const card of view.querySelectorAll('[data-task-clock]')) {
    const task=taskBy(card.dataset.taskClock)
    if (!task) continue
    const timing=deadlineStatus(task,card.dataset.taskDue,now)
    const label=deadlineNotice(timing)
    const countdown=card.querySelector('.task-countdown')
    if (countdown.textContent!==label) countdown.textContent=label
    countdown.hidden=!label
    card.classList.toggle('urgent-task',Boolean(label))
  }
}

function taskCard(item,mode,compact=false) {
  const {task,start,due,done} = item
  const timing = mode === 'active' ? deadlineStatus(task,due) : null
  return `<article class="task${timing?.today || timing?.late || timing?.startNow?' urgent-task':''}"
    ${timing ? `data-task-clock="${escape(task.id)}" data-task-due="${escape(due)}"` : ''}>
    <div class="task-main"><h3>${escape(task.title)}</h3>
      ${task.description ? `<p>${escape(task.description)}</p>` : ''}
      ${compact ? '' : `<p class="task-date">${mode === 'completed' ? escape(formatDate(done)) :
        escape(t('visibleFrom'))+' '+escape(formatDate(start))+' · '+escape(t('due'))+' '+escape(formatDate(due))+(task.dueTime ? ' · '+escape(task.dueTime) : '')}</p>`}
      ${timing ? `<p class="task-countdown" role="status" ${timing.today || timing.late || timing.startNow?'':'hidden'}>${escape(deadlineNotice(timing))}</p>` : ''}
    </div>
    ${compact ? '' : `<div class="task-actions">
      ${mode === 'active' ? `<button type="button" class="primary" data-action="complete" data-id="${task.id}" data-occurrence="${start}">${icon('check')}${escape(t('markDone'))}</button>` : ''}
      ${mode !== 'completed' ? button('editTask','edit',{id:task.id}) : ''}
    </div>`}
  </article>`
}

function scheduledSlots() {
  return state.slots.filter(slot => !slot.outdated && (slot.note || slot.files.length) && visibleNow(slot.schedule))
}

function lanesView(items,compact=false) {
  const columns = [1,2,3].map(column => items.filter(slot => slot.column === column).sort((a,b) => a.row-b.row))
  const lanes = compact ? columns.filter(slots=>slots.length) : columns
  return `<div class="lanes${compact ? ' today-lanes' : ''}">${lanes.map(slots =>
    `<div class="lane">${slots.map(compact ? todayNotice : notice).join('')}</div>`).join('')}</div>`
}

function activeTasks(compact=false) {
  const {active} = taskLists(state.tasks,currentDay)
  const now=new Date()
  const priority=item=>{
    const timing=deadlineStatus(item.task,item.due,now)
    return timing.startNow?0:timing.today?1:2
  }
  active.sort((a,b)=>priority(a)-priority(b))
  return active.length ? `<section class="board-tasks${compact ? ' today-tasks' : ''}"><header><h2>${escape(t('doNow'))}
    ${compact ? '' : `<span class="count">${active.length}</span>`}</h2>
    ${compact ? '' : button('showTasks','tasks')}</header>${active.slice(0,3).map(item=>taskCard(item,'active',compact)).join('')}</section>` : ''
}

function clockMarkup() {
  if (!showClock) return ''
  return `<div class="page-clock">${icon('now')} <time id="board-clock"></time></div>`
}
function updateClock() {
  const clock=document.querySelector('#board-clock')
  if (!clock) return
  const now=new Date()
  const label=new Intl.DateTimeFormat(language,{dateStyle:'full',timeStyle:'short'}).format(now)
  if (clock.textContent !== label) {
    clock.dateTime=now.toISOString()
    clock.textContent=label
  }
}

function boardView() {
  return `<div class="page-head"><h1>${escape(t('board'))}</h1><div class="page-head-actions">${clockMarkup()}${button('addSlot','newSlot',{className:'primary'})}</div></div>
    ${activeTasks()}${state.slots.length ? lanesView(state.slots) : `<p class="empty">${escape(t('emptyBoard'))}</p>`}`
}

function nowView() {
  const slots = scheduledSlots()
  return `<div class="page-head"><h1>${escape(t('now'))}</h1>${clockMarkup()}</div>
    ${activeTasks(true)}${slots.length ? lanesView(slots,true) : `<p class="empty">${escape(t('emptyNow'))}</p>`}`
}

function tasksView() {
  const groups = taskLists(state.tasks,currentDay)
  const group = (key,label,empty) => `<section class="task-section"><h2>${escape(t(label))}</h2>
    ${groups[key].length ? groups[key].map(item=>taskCard(item,key)).join('') : `<p class="empty">${escape(t(empty))}</p>`}</section>`
  return `<div class="page-head"><h1>${escape(t('tasks'))}</h1>${button('addTask','newTask',{className:'primary'})}</div>
    ${group('active','doNow','noActive')}${group('upcoming','upcoming','noUpcoming')}
    <details class="completed"><summary>${escape(t('completed'))} · ${groups.completed.length}</summary>
      ${groups.completed.length ? groups.completed.slice(0,20).map(item=>taskCard(item,'completed')).join('') :
        `<p class="empty">${escape(t('noCompleted'))}</p>`}
    </details>`
}

function guideView() {
  return `<div class="page-head"><h1>${escape(t('guide'))}</h1></div><div class="guide-grid">
    ${['Place','Pdf','Marks','Tasks','Now'].map(key=>`<section><h2>${escape(t('guide'+key))}</h2>
      <p>${escape(t('guide'+key+'Text'))}</p></section>`).join('')}</div>`
}

function highlightField(label, terms, hintId) {
  return `${field(label,`<textarea name="highlightTerms" rows="3" maxlength="2019" aria-describedby="${hintId}">${escape((terms ?? []).join('\n'))}</textarea>`)}
    <p class="hint" id="${hintId}">${escape(t('pdfHighlightsHint'))}</p>`
}

function readHighlightTerms(text) {
  return text.split(/\r?\n/).map(term=>term.trim()).filter(Boolean)
}

function settingsView() {
  return `<div class="page-head"><h1>${escape(t('settings'))}</h1></div><section class="settings">
    ${field('language',`<select id="language">${option('auto',t('languageAuto'),preference)}${Object.entries(languages).map(([key,label])=>option(key,label,preference)).join('')}</select>`)}
    <label class="clock-setting"><input type="checkbox" id="show-clock" ${showClock?'checked':''} aria-describedby="clock-hint">
      <span>${escape(t('showClock'))}</span></label>
    <p class="hint" id="clock-hint">${escape(t('showClockHint'))}</p>
  </section>
  <form class="settings" data-global-highlights>
    ${highlightField('globalPdfHighlights',state.highlightTerms,'global-highlights-hint')}
    <button class="primary" type="submit">${icon('save')}${escape(t('save'))}</button>
  </form>
  <section class="settings about-panel">
    <h2>${escape(t('aboutTitle'))}</h2>
    <p class="hint">${escape(t('aboutVersion'))} <span data-app-version>${escape(aboutVersion)}</span></p>
    <p>${escape(t('aboutDescription'))}</p>
    <p class="hint">${escape(t('aboutSupport'))}</p>
    <div class="actions">${actionLink('https://buymeacoffee.com/buuuudzik','support','coffee')}</div>
  </section>`
}

function attachCanvas(img,canvas,strokes) {
  if (!canvas) return
  const paint = () => {
    if (!img.naturalWidth || !canvas.isConnected) return
    const scale = Math.min(1,1800/Math.max(img.naturalWidth,img.naturalHeight))
    canvas.width = Math.max(1,Math.round(img.naturalWidth*scale))
    canvas.height = Math.max(1,Math.round(img.naturalHeight*scale))
    drawMarks(canvas,strokes)
  }
  img.addEventListener('load',paint,{once:true})
  if (img.complete) paint()
}

function fitTodayFragment(fragment,img,file,page) {
  const {top,bottom} = pageCurtains(file.pageCutoffs?.[page])
  const cropped = fragment.hasAttribute('data-crop')
  const fit = () => {
    if (!img.naturalWidth) return
    const fraction = cropped ? ((bottom ?? 100)-(top ?? 0))/100 : 1
    fragment.style.setProperty('--fragment-ratio',img.naturalWidth/(img.naturalHeight*fraction))
    if (cropped) {
      fragment.style.setProperty('--crop-shift',-(top ?? 0)+'%')
      fragment.classList.add('cropped')
    }
    fragment.classList.add('fragment-ready')
  }
  const unavailable = () => {
    fragment.classList.add('fragment-error')
    fragment.textContent = t('previewUnavailable')
  }
  img.addEventListener('load',fit,{once:true})
  img.addEventListener('error',unavailable,{once:true})
  if (img.complete) {
    if (img.naturalWidth) fit()
    else unavailable()
  }
}

function populatePreviews() {
  for (const card of view.querySelectorAll('[data-slot],[data-today-slot]')) {
    const compact = card.hasAttribute('data-today-slot')
    const slot = slotBy(compact ? card.dataset.todaySlot : card.dataset.slot)
    const {file,page,temporary} = compact ? currentPreview(slot) : previewPage(slot)
    if (!file) continue
    const img = card.querySelector('.media img')
    if (img) {
      const fragment = compact && card.querySelector('.today-fragment')
      if (fragment) fitTodayFragment(fragment,img,file,page)
      const canvas = card.querySelector('.media canvas')
      if (!temporary) attachCanvas(img,canvas,file.strokes ?? [])
      else if (file.markedPages?.includes(page)) {
        request(`files/${file.id}/marks?page=${page}`)
          .then(({strokes})=>attachCanvas(img,canvas,strokes)).catch(()=>{})
      }
      if (!fragment) {
        const unavailable = () => {img.closest('.media').textContent = t('previewUnavailable')}
        img.addEventListener('error',unavailable,{once:true})
        if (img.complete && !img.naturalWidth) unavailable()
      }
    }
    const text = card.querySelector('[data-text-preview]')
    if (text) request('files/'+file.id+'/text')
      .then(result=>{text.textContent=result.text.slice(0,350)})
      .catch(()=>{text.textContent=t('previewUnavailable')})
  }
}

function render() {
  document.documentElement.lang = language
  for (const item of document.querySelectorAll('[data-tab]')) {
    item.innerHTML = icon(item.dataset.tab) + escape(t(item.dataset.tab))
    if (item.dataset.tab === activeTab) item.setAttribute('aria-current','page')
    else item.removeAttribute('aria-current')
  }
  const globalInput = view.querySelector('[data-global-highlights] textarea')
  const globalDraft = globalInput && globalInput.value !== globalInput.defaultValue ? globalInput.value : null
  const completedOpen = view.querySelector('.completed')?.open
  view.innerHTML = !ready && ['board','now','tasks'].includes(activeTab) ?
    `<p class="empty">${escape(t('loading'))}</p>` : {board:boardView,now:nowView,tasks:tasksView,guide:guideView,settings:settingsView}[activeTab]()
  const nextGlobalInput = view.querySelector('[data-global-highlights] textarea')
  if (nextGlobalInput && globalDraft !== null &&
      readHighlightTerms(globalDraft).join('\n') !== nextGlobalInput.defaultValue) {
    nextGlobalInput.value = globalDraft
  }
  paintSavedCurtains(view)
  paintPdfHighlights(view)
  if (completedOpen && view.querySelector('.completed')) view.querySelector('.completed').open = true
  if (activeTab === 'board'||activeTab === 'now') {
    updateClock()
    populatePreviews()
  }
}

function changeTab(tab) {
  activeTab = tab
  report()
  render()
}

function openDialog(label,body,wide=false,full=false) {
  curtainDrag=undefined
  if (!dialog.open) dialogReturn = document.activeElement
  dialog.classList.toggle('wide',wide)
  dialog.classList.toggle('full-preview',full)
  dialog.innerHTML = `<header class="dialog-head"><h2 id="dialog-title">${escape(t(label))}</h2>
    ${iconButton('closeDialog','close',{className:'close-dialog'})}</header><p data-dialog-error class="error" role="alert" hidden></p>${body}`
  paintSavedCurtains(dialog)
  paintPdfHighlights(dialog)
  if (!dialog.open) {
    dialogScrollY = window.scrollY
    document.body.style.setProperty('--dialog-scroll-top', -dialogScrollY+'px')
    document.body.classList.add('dialog-open')
    dialog.showModal()
  }
}

function closeDialog(force=false) {
  if (!force && viewer?.dirty && !confirm(t('unsavedMarks'))) return
  const note = dialog.querySelector('[data-form="note"] [name="note"]')
  if (!force && note && note.value !== note.defaultValue && !confirm(t('unsavedNote'))) return
  viewer = undefined
  curtainDrag=undefined
  stroke = undefined
  dialog.close()
  dialog.classList.remove('full-preview')
  document.body.classList.remove('dialog-open')
  document.body.style.removeProperty('--dialog-scroll-top')
  if (dialogScrollY !== undefined) window.scrollTo({top:dialogScrollY,behavior:'instant'})
  dialogScrollY = undefined
  if (dialogReturn?.isConnected) dialogReturn.focus({preventScroll:true})
}

function emptyPosition() {
  for (let row=1;row<=99;row++) {
    for (let column=1;column<=3;column++) {
      if (!state.slots.some(slot=>slot.column===column && slot.row===row)) return {column,row}
    }
  }
  return {column:1,row:1}
}

function scheduleFields(schedule) {
  const current=schedule?.frequency ?? 'off'
  const days=[1,2,3,4,5,6,0].map(day=>{
    const label=new Intl.DateTimeFormat(language,{weekday:'short',timeZone:'UTC'}).format(new Date(Date.UTC(2026,0,4+day)))
    return `<label class="weekday"><input type="checkbox" name="weekday" value="${day}"
      ${schedule?.days?.includes(day)?'checked':''}> ${escape(label)}</label>`
  }).join('')
  const month=(side)=>field(side==='from'?'annualFromMonth':'annualToMonth',
    `<select name="${side}Month">${Array.from({length:12},(_,i)=>option(i+1,
      new Intl.DateTimeFormat(language,{month:'long',timeZone:'UTC'}).format(new Date(Date.UTC(2000,i,1))),
      schedule?.[side+'Month'] ?? (side==='from'?1:12))).join('')}</select>`)
  const day=(name,label,placeholder)=>field(label,`<input type="number" name="${name}" min="1" max="31" value="${schedule?.[name] ?? placeholder}" required>`)
  const slice=(kind,contents)=>`<fieldset class="form-grid" data-schedule-part="${kind}" ${current!==kind?'hidden disabled':''}>${contents}</fieldset>`
  return `<details class="schedule-fields" ${schedule?'open':''}><summary>${escape(t('showInNow'))}</summary>
    ${field('repeatMode',`<select name="frequency">${['off','daily','weekly','monthly','yearly'].map(key=>
      option(key,t('schedule-'+key),current)).join('')}</select>`)}
    <fieldset class="form-grid" data-schedule-time ${current==='off'?'hidden disabled':''}>
      ${field('fromTime',`<input type="time" name="fromTime" value="${schedule?.fromTime ?? ''}">`)}
      ${field('toTime',`<input type="time" name="toTime" value="${schedule?.toTime ?? ''}">`)}
    </fieldset>
    ${slice('weekly',`<div class="weekdays wide-field">${days}</div>`)}
    ${slice('monthly',day('fromDay','startDay',1)+day('toDay','dueDay',31))}
    ${slice('yearly',month('from')+day('fromDay','annualFromDay',1)+month('to')+day('toDay','annualToDay',31))}
    <p class="hint">${escape(t('scheduleHint'))}</p>
  </details>`
}

function scheduleFrom(form) {
  const frequency=form.get('frequency')
  if (frequency==='off') return null
  const schedule={frequency,fromTime:form.get('fromTime')??'',toTime:form.get('toTime')??''}
  if (frequency==='weekly') schedule.days=form.getAll('weekday').map(Number)
  if (frequency==='monthly'||frequency==='yearly') {
    for (const key of ['fromDay','toDay','fromMonth','toMonth']) {
      if (form.has(key)) schedule[key]=Number(form.get(key))
    }
  }
  return schedule
}

function slotForm(slot) {
  const {column,row} = slot ?? emptyPosition()
  openDialog(slot ? 'editSlot' : 'newSlot',`<form data-form="slot" data-id="${slot?.id ?? ''}">
    ${field('title',`<input name="title" maxlength="100" required value="${escape(slot?.title ?? '')}" autofocus>`)}
    <div class="form-grid">
      ${field('column',`<select name="column">${[1,2,3].map(value=>option(value,value,column)).join('')}</select>`)}
      ${field('row',`<input type="number" name="row" min="1" max="99" required value="${row}">`)}
    </div>
    ${field('displayMode',`<select name="display">
      ${option('pages',t('displayPages'),slot?.display??'pages')}
      ${option('scroll',t('displayScroll'),slot?.display??'pages')}
    </select>`)}
    ${slot ? '' : field('kind',`<select name="kind">${kinds.map(key=>option(key,t(key),'note')).join('')}</select>`)}
    ${slot ? '' : field('notes','<textarea name="note" rows="4" maxlength="12000"></textarea>')}
    <label class="weekday"><input type="checkbox" name="weeklyAdvance" ${slot?.weeklyAdvance?'checked':''}>
      ${escape(t('weeklyAdvance'))}</label>
    <p class="hint">${escape(t('weeklyAdvanceHint'))}</p>
    ${highlightField('pdfHighlights',slot?.highlightTerms,'pdf-highlights-hint')}
    ${scheduleFields(slot?.schedule)}
    <button class="primary" type="submit">${icon('save')}${escape(t('save'))}</button>
  </form>`)
}

function previewNote(slot) {
  openDialog('notePreview',`<h3>${escape(slot.title)}</h3>
    <p class="note-text readable-note">${escape(slot.note)}</p>
    ${documentEdit(button('editNote','noteEdit',{id:slot.id}))}`)
}

function noteForm(slot) {
  openDialog('noteEdit',`<form data-form="note" data-id="${slot.id}">
    ${field('notes',`<textarea name="note" rows="7" maxlength="12000" autofocus>${escape(slot.note)}</textarea>`)}
    <button class="primary" type="submit">${icon('save')}${escape(t('save'))}</button>
  </form>`)
}

function taskForm(task) {
  const kind = task?.kind ?? 'once'
  openDialog(task ? 'editTask' : 'newTask',`<form data-form="task" data-id="${task?.id ?? ''}">
    ${field('title',`<input name="title" required maxlength="120" value="${escape(task?.title ?? '')}" autofocus>`)}
    ${field('description',`<textarea name="description" rows="3" maxlength="3000">${escape(task?.description ?? '')}</textarea>`)}
    ${field('recurrence',`<select name="kind">${['once','monthly'].map(key=>option(key,t(key==='once'?'taskOnce':'taskMonthly'),kind)).join('')}</select>`)}
    <fieldset class="form-grid" data-once ${kind==='monthly'?'hidden disabled':''}>
      ${field('visibleFrom',`<input type="date" name="start" required value="${task?.start ?? currentDay}">`)}
      ${field('due',`<input type="date" name="due" required value="${task?.due ?? currentDay}">`)}
    </fieldset>
    <fieldset class="form-grid" data-monthly ${kind==='once'?'hidden disabled':''}>
      ${field('startDay',`<input type="number" name="startDay" min="1" max="31" required value="${task?.startDay ?? 30}">`)}
      ${field('dueDay',`<input type="number" name="dueDay" min="1" max="31" required value="${task?.dueDay ?? 6}">`)}
      <p class="hint wide-field">${escape(t('repeatHint'))}</p>
    </fieldset>
    <div class="form-grid">
      ${field('dueTime',`<input type="time" name="dueTime" value="${escape(task?.dueTime ?? '')}">`)}
      ${field('durationMinutes',`<input type="number" name="durationMinutes" min="0" max="10080" value="${task?.durationMinutes || ''}">`)}
    </div>
    <div class="actions">
      <button class="primary" type="submit">${icon('save')}${escape(t('save'))}</button>
      ${task ? button('deleteTask','deleteTask',{id:task.id,className:'danger'}) : ''}
    </div>
  </form>`)
}

async function addFiles(slot,files) {
  if (!slot || !files.length) return
  if (files.length > 12) {report('tooManyFiles',true);return}
  if (files.length>1 && !files.every(file=>/\.pdf$/i.test(file.name))) {report('mixedFiles',true);return}
  const append = slot.kind === 'pdf' && files.every(file=>/\.pdf$/i.test(file.name))
  const replace = Boolean(slot.note || slot.files.length) && !append
  if (replace && !confirm(t('confirmReplace'))) return
  if (append && slot.files.length+files.length > 12) {report('tooManyFiles',true);return}
  report('uploadProgress')
  await run(async () => {
    for (const [index,file] of files.entries()) {
      if (file.size > 40 * 1024 * 1024) throw new Error('fileTooLarge')
      const current = slotBy(slot.id)
      const query = new URLSearchParams({name:file.name,revision:current.revision,replace:replace&&index===0 ? '1' : '0'})
      state = await request(`slots/${slot.id}/files?${query}`,{method:'POST',body:file})
      render()
    }
  })
}

function viewerFile() {
  const slot = slotBy(viewer?.id)
  return {slot,file:slot?.files.find(file=>file.id===viewer.fileId)}
}

function paintViewer() {
  const canvas = dialog.querySelector('.viewer-media canvas')
  if (canvas?.width && viewer) drawMarks(canvas,viewer.strokes)
}

function openViewer(slot,file=slot.files.find(item=>item.id===slot.currentFile),page=slot.currentPage,scrollBack=viewer?.scrollBack,focusMark,full=viewer?.id===slot.id && viewer.full) {
  if (!file) return
  viewer = {id:slot.id,fileId:file.id,page,strokes:[],editing:false,dirty:false,loaded:false,revision:slot.revision,scrollBack,full,zoom:1,focusMark}
  renderViewer()
  const requested = viewer
  if (canMark(file)) request(`files/${file.id}/marks?page=${page}`)
    .then(({strokes}) => {
      if (requested !== viewer) return
      viewer.strokes=strokes
      viewer.loaded=true
      const markButton = dialog.querySelector('[data-action="startMarks"]')
      if (markButton) markButton.disabled=false
      paintViewer()
      updateViewerTools()
      revealMark()
    }).catch(()=>showPreviewError())
}

function scrollAnchor() {
  const scroller = dialog.querySelector('.scroll-doc')
  if (!scroller) return
  const page = [...scroller.querySelectorAll('.scroll-page')].find(item =>
    item.offsetTop + item.offsetHeight > scroller.scrollTop + 1)
  if (!page) return
  return {file:page.dataset.file,page:Number(page.dataset.page),
    offset:Math.max(0,Math.min(1,(scroller.scrollTop-page.offsetTop)/page.offsetHeight))}
}

function openScroll(slot,anchor=slot.scrollPosition) {
  const items = slot.files.filter(isRaster)
  if (!items.length) {openViewer(slot);return}
  viewer = {id:slot.id,mode:'scroll',revision:slot.revision,full:viewer?.id===slot.id && viewer.full}
  const defaultAnchor = {file:slot.currentFile,page:slot.currentPage,offset:0}
  const position = anchor ?? defaultAnchor
  openDialog('displayScroll',`
    <div class="document-toolbar">
      ${pageNavigation()}
      ${fullscreenButton()}
      ${documentEdit(button('saveScroll','saveScroll')+fileOrder(slot))}
    </div>
    <div class="scroll-doc" role="region" tabindex="0" aria-label="${escape(t('displayScroll'))}">
      ${items.map(file => Array.from({length:file.pages??1},(_,index) => {
        const page=index+1
        return `<article class="scroll-page" data-file="${file.id}" data-page="${page}">
          <header><span>${escape(file.name)}${file.pages ? ' · '+escape(t('page'))+' '+page+' / '+file.pages : ''}</span>
            <button type="button" data-action="scrollPage" data-id="${file.id}" data-page="${page}">${escape(t('inspectPage'))}</button></header>
          <div class="scroll-image">${noticeMedia(file,page,{lazy:true,overlay:file.markedPages?.includes(page),highlight:(state.highlightTerms?.length || slot.highlightTerms?.length)})}</div>
        </article>`
      }).join('')).join('')}
    </div>`,true,viewer.full)
  const scroller=dialog.querySelector('.scroll-doc')
  const pages=[...scroller.children]
  const target=pages.find(page=>page.dataset.file===position.file && Number(page.dataset.page)===position.page)
  if (target) scroller.scrollTop=target.offsetTop + target.offsetHeight*position.offset
  for (const page of pages) {
    const img=page.querySelector('img')
    const canvas=page.querySelector('canvas')
    if (!canvas) continue
    const load=()=>request(`files/${page.dataset.file}/marks?page=${page.dataset.page}`)
      .then(({strokes})=>attachCanvas(img,canvas,strokes)).catch(()=>{})
    if (img.complete&&img.naturalWidth) void load()
    else img.addEventListener('load',load,{once:true})
  }
}

function openDocument(slot) {
  const {file,page,temporary}=previewPage(slot)
  if (slot.display === 'scroll') openScroll(slot,temporary ? {file:file.id,page,offset:0} : slot.scrollPosition)
  else openViewer(slot,file,page)

}

function showPreviewError() {
  const issue=dialog.querySelector('[data-dialog-error]')
  if (issue) {issue.textContent=t('previewUnavailable');issue.hidden=false}
}

function pageNavigation(previous=true,next=true,position='') {
  const step = (action,label,symbol,enabled) => `<button type="button" class="page-step" data-action="${action}"
    aria-label="${escape(t(label))}" title="${escape(t(label))}" ${enabled?'':'disabled'}>${symbol}</button>`
  return `<div class="actions page-navigation" role="group" aria-label="${escape(t('documentPages'))}">
    ${step('previous','previous','−',previous)}
    <span class="page-number" aria-live="polite">${escape(position || t('documentPages'))}</span>
    ${step('next','next','+',next)}
  </div>`
}

function fileOrder(slot) {
  if (slot.files.length<2) return ''
  return `<details class="file-order">
    <summary>${escape(t('fileOrder'))}</summary>
    <ol>${slot.files.map((file,index)=>`<li><div class="actions">
      <span>${escape(file.name)}</span>
      ${button('moveFileEarlier','moveFileEarlier',{id:file.id,disabled:index===0})}
      ${button('moveFileLater','moveFileLater',{id:file.id,disabled:index===slot.files.length-1})}
    </div></li>`).join('')}</ol>
  </details>`
}

function documentEdit(controls,open=false) {
  return `<details class="document-edit" ${open?'open':''}>
    <summary class="secondary">${icon('edit')}${escape(t('edit'))}</summary>
    <div class="actions document-edit-controls">${controls}</div>
  </details>`
}

function fullscreenButton() {
  const action=viewer.full?'exitPreview':'expandPreview'
  return button(action,action)
}

function updateViewerTools() {
  const meter=dialog.querySelector('[data-zoom]')
  if (meter) {
    meter.textContent=Math.round(viewer.zoom*100)+'%'
    dialog.querySelector('[data-action="zoomOut"]').disabled=viewer.zoom<=1
    dialog.querySelector('[data-action="zoomIn"]').disabled=viewer.zoom>=5
  }
  const mark=dialog.querySelector('[data-mark-position]')
  if (mark) mark.textContent=viewer.markIndex===undefined?'':`${viewer.markIndex+1} / ${viewer.strokes.length}`
}

function zoomViewer(zoom,center,anchor) {
  const media=dialog.querySelector('.viewer-media')
  const image=media?.querySelector('.media')
  if (!image || !viewer.full || viewer.editing) return
  const x=center?.[0] ?? (media.scrollLeft+media.clientWidth/2)/Math.max(1,image.offsetWidth)
  const y=center?.[1] ?? (media.scrollTop+media.clientHeight/2)/Math.max(1,image.offsetHeight)
  viewer.zoom=Math.min(5,Math.max(1,zoom))
  media.style.setProperty('--viewer-zoom',viewer.zoom*100+'%')
  media.scrollLeft=image.offsetWidth*x-(anchor?.[0] ?? media.clientWidth/2)
  media.scrollTop=image.offsetHeight*y-(anchor?.[1] ?? media.clientHeight/2)
  updateViewerTools()
}

function bindPinch(media,img,{target=img.closest('.media'),getZoom=()=>viewer.zoom,applyZoom=zoomViewer}={}) {
  let pinch
  function measure(touches) {
    const [first,second]=touches
    const box=media.getBoundingClientRect()
    return {
      distance:Math.hypot(first.clientX-second.clientX,first.clientY-second.clientY),
      anchor:[(first.clientX+second.clientX)/2-box.left,(first.clientY+second.clientY)/2-box.top],
    }
  }
  media.addEventListener('touchstart',event=>{
    if (event.touches.length!==2 || !img.naturalWidth) return
    const {distance,anchor}=measure(event.touches)
    if (!distance) return
    if (event.cancelable) event.preventDefault()
    const frame=media.getBoundingClientRect()
    const bounds=target.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return
    pinch={distance,zoom:getZoom(),center:[
      (frame.left+anchor[0]-bounds.left)/bounds.width,
      (frame.top+anchor[1]-bounds.top)/bounds.height,
    ]}
  },{passive:false})
  media.addEventListener('touchmove',event=>{
    if (!pinch || event.touches.length!==2) return
    if (event.cancelable) event.preventDefault()
    const {distance,anchor}=measure(event.touches)
    applyZoom(pinch.zoom*distance/pinch.distance,pinch.center,anchor)
  },{passive:false})
  for (const type of ['touchend','touchcancel']) media.addEventListener(type,()=>{pinch=undefined})
}

function revealMark() {
  if (viewer?.focusMark===undefined || !viewer.loaded || !dialog.querySelector('.viewer-media img')?.naturalWidth) return
  const index=viewer.focusMark<0 ? viewer.strokes.length-1 : viewer.focusMark
  viewer.focusMark=undefined
  const center=markCenter(viewer.strokes[index])
  if (!center) return
  viewer.markIndex=index
  zoomViewer(Math.max(2.5,viewer.zoom),[center.x,center.y])
  const marker=dialog.querySelector('.highlight-focus')
  marker.style.left=center.x*100+'%'
  marker.style.top=center.y*100+'%'
  marker.hidden=false
}

function jumpMark(direction) {
  const {slot,file}=viewerFile()
  if (!slot || !file || !viewer.loaded) return
  const index=viewer.markIndex===undefined
    ? direction>0?0:viewer.strokes.length-1
    : viewer.markIndex+direction
  if (index>=0 && index<viewer.strokes.length) {
    viewer.focusMark=index
    if (!viewer.full) {viewer.full=true;renderViewer()}
    else revealMark()
    return
  }
  const target=nextMarkedPage(slot.files,file.id,viewer.page,direction)
  if (target && (target.file.id!==file.id || target.page!==viewer.page)) {
    viewer.full=true
    openViewer(slot,target.file,target.page,viewer.scrollBack,direction>0?0:-1)
  } else if (viewer.strokes.length) {
    viewer.focusMark=direction>0?0:-1
    revealMark()
  }
}

function renderViewer() {
  const {slot,file} = viewerFile()
  if (!slot || !file) {closeDialog();return}
  const {page,editing} = viewer
  const currentPage = file.id===slot.currentFile && page===slot.currentPage
  const curtains = pageCurtains(file.pageCutoffs?.[page])
  const compact = viewer.full && isRaster(file) && !editing
  const filePicker = slot.files.length>1 ? `<select id="preview-file" aria-label="${escape(t('pdf'))}">${slot.files.map(item=>
    option(item.id,item.name+(item.id===slot.currentFile?' · '+t('currentFile'):''),file.id)).join('')}</select>` : ''
  const editControls = `
      ${slot.files.length>1 && slot.currentFile!==file.id ? button('currentFile','setCurrentFile') : ''}
      ${file.kind==='pdf'&&file.id===slot.currentFile&&!currentPage ? button('currentPage','setCurrentPage') : ''}
      ${canMark(file) ? button('startMarks','annotation',{disabled:!viewer.loaded}) : ''}
      ${isRaster(file) ? `<button type="button" data-action="editCurtains" aria-controls="curtain-tools"
        aria-expanded="${Boolean(viewer.editingCurtains)}">${icon('edit')}${escape(t('editCurtains'))}</button>
      <div id="curtain-tools" class="actions" ${viewer.editingCurtains?'':'hidden'}>
        ${button('toggleTopCurtain',curtains.top===null?'addTopCurtain':'removeTopCurtain')}
        ${button('toggleBottomCurtain',curtains.bottom===null?'addBottomCurtain':'removeBottomCurtain')}
      </div>` : ''}
      ${canMark(file) ? button('exportImage','exportImage') : ''}
      ${slot.files.length>1 ? button('removeFile','remove',{className:'danger'}) : ''}
      ${fileOrder(slot)}`
  openDialog(editing?'annotationTitle':'preview',`
    ${editing ? `<div class="annotation-tools">
      <fieldset class="mark-colors">
        <legend>${escape(t('color'))}</legend>
        <div class="mark-swatches">${marksColors.map(color=>`<label class="mark-swatch" title="${escape(t(color))}">
          <input type="radio" name="marks-color" value="${color}" aria-label="${escape(t(color))}" ${color===marksColor?'checked':''}>
          <span class="swatch-${color}" aria-hidden="true"></span>
        </label>`).join('')}</div>
      </fieldset>
      <fieldset class="mark-colors">
        <legend>${escape(t('width'))}</legend>
        <div class="mark-swatches">${markWeights.map((weight,index)=>`<label class="mark-swatch mark-weight">
          <input type="radio" name="marks-width" value="${weight}" aria-label="${escape(t('width'))} ${index+1}/${markWeights.length}" ${weight===marksWidth?'checked':''}>
          <span aria-hidden="true"></span>
        </label>`).join('')}</div>
      </fieldset>
      ${button('undoMark','undo')}${button('eraseMarks','erase')}${button('saveMarks','save',{className:'primary'})}
    </div>` : ''}
    ${!editing ? `<div class="document-toolbar preview-tools">
      ${viewer.scrollBack ? iconButton('backToScroll','backToScroll') : ''}
      ${filePicker}
      ${((file.pages ?? 1)>1 || slot.files.length>1) ? pageNavigation(
        adjacentPage(slot.files,file.id,page,-1),adjacentPage(slot.files,file.id,page,1),
        `${t('page')} ${page} / ${file.pages ?? 1}`) : ''}
      ${!isRaster(file) ? fullscreenButton() : ''}
      ${viewer.full && isRaster(file) ? `<div class="actions" role="group" aria-label="${escape(t('zoom'))}">
        ${iconButton('zoomOut','zoomOut')}<output data-zoom></output>${iconButton('zoomIn','zoomIn')}${iconButton('zoomReset','zoomReset')}
      </div>` : ''}
      ${canMark(file) && (slot.files.some(item=>item.markedPages?.length) || viewer.strokes.length) ? `<div class="actions mark-navigation" role="group" aria-label="${escape(t('highlight'))}">
        ${iconButton('previousMark','previousMark')}
        <span>${escape(t('highlight'))} <output data-mark-position aria-live="polite"></output></span>
        ${iconButton('nextMark','nextMark')}
      </div>` : ''}
      <a class="secondary preview-download" href="${urlFor(file,'original')}" title="${escape(t('download'))}"
        aria-label="${escape(t('download'))}">${icon('download')}</a>
      ${documentEdit(editControls,viewer.editingCurtains)}
    </div>` : ''}
    <div class="viewer-frame">
      <div ${file.kind==='pdf'&&!viewer.full&&!editing?'data-swipe-pdf':''} class="viewer-media ${editing?'marking':''} ${compact?'viewer-zoomable':''} ${!editing&&viewer.editingCurtains?'editing-curtains':''}" tabindex="0" role="region" aria-label="${escape(t('preview'))}">
        ${isRaster(file) ? noticeMedia(file,page,{curtainHandles:!editing,highlight:!editing && (state.highlightTerms?.length || slot.highlightTerms?.length)}) : '<pre data-viewer-text></pre>'}
      </div>
      ${isRaster(file) && !editing ? iconButton(viewer.full?'exitPreview':'expandPreview',viewer.full?'exitPreview':'expandPreview',{className:'preview-corner'}) : ''}
    </div>`,true,viewer.full)
  if (isRaster(file) && !editing) paintCurtains(curtains)
  const requested=viewer
  const img = dialog.querySelector('.viewer-media img')
  if (img) {
    const canvas=dialog.querySelector('.viewer-media canvas')
    attachCanvas(img,canvas,viewer.strokes)
    img.closest('.media').insertAdjacentHTML('beforeend','<span class="highlight-focus" hidden aria-hidden="true"></span>')
    img.addEventListener('load',()=>{if (viewer===requested) {paintViewer();revealMark()}},{once:true})
    if (compact) bindPinch(img.closest('.viewer-media'),img)
    if (!editing) {
      zoomViewer(viewer.zoom)
      revealMark()
    }
    img.addEventListener('error',()=>{if (viewer===requested) showPreviewError()},{once:true})
  }
  const text = dialog.querySelector('[data-viewer-text]')
  if (text) request('files/'+file.id+'/text').then(result=>{text.textContent=result.text}).catch(()=>showPreviewError())
}

function addPoint(event,canvas) {
  const box=canvas.getBoundingClientRect()
  return [Math.max(0,Math.min(1,(event.clientX-box.left)/box.width)),
    Math.max(0,Math.min(1,(event.clientY-box.top)/box.height))]
}

dialog.addEventListener('pointerdown',event=>{
  if (busy || !viewer?.editing || !event.target.matches('.marking canvas') ||
      !dialog.querySelector('.viewer-media img')?.naturalWidth || event.button!==0) return
  if (stroke || viewer.strokes.length>=70) return
  const canvas=event.target
  event.preventDefault()
  canvas.setPointerCapture(event.pointerId)
  const points=[addPoint(event,canvas)]
  stroke={pointer:event.pointerId,points}
  viewer.strokes.push({color:marksColor,width:marksWidth,points})
  viewer.dirty=true
  paintViewer()
})

dialog.addEventListener('pointermove',event=>{
  if (!stroke || stroke.pointer!==event.pointerId || stroke.points.length>=1000) return
  const point=addPoint(event,event.target)
  const previous=stroke.points.at(-1)
  if (Math.hypot(point[0]-previous[0],point[1]-previous[1])<.002) return
  stroke.points.push(point)
  paintViewer()
})
for (const name of ['pointerup','pointercancel','lostpointercapture']) {
  dialog.addEventListener(name,event=>{if (stroke?.pointer===event.pointerId) stroke=undefined})
}

function exportImage(file,page) {
  const img=dialog.querySelector('.viewer-media img')
  if (!img?.naturalWidth) {showPreviewError();return}
  const output=document.createElement('canvas')
  const scale=Math.min(1,2400/Math.max(img.naturalHeight,img.naturalWidth))
  output.width=Math.max(1,Math.round(img.naturalWidth*scale))
  output.height=Math.max(1,Math.round(img.naturalHeight*scale))
  const marks=document.createElement('canvas')
  marks.width=output.width
  marks.height=output.height
  drawMarks(marks,viewer.strokes)
  const ctx=output.getContext('2d')
  ctx.drawImage(img,0,0,output.width,output.height)
  ctx.drawImage(marks,0,0)
  output.toBlob(blob=>{
    if (!blob) return
    const link=document.createElement('a')
    link.href=URL.createObjectURL(blob)
    link.download=file.name.replace(/\.[^.]+$/,'')+(file.pages?'-'+page:'')+'-marked.png'
    link.click()
    setTimeout(()=>URL.revokeObjectURL(link.href),1000)
  })
}

let swipe, suppressTapUntil=0
document.addEventListener('pointerdown',event=>{
  if (event.pointerType!=='touch' || !event.isPrimary || busy || event.target.closest('[data-curtain-handle]')) return
  const surface=event.target.closest('[data-swipe-pdf]')
  if (surface) swipe={id:event.pointerId,x:event.clientX,y:event.clientY,surface}
})
document.addEventListener('pointercancel',event=>{
  if (swipe?.id===event.pointerId) swipe=undefined
})
document.addEventListener('pointerup',event=>{
  if (swipe?.id!==event.pointerId) return
  const {x,y,surface}=swipe
  swipe=undefined
  const horizontal=event.clientX-x
  if (Math.abs(horizontal)<40 || Math.abs(horizontal)<Math.abs(event.clientY-y)*1.5 || !surface.isConnected) return
  suppressTapUntil=Date.now()+350
  const direction=horizontal<0 ? 1 : -1
  if (surface.dataset.id) {
    const slot=slotBy(surface.dataset.id)
    if (slot) swipePreview(slot,direction)
  } else {
    dialog.querySelector(`[data-action="${direction<0?'previous':'next'}"]:not(:disabled)`)?.click()
  }
})
document.addEventListener('click',event=>{
  if (event.detail>0 && Date.now()<suppressTapUntil && event.target.closest('[data-swipe-pdf]')) {
    event.stopPropagation()
    event.preventDefault()
  }
},true)

document.addEventListener('click',async event=>{
  const tab=event.target.closest('[data-tab]')?.dataset.tab
  if (tab) {changeTab(tab);return}
  const control=event.target.closest('[data-action]')
  if (!control || busy || curtainDrag) return
  const {action,id,occurrence}=control.dataset
  const slot=slotBy(id)
  const task=taskBy(id)
  if (action==='showTasks') changeTab('tasks')
  else if (action==='addSlot'||action==='editSlot') slotForm(slot)
  else if (action==='addTask'||action==='editTask') taskForm(task)
  else if (action==='editNote'&&slot) noteForm(slot)
  else if (action==='previewNote'&&slot) previewNote(slot)
  else if (action==='closeDialog') closeDialog()
  else if ((action==='upload'||action==='camera')&&slot) {
    control.closest('details').open=false
    uploadSlot=slot.id
    const input=action==='upload'?picker:camera
    input.value=''
    input.click()
  } else if (action==='savePreviewPage'&&slot) {
    const {file,page,temporary}=previewPage(slot)
    if (temporary) await run(()=>patchSlot(slot,file.id===slot.currentFile?'currentPage':'currentFile',{file:file.id,page}))
  } else if (action==='previewToday'&&slot) openTodayPreview(slot)
  else if (action==='previewFullscreen'&&slot) {
    const {file,page}=previewPage(slot)
    openViewer(slot,file,page,null,undefined,true)
  }
  else if (action==='preview'&&slot) openDocument(slot)
  else if (action==='saveScroll'&&viewer?.mode==='scroll') {
    const anchor=scrollAnchor()
    const current=slotBy(viewer.id)
    if (anchor && await run(()=>patchSlot({...current,revision:viewer.revision},'scroll',anchor))) {
      viewer.revision=slotBy(current.id).revision
      const feedback=dialog.querySelector('[data-dialog-error]')
      feedback.classList.remove('error')
      feedback.textContent=t('scrollSaved')
      feedback.hidden=false
    }
  } else if ((action==='moveFileEarlier'||action==='moveFileLater')&&viewer) {
    const current=slotBy(viewer.id)
    const files=current.files.map(file=>file.id)
    const index=files.indexOf(id)
    const target=index+(action==='moveFileEarlier'?-1:1)
    if (index<0 || target<0 || target>=files.length) return
    const anchor=scrollAnchor()
    files.splice(index,1)
    files.splice(target,0,id)
    if (await run(()=>patchSlot({...current,revision:viewer.revision},'reorderFiles',{files}))) {
      const updated=slotBy(current.id)
      if (viewer.mode==='scroll') openScroll(updated,anchor)
      else openViewer(updated,updated.files.find(file=>file.id===viewer.fileId),viewer.page)
      dialog.querySelector('.document-edit').open=true
      dialog.querySelector('.file-order').open=true
      const moved=dialog.querySelector(`[data-action="${action}"][data-id="${id}"]`)
      if (moved?.disabled) moved.closest('li').querySelector('button:not(:disabled)')?.focus()
      else moved?.focus()
    }
  } else if ((action==='previous'||action==='next')&&viewer?.mode==='scroll') {
    const anchor=scrollAnchor()
    const files=slotBy(viewer.id).files.filter(isRaster)
    const target=anchor && adjacentPage(files,anchor.file,anchor.page,action==='next'?1:-1)
    if (target) {
      const scroller=dialog.querySelector('.scroll-doc')
      const page=[...scroller.children].find(page=>page.dataset.file===target.file.id && Number(page.dataset.page)===target.page)
      if (page) scroller.scrollTop=page.offsetTop
    }
  } else if (action==='scrollPage'&&viewer?.mode==='scroll') {
    const current=slotBy(viewer.id)
    const file=current.files.find(file=>file.id===id)
    if (file) openViewer(current,file,Number(control.dataset.page),scrollAnchor())
  } else if ((action==='expandPreview'||action==='exitPreview')&&viewer) {
    const full=action==='expandPreview'
    if (viewer.mode==='scroll') {
      const anchor=scrollAnchor()
      viewer.full=full
      openScroll(slotBy(viewer.id),anchor)
    } else {
      Object.assign(viewer,{full,zoom:1,markIndex:undefined})
      renderViewer()
    }
    dialog.querySelector(`[data-action="${full?'exitPreview':'expandPreview'}"]`)?.focus()
  } else if (action==='backToScroll'&&viewer?.scrollBack) {
    if (!viewer.dirty||confirm(t('unsavedMarks'))) openScroll(slotBy(viewer.id),viewer.scrollBack)
  }
  else if (action==='outdated'&&slot) void run(()=>patchSlot(slot,'outdated',{value:!slot.outdated}))
  else if (action==='clear'&&slot&&confirm(t('confirmClear'))) void run(()=>patchSlot(slot,'clear'))
  else if (action==='deleteSlot'&&slot&&confirm(t('confirmDelete'))) void run(()=>patchSlot(slot,'delete'))
  else if (action==='complete'&&task) void run(()=>patchTask(task,'complete',{occurrence,today:currentDay}))
  else if (action==='deleteTask'&&task&&confirm(t('deleteTaskPrompt'))) {
    if (await run(()=>patchTask(task,'delete'))) closeDialog()
  } else if (viewer) {
    const {slot:current,file}=viewerFile()
    if (!file) return
    const {page}=viewer
    if (action==='zoomIn') zoomViewer(viewer.zoom+.5)
    if (action==='zoomOut') zoomViewer(viewer.zoom-.5)
    if (action==='zoomReset') zoomViewer(1,[.5,0])
    if (action==='previousMark') jumpMark(-1)
    if (action==='nextMark') jumpMark(1)
    if (action==='previous'||action==='next') {
      const target=adjacentPage(current.files,file.id,page,action==='next'?1:-1)
      if (target) {
        openViewer(current,target.file,target.page)
        const step=dialog.querySelector(`[data-action="${action}"]:not(:disabled)`)
        const focus=step ?? dialog.querySelector('.page-step:not(:disabled)')
        focus?.focus()
      }
    }
    if (action==='startMarks') {viewer.editingCurtains=false;viewer.editing=true;renderViewer()}
    if (action==='undoMark') {if (viewer.strokes.pop()) viewer.dirty=true;paintViewer()}
    if (action==='eraseMarks') {if (viewer.strokes.length) viewer.dirty=true;viewer.strokes=[];paintViewer()}
    if (action==='exportImage') exportImage(file,page)
    if (action==='saveMarks') {
      const updated=await run(()=>patchSlot({...current,revision:viewer.revision},'marks',{file:file.id,page,strokes:viewer.strokes}))
      if (updated) openViewer(slotBy(current.id),file,page)
    }
    if (action==='editCurtains') {
      viewer.editingCurtains=!viewer.editingCurtains
      control.setAttribute('aria-expanded',String(viewer.editingCurtains))
      dialog.querySelector('#curtain-tools').hidden=!viewer.editingCurtains
      dialog.querySelector('.viewer-media').classList.toggle('editing-curtains',viewer.editingCurtains)
    }
    if ((action==='toggleTopCurtain'||action==='toggleBottomCurtain') && viewer.editingCurtains && !viewer.editing) {
      const edge=action==='toggleTopCurtain'?'top':'bottom'
      const curtains=pageCurtains(file.pageCutoffs?.[page])
      const initial=edge==='top' ? Math.min(25,(curtains.bottom ?? 99)-curtainGap) :
        Math.max(75,(curtains.top ?? 1)+curtainGap)
      const next=curtains[edge]===null ? moveCurtain(curtains,edge,initial) : {...curtains,[edge]:null}
      await saveCurtains(next)
    }
    if (action==='currentFile'||action==='currentPage') {
      if (await run(()=>patchSlot(current,action,{file:file.id,page}))) openViewer(slotBy(current.id),file,page)
    }
    if (action==='removeFile'&&confirm(t('confirmRemove'))) {
      if (await run(()=>patchSlot(current,'removeFile',{file:file.id}))) {
        const updated=slotBy(current.id)
        if (updated.files.length) openViewer(updated)
        else closeDialog()
      }
    }
  }
})

function paintCurtains(curtains) {
  for (const edge of ['top','bottom']) {
    const position=curtains[edge]
    const mask=dialog.querySelector(`[data-curtain="${edge}"]`)
    const handle=dialog.querySelector(`[data-curtain-handle="${edge}"]`)
    if (!mask || !handle) continue
    for (const element of [mask,handle]) {
      element.hidden=position===null
      element.style.setProperty('--curtain-position',(position ?? 0)+'%')
    }
    const paired=curtains[edge==='top'?'bottom':'top']!==null
    handle.setAttribute('aria-valuemin',edge==='bottom'&&paired?1+curtainGap:1)
    handle.setAttribute('aria-valuemax',edge==='top'&&paired?99-curtainGap:99)
    handle.setAttribute('aria-valuenow',position ?? 0)
    const control=dialog.querySelector(`[data-action="toggle${edge==='top'?'Top':'Bottom'}Curtain"]`)
    const label=edge==='top'?(position===null?'addTopCurtain':'removeTopCurtain'):
      (position===null?'addBottomCurtain':'removeBottomCurtain')
    if (control) control.textContent=t(label)
  }
}

async function saveCurtains(curtains) {
  const requested=viewer
  const {slot,file}=viewerFile()
  const {page,revision}=requested
  paintCurtains(curtains)
  const updated=await run(()=>patchSlot({...slot,revision},'pageCurtains',{file:file.id,page,...curtains}),{silent:true})
  if (viewer!==requested) return
  const latest=viewerFile()
  if (latest.slot) viewer.revision=latest.slot.revision
  if (!updated) paintCurtains(pageCurtains(latest.file?.pageCutoffs?.[page]))
}

dialog.addEventListener('pointerdown',event=>{
  const handle=event.target.closest('[data-curtain-handle]')
  if (!handle || !viewer?.editingCurtains || busy || curtainDrag || event.button!==0) return
  const {file}=viewerFile()
  const edge=handle.dataset.curtainHandle
  const original=pageCurtains(file.pageCutoffs?.[viewer.page])
  const media=handle.closest('.media')
  const box=media.getBoundingClientRect()
  if (!box.height) return
  curtainDrag={id:event.pointerId,edge,original,next:original,media,
    offset:event.clientY-box.top-box.height*original[edge]/100}
  handle.setPointerCapture(event.pointerId)
})
dialog.addEventListener('pointermove',event=>{
  const drag=curtainDrag
  if (drag?.id!==event.pointerId) return
  const box=drag.media.getBoundingClientRect()
  if (!box.height) return
  drag.next=moveCurtain(drag.next,drag.edge,(event.clientY-box.top-drag.offset)/box.height*100)
  paintCurtains(drag.next)
})
for (const type of ['pointerup','pointercancel','lostpointercapture']) {
  dialog.addEventListener(type,event=>{
    const drag=curtainDrag
    if (drag?.id!==event.pointerId) return
    curtainDrag=undefined
    if (type!=='pointerup' || busy) paintCurtains(drag.original)
    else if (drag.next.top!==drag.original.top || drag.next.bottom!==drag.original.bottom) void saveCurtains(drag.next)
  })
}
dialog.addEventListener('keydown',event=>{
  const handle=event.target.closest('[data-curtain-handle]')
  if (!handle || !viewer?.editingCurtains || !['ArrowUp','ArrowDown','Home','End'].includes(event.key)) return
  event.preventDefault()
  if (busy || curtainDrag) return
  const {file}=viewerFile()
  const edge=handle.dataset.curtainHandle
  const curtains=pageCurtains(file.pageCutoffs?.[viewer.page])
  const delta=(event.key==='ArrowDown'?1:-1)*(event.shiftKey?5:1)
  const position=event.key==='Home'?1:event.key==='End'?99:curtains[edge]+delta
  const next=moveCurtain(curtains,edge,position)
  if (next.top!==curtains.top || next.bottom!==curtains.bottom) void saveCurtains(next)
})

dialog.addEventListener('toggle',event=>{
  if (!event.target.matches?.('.document-edit') || !event.target.isConnected || event.target.open || !viewer?.editingCurtains) return
  viewer.editingCurtains=false
  dialog.querySelector('[data-action="editCurtains"]')?.setAttribute('aria-expanded','false')
  const tools=dialog.querySelector('#curtain-tools')
  if (tools) tools.hidden=true
  dialog.querySelector('.viewer-media')?.classList.remove('editing-curtains')
},true)

dialog.addEventListener('cancel',event=>{event.preventDefault();closeDialog()})
for (const input of [picker,camera]) {
  input.addEventListener('change',()=>void addFiles(slotBy(uploadSlot),[...input.files]))
}

document.addEventListener('change',event=>{
  const {id,value,name}=event.target
  if (id==='language'&&(value==='auto'||Object.hasOwn(languages,value))) {
    preference=value
    try {
      if (value==='auto') localStorage.removeItem(languageKey)
      else localStorage.setItem(languageKey,value)
    } catch {}
    syncLanguage()
    render()
    document.querySelector('#language')?.focus()
  }
  if (id==='show-clock') {
    showClock=event.target.checked
    try {localStorage.setItem(clockKey,showClock?'on':'off')} catch {}
  }
  if (name==='frequency') {
    for (const part of dialog.querySelectorAll('[data-schedule-part]')) part.disabled=part.hidden=part.dataset.schedulePart!==value
    const time=dialog.querySelector('[data-schedule-time]')
    time.disabled=time.hidden=value==='off'
  }
  if (name==='kind'&&event.target.closest('[data-form="slot"]')) {
    const notes=dialog.querySelector('[name="note"]').closest('label')
    notes.hidden=value!=='note'
  }
  if (name==='kind'&&event.target.closest('[data-form="task"]')) {
    for (const kind of ['once','monthly']) {
      const fields=dialog.querySelector('[data-'+kind+']')
      fields.disabled=fields.hidden=value!==kind
    }
  }
  if (id==='preview-file'&&viewer) {
    const slot=slotBy(viewer.id)
    const file=slot.files.find(file=>file.id===value)
    if (file) openViewer(slot,file,file.id===slot.currentFile?slot.currentPage:1)
  }
  if (name==='marks-color'&&Object.hasOwn(tones,value)) marksColor=value
  if (name==='marks-width'&&markWeights.includes(Number(value))) marksWidth=Number(value)
})

dialog.addEventListener('submit',async event=>{
  event.preventDefault()
  const form=event.target
  const values=new FormData(form)
  const data=Object.fromEntries(values)
  const id=form.dataset.id
  let work
  if (form.dataset.form==='slot') {
    data.schedule=scheduleFrom(values)
    data.highlightTerms=readHighlightTerms(data.highlightTerms)
    data.weeklyAdvance=values.has('weeklyAdvance')
    data.column=Number(data.column)
    data.row=Number(data.row)
    work=id?()=>patchSlot(slotBy(id),'edit',data):()=>change('slots','POST',data)
  } else if (form.dataset.form==='note') {
    const slot=slotBy(id)
    if (slot.files.length&&!confirm(t('confirmReplace'))) return
    work=()=>patchSlot(slot,'note',{note:data.note,replace:true})
  } else if (form.dataset.form==='task') {
    data.today=currentDay
    data.durationMinutes=Number(data.durationMinutes)
    if (data.kind==='monthly') {
      data.startDay=Number(data.startDay)
      data.dueDay=Number(data.dueDay)
    }
    work=id?()=>patchTask(taskBy(id),'edit',data):()=>change('tasks','POST',data)
  }
  if (work&&await run(work)) closeDialog(true)
})

view.addEventListener('submit',async event=>{
  if (!event.target.matches('[data-global-highlights]')) return
  event.preventDefault()
  const form=event.target
  const highlightTerms=readHighlightTerms(new FormData(form).get('highlightTerms'))
  const submit=form.querySelector('button[type="submit"]')
  submit.disabled=true
  try {
    await run(()=>change('settings/highlights','PATCH',{highlightTerms}))
  } finally {
    submit.disabled=false
  }
})

view.addEventListener('dragover',event=>{
  const card=event.target.closest('[data-slot]')
  if (card&&event.dataTransfer.types.includes('Files')) {
    event.preventDefault()
    event.dataTransfer.dropEffect='copy'
    card.classList.add('receiving')
  }
})
view.addEventListener('dragleave',event=>{
  const card=event.target.closest('[data-slot]')
  if (card&&!card.contains(event.relatedTarget)) card.classList.remove('receiving')
})
window.addEventListener('drop',event=>{
  if (!event.dataTransfer.types.includes('Files')) return
  event.preventDefault()
  const card=event.target.closest('[data-slot]')
  if (card) {
    card.classList.remove('receiving')
    void addFiles(slotBy(card.dataset.slot),[...event.dataTransfer.files])
  }
})
window.addEventListener('dragover',event=>{
  if (event.dataTransfer.types.includes('Files')) event.preventDefault()
})

render()
void refresh().catch(()=>report('requestFailed',true))
setInterval(()=>{updateClock();updateTaskClocks()},1000)
document.addEventListener('visibilitychange',updateClock)
setInterval(()=>{
  const day=todayISO()
  const minute=Math.floor(Date.now()/60000)
  const dayChanged=day!==currentDay
  const languageChanged=!busy&&!dialog.open&&syncLanguage()
  if (dayChanged || languageChanged || (activeTab==='now' && minute!==nowMinute)) {currentDay=day;render()}
  nowMinute=minute
  if (!document.hidden&&!busy&&!dialog.open) void refresh().catch(()=>report('requestFailed',true))
},15000)
