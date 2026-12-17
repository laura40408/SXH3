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

  function placeLabel(place) {
    const maps = /^https:\/\//i.test(place)
    if (!maps) return value(place)
    return '<a href="' + escape(place) + '" target="_blank" rel="noopener noreferrer">開啟集合地點</a>'
  }

  function runPhoto(run) {
    if (!run.imageUrl) return ''
    let url
    try { url = new URL(run.imageUrl) } catch { return '' }
    if (url.protocol !== 'https:' || url.username || url.password) return ''
    let source = url.href
    if (url.hostname === 'drive.google.com') {
      const id = url.pathname.match(/^\/file\/d\/([\w-]+)/)?.[1] || url.searchParams.get('id')
      if (!id || !/^[\w-]+$/.test(id)) return ''
      const preview = new URL('https://drive.google.com/thumbnail')
      preview.searchParams.set('id', id)
      preview.searchParams.set('sz', 'w1800')
      if (url.searchParams.has('resourcekey')) preview.searchParams.set('resourcekey', url.searchParams.get('resourcekey'))
      source = preview.href
    }
    return '<a class="run-photo" href="' + escape(url.href) + '" target="_blank" rel="noopener noreferrer">' +
      '<img src="' + escape(source) + '" referrerpolicy="no-referrer" decoding="async" alt="' + runLabel(run) + '活動圖片">' +
      '<span>開啟原圖 ↗</span></a>'
  }

  main.addEventListener('error', event => {
    if (!event.target.matches?.('.run-photo img')) return
    const link = event.target.parentElement
    event.target.remove()
    link.querySelector('span').textContent = '無法顯示預覽，開啟原圖 ↗'
  }, true)

  function runDetails(run, { featured = false, pageTitle = featured, showAction = true, showDetail = !pageTitle } = {}) {
    const photo = pageTitle && !featured ? runPhoto(run) : ''
    const heading = pageTitle ? 'h1' : 'h2'
    const label = featured ? '下一次跑次' : ''
    const dateText = featured
      ? '<span class="run-date-main">' + escape(run.date.replaceAll('-', '/')) + '</span>' +
        '<span class="run-date-meta">' + escape(weekday.format(new Date(run.date + 'T00:00:00Z')) + (run.time ? ' · ' + run.time : '')) + '</span>'
      : dateLabel(run)
    const date = field('日期', 'DATE', '<time datetime="' + escape(run.date + (run.time ? 'T' + run.time + '+08:00' : '')) + '">' + dateText + '</time>')
    const place = field('地點', 'PLACE', placeLabel(run.place))
    const other = field('兔子', 'HARE', value(run.hare)) + field('副兔', 'COHARE', value(run.cohare)) +
      field('距離', 'DISTANCE', units(run.distance, 'km')) + field('爬升', 'ELEVATION', units(run.elevation, 'm'))
    const checkInAction = showAction && isOpen(run) ? routeLink(checkInRoute(run.id), '我要參加', 'button primary') : ''
    const detailAction = showAction && showDetail ? routeLink(runRoute(run.id), '查看跑次') : ''
    const action = checkInAction || detailAction ? '<div class="run-actions">' + checkInAction + detailAction + '</div>' : ''
    const facts = featured
      ? '<dl class="details run-essentials">' + date + place + '</dl>' + action + '<dl class="details run-extra">' + other + '</dl>'
      : '<dl class="details">' + date + place + other + '</dl>'
    return '<article class="run-card' + (featured ? ' featured-run' : '') + '">' +
      '<div class="run-title"><div>' + (label ? '<p class="eyebrow">' + label + '</p>' : '') + '<' + heading + '>' + runLabel(run) + '</' + heading + '></div>' +
      '<span class="run-status' + (isOpen(run) ? '' : ' past') + '">' + (isOpen(run) ? '開放報到' : '已結束') + '</span></div>' +
      facts + (photo ? action + photo : '') + '<div class="run-story"><p class="story-title">跑次介紹</p><p>' + value(run.story) + '</p></div>' +
      (featured || photo ? '' : action) + '</article>'
  }

  function statePanel(empty) {
    if (loading) return '<div class="notice" role="status">正在讀取跑次…</div>'
    if (listError) return '<div class="notice" role="alert"><p>' + escape(listError) + '</p><button class="button secondary" type="button" data-retry>重新讀取</button></div>'
    return '<div class="notice">' + empty + '</div>'
  }

  function home(next) {
    const content = next && !loading && !listError
      ? runDetails(next, { featured: true, showDetail: true })
      : '<h1 class="home-heading">下一次跑次</h1>' + statePanel('目前還沒有公布新的跑次。')
    return '<section class="shell home-next">' + content + demoBadge +
      '<nav class="home-links" aria-label="網站功能">' +
      routeLink('runs', '跑次總覽', 'home-link') + routeLink('check-in', '參加跑步', 'home-link') +
      routeLink('merch', '小物預購', 'home-link') + '</nav></section>'
  }

  function schedule(grouped) {
    const upcoming = route !== 'runs/past'
    const list = upcoming ? grouped.upcoming : grouped.past
    return '<section class="shell section page"><div class="page-heading"><h1>跑次總覽</h1></div>' +
      demoBadge + '<div class="segmented" aria-label="跑次篩選">' +
      '<button type="button" data-tab="upcoming" aria-pressed="' + upcoming + '">即將舉行<span>' + grouped.upcoming.length + '</span></button>' +
      '<button type="button" data-tab="past" aria-pressed="' + !upcoming + '">以往跑次<span>' + grouped.past.length + '</span></button></div>' +
      (loading || listError || !list.length ? statePanel(upcoming ? '目前還沒有公布新的跑次。' : '目前沒有以往跑次。') :
        '<div class="run-list">' + list.map((run) => runDetails(run)).join('') + '</div>') + '</section>'
  }

  function runPage(run) {
    const back = routeLink(run && !isOpen(run) ? 'runs/past' : 'runs', '返回跑次總覽', 'text-link back')
    const detail = loading || listError || !run
      ? '<div class="page-heading"><h1>跑次詳情</h1></div>' + statePanel('找不到這個跑次。')
      : runDetails(run, { pageTitle: true })
    return '<section class="shell section page">' + back + demoBadge + detail + '</section>'
  }

  function availableCheckIns(upcoming) {
    if (loading || listError || !upcoming.length) return statePanel('目前沒有開放報到的跑次。')
    return '<ul class="check-in-list" aria-label="可報到跑次">' + upcoming.map((run) =>
      '<li><div><strong>' + runLabel(run) + '</strong><p>' + dateLabel(run) + ' · ' + placeLabel(run.place) + '</p></div>' +
      routeLink(checkInRoute(run.id), '第 ' + escape(run.id) + ' 跑報到', 'button primary') + '</li>').join('') + '</ul>'
  }

  const input = (id, label, english, attrs) => '<div class="form-field"><label for="' + id + '">' + label + ' <span>' + english +
    '</span></label><input required autocomplete="' + (id === 'phone' ? 'tel' : id === 'birthday' ? 'bday' : 'name') + '" id="' + id +
    '" name="' + id + '" aria-describedby="' + id + '-error" ' + attrs + '><p class="field-error" id="' + id + '-error"></p></div>'

  function checkIn(run, specific, upcoming) {
    const heading = '<section class="shell section page">' + routeLink('runs', '返回跑次總覽', 'text-link back') +
      '<div class="page-heading"><h1>參加跑步</h1></div>' + demoBadge
    if (!specific) return heading + availableCheckIns(upcoming) + '</section>'
    if (loading || listError || !run) return heading + statePanel('找不到可報到的跑次。') + '</section>'
    return heading + '<div class="check-layout"><div class="check-context">' + runDetails(run, { showAction: false }) + '</div>' +
      (isOpen(run) ? '<div class="form-card"><h2>填寫報到資料</h2><form id="check-in-form" data-run-id="' + escape(run.id) + '" novalidate>' +
      input('name', '姓名', 'Name', 'type="text" maxlength="60" placeholder="請輸入姓名"') +
      input('phone', '電話', 'Phone', 'type="tel" inputmode="tel" maxlength="35" placeholder="0912 345 678"') +
      input('birthday', '生日', 'Birthday', 'type="date" min="1900-01-01" max="' + SXH3.today() + '"') +
      (bashWishEnabled ? '<label class="bash-wish"><span>許願吃 Bash</span><input type="checkbox" role="switch" name="bashWish" value="yes">' +
        '<span class="bash-track" aria-hidden="true"><span class="bash-can"></span></span></label>' : '') +
      '<p class="privacy">姓名、電話與生日由主辦方用於報到核對。</p><p class="form-error" id="form-message" role="alert"></p>' +
      '<button class="button primary submit" type="submit">我要參加</button></form></div>' :
      '<div class="notice">這個跑次已結束，報到已關閉。</div>') + '</div></section>'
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
    button.textContent = '報到中…'
    try {
      const result = await request('submitCheckIn', { ...validated, ...(bashWishEnabled ? { bashWish: payload.bashWish === 'yes' } : {}) })
      if (version !== renderVersion) return
      if (result?.ok) {
        const container = form.parentElement
        container.innerHTML = '<div class="success" role="status" tabindex="-1"><span class="success-mark" aria-hidden="true">✓</span>' +
          '<h2>' + (isDemo ? '試玩報到完成' : '報到成功') + '</h2><p>' + runLabel(run) +
          (isDemo ? '的範例流程已完成。' : '的報到已登記，跑場見！') + '</p>' + routeLink('runs', '查看跑次') + '</div>'
        container.querySelector('.success').focus()
      } else {
        formErrors(result?.errors || {}, form)
        note.textContent = result?.message || (result?.errors?.runId ? result.errors.runId : '')
      }
    } catch (error) {
      if (version === renderVersion) note.textContent = error.message
    } finally {
      button.disabled = false
      button.textContent = '我要參加'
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
