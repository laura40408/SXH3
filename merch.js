import { SXH3 } from './rules.js'

const demoProducts = [
  { sku: 'CAPE', name: '法披', price: null, description: '超亂團法披。' },
  {
    sku: 'WINECUP', name: '不鏽鋼紅酒杯', price: null, engraving: true,
    colors: ['銀色', '霧黑', '酒紅色'], imageUrl: '', description: '每一杯可選不同顏色，也可刻上名字或想留的文字。',
  },
]
const amount = new Intl.NumberFormat('zh-TW')
const priceLabel = (price) => price === null ? '價格待公布' : 'NT$ ' + amount.format(price)
const newOrderId = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), (part) => part.toString(16).padStart(2, '0')).join('').toUpperCase()

export function createMerch({ isDemo, request, escape, drawQr, update }) {
  let catalog = []
  let acceptsPayment = false
  let engravingFee = 0
  let receipt
  let state = 'new'
  let orderId
  let revision = 0
  const drafts = new Map()
  let dockObserver
  let viewer
  let swipe
  let suppressZoom

  const framesOf = (gallery) => [...gallery.querySelectorAll('[data-photo-frame]')]
  const activePhoto = (frames) => frames.findIndex((frame) => !frame.hidden)

  const photoTurns = new WeakMap()
  function turnPhoto(layer, direction) {
    photoTurns.get(layer)?.cancel()
    if (matchMedia('(prefers-reduced-motion: reduce)').matches || typeof layer.animate !== 'function') return
    const hinge = direction > 0 ? 'left center' : 'right center'
    const angle = direction > 0 ? -62 : 62
    const animation = layer.animate([
      { transformOrigin: hinge, transform: 'perspective(850px) rotateY(' + angle + 'deg) scale(.97)', filter: 'brightness(.75)', opacity: .78 },
      { transformOrigin: hinge, transform: 'perspective(850px) rotateY(0deg) scale(1)', filter: 'brightness(1)', opacity: 1 },
    ], { duration: 430, easing: 'cubic-bezier(.19,.72,.24,1)' })
    photoTurns.set(layer, animation)
  }

  function selectPhoto(gallery, index, direction) {
    const frames = framesOf(gallery)
    const previous = activePhoto(frames)
    const turn = index !== previous && (direction || Math.sign(index - previous))
    frames.forEach((frame, position) => { frame.hidden = position !== index })
    gallery.querySelectorAll('[data-photo-index]').forEach((thumb, position) => {
      thumb.setAttribute('aria-pressed', String(position === index))
    })
    const count = '第 ' + (index + 1) + ' 張，共 ' + frames.length + ' 張'
    const label = gallery.querySelector('[data-photo-count]')
    if (label) label.textContent = count
    if (viewer?.gallery === gallery) {
      const source = frames[index].querySelector('img')
      const image = viewer.dialog.querySelector('img')
      image.hidden = !source
      viewer.dialog.querySelector('[data-photo-error]').hidden = !!source
      if (source) {
        image.alt = source.alt
        image.src = source.currentSrc || source.src
        if (turn) turnPhoto(image, turn)
      }
      viewer.dialog.querySelector('[data-photo-position]').textContent = count
    } else if (turn) {
      turnPhoto(frames[index], turn)
    }
  }

  function stepPhoto(gallery, direction) {
    const frames = framesOf(gallery)
    if (frames.length < 2) return false
    selectPhoto(gallery, (activePhoto(frames) + direction + frames.length) % frames.length, direction)
    return true
  }

  function openPhoto(gallery) {
    if (viewer) return
    const frames = framesOf(gallery)
    const dialog = document.createElement('dialog')
    dialog.className = 'merch-photo-dialog'
    dialog.setAttribute('aria-label', '商品照片放大預覽')
    const controls = frames.length < 2 ? '' :
      '<button type="button" data-photo-step="-1">上一張</button><button type="button" data-photo-step="1">下一張</button>'
    dialog.innerHTML = '<div class="merch-viewer-photo" data-photo-surface><img draggable="false" alt="">' +
      '<p data-photo-error hidden>這張照片暫時無法顯示。</p></div>' +
      '<div class="merch-viewer-bar"><span data-photo-position aria-live="polite"></span>' + controls +
      '<form method="dialog"><button type="submit" autofocus>關閉</button></form></div>'
    dialog.querySelector('img').addEventListener('error', (event) => {
      event.target.hidden = true
      dialog.querySelector('[data-photo-error]').hidden = false
    })
    dialog.addEventListener('close', () => {
      viewer = undefined
      dialog.remove()
      gallery.querySelector('[data-photo-frame]:not([hidden]) [data-photo-zoom]:not([hidden])')?.focus()
    }, { once: true })
    viewer = { gallery, dialog }
    document.body.append(dialog)
    selectPhoto(gallery, activePhoto(frames))
    dialog.showModal()
  }

  document.addEventListener('load', (event) => {
    if (!event.target.matches?.('[data-product-photo]')) return
    event.target.hidden = false
    const zoom = event.target.closest('[data-photo-zoom]')
    if (zoom) zoom.hidden = false
  }, true)
  document.addEventListener('click', (event) => {
    const button = event.target.closest('[data-photo-index], [data-photo-zoom]')
    const gallery = button?.closest('[data-photo-gallery]')
    if (gallery) {
      if (button.hasAttribute('data-photo-index')) selectPhoto(gallery, Number(button.dataset.photoIndex))
      else if (event.detail === 0 || suppressZoom !== gallery) openPhoto(gallery)
      suppressZoom = undefined
      return
    }
    const step = event.target.closest('[data-photo-step]')
    if (step && viewer?.dialog.contains(step)) stepPhoto(viewer.gallery, Number(step.dataset.photoStep))
  })
  document.addEventListener('pointerdown', (event) => {
    if (!event.isPrimary || event.button !== 0) return
    suppressZoom = undefined
    const surface = event.target.closest('[data-photo-surface]')
    swipe = surface ? { surface, id: event.pointerId, x: event.clientX, y: event.clientY } : undefined
  })
  document.addEventListener('pointerup', (event) => {
    if (swipe?.id !== event.pointerId) return
    const { surface, x, y } = swipe
    swipe = undefined
    const delta = event.clientX - x
    if (Math.abs(delta) < 45 || Math.abs(delta) <= Math.abs(event.clientY - y) * 1.3) return
    const gallery = surface.closest('[data-photo-gallery]') || (viewer?.dialog.contains(surface) ? viewer.gallery : null)
    if (!gallery) return
    suppressZoom = gallery
    stepPhoto(gallery, delta < 0 ? 1 : -1)
  })
  document.addEventListener('pointercancel', (event) => {
    if (swipe?.id === event.pointerId) swipe = undefined
  })
  document.addEventListener('keydown', (event) => {
    if (!viewer?.dialog.open || (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight')) return
    if (stepPhoto(viewer.gallery, event.key === 'ArrowRight' ? 1 : -1)) event.preventDefault()
  })
  document.addEventListener('input', (event) => {
    if (event.target.matches('#merch-form [data-cup-text]')) {
      const input = event.target
      const row = input.closest('[data-cup]')
      row.querySelector('.cup-warning')?.remove()
      row.querySelector('output').textContent = input.value.length + ' / ' + SXH3.engravingLimit
      row.querySelector('[data-proof]').textContent = input.value.trim() || 'Hash Name'
      fitProof(row)
      updateTotal(input.form, null, true)
    }
  })
  document.addEventListener('change', event => {
    const field = event.target
    const form = field.form
    if (field.matches('#merch-form [data-custom]')) {
      const row = field.closest('[data-cup]')
      row.querySelector('.cup-warning')?.remove()
      row.querySelector('[data-standard]').hidden = field.checked
      row.querySelector('[data-personal]').hidden = !field.checked
      const input = row.querySelector('[data-cup-text]')
      input.disabled = !field.checked
      if (field.checked) { fitProof(row); input.focus({preventScroll:true}) }
      updateTotal(form)
      return
    }
    if (!field.matches('#merch-form [name=paymentMethod]')) return
    const transfer = event.target.value === 'transfer'
    const paid = !!event.target.value
    form.querySelector('.transfer-info').hidden = !transfer
    form.querySelector('[data-linepay-info]').hidden = field.value !== 'linepay'
    form.querySelector('[data-bank-status]').textContent = ''
    for (const [field, visible] of [['accountLast5', transfer], ['paymentDate', paid]]) {
      const input = form.elements.namedItem(field)
      input.closest('.form-field').hidden = !visible
      input.disabled = !visible
      input.required = visible
      if (!visible) input.value = ''
    }
  })

  async function load(force = false) {
    if (!force && state !== 'new') return
    state = 'loading'
    update()
    try {
      const result = isDemo ? { ok: true, products: demoProducts, acceptsPayment: true, engravingFee: SXH3.engravingFee } : await request('listMerch')
      if (!result?.ok || !Array.isArray(result.products)) throw new Error('Catalog unavailable')
      catalog = result.products
      acceptsPayment = result.acceptsPayment === true
      engravingFee = result.engravingFee === SXH3.engravingFee ? SXH3.engravingFee : 0
      state = 'ready'
    } catch {
      state = 'error'
    }
    update()
  }

  function photoUrls(product) {
    const colorImages = product.colorImages || []
    return [...new Set([...(product.imageUrls || []), product.imageUrl, ...colorImages.map(({ url }) => url)].filter(
      (url) => typeof url === 'string' && /^https:\/\/[^\s<>"']+$/i.test(url)
    ))]
  }

  function photo(product) {
    const urls = photoUrls(product)
    const colorImages = product.colorImages || []
    const photos = urls.length ? urls.map((url, index) => {
      const colors = [...new Set(colorImages.filter((entry) => entry.url === url).map(({ color }) => color))]
      const label = colors.length ? '商品照片 ' + (index + 1) + '（' + colors.join('、') + '）' : '商品照片 ' + (index + 1)
      return { url, label }
    }) :
      isDemo ? ['正面', '側面', '細節'].map((label) => ({ label: '範例照片位置 · ' + label })) :
        [{ label: '商品照片待上傳' }]
    const frames = photos.map(({ url, label }, index) => {
      const image = url ? '<button type="button" class="merch-photo-zoom" data-photo-zoom aria-haspopup="dialog" aria-label="' +
        escape('放大' + product.name + '・' + label) + '" hidden><img data-product-photo draggable="false" src="' + escape(url) +
        '" alt="' + escape(product.name + '・' + label) + '" hidden><span aria-hidden="true">放大</span></button>' : ''
      return '<div class="merch-photo-frame" data-photo-frame' + (index ? ' hidden' : '') + '>' +
        '<p class="merch-photo-placeholder">' + escape(url ? '商品照片載入中或無法顯示' : label) + '</p>' + image + '</div>'
    }).join('')
    const controls = photos.length < 2 ? '' : '<div class="merch-photo-controls" aria-label="切換商品照片">' +
      photos.map(({ url, label }, index) => '<button class="merch-photo-thumb" type="button" data-photo-index="' + index +
        '" aria-label="' + escape('顯示' + label) + '" aria-pressed="' + (index === 0) + '">' +
        (url ? '<img data-product-photo src="' + escape(url) + '" alt="" hidden>' : '') +
        '<span class="merch-thumb-placeholder" aria-hidden="true">待上圖</span></button>').join('') + '</div><p class="merch-photo-count" data-photo-count aria-live="polite">第 1 張，共 ' +
      photos.length + ' 張</p>'
    return '<div class="merch-gallery" data-photo-gallery><div class="merch-photo" data-photo-surface>' + frames + '</div>' + controls + '</div>'
  }

  function descriptionBlock(value) {
    const text = String(value || '').trim()
    if (!text) return ''
    const lines = text.split(/\r?\n/)
    // Split only when a Chinese section is followed by a block of English copy.
    const chinese = /\p{Script=Han}/u
    const lastChinese = lines.findLastIndex(line => chinese.test(line))
    const english = lines.slice(lastChinese + 1).join('\n').trim()
    const bilingual = lastChinese >= 0 && /^[A-Za-z]/.test(english) && english.split('\n').filter(line => /[A-Za-z]/.test(line)).length >= 2
    const copy = bilingual
      ? '<p lang="zh-Hant">' + escape(lines.slice(0, lastChinese + 1).join('\n').trim()) +
        '</p><p lang="en">' + escape(english) + '</p>'
      : '<p>' + escape(text) + '</p>'
    return '<details class="merch-description" open><summary>商品說明 <span>Product details</span></summary>' +
      '<div class="merch-description-copy">' + copy + '</div></details>'
  }

  let saleTimer

  function salePanel(product, index) {
    if (!product.saleStartDate && !product.saleEndDate) return ''
    return '<section class="sale-panel" data-sale="' + index + '" aria-label="預購期間">' +
      '<div class="sale-row"><strong></strong><span role="timer"></span></div><div class="sale-dates"></div></section>'
  }

  function saleTime(value, end) {
    if (!value) return end ? Infinity : -Infinity
    if (value.length === 10) return Date.parse(value + 'T00:00:00+08:00') + (end ? 86400000 : 0)
    return Date.parse(value.replace(' ', 'T') + '+08:00')
  }

  function saleLabel(value) {
    return value.replaceAll('-', '/') + (value.length === 10 ? ' 23:59:59' : '')
  }

  function countdown(ms) {
    const seconds = Math.ceil(ms / 1000)
    const two = value => String(Math.floor(value) % 60).padStart(2, '0')
    return Math.floor(seconds / 86400) + ' 天 ' + String(Math.floor(seconds / 3600) % 24).padStart(2, '0') +
      ':' + two(seconds / 60) + ':' + two(seconds)
  }

  function startSaleTimers() {
    clearTimeout(saleTimer)
    const panels = Array.from(document.querySelectorAll('#merch-form [data-sale]'), panel => {
      const { saleStartDate, saleEndDate } = catalog[Number(panel.dataset.sale)]
      const start = saleTime(saleStartDate, false)
      const end = saleTime(saleEndDate, true)
      const dates = panel.querySelector('.sale-dates')
      if (start < end) {
        if (saleStartDate) dates.textContent = '預購開始　' + saleStartDate.replaceAll('-', '/') + (saleStartDate.length === 10 ? ' 00:00' : '')
        if (saleEndDate) {
          const line = document.createElement('div')
          line.textContent = '預購截止　' + saleLabel(saleEndDate)
          dates.append(line)
        }
      }
      return { panel, start, end, label: panel.querySelector('strong'), timer: panel.querySelector('[role=timer]') }
    })
    function tick() {
      const now = Date.now()
      let active = false
      for (const { panel, start, end, label, timer } of panels) {
        if (!panel.isConnected) continue
        const phase = !(start < end) ? 'invalid' : now < start ? 'before' : now >= end ? 'ended' : 'open'
        const target = phase === 'before' ? start : end
        const counting = (phase === 'before' || phase === 'open') && Number.isFinite(target)
        if (panel.dataset.phase !== phase) {
          panel.dataset.phase = phase
          label.textContent = phase === 'invalid' ? '預購日期待確認' : phase === 'ended' ? '預購已截止' :
            phase === 'before' ? '開賣倒數' : counting ? '預購倒數' : '預購中'
          timer.hidden = !counting
        }
        if (counting) {
          active = true
          timer.textContent = countdown(target - now)
        }
      }
      if (active) saleTimer = setTimeout(tick, 1000 - Date.now() % 1000)
    }
    tick()
  }

  function card(product, index, startingSku) {
    const personalized = product.engraving || product.colors?.length
    const canOrder = !personalized || product.colors?.length > 0
    const initialQuantity = canOrder && product.sku === startingSku ? 1 : 0
    const hasGallery = isDemo || personalized || product.imageUrls?.length || product.imageUrl || product.colorImages?.length
    const art = hasGallery ? '<div class="gallery-rail">' + photo(product) + '</div>' :
      '<div class="merch-art merch-art-' + index % 3 + '" aria-hidden="true"><span>SXH3</span><small>' + escape(product.sku) + '</small></div>'
    return '<article class="merch-product' + (hasGallery ? ' has-customizations' : '') + '">' + art +
      '<div class="merch-product-body"><h2>' + escape(product.name) + '</h2><p class="merch-price">' +
      priceLabel(product.price) + '</p>' + salePanel(product, index) + facts(product) +
      '<div class="merch-quantity">數量 · Qty<div class="cup-stepper"><button type="button" data-delta="-1" aria-label="減少數量"' +
      (initialQuantity ? '' : ' disabled') + '>−</button><input type="number" inputmode="numeric" min="0" max="10" step="1" value="' + initialQuantity + '" ' +
      'data-sku="' + escape(product.sku) + '" aria-label="' + escape(product.name) + '預購數量"' +
      (canOrder ? '' : ' disabled') + '><button type="button" data-delta="1" aria-label="增加數量"' + (canOrder ? '' : ' disabled') + '>＋</button></div></div>' +
      (canOrder ? '<div data-cup-options' + (initialQuantity ?
        '>' + optionFields(product, Math.max(1, initialQuantity), drafts.get(product.sku) || []) : ' hidden>') + '</div>' :
        '<p class="privacy">顏色待公布。</p>') +
      (canOrder && product.engraving && !startingSku ? '<p class="privacy merch-zero-note">數量為 0 時不會加入預購。</p>' : '') + '</div>' +
      descriptionBlock(product.description) + '</article>'
  }

  const readOptions = (container) => Array.from(container?.querySelectorAll('[data-cup]') || []).map((row) => ({
    color: row.querySelector('[data-color][aria-pressed="true"]')?.dataset.color || '',
    custom: !!row.querySelector('[data-custom]')?.checked,
    engraving: row.querySelector('[data-cup-text]')?.value || '',
  }))

  function refreshOptions(field, product) {
    if (!product || !(product.engraving || product.colors?.length)) return
    const container = field.closest('.merch-product').querySelector('[data-cup-options]')
    if (!container) return
    const saved = drafts.get(product.sku) || []
    readOptions(container).forEach((entry, index) => { saved[index] = entry })
    drafts.set(product.sku, saved)
    const quantity = Number(field.value)
    container.hidden = !Number.isInteger(quantity) || quantity < 1 || quantity > 10
    if (container.hidden) { container.innerHTML = ''; return }
    container.innerHTML = optionFields(product, Math.max(1, quantity), saved)
  }

  function defaults(product) {
    const lines = (product.description || '').split(/\r?\n/)
    return {
      text: product.description?.match(/預設(?:刻)?字(?:是|為|[：:])\s*([^）)\n]+)/)?.[1]?.trim() || '',
      notes: lines.filter(line => /預計.*(?:拿到|交貨|出貨)|FB.*通知/.test(line))
    }
  }

  function facts(product) {
    const notes = defaults(product).notes
    if (product.engraving && engravingFee) notes.unshift('客製雷雕每杯 + ' + priceLabel(engravingFee))
    return notes.length ? '<ul class="cup-facts">' + notes.map(note => '<li>' + escape(note) + '</li>').join('') + '</ul>' : ''
  }

  function tint(color) {
    const tones = [['紫','#804588'],['藍','#177d9f'],['橘','#cd613d'],['黑','#292932'],['白','#deded9'],['紅','#902a48'],['綠','#62856a']]
    return tones.find(([key]) => color?.includes(key))?.[1] || '#939ca4'
  }

  function preview(color, text) {
    return '<div class="cup-preview" style="--tone:' + tint(color) + '">' +
      '<div class="cup-model" aria-hidden="true"><span>⚓</span><bdi data-proof>' + escape(text) + '</bdi></div>' +
      '<small>雷雕位置示意 · Preview<br>顏色、字型及尺寸以實品為準</small></div>'
  }

  function choiceImage(product, color) {
    const url = product.colorImages?.find(entry => entry.color === color)?.url
    return url && photoUrls(product).includes(url) ? '<img data-product-photo hidden alt="" src="' + escape(url) + '">' : ''
  }

  function optionFields(product, quantity, saved, active = quantity - 1) {
    const unit = product.engraving ? '杯' : '件'
    const standard = defaults(product).text
    return Array.from({ length: quantity }, (_, index) => {
      const state = saved[index] || {}
      const custom = state.custom ?? !!state.engraving
      const text = state.engraving || ''
      const name = '第 ' + (index + 1) + ' ' + unit
      const expanded = active === index
      const colors = product.colors.map(color => '<button type="button" class="cup-color" data-color="' + escape(color) +
        '" aria-pressed="' + (color === state.color) + '" title="' + escape(color) + '">' +
        choiceImage(product, color) + '<span>' + escape(color.replace(/([\u3400-\u9fff])([a-z])/i, '$1 $2')) + '</span></button>').join('')
      const engraving = !product.engraving ? '' :
        '<label class="cup-switch"><input type="checkbox" role="switch" data-custom' + (custom ? ' checked' : '') +
        '><i></i>專屬兔名 <small>Hash Name</small>' + (engravingFee ? '<strong>+' + priceLabel(engravingFee) + '</strong>' : '') + '</label>' +
        '<p class="privacy" data-standard' + (custom ? ' hidden' : '') + '>' + (standard ? '預設刻字 Default · ' + escape(standard) : '不加刻兔名') + '</p>' +
        '<div data-personal' + (custom ? '' : ' hidden') + '><label class="cup-input">雷雕文字 · Hash Name <output>' + text.length + ' / ' + SXH3.engravingLimit +
        '</output><input type="text" data-cup-text maxlength="' + SXH3.engravingLimit + '" placeholder="輸入兔名，例如 ON ON" value="' +
        escape(text) + '"' + (custom ? '' : ' disabled') + '></label>' + preview(state.color, text.trim() || 'Hash Name') + '</div>'
      return '<section class="cup-card" data-cup data-index="' + index + '">' +
        '<div class="cup-tools"><strong>' + name + '</strong>' +
        '<button type="button" data-edit aria-expanded="' + expanded + '">' + (expanded ? '完成' : '編輯') + '</button>' +
        '<button type="button" data-copy' + (quantity >= 10 ? ' disabled' : '') + '>複製</button>' +
        '<button type="button" data-remove>移除</button></div>' +
        '<div class="cup-summary"' + (expanded ? ' hidden' : '') + '>' + choiceImage(product, state.color) + '<div>' +
        escape(state.color || '尚未選色') + (product.engraving ? '<br>' + escape(custom ? text.trim() || '待填兔名' : '預設刻字') : '') + '</div></div>' +
        '<div data-editor' + (expanded ? '' : ' hidden') + '><div class="cup-picker" role="group" aria-label="' + name + '選擇顏色">' +
        '<span>選擇顏色 <small>Color</small></span><b data-choice>' + escape(state.color || '') + '</b></div>' +
        '<div class="cup-colors">' + colors + '</div>' + engraving + '</div></section>'
    }).join('') + (quantity < 10 ? '<button class="cup-add" type="button" data-delta="1">＋ 再加一' + unit + '</button>' : '')
  }

  function showColor(card, product, color) {
    const url = product.colorImages?.find(entry => entry.color === color)?.url
    const gallery = card.querySelector('[data-photo-gallery]')
    if (!url || !gallery) return
    const index = framesOf(gallery).findIndex(frame => frame.querySelector('img')?.getAttribute('src') === url)
    if (index >= 0) selectPhoto(gallery, index)
  }

  function jump(node) {
    node?.focus({ preventScroll: true })
    node?.scrollIntoView({ block: 'center', behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' })
  }

  function checkChoices(form) {
    for (const card of form.querySelectorAll('.merch-product')) {
      const field = card.querySelector('[data-sku]')
      if (!field.disabled && (!field.value || !field.validity.valid)) { jump(field); return false }
      for (const row of card.querySelectorAll('[data-cup]')) {
        const missing = !row.querySelector('[data-color][aria-pressed="true"]')
        const blank = row.querySelector('[data-custom]')?.checked && !row.querySelector('[data-cup-text]').value.trim()
        if (!missing && !blank) continue
        if (row.querySelector('[data-editor]').hidden) row.querySelector('[data-edit]').click()
        const current = card.querySelector('[data-index="' + row.dataset.index + '"]')
        const input = current.querySelector(missing ? '[data-color]' : '[data-cup-text]')
        const hint = document.createElement('p')
        hint.className = 'cup-warning'
        hint.setAttribute('role','alert')
        hint.textContent = missing ? '請先選擇顏色 · Choose a color' : '請輸入兔名，或關閉雷雕開關 · Enter a name or turn off engraving'
        current.querySelector('.cup-warning')?.remove()
        current.querySelector('[data-editor]').prepend(hint)
        jump(input)
        return false
      }
    }
    if (!selected(form).length) {
      const input = form.querySelector('[data-sku]:not(:disabled)')
      if (input) {
        input.setCustomValidity('請至少選一件小物 · Select at least one item')
        jump(input)
        input.reportValidity()
        input.setCustomValidity('')
      }
      return false
    }
    return true
  }

  document.addEventListener('click', event => {
    const button = event.target.closest('#merch-form button[type="button"]')
    if (!button) return
    const form = button.form
    if (button.matches('[data-back]')) {
      const productField = [...form.querySelectorAll('[data-sku]')].find(node => node.dataset.sku === button.dataset.back)
      const card = productField.closest('.merch-product')
      const selector = '[data-index="' + button.dataset.number + '"]'
      const edit = card.querySelector(selector + ' [data-edit]')
      if (edit.getAttribute('aria-expanded') === 'false') edit.click()
      jump(card.querySelector(selector + ' [data-edit]'))
      return
    }
    if (button.matches('[data-review]')) {
      if (checkChoices(form)) {
        const title = form.querySelector('.merch-checkout h2')
        title.focus({preventScroll:true})
        title.scrollIntoView({block:'start'})
      }
      return
    }
    const card = button.closest('.merch-product')
    if (!card || !button.matches('[data-color],[data-delta],[data-edit],[data-copy],[data-remove]')) return
    const field = card.querySelector('[data-sku]')
    if (field.disabled) return
    const product = catalog.find(entry => entry.sku === field.dataset.sku)
    const row = button.closest('[data-cup]')
    if (button.matches('[data-color]')) {
      const color = button.dataset.color
      row.querySelectorAll('[data-color]').forEach(node => node.setAttribute('aria-pressed', String(node === button)))
      row.querySelector('[data-choice]').textContent = color
      row.querySelector('.cup-preview')?.style.setProperty('--tone', tint(color))
      row.querySelector('.cup-warning')?.remove()
      showColor(card, product, color)
      updateTotal(form)
      return
    }
    if (button.dataset.delta) {
      field.value = Math.max(0, Math.min(10, Number(field.value) + Number(button.dataset.delta)))
      updateTotal(form, field)
      if (button.classList.contains('cup-add')) jump(card.querySelector('[data-editor]:not([hidden]) [data-color]'))
      return
    }
    const container = card.querySelector('[data-cup-options]')
    const choices = readOptions(container)
    const index = Number(row.dataset.index)
    let active = index
    if (button.matches('[data-copy]')) {
      if (choices.length >= 10) return
      active = choices.length
      choices.push({ ...choices[index] })
    } else if (button.matches('[data-remove]')) {
      choices.splice(index, 1)
      active = Math.min(index, choices.length - 1)
    } else if (!row.querySelector('[data-editor]').hidden) {
      if (!choices[index].color || (choices[index].custom && !choices[index].engraving.trim())) {
        checkChoices(form)
        return
      }
      active = -1
    }
    field.value = choices.length
    drafts.set(product.sku, choices)
    container.hidden = !choices.length
    container.innerHTML = choices.length ? optionFields(product, choices.length, choices, active) : ''
    container.querySelectorAll('[data-cup]').forEach(fitProof)
    showColor(card, product, choices[active]?.color)
    updateTotal(form)
    const focus = container.querySelector('[data-index="' + (active < 0 ? index : active) + '"] [data-edit]') || field
    focus.focus({preventScroll:true})
    if (button.matches('[data-copy]') || focus.getBoundingClientRect().top < 65) jump(focus)
  })



  function basketMarkup(items) {
    return items.map((item) => {
      const urls = photoUrls(item)
      const customized = item.engraving || item.colors?.length
      const rows = Array.from({ length: customized ? item.quantity : 1 }, (_, index) => {
        const choice = item.customizations[index] || {}
        const matched = item.colorImages?.find(entry => entry.color === choice.color)?.url
        const url = urls.includes(matched) ? matched : urls[0]
        const label = item.engraving ? ' 杯' : ' 件'
        const thumbnail = '<div class="basket-thumb">' +
          (url ? '<img data-product-photo hidden alt="" src="' + escape(url) + '">' : '') +
          '<span>' + (url ? '示意圖' : '暫無圖') + '</span></div>'
        return '<div class="basket-row">' + thumbnail + '<div>' +
          (customized ? '<strong>第 ' + (index + 1) + label + ' · ' +
            (choice.color ? escape(choice.color) : '尚未選色') + '</strong>' :
            '<strong>' + escape(item.name) + '</strong>') +
          (item.engraving ? '<p>雷雕文字　<bdi data-basket-text data-standard="' + escape(defaults(item).text || '未填寫') + '">' + escape(choice.engraving?.trim() || defaults(item).text || '未填寫') + '</bdi></p>' : '') +
          (choice.color && !matched && url ? '<small>商品示意圖</small>' : '') +
          '</div>' + (customized ? '<button type="button" class="basket-edit" data-back="' + escape(item.sku) +
          '" data-number="' + index + '">編輯<br><small>Edit</small></button>' : '') + '</div>'
      })
      return '<li><div class="basket-heading"><strong>' + escape(item.name) + '</strong><span>數量 × ' +
        item.quantity + '</span></div>' + rows.join('') + '</li>'
    }).join('')
  }

  document.addEventListener('click', async event => {
    const button = event.target.closest('#merch-form [data-copy-bank]')
    if (!button) return
    const panel = button.closest('.transfer-info')
    const number = panel.querySelector('[data-bank-number]')
    const status = panel.querySelector('[data-bank-status]')
    try {
      await navigator.clipboard.writeText(number.textContent)
      status.textContent = '已複製收款帳號'
    } catch {
      const range = document.createRange()
      range.selectNodeContents(number)
      const selection = window.getSelection()
      selection.removeAllRanges()
      selection.addRange(range)
      status.textContent = '請手動複製收款帳號'
    }
  })

  function paymentFields() {
    return '<fieldset class="merch-payment"><legend>03　付款資訊 · Payment</legend><div class="payment-cards">' +
      [['', '稍後付款', 'Pay later'], ['transfer', '銀行轉帳', 'Transfer'], ['linepay', 'LINE Pay', '已付款']].map(([value,title,sub]) =>
        '<label><input type="radio" name="paymentMethod" value="' + value + '"' + (!value ? ' checked' : '') +
        '><span>' + title + '<small>' + sub + '</small></span></label>').join('') +
      '</div><div class="transfer-info" hidden><div>收款銀行　<strong>國泰世華銀行（013）</strong></div>' +
      '<div class="transfer-number"><strong data-bank-number>699511490107</strong>' +
      '<button type="button" data-copy-bank>複製帳號</button></div><small role="status" data-bank-status></small></div>' +
      '<p class="linepay-info" data-linepay-info hidden>可以LinePay給SXH3 GM(Jack)或財務（晶晶）</p>' +
      '<p class="privacy">已付款請登記付款資料，本站不會扣款。<br>For payment records only. No charge will be made here.</p><div class="merch-contact">' +
      '<div class="form-field" hidden><label for="merch-account-last5">轉出帳號後五碼 · Last 5 digits</label>' +
      '<input id="merch-account-last5" name="accountLast5" type="text" inputmode="numeric" pattern="[0-9]{5}" autocomplete="off" maxlength="5" disabled></div>' +
      '<div class="form-field" hidden><label for="merch-payment-date">付款日期 · Payment date</label>' +
      '<input id="merch-payment-date" name="paymentDate" type="date" max="' + SXH3.today() + '" disabled></div>' +
      '</div></fieldset>'
  }

  function fitProof(row) {
    const proof = row.querySelector('[data-proof]')
    if (!proof || !proof.offsetWidth) return
    proof.style.fontSize = '14px'
    for (let size = 13; size >= 5 && proof.scrollWidth > proof.clientWidth; size--) proof.style.fontSize = size + 'px'
  }

  function setupDock() {
    const form = document.querySelector('#merch-form')
    if (!form || !window.IntersectionObserver) return
    form.querySelectorAll('[data-cup]').forEach(fitProof)
    const dock = form.querySelector('.cup-dock')
    dockObserver = new IntersectionObserver(([entry]) => {
      dock.hidden = entry.isIntersecting || entry.boundingClientRect.top < 0
    })
    dockObserver.observe(form.querySelector('.merch-checkout'))
  }

  const shopUrl = 'https://sxh3.laurachou.com/#merch'
  const shopTitle = 'SXH3 超亂小物預購'
  const lineUrl = 'https://line.me/R/share?text=' + encodeURIComponent(shopTitle + '\n' + shopUrl)
  const icons = {
    share: 'M12 15V3m-5 5 5-5 5 5M5 11H3v10h18V11h-2',
    copy: 'M9 9h12v12H9zM5 15H3V3h12v2',
    qr: 'M3 3h6v6H3zM15 3h6v6h-6zM3 15h6v6H3zM15 15h2v2h-2zM21 15v3m-6 3h6',
    line: 'M21 11a9 7.5 0 1 0-10 7.4L10 22c5-2 11-6 11-11ZM8 11h.1m3.9 0h.1m3.9 0h.1',
    ig: 'M8 3h8q5 0 5 5v8q0 5-5 5H8q-5 0-5-5V8q0-5 5-5ZM16 12a4 4 0 1 1-8 0 4 4 0 1 1 8 0ZM17.5 6.5h.1',
    fb: 'M21 11.5A9 8.5 0 1 0 6 18v4l4-2a9 8.5 0 0 0 11-8.5ZM6.5 14l5-5 2 3 4-2.5-5 5-2-3Z'
  }
  const icon = name => '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linejoin="round" stroke-linecap="round"><path d="' + icons[name] + '"/></svg>'
  let shareDialog

  function openShare(qrOnly = false) {
    if (shareDialog?.open) return
    const dialog = document.createElement('dialog')
    shareDialog = dialog
    dialog.className = 'qr-dialog shop-share'
    dialog.setAttribute('aria-labelledby', 'shop-share-title')
    dialog.innerHTML = '<div class="qr-dialog-heading"><h2 id="shop-share-title">分享超亂小物預購</h2>' +
      '<button type="button" class="qr-close" aria-label="關閉分享" autofocus>×</button></div>' +
      '<div class="share-list">' +
      '<a target="_blank" rel="noopener noreferrer" href="' + lineUrl + '">' + icon('line') + '傳送給 LINE 好友</a>' +
      '<button type="button" data-copy-link>' + icon('copy') + '複製連結</button>' +
      '<button type="button" data-open-code>' + icon('qr') + '開啟 QR Code</button>' +
      '<a data-dm="Instagram" target="_blank" rel="noopener noreferrer" href="https://www.instagram.com/direct/inbox/">' + icon('ig') + 'Instagram 私訊</a>' +
      '<a data-dm="Messenger" target="_blank" rel="noopener noreferrer" href="https://www.facebook.com/messages/">' + icon('fb') + 'Facebook Messenger</a>' +
      (navigator.share ? '<button type="button" data-native>' + icon('share') + '更多分享方式</button>' : '') +
      '</div><div class="share-code" hidden><canvas class="qr-image" role="img" aria-label="超亂小物預購 QR Code"></canvas>' +
      '<p>掃碼開啟小物預購頁</p><a download="SXH3-merch-QR.png">下載 QR Code（PNG）</a>' +
      '<button type="button" data-back-share>返回分享選單</button></div>' +
      '<input type="text" readonly aria-label="小物預購網址" value="' + shopUrl + '">' +
      '<p class="qr-message" role="status"></p>'
    const list = dialog.querySelector('.share-list')
    const code = dialog.querySelector('.share-code')
    const message = dialog.querySelector('[role=status]')
    const url = dialog.querySelector('input')
    const hint = 'IG 和 Messenger 會先複製連結並開啟收件匣，再選擇朋友貼上送出。'
    function showCode(visible) {
      list.hidden = visible
      code.hidden = !visible
      message.textContent = visible ? '' : hint
      if (visible) {
        const canvas = code.querySelector('canvas')
        const download = code.querySelector('a')
        try {
          drawQr(canvas, shopUrl, 32)
          download.href = canvas.toDataURL('image/png')
        } catch {
          canvas.hidden = download.hidden = code.querySelector('p').hidden = true
          message.textContent = '無法產生 QR Code，請改用上方連結。'
        }
      }
      if (dialog.open) dialog.querySelector(visible ? '[data-back-share]' : '[data-open-code]').focus()
    }
    function selectLink() { url.focus(); url.select() }
    url.addEventListener('click', selectLink)
    dialog.querySelector('.qr-close').onclick = () => dialog.close()
    dialog.querySelector('[data-open-code]').onclick = () => showCode(true)
    dialog.querySelector('[data-back-share]').onclick = () => showCode(false)
    dialog.querySelector('[data-native]')?.addEventListener('click', async () => {
      try { await navigator.share({ title: shopTitle, url: shopUrl }) }
      catch (error) { if (error.name !== 'AbortError') message.textContent = '請改用複製連結。' }
    })
    for (const button of dialog.querySelectorAll('[data-copy-link], [data-dm]')) {
      button.addEventListener('click', async event => {
        const dm = button.dataset.dm
        if (dm && button.dataset.ready) { delete button.dataset.ready; return }
        event.preventDefault()
        try {
          await navigator.clipboard.writeText(shopUrl)
          message.textContent = dm ? '已複製，請選擇朋友並貼上連結。' : '已複製小物預購連結！'
          if (dm) {
            button.dataset.ready = 'yes'
            button.click()
          }
        } catch {
          selectLink()
          if (dm) button.dataset.ready = 'yes'
          message.textContent = '請手動複製上方網址' + (dm ? '，再按一次開啟 ' + dm + '。' : '。')
        }
      })
    }
    dialog.addEventListener('close', () => { dialog.remove(); if (shareDialog === dialog) shareDialog = null }, {once:true})
    document.body.append(dialog)
    showCode(qrOnly)
    dialog.showModal()
  }
  document.addEventListener('click', event => {
    if (event.target.closest('[data-share-shop]')) openShare()
  })



  function markup() {
    clearTimeout(saleTimer)
    dockObserver?.disconnect()
    revision += 1
    const heading = '<section class="shell section merch-page"><div class="page-heading">' +
      '<h1>超亂小物預購</h1><span class="shop-tag">SXH3 / PREORDER</span>' +
      '<button type="button" class="share-shop" aria-haspopup="dialog" data-share-shop>' + icon('share') + '分享</button></div>'
    const demoNote = isDemo ? '<p class="demo-note">預覽模式・商品與顏色為範例，送出不會建立正式預購。</p>' : ''
    if (state==='new' || state==='loading') return heading + '<div class="notice" role="status">正在讀取商品…</div></section>'
    if (state==='error') return heading + '<div class="notice" role="alert">目前無法取得商品。 <button class="button secondary" type="button" data-merch-retry>重新讀取</button></div></section>'
    if (receipt) {
      return heading + demoNote + '<div class="form-card success" id="merch-receipt" tabindex="-1" role="status">' +
        '<div class="cheers" aria-hidden="true"><img alt="" src="' + escape(document.querySelector('.brand img')?.src || '') + '"><span>🍻</span></div>' +
        '<h2>ON ON！' + (isDemo ? '試玩預購完成' : '預購已登記') + '</h2><p>Your preorder has been received!</p><p>商品合計 ' + priceLabel(receipt.total) +
        '</p>' + (receipt.engravingTotal > 0 ? '<p>雷雕加價 ' + priceLabel(receipt.engravingTotal) + '</p>' : '') +
        '<p>預購編號 ' + escape(receipt.orderId) + '</p>' +
        (isDemo && receipt.items ? '<ul class="merch-receipt-options">' + receipt.items.map((item) =>
          '<li>' + escape(item.name) + ' × ' + item.quantity + (item.customizations.length ? '<ul>' +
            item.customizations.map((choice, index) => '<li>第 ' + (index + 1) + (item.engraving ? ' 杯' : ' 件') +
              '：' + escape(choice.color) + (item.engraving ? ' · ' +
              (choice.engraving ? '雷雕「' + escape(choice.engraving) + '」' : '不雷雕') : '') + '</li>').join('') +
            '</ul>' : '') + '</li>'
        ).join('') + '</ul>' : '') + '<button type="button" class="button secondary" data-merch-new>重新選購</button></div></section>'
    }
    if (catalog.length === 0) return heading + '<div class="notice">目前沒有開放預購的小物。</div></section>'
    queueMicrotask(startSaleTimers)
    queueMicrotask(setupDock)
    orderId ??= newOrderId()
    const startingProduct = catalog.length === 1 ? catalog.find((product) => product.engraving && product.colors?.length) : undefined
    const startingItems = startingProduct ? [{ ...startingProduct, quantity: 1, customizations: drafts.get(startingProduct.sku) || [] }] : []
    startingItems.forEach(item => { item.customizations = item.customizations.slice(0, 1).map(choice => ({...choice, engraving: choice.custom ? choice.engraving : ''})) })
    const initialPricing = SXH3.preorderPricing(startingItems, engravingFee)
    return heading + demoNote + '<form id="merch-form" novalidate>' +
      '<div class="merch-grid' + (catalog.length > 1 ? ' merch-multiple' : '') + '">' + catalog.map((product, index) => card(product, index, startingProduct?.sku)).join('') + '</div>' +
      '<div class="form-card merch-checkout"><h2 tabindex="-1">01　確認預購 · Review</h2>' +
      '<ul class="merch-basket" id="merch-basket" aria-label="已選品項"' +
      (startingProduct ? '>' + basketMarkup(startingItems) : ' hidden>') + '</ul>' +
      '<p class="privacy" id="merch-engraving-total"' + (initialPricing.engravingTotal ? '' : ' hidden') + '>雷雕加價 <strong>' +
      priceLabel(initialPricing.engravingTotal) + '</strong></p>' +
      '<p class="merch-total">合計 Total <strong id="merch-total" aria-live="polite">' + priceLabel(initialPricing.total) + '</strong></p>' +
      '<h2>02　訂購人資料 · Contact</h2><div class="merch-contact"><div class="form-field"><label for="merch-name">姓名 Name</label>' +
      '<input id="merch-name" name="name" autocomplete="name" required maxlength="60"></div>' +
      '<div class="form-field"><label for="merch-phone">電話 Phone</label>' +
      '<input id="merch-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" required maxlength="35"></div>' +
      '<div class="form-field merch-email"><label for="merch-email">Email（選填）</label>' +
      '<input id="merch-email" name="email" type="email" inputmode="email" autocomplete="email" maxlength="254"></div></div>' +
      (acceptsPayment ? paymentFields() : '') +
      '<p class="privacy">送出後由主辦方聯絡確認。<br>We’ll contact you to confirm your order.</p><p class="form-error" id="merch-error" role="alert"></p>' +
      '<button class="button primary submit" type="submit">送出預購 · Submit</button></div>' +
      '<div class="cup-dock" hidden><div><small>共 <span data-count>' + startingItems.length + '</span> 件</small><strong data-amount>' +
      priceLabel(initialPricing.total) + '</strong></div><button type="button" data-review>確認預購 →</button></div></form></section>'
  }

  function selected(form) {
    return Array.from(form.querySelectorAll('[data-sku]'))
      .filter((field) => field.value !== '' && Number(field.value) !== 0)
      .map((field) => ({
        sku: field.dataset.sku, quantity: Number(field.value),
        customizations: readOptions(field.closest('.merch-product').querySelector('[data-cup-options]'))
          .map(choice => ({color: choice.color, engraving: choice.custom ? choice.engraving : ''})),
      }))
  }

  function updateTotal(form, field, textOnly = false) {
    const bySku = new Map(catalog.map((product) => [product.sku, product]))
    if (field) {
      const product = bySku.get(field.dataset.sku)
      refreshOptions(field, product)
      const card = field.closest('.merch-product')
      const picked = card.querySelector('[data-editor]:not([hidden]) [data-color][aria-pressed=true]')
      if (picked) showColor(card, product, picked.dataset.color)
    }
    const basket = selected(form).filter(({ quantity }) => Number.isInteger(quantity) && quantity > 0 && quantity <= 10)
    const items = basket.map((item) => ({ ...bySku.get(item.sku), ...item }))
    if (field) field.closest('.merch-product').querySelectorAll('[data-cup]').forEach(fitProof)
    const pricing = SXH3.preorderPricing(items, engravingFee)
    for (const input of form.querySelectorAll('[data-sku]')) {
      const stepper = input.parentElement
      stepper.firstElementChild.disabled = input.disabled || Number(input.value) <= 0
      stepper.lastElementChild.disabled = input.disabled || Number(input.value) >= 10
    }
    form.querySelector('[data-count]').textContent = items.reduce((total,item) => total + item.quantity, 0)
    form.querySelector('[data-amount]').textContent = priceLabel(pricing.total)
    const surcharge = form.querySelector('#merch-engraving-total')
    surcharge.hidden = !pricing.engravingTotal
    surcharge.querySelector('strong').textContent = priceLabel(pricing.engravingTotal)
    const list = form.querySelector('#merch-basket')
    if (textOnly) {
      const choices = items.filter(item => item.engraving).flatMap(item => item.customizations)
      list.querySelectorAll('[data-basket-text]').forEach((node, index) => {
        node.textContent = choices[index]?.engraving.trim() || node.dataset.standard
      })
    } else {
      list.innerHTML = basketMarkup(items)
    }
    list.hidden = !basket.length
    form.querySelector('#merch-total').textContent = priceLabel(pricing.total)
  }

  async function submit(form) {
    const button = form.querySelector('button[type="submit"]')
    if (button.disabled || !checkChoices(form)) return
    const version = revision
    const message = form.querySelector('#merch-error')
    const details = { orderId, ...Object.fromEntries(new FormData(form)), items: selected(form) }
    const { errors, value } = SXH3.validatePreorder(details, catalog, Date.now(), engravingFee)
    const issue = errors.items || errors.name || errors.phone || errors.email || errors.payment
    if (issue) { message.textContent = issue; return }

    message.textContent = ''
    button.disabled = true
    button.textContent = '送出中…'
    form.inert = true
    try {
      const result = isDemo ? { ok: true, orderId: value.orderId, total: value.total, engravingTotal: value.engravingTotal, items: value.items } :
        await request('submitPreorder', { ...details, quotedTotal: value.total, quotedEngraving: value.engravingTotal })
      if (revision !== version) return
      if (!result?.ok) {
        message.textContent = result?.message || '暫時無法完成預購，請稍後再試。'
        return
      }
      receipt = result
      update()
      document.querySelector('#merch-receipt')?.focus()
    } catch {
      if (revision === version) message.textContent = '暫時無法完成預購，請稍後再試。'
    } finally {
      form.inert = false
      button.disabled = false
      button.textContent = '送出預購 · Submit'
    }
  }

  function reset() {
    receipt = undefined
    orderId = undefined
    drafts.clear()
    update()
  }
  return { openShare, load, markup, updateTotal, submit, reset, leave: () => { clearTimeout(saleTimer); shareDialog?.close(); dockObserver?.disconnect(); revision += 1; viewer?.dialog.close() } }
}
