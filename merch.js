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

export function createMerch({ isDemo, request, escape, update }) {
  let catalog = []
  let acceptsPayment = false
  let engravingFee = 0
  let receipt
  let state = 'new'
  let orderId
  let revision = 0
  const drafts = new Map()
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
    if (event.target.matches('#merch-form [data-cup-text]')) updateTotal(event.target.form, null, true)
  })
  document.addEventListener('change', (event) => {
    const field = event.target
    if (field.matches('#merch-form [data-cup-color]')) {
      updateTotal(field.form)
      const card = field.closest('.merch-product')
      const sku = card.querySelector('[data-sku]').dataset.sku
      const product = catalog.find((entry) => entry.sku === sku)
      const image = product?.colorImages?.find(({ color }) => color === field.value)
      const gallery = card.querySelector('[data-photo-gallery]')
      if (image && gallery) {
        const index = framesOf(gallery).findIndex((frame) => frame.querySelector('img')?.getAttribute('src') === image.url)
        if (index >= 0) selectPhoto(gallery, index)
      }
      return
    }
    if (field.id !== 'merch-payment-method') return
    const form = event.target.form
    const transfer = event.target.value === 'transfer'
    const paid = !!event.target.value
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
    return '<details class="merch-description"><summary>商品說明 <span>Product details</span></summary>' +
      '<div class="merch-description-copy">' + copy + '</div></details>'
  }

  function card(product, index, startingSku) {
    const personalized = product.engraving || product.colors?.length
    const canOrder = !personalized || product.colors?.length > 0
    const initialQuantity = canOrder && product.sku === startingSku ? 1 : 0
    const hasGallery = isDemo || personalized || product.imageUrls?.length || product.imageUrl || product.colorImages?.length
    const art = hasGallery ? photo(product) :
      '<div class="merch-art merch-art-' + index % 3 + '" aria-hidden="true"><span>SXH3</span><small>' + escape(product.sku) + '</small></div>'
    return '<article class="merch-product' + (hasGallery ? ' has-customizations' : '') + '">' + art +
      '<div class="merch-product-body"><h2>' + escape(product.name) + '</h2><p class="merch-price">' +
      priceLabel(product.price) + '</p>' +
      '<label class="merch-quantity">數量 <input type="number" inputmode="numeric" min="0" max="10" step="1" value="' + initialQuantity + '" ' +
      'data-sku="' + escape(product.sku) + '" aria-label="' + escape(product.name) + '預購數量"' +
      (canOrder ? '' : ' disabled') + '></label>' +
      (canOrder ? '<div data-cup-options' + (initialQuantity || product.engraving ?
        '>' + optionFields(product, Math.max(1, initialQuantity), drafts.get(product.sku) || []) : ' hidden>') + '</div>' :
        '<p class="privacy">顏色待公布。</p>') +
      (canOrder && product.engraving && !startingSku ? '<p class="privacy merch-zero-note">數量為 0 時不會加入預購。</p>' : '') + '</div>' +
      descriptionBlock(product.description) + '</article>'
  }

  const readOptions = (container) => Array.from(container?.querySelectorAll('[data-cup]') || []).map((row) => ({
    color: row.querySelector('[data-cup-color]')?.value || '',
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
    container.hidden = !Number.isInteger(quantity) || quantity < (product.engraving ? 0 : 1) || quantity > 10
    if (container.hidden) { container.innerHTML = ''; return }
    container.innerHTML = optionFields(product, Math.max(1, quantity), saved)
  }

  function optionFields(product, quantity, saved) {
    const label = product.engraving ? '杯' : '件'
    return Array.from({ length: quantity }, (_, index) => {
      const state = saved[index] || { color: '', engraving: '' }
      const options = product.colors.map((color) => '<option value="' + escape(color) + '"' +
        (state.color === color ? ' selected' : '') + '>' + escape(color) + '</option>').join('')
      const engraving = !product.engraving ? '' : '<label>客製化文字（兔名 Hash Name） <input type="text" data-cup-text maxlength="' + SXH3.engravingLimit + '" ' +
        'placeholder="例如 ON ON，可留白" value="' + escape(state.engraving) + '"></label>'
      return '<fieldset class="merch-option" data-cup><legend>第 ' + (index + 1) + ' ' + label + '</legend>' +
        '<label>選擇顏色 <select data-cup-color required><option value="">請選擇顏色</option>' + options +
        '</select></label>' + engraving + '</fieldset>'
    }).join('') + (product.engraving ? '<p class="privacy">每杯可刻一行，最多 ' + SXH3.engravingLimit + ' 字。' +
      (engravingFee ? '填寫雷雕文字每杯加 ' + priceLabel(engravingFee) + '。' : '') + '</p>' : '')
  }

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
          (item.engraving ? '<p>雷雕文字　<bdi data-basket-text>' + escape(choice.engraving?.trim() || '未填寫') + '</bdi></p>' : '') +
          (choice.color && !matched && url ? '<small>商品示意圖</small>' : '') +
          '</div></div>'
      })
      return '<li><div class="basket-heading"><strong>' + escape(item.name) + '</strong><span>數量 × ' +
        item.quantity + '</span></div>' + rows.join('') + '</li>'
    }).join('')
  }

  function paymentFields() {
    return '<fieldset class="merch-payment"><legend>付款資料（選填）</legend><div class="merch-contact">' +
      '<div class="form-field"><label for="merch-payment-method">付款方式</label>' +
      '<select id="merch-payment-method" name="paymentMethod"><option value="">尚未付款</option>' +
      '<option value="transfer">轉帳</option><option value="linepay">LINE Pay</option></select></div>' +
      '<div class="form-field" hidden><label for="merch-account-last5">轉出帳號後五碼</label>' +
      '<input id="merch-account-last5" name="accountLast5" type="text" inputmode="numeric" pattern="[0-9]{5}" autocomplete="off" maxlength="5" disabled></div>' +
      '<div class="form-field" hidden><label for="merch-payment-date">付款日期</label>' +
      '<input id="merch-payment-date" name="paymentDate" type="date" max="' + SXH3.today() + '" disabled></div>' +
      '</div></fieldset>'
  }

  function markup() {
    revision += 1
    const heading = '<section class="shell section merch-page"><div class="page-heading">' +
      '<h1>超亂小物預購</h1></div>'
    const demoNote = isDemo ? '<p class="demo-note">預覽模式・商品與顏色為範例，送出不會建立正式預購。</p>' : ''
    if (state==='new' || state==='loading') return heading + '<div class="notice" role="status">正在讀取商品…</div></section>'
    if (state==='error') return heading + '<div class="notice" role="alert">目前無法取得商品。 <button class="button secondary" type="button" data-merch-retry>重新讀取</button></div></section>'
    if (receipt) {
      return heading + demoNote + '<div class="form-card success" id="merch-receipt" tabindex="-1" role="status">' +
        '<h2>' + (isDemo ? '試玩預購完成' : '預購已登記') + '</h2><p>商品合計 ' + priceLabel(receipt.total) +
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
    orderId ??= newOrderId()
    const startingProduct = catalog.length === 1 ? catalog.find((product) => product.engraving && product.colors?.length) : undefined
    const startingItems = startingProduct ? [{ ...startingProduct, quantity: 1, customizations: drafts.get(startingProduct.sku) || [] }] : []
    const initialPricing = SXH3.preorderPricing(startingItems, engravingFee)
    return heading + demoNote + '<form id="merch-form" novalidate>' +
      '<div class="merch-grid' + (catalog.length > 1 ? ' merch-multiple' : '') + '">' + catalog.map((product, index) => card(product, index, startingProduct?.sku)).join('') + '</div>' +
      '<div class="form-card merch-checkout"><h2>確認預購</h2>' +
      '<ul class="merch-basket" id="merch-basket" aria-label="已選品項"' +
      (startingProduct ? '>' + basketMarkup(startingItems) : ' hidden>') + '</ul>' +
      '<p class="privacy" id="merch-engraving-total"' + (initialPricing.engravingTotal ? '' : ' hidden') + '>雷雕加價 <strong>' +
      priceLabel(initialPricing.engravingTotal) + '</strong></p>' +
      '<p class="merch-total">合計 <strong id="merch-total" aria-live="polite">' + priceLabel(initialPricing.total) + '</strong></p>' +
      '<div class="merch-contact"><div class="form-field"><label for="merch-name">姓名</label>' +
      '<input id="merch-name" name="name" autocomplete="name" required maxlength="60"></div>' +
      '<div class="form-field"><label for="merch-phone">電話</label>' +
      '<input id="merch-phone" name="phone" type="tel" inputmode="tel" autocomplete="tel" required maxlength="35"></div>' +
      '<div class="form-field merch-email"><label for="merch-email">Email（選填）</label>' +
      '<input id="merch-email" name="email" type="email" inputmode="email" autocomplete="email" maxlength="254"></div></div>' +
      (acceptsPayment ? paymentFields() : '') +
      '<p class="privacy">送出後由主辦方聯絡確認。</p><p class="form-error" id="merch-error" role="alert"></p>' +
      '<button class="button primary submit" type="submit">送出預購</button></div></form></section>'
  }

  function selected(form) {
    return Array.from(form.querySelectorAll('[data-sku]'))
      .filter((field) => field.value !== '' && Number(field.value) !== 0)
      .map((field) => ({
        sku: field.dataset.sku, quantity: Number(field.value),
        customizations: readOptions(field.closest('.merch-product').querySelector('[data-cup-options]')),
      }))
  }

  function updateTotal(form, field, textOnly = false) {
    const bySku = new Map(catalog.map((product) => [product.sku, product]))
    if (field) refreshOptions(field, bySku.get(field.dataset.sku))
    const basket = selected(form).filter(({ quantity }) => Number.isInteger(quantity) && quantity > 0 && quantity <= 10)
    const items = basket.map((item) => ({ ...bySku.get(item.sku), ...item }))
    const pricing = SXH3.preorderPricing(items, engravingFee)
    const surcharge = form.querySelector('#merch-engraving-total')
    surcharge.hidden = !pricing.engravingTotal
    surcharge.querySelector('strong').textContent = priceLabel(pricing.engravingTotal)
    const list = form.querySelector('#merch-basket')
    if (textOnly) {
      const choices = items.filter(item => item.engraving).flatMap(item => item.customizations)
      list.querySelectorAll('[data-basket-text]').forEach((node, index) => {
        node.textContent = choices[index]?.engraving.trim() || '未填寫'
      })
    } else {
      list.innerHTML = basketMarkup(items)
    }
    list.hidden = !basket.length
    form.querySelector('#merch-total').textContent = priceLabel(pricing.total)
  }

  async function submit(form) {
    const button = form.querySelector('button[type="submit"]')
    if (button.disabled) return
    const version = revision
    const message = form.querySelector('#merch-error')
    const details = { orderId, ...Object.fromEntries(new FormData(form)), items: selected(form) }
    const { errors, value } = SXH3.validatePreorder(details, catalog, Date.now(), engravingFee)
    const issue = errors.items || errors.name || errors.phone || errors.email || errors.payment
    if (issue) { message.textContent = issue; return }

    message.textContent = ''
    button.disabled = true
    button.textContent = '送出中…'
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
      button.disabled = false
      button.textContent = '送出預購'
    }
  }

  function reset() {
    receipt = undefined
    orderId = undefined
    drafts.clear()
    update()
  }
  return { load, markup, updateTotal, submit, reset, leave: () => { revision += 1; viewer?.dialog.close() } }
}
