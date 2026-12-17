import { SXH3 } from './rules.js'
import { createMerch } from './merch.js'

(() => {
  const main = document.querySelector('main')
  const settings = document.documentElement.dataset
  const isForm = settings.mode === 'form'
  function deployedEndpoint(value) {
    const url = String(value ?? '').trim()
    return /^https:\/\/script\.google\.com\/(?:macros\/s|a\/macros\/[A-Za-z0-9.-]+\/s)\/[A-Za-z0-9_-]+\/exec$/.test(url) ? url : ''
  }
  const endpoint = deployedEndpoint(globalThis.SXH3_CONFIG?.appsScriptUrl)
  const shareEndpoint = isForm ? deployedEndpoint(settings.formUrl) : endpoint
  const isPages = settings.mode === 'pages' && !!endpoint
  const isDemo = !isForm && !isPages
  const bridge = globalThis.google?.script
  const pagesUrl = settings.pagesUrl || ''
  const demoCheckIns = new Set()
  const qrButton = document.querySelector('#show-check-in-qr')
  const qrDialog = document.querySelector('#check-in-qr')
  let qrRun
  const weekday = new Intl.DateTimeFormat('zh-TW', { weekday: 'short', timeZone: 'UTC' })
  const formatter = new Intl.DateTimeFormat('zh-TW', { month: 'long', day: 'numeric', weekday: 'short', timeZone: 'UTC' })
  const escape = (value) => String(value ?? '').replace(/[&<>"']/g, (symbol) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[symbol])
  const demoBadge = isDemo ? '<p class="demo-note">預覽模式・範例跑次，報到資料不會儲存。</p>' : ''
  const runSuffix = settings.run ? '/' + encodeURIComponent(settings.run) : ''
  const initialRoute = isForm && settings.view === 'merch' ? 'merch' :
    isForm && (settings.view === 'check-in' || runSuffix) ? 'check-in' + runSuffix : ''
  let route = readHash()
  const merch = createMerch({ isDemo, request, escape, drawQr, update: () => { if (route === 'merch') render() } })
  let runs = []
  let bashWishEnabled = isDemo
  let loading = true
  let listError = ''
  let renderVersion = 0

  function readHash() {
    const hash = window.location.hash.slice(1).replace(/^\//, '')
    return hash === 'home' ? '' : hash || initialRoute
  }

  function demoRuns() {
    const day = SXH3.today()
    return [
      { id: '128', date: SXH3.addDays(day, 4), time: '14:30', hare: '山羌', cohare: '野兔', place: '碧潭吊橋東岸', distance: '8.5', elevation: '260', story: '從河畔出發，穿過巷弄再鑽進山林。跟著兔子留下的記號走，回到終點一起喊 On On！' },
      { id: '129', date: SXH3.addDays(day, 18), time: '14:00', hare: '阿豹', cohare: '路人甲', place: '大湖公園捷運站', distance: '10', elevation: '340', story: '湖邊集合。路線有階梯和林間小徑，請自備飲水。' },
      { id: '127', date: SXH3.addDays(day, -10), time: '14:30', hare: '野兔', cohare: '山羌', place: '劍潭捷運站', distance: '7.2', elevation: '310', story: '沿著山徑看台北，最後回到士林集合。' },
      { id: '126', date: SXH3.addDays(day, -24), time: '15:00', hare: '路人甲', cohare: '阿豹', place: '新店溪河畔', distance: '9', elevation: '55', story: '跑過河堤和橋下小路，找找兔子留下的記號。' },
    ]
  }

  function request(method, data) {
    if (isDemo) {
      if (method === 'listRuns') return Promise.resolve({ ok: true, runs: demoRuns() })
      const { errors, value } = SXH3.validateCheckIn(data)
      if (Object.keys(errors).length) return Promise.resolve({ ok: false, errors })
      const run = demoRuns().find((item) => item.id === value.runId)
      if (!run || !isOpen(run)) return Promise.resolve({ ok: false, message: '這個跑次無法報到。' })
      const key = value.runId + ':' + value.phone
      if (demoCheckIns.has(key)) return Promise.resolve({ ok: false, message: '此電話已在這次預覽完成報到。' })
      demoCheckIns.add(key)
      return Promise.resolve({ ok: true })
    }
    if (isPages) {
      if (method === 'listRuns') return getPublicSchedule()
      return requestPublicForm(method, data)
    }
    return new Promise((resolve, reject) => {
      if (!bridge?.run) return reject(new Error('報到服務尚未連線。'))
      const runner = bridge.run.withSuccessHandler(resolve).withFailureHandler(() => reject(new Error('服務暫時無法連線。')))
      if (method === 'listRuns') runner.listRuns()
      else if (method === 'listMerch') runner.listMerch()
      else if (method === 'submitPreorder') runner.submitPreorder(data)
      else runner.submitCheckIn(data)
    })
  }

  async function requestPublicForm(method, data) {
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 20000)
    try {
      const catalog = method === 'listMerch'
      // Cross-origin form submissions use a simple POST and read the JSON result after Google's redirect.
      const response = await fetch(catalog ? endpoint + '?view=merch-catalog' : endpoint, {
        credentials: 'omit',
        signal: controller.signal,
        ...(catalog ? {} : { method: 'POST', body: JSON.stringify({ action: method, payload: data }) }),
      })
      if (!response.ok) throw new Error('Invalid response')
      const result = await response.json()
      if (typeof result?.ok !== 'boolean') throw new Error('Invalid response')
      return result
    } catch {
      throw new Error('服務暫時無法連線，請稍後重試。')
    } finally {
      clearTimeout(timer)
    }
  }

  function getPublicSchedule() {
    return new Promise((resolve, reject) => {
      const script = document.createElement('script')
      let timer
      const cleanup = () => {
        clearTimeout(timer)
        script.remove()
        delete globalThis.sxh3Schedule
      }
      const fail = () => {
        cleanup()
        reject(new Error('目前無法讀取跑次，請稍後重試。'))
      }
      globalThis.sxh3Schedule = (data) => { cleanup(); resolve(data) }
      script.src = endpoint + '?view=schedule'
      script.onerror = fail
      timer = setTimeout(fail, 10000)
      document.head.append(script)
    })
  }

  async function loadRuns() {
    loading = true
    listError = ''
    if (route !== 'merch') render()
    try {
      const result = await request('listRuns')
      if (!result?.ok || !Array.isArray(result.runs)) throw new Error(result?.message || '目前無法讀取跑次。')
      runs = result.runs
      bashWishEnabled = isDemo || result.acceptsBashWish === true
    } catch (error) {
      listError = error.message
    } finally {
      loading = false
      if (route !== 'merch') render()
    }
  }

  function navigate(destination, moveFocus = true) {
    if (destination === route) return
    if (route === 'merch') merch.leave()
    route = destination
    window.location.hash = destination || 'home'
    render(moveFocus)
  }

  const checkInRoute = (id) => 'check-in/' + encodeURIComponent(id)
  const runRoute = (id) => 'run/' + encodeURIComponent(id)
  const publicCheckInUrl = (baseUrl, runId) => baseUrl + '?run=' + encodeURIComponent(runId)

  function externalRoute(destination) {
    if (isForm && pagesUrl && (destination === '' || destination === 'runs' || destination === 'runs/past')) return pagesUrl + (destination ? '#' + destination : '')
    return ''
  }

  function routeLink(destination, label, className = 'button secondary') {
    const external = externalRoute(destination)
    const attributes = external ? 'href="' + escape(external) + '" target="_top"' :
      'href="#' + escape(destination || 'home') + '" data-route="' + escape(destination) + '"'
    return '<a ' + attributes + ' class="' + className + '">' + label + '</a>'
  }
  const isOpen = (run) => run.date >= SXH3.today()
  const dateLabel = (run) => escape(run.date.slice(0, 4) + ' 年 ' + formatter.format(new Date(run.date + 'T00:00:00Z')) + (run.time ? ' · ' + run.time : ''))
  const runLabel = (run) => '第 ' + escape(run.id) + ' 跑'
  const units = (value, unit) => value === '' || value == null ? '未公布' : escape(value) + (/^\d+(\.\d+)?$/.test(value) ? ' ' + unit : '')
  const value = (text) => text ? escape(text) : '未公布'

  function field(label, english, content) {
    return '<div><dt>' + label + ' <span>' + english + '</span></dt><dd>' + content + '</dd></div>'
  }

  function meeting(place) {
    const raw = String(place || '').trim()
    const url = raw.match(/https:\/\/[^\s<>"']+/i)?.[0] || ''
    const text = raw.replace(url, '').trim()
    const [first, ...rest] = text.split(/\r?\n/)
    const split = first.match(/^(.+?)[（(](.+)$/)
    const name = (split ? split[1].trim() : first) || (url ? '集合地點' : '地點待公布')
    if (split) rest.unshift(split[2].replace(/[）)]$/, ''))
    const directions = rest.join('\n').trim()
    const map = url ? '<a class="map-link" href="' + escape(url) +
      '" target="_blank" rel="noopener noreferrer">開啟地圖 ↗</a>' : ''
    return { name: escape(name), directions: escape(directions), map }
  }

  function placeLabel(place) {
    const { name, directions, map } = meeting(place)
    return name + (directions ? '<span class="trail-note">' + directions + '</span>' : '') + (map ? '<br>' + map : '')
  }

  function runImage(run) {
    if (!run.imageUrl) return ''
    let url
    try { url = new URL(run.imageUrl) } catch { return '' }
    if (url.protocol !== 'https:' || url.username || url.password) return ''
    if (url.hostname !== 'drive.google.com') return url.href
    const id = url.pathname.match(/^\/file\/d\/([\w-]+)/)?.[1] || url.searchParams.get('id')
    if (!id || !/^[\w-]+$/.test(id)) return ''
    const preview = new URL('https://drive.google.com/thumbnail')
    preview.searchParams.set('id', id)
    preview.searchParams.set('sz', 'w1800')
    if (url.searchParams.has('resourcekey')) preview.searchParams.set('resourcekey', url.searchParams.get('resourcekey'))
    return preview.href
  }

  function runPhoto(run) {
    const source = runImage(run)
    if (!source) return ''
    return '<a class="run-photo" href="' + escape(run.imageUrl) + '" target="_blank" rel="noopener noreferrer">' +
      '<img src="' + escape(source) + '" referrerpolicy="no-referrer" decoding="async" alt="' + runLabel(run) + '活動圖片">' +
      '<span>開啟原圖 ↗</span></a>'
  }

  main.addEventListener('error', event => {
    if (event.target.matches?.('.trail-thumb img')) {
      event.target.parentElement.remove()
      return
    }
    if (!event.target.matches?.('.run-photo img')) return
    const link = event.target.parentElement
    event.target.remove()
    link.querySelector('span').textContent = '無法顯示預覽，開啟原圖 ↗'
  }, true)

  const joinButton = run => isOpen(run) ? routeLink(checkInRoute(run.id), '我要參加', 'button primary') : ''
  const runDay = run => escape(weekday.format(new Date(run.date + 'T00:00:00Z')))
  const shortDate = run => escape(run.date.slice(5).replace('-', '.'))
  const timeText = run => run.time ? escape(run.time) : '時間待公布'
  const sessionDate = run => dateLabel(run) + (run.time ? '' : ' · 時間待公布')

  function runDetails(run) {
    return '<article class="run-card"><div class="run-title"><h1>' + runLabel(run) + '</h1>' +
      '<span class="run-status' + (isOpen(run) ? '' : ' past') + '">' + (isOpen(run) ? '開放參加' : '已結束') + '</span></div>' +
      '<dl class="details">' + field('日期', 'DATE', sessionDate(run)) + field('地點', 'PLACE', placeLabel(run.place)) +
      field('兔子', 'HARE', value(run.hare)) + field('副兔', 'COHARE', value(run.cohare)) +
      field('距離', 'DISTANCE', units(run.distance, 'km')) + field('爬升', 'ELEVATION', units(run.elevation, 'm')) + '</dl>' +
      (isOpen(run) ? '<div class="run-actions">' + joinButton(run) + '</div>' : '') + runPhoto(run) +
      '<div class="run-story"><p class="story-title">跑次介紹</p><p>' + value(run.story) + '</p></div></article>'
  }



  function statePanel(empty) {
    if (loading) return '<div class="notice" role="status">正在讀取跑次…</div>'
    if (listError) return '<div class="notice" role="alert"><p>' + escape(listError) + '</p><button class="button secondary" type="button" data-retry>重新讀取</button></div>'
    return '<div class="notice">' + empty + '</div>'
  }

  function nextRun(run) {
    const { name, directions, map } = meeting(run.place)
    const contours = Array.from({length:18}, (_,i) => '<path transform="translate(' + i*15 +
      ' 0)" d="M40 345C-10 160 268 266 140 120S270 60 224 -42"/>').join('')
    const artwork = '<svg class="trail-art" aria-hidden="true" viewBox="0 0 440 300" preserveAspectRatio="xMaxYMid slice">' +
      '<g fill="none" stroke="#93bb91" opacity=".45">' + contours + '</g>' +
      '<path d="M100 325 Q325 240 230 172T330 82" fill="none" stroke="#e2f773" stroke-width="3" stroke-dasharray="6 6"/>' +
      '<circle cx="330" cy="82" r="9" fill="#e2f773"/><circle cx="330" cy="82" r="18" fill="none" stroke="#e2f773"/></svg>'
    return '<article class="trail-home"><div class="trail-hero">' + artwork +
      '<p>下一跑　/　RUN #' + escape(run.id) + '　·　' + escape(run.date.slice(0,4)) + '</p>' +
      '<h1><time datetime="' + escape(run.date) + '">' + shortDate(run) + '</time> <small>' + runDay(run) + '</small></h1>' +
      '<div class="trail-lead">' + name + ' · ' + timeText(run) + '</div><div class="run-actions">' +
      joinButton(run) + routeLink('runs', '所有跑次', 'button trail-ghost') + '</div></div>' +
      '<div class="trail-pair"><section class="run-card"><p class="trail-kicker">集合地點　/　MEET UP</p>' +
      '<h2>' + name + '</h2>' + (directions ? '<p class="trail-note">' + directions + '</p>' : '') + map + '</section>' +
      '<section class="run-card"><p class="trail-kicker">跑次資訊　/　RUN INFO</p><dl class="trail-stats">' +
      field('兔子', 'HARE', value(run.hare)) + (run.cohare ? field('副兔','COHARE',value(run.cohare)) : '') +
      field('距離','KM',units(run.distance,'km')) + field('爬升','M',units(run.elevation,'m')) + '</dl></section></div>' +
      (run.story ? '<details class="run-card trail-story"><summary>' + runLabel(run) +
        '的故事</summary><p>' + escape(run.story) + '</p></details>' : '') +
      routeLink(runRoute(run.id), runImage(run) ? '查看跑次詳情與圖片 →' : '查看跑次詳情 →', 'text-link trail-more') + '</article>'
  }

  function home(next) {
    const content = next && !loading && !listError ? nextRun(next) :
      '<h1 class="home-heading">下一次跑次</h1>' + statePanel('目前還沒有公布新的跑次。')
    return '<section class="shell home-next">' + content + demoBadge +
      '<nav class="home-links" aria-label="網站功能">' +
      routeLink('runs', '跑次總覽', 'home-link') + routeLink('check-in', '參加跑步', 'home-link') +
      routeLink('merch', '小物預購', 'home-link') + '</nav></section>'
  }

  const filters = { upcoming: { query:'', month:'' }, past: { query:'', month:'' } }
  const currentTab = () => route === 'runs/past' ? 'past' : 'upcoming'

  function runRow(run) {
    const photo = runImage(run)
    const thumb = photo ? routeLink(runRoute(run.id), '<img loading="lazy" referrerpolicy="no-referrer" src="' +
      escape(photo) + '" alt="' + runLabel(run) + '活動圖片">', 'trail-thumb') : ''
    const meta = [timeText(run), escape(run.hare), run.distance ? units(run.distance,'km') : ''].filter(Boolean).join(' · ')
    return '<article class="run-card trail-row"><div class="trail-date">' + escape(run.date.slice(0,4)) +
      '<strong>' + shortDate(run) + '</strong>' + runDay(run) + '</div><div class="trail-summary">' +
      '<p class="trail-kicker">' + runLabel(run) + (isOpen(run) ? '' : ' · 已結束') + '</p>' +
      '<h2>' + meeting(run.place).name + '</h2><p>' + meta + '</p></div>' + thumb +
      '<div class="run-actions">' + routeLink(runRoute(run.id), '查看詳情') + joinButton(run) + '</div></article>'
  }

  function filteredRows(list, filter) {
    const term = filter.query.trim().toLowerCase()
    const matches = list.filter(run => run.date.startsWith(filter.month) &&
      [run.id, '#' + run.id, '第' + run.id + '跑', run.place, run.hare, run.cohare]
        .some(item => String(item || '').toLowerCase().includes(term)))
    return '<p class="trail-result" role="status">共 ' + matches.length + ' 跑</p>' +
      (matches.length ? matches.map(runRow).join('') :
        '<div class="notice">沒有符合的跑次。<button class="button secondary" data-clear-filter type="button">清除篩選</button></div>')
  }

  function schedule(grouped) {
    const key = currentTab()
    const upcoming = key === 'upcoming'
    const list = grouped[key]
    const filter = filters[key]
    const months = [...new Set(list.map(run => run.date.slice(0,7)))]
    if (!months.includes(filter.month)) filter.month = ''
    const fields = '<div class="trail-filters"><input type="search" data-run-search aria-label="搜尋跑次、地點或兔子" ' +
      'placeholder="搜尋跑次、地點或兔子" value="' + escape(filter.query) + '">' +
      '<select data-run-month aria-label="篩選月份"><option value="">所有月份</option>' +
      months.map(m => '<option' + (filter.month === m ? ' selected' : '') + ' value="' + escape(m) + '">' +
        escape(m.replace('-', '/')) + '</option>').join('') + '</select></div>'
    return '<section class="shell section page trail-page"><div class="page-heading"><h1>跑次總覽</h1></div>' +
      demoBadge + '<div class="segmented" aria-label="跑次篩選">' +
      '<button type="button" data-tab="upcoming" aria-pressed="' + upcoming + '">即將舉行<span>' + grouped.upcoming.length + '</span></button>' +
      '<button type="button" data-tab="past" aria-pressed="' + !upcoming + '">以往跑次<span>' + grouped.past.length + '</span></button></div>' +
      (loading || listError || !list.length ? statePanel(upcoming ? '目前還沒有公布新的跑次。' : '目前沒有以往跑次。') :
        fields + '<div class="run-list">' + filteredRows(list, filter) + '</div>') + '</section>'
  }

  function applyRunFilters() {
    const key = currentTab()
    const filter = filters[key]
    filter.query = main.querySelector('[data-run-search]').value
    filter.month = main.querySelector('[data-run-month]').value
    main.querySelector('.run-list').innerHTML = filteredRows(SXH3.sortRuns(runs)[key], filter)
  }
  main.addEventListener('input', event => {
    if (event.target.matches('[data-run-search]')) applyRunFilters()
  })
  main.addEventListener('change', event => {
    if (event.target.matches('[data-run-month]')) applyRunFilters()
  })
  main.addEventListener('click', event => {
    if (!event.target.closest('[data-clear-filter]')) return
    const input = main.querySelector('[data-run-search]')
    input.value = main.querySelector('[data-run-month]').value = ''
    applyRunFilters()
    input.focus()
  })



  function runPage(run) {
    const back = routeLink(run && !isOpen(run) ? 'runs/past' : 'runs', '返回跑次總覽', 'text-link back')
    const detail = loading || listError || !run
      ? '<div class="page-heading"><h1>跑次詳情</h1></div>' + statePanel('找不到這個跑次。')
      : runDetails(run)
    return '<section class="shell section page">' + back + demoBadge + detail + '</section>'
  }

  function availableCheckIns(upcoming) {
    if (loading || listError || !upcoming.length) return statePanel('目前沒有開放參加的跑次。')
    return '<div class="run-list">' + upcoming.map(runRow).join('') + '</div>'
  }

  const input = (id, label, english, attrs) => '<div class="form-field"><label for="' + id + '">' + label + ' <span>' + english +
    '</span></label><input required autocomplete="' + (id === 'phone' ? 'tel' : id === 'birthday' ? 'bday' : 'name') + '" id="' + id +
    '" name="' + id + '" aria-describedby="' + id + '-error" ' + attrs + '><p class="field-error" id="' + id + '-error"></p></div>'

  function checkIn(run, specific, upcoming) {
    const heading = '<section class="shell section page trail-page"><div class="page-heading"><h1>我要參加</h1></div>' + demoBadge
    if (!specific && upcoming.length !== 1) return heading + availableCheckIns(upcoming) + '</section>'
    if (loading || listError || !run) return heading + statePanel('找不到可參加的跑次。') + '</section>'
    const { name, map } = meeting(run.place)
    const change = upcoming.length > 1 ? routeLink('check-in','更換跑次','text-link') :
      routeLink('runs','跑次總覽','text-link')
    const context = '<article class="run-card trail-context"><div class="trail-line"><span class="trail-kicker">' +
      runLabel(run) + '</span>' + change + '</div><h2>' + name + '</h2><p>' + sessionDate(run) +
      '</p><div class="trail-line">' + map + routeLink(runRoute(run.id),'查看詳情','text-link') + '</div></article>'
    return heading + '<div class="check-layout">' + context +
      (isOpen(run) ? '<div class="form-card"><h2>參加資料</h2><form id="check-in-form" data-run-id="' + escape(run.id) + '" novalidate>' +
      input('name', '姓名', 'Name', 'type="text" maxlength="60" placeholder="請輸入姓名"') +
      input('phone', '電話', 'Phone', 'type="tel" inputmode="tel" maxlength="35" placeholder="0912 345 678"') +
      input('birthday', '生日', 'Birthday', 'type="date" min="1900-01-01" max="' + SXH3.today() + '"') +
      (bashWishEnabled ? '<label class="bash-wish"><span>許願吃 Bash<small>選填，方便主辦方估算人數</small></span>' +
        '<input type="checkbox" role="switch" name="bashWish" value="yes">' +
        '<span class="bash-track" aria-hidden="true"><span class="bash-can"></span></span></label>' : '') +
      '<p class="privacy">姓名、電話與生日由主辦方用於報到核對。</p><p class="form-error" id="form-message" role="alert"></p>' +
      '<button class="button primary submit" type="submit">確認參加' + runLabel(run) + '</button></form></div>' :
      '<div class="notice">這個跑次已結束，已停止受理。' + routeLink('runs','查看其他跑次') + '</div>') + '</div></section>'
  }



  function render(moveFocus = false) {
    renderVersion += 1
    const grouped = SXH3.sortRuns(runs)
    const page = route.split('/')[0]
    const checkInPage = page === 'check-in'
    const runDetail = page === 'run'
    const specific = route.includes('/')
    const overview = page === 'runs' || runDetail
    const merchPage = page === 'merch'
    const headerLinks = document.querySelectorAll('.site-header a[data-route]')
    headerLinks.forEach((link) => {
      const destination = link.dataset.route
      const url = externalRoute(destination)
      if (url) {
        link.href = url
        link.target = '_top'
        link.dataset.external = 'true'
      } else {
        link.href = '#' + (destination || 'home')
        link.removeAttribute('target')
        delete link.dataset.external
      }
    })
    let run = grouped.upcoming[0]
    if (runDetail || (checkInPage && specific)) {
      try {
        const id = specific ? decodeURIComponent(route.slice(page.length + 1)) : ''
        run = runs.find((item) => item.id === id)
      } catch { run = null }
    }
    qrRun = loading || listError ? null : checkInPage || runDetail ? run : grouped.upcoming[0]
    qrButton.disabled = !merchPage && (!qrRun || !isOpen(qrRun))
    qrButton.setAttribute('aria-label', merchPage ? '開啟小物預購 QR Code' : '開啟報到 QR Code')
    if (merchPage) qrButton.removeAttribute('aria-controls')
    else qrButton.setAttribute('aria-controls', 'check-in-qr')
    if (moveFocus && qrDialog.open) qrDialog.close()
    if (merchPage) {
      main.innerHTML = merch.markup()
      queueMicrotask(() => merch.load())
    } else if (checkInPage) main.innerHTML = checkIn(run, specific, grouped.upcoming)
    else if (runDetail) main.innerHTML = runPage(run)
    else main.innerHTML = overview ? schedule(grouped) : home(grouped.upcoming[0])
    document.querySelectorAll('nav [data-route]').forEach((link) => {
      const active = link.dataset.route === (checkInPage ? 'check-in' : overview ? 'runs' : merchPage ? 'merch' : '')
      if (active) link.setAttribute('aria-current', 'page')
      else link.removeAttribute('aria-current')
    })
    if (moveFocus) {
      main.focus({ preventScroll: true })
      window.scrollTo(0, 0)
    }
  }

  function drawQr(canvas, data, cell = 8) {
    const qr = globalThis.qrcode(0, 'M')
    qr.addData(data)
    qr.make()
    const count = qr.getModuleCount()
    const quiet = 4
    canvas.width = canvas.height = (count + 2 * quiet) * cell
    const context = canvas.getContext('2d')
    context.fillStyle = '#fff'
    context.fillRect(0, 0, canvas.width, canvas.height)
    context.fillStyle = '#000'
    for (let row = 0; row < count; row += 1) {
      for (let col = 0; col < count; col += 1) {
        if (qr.isDark(row, col)) context.fillRect((col + quiet) * cell, (row + quiet) * cell, cell, cell)
      }
    }
  }

  qrButton.addEventListener('click', () => {
    if (route === 'merch') { merch.openShare(true); return }
    if (!qrRun || !isOpen(qrRun)) return
    const canvas = document.querySelector('#qr-image')
    const message = document.querySelector('#qr-message')
    document.querySelector('#qr-run').textContent = '第 ' + qrRun.id + ' 跑 · ' + qrRun.date
    canvas.hidden = true
    const content = isDemo ? 'SXH3 Demo - Run ' + qrRun.id + ' - Preview QR only' :
      isPages ? new URL('#' + checkInRoute(qrRun.id), window.location.href).href :
        shareEndpoint ? publicCheckInUrl(shareEndpoint, qrRun.id) : ''
    if (!content) message.textContent = '正式報到網址尚未設定。'
    else {
      try {
        drawQr(canvas, content)
        canvas.hidden = false
        message.textContent = isDemo ? '範例 QR Code，正式發布後即可掃碼報到。' : '請其他兔友用手機相機掃碼，開啟本場報到頁。'
      } catch {
        message.textContent = '暫時無法產生 QR Code，請重新開啟網頁。'
      }
    }
    if (!qrDialog.open) qrDialog.showModal()
  })

  function formErrors(errors, form) {
    for (const key of ['name', 'phone', 'birthday']) {
      const input = form.elements.namedItem(key)
      form.querySelector('#' + key + '-error').textContent = errors[key] || ''
      if (errors[key]) input.setAttribute('aria-invalid', 'true')
      else input.removeAttribute('aria-invalid')
    }
    const first = ['name', 'phone', 'birthday'].find((key) => errors[key])
    if (first) form.elements.namedItem(first).focus()
  }

  document.addEventListener('click', (event) => {
    if (event.target.closest('.skip')) {
      event.preventDefault()
      main.focus()
      return
    }
    const link = event.target.closest('[data-route]')
    if (link && !link.dataset.external && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) {
      event.preventDefault()
      navigate(link.dataset.route)
      return
    }
    const tab = event.target.closest('[data-tab]')
    if (tab) {
      const selected = tab.dataset.tab
      navigate(selected === 'past' ? 'runs/past' : 'runs', false)
      main.querySelector('[data-tab="' + selected + '"]')?.focus({ preventScroll: true })
    }
    if (event.target.closest('[data-retry]')) loadRuns()
    if (event.target.closest('[data-merch-retry]')) merch.load(true)
    if (event.target.closest('[data-merch-new]')) merch.reset()
  })

  document.addEventListener('input', (event) => {
    if (event.target.matches('#merch-form [data-sku]')) merch.updateTotal(event.target.form, event.target)
  })

  document.addEventListener('submit', async (event) => {
    const form = event.target
    if (form.id === 'merch-form') {
      event.preventDefault()
      await merch.submit(form)
      return
    }
    if (form.id !== 'check-in-form') return
    event.preventDefault()
    const button = form.querySelector('button[type="submit"]')
    if (button.disabled) return
    const version = renderVersion
    const note = form.querySelector('#form-message')
    const run = runs.find((item) => item.id === form.dataset.runId)
    if (!run || !isOpen(run)) { note.textContent = '這個跑次無法報到。'; return }
    const payload = { ...Object.fromEntries(new FormData(form)), runId: run.id }
    const { errors, value: validated } = SXH3.validateCheckIn(payload)
    note.textContent = ''
    formErrors(errors, form)
    if (Object.keys(errors).length) return
    button.disabled = true
    const buttonLabel = button.textContent
    button.textContent = '送出中…'
    try {
      const result = await request('submitCheckIn', { ...validated, ...(bashWishEnabled ? { bashWish: payload.bashWish === 'yes' } : {}) })
      if (version !== renderVersion) return
      if (result?.ok) {
        const container = form.parentElement
        container.innerHTML = '<div class="success" role="status" tabindex="-1"><span class="success-mark" aria-hidden="true">✓</span>' +
          '<h2>' + (isDemo ? '試玩完成' : 'ON ON！參加成功') + '</h2><p>' + runLabel(run) + ' · ' + meeting(run.place).name +
          '</p><p>' + sessionDate(run) + '</p>' + (bashWishEnabled ? '<p>' + (payload.bashWish === 'yes' ? '已許願吃 Bash' : '未許願吃 Bash') + '</p>' : '') +
          meeting(run.place).map + routeLink(runRoute(run.id), '查看跑次詳情') + '</div>'
        container.querySelector('.success').focus()
      } else {
        formErrors(result?.errors || {}, form)
        note.textContent = result?.message || (result?.errors?.runId ? result.errors.runId : '')
      }
    } catch (error) {
      if (version === renderVersion) note.textContent = error.message
    } finally {
      button.disabled = false
      button.textContent = buttonLabel
    }
  })

  window.addEventListener('hashchange', () => {
    const next = readHash()
    if (next === 'content' || next === route) return
    if (route === 'merch') merch.leave()
    route = next
    render(true)
  })
  if (route === 'merch') render()
  loadRuns()
})()
