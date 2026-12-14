export const SXH3 = (() => {
  const DAY = 86400000
  const OFFSET = 8 * 3600000
  const runId = (value) => String(value ?? '').trim().replace(/^#\s*/, '')
  const idPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,29}$/
  const isoDay = (value) => {
    if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return ''
    const timestamp = Date.parse(value + 'T00:00:00Z')
    return Number.isFinite(timestamp) && new Date(timestamp).toISOString().slice(0, 10) === value ? value : ''
  }
  const today = (now = Date.now()) => new Date(now + OFFSET).toISOString().slice(0, 10)
  const addDays = (day, offset) => new Date(Date.parse(day) + offset * DAY).toISOString().slice(0, 10)
  const runDate = (value) => {
    const parts = /^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[ T](\d{1,2}):(\d{2})(?::\d{2})?)?$/.exec(String(value).trim())
    if (!parts) return null
    const [, year, month, day, hours, minutes] = parts
    const date = isoDay(year + '-' + month.padStart(2, '0') + '-' + day.padStart(2, '0'))
    if (!date || (hours !== undefined && (Number(hours) > 23 || Number(minutes) > 59))) return null
    return { date, time: hours === undefined ? '' : hours.padStart(2, '0') + ':' + minutes }
  }
  function sortRuns(runs, now = Date.now()) {
    const day = today(now)
    const key = (run) => run.date + 'T' + (run.time || '00:00')
    const compare = (a, b) => key(a).localeCompare(key(b)) || a.id.localeCompare(b.id, 'en', { numeric: true })
    const upcoming = runs.filter((run) => run.date >= day).sort(compare)
    const past = runs.filter((run) => run.date < day).sort((a, b) => compare(b, a))
    return { upcoming, past }
  }
  function normalizePhone(value) {
    if (typeof value !== 'string' || value.length > 35 || !/^[+0-9().\s-]+$/.test(value.trim())) return ''
    let phone = value.trim().replace(/[().\s-]/g, '')
    if (phone.startsWith('00')) phone = '+' + phone.slice(2)
    if (/^\+886[2-9]\d{7,8}$/.test(phone)) phone = '0' + phone.slice(4)
    return /^\+?\d{7,15}$/.test(phone) ? phone : ''
  }
  function validateCheckIn(payload, now = Date.now()) {
    const string = (key) => typeof payload?.[key] === 'string' ? payload[key].trim() : ''
    const id = runId(string('runId'))
    const name = string('name')
    const phone = normalizePhone(string('phone'))
    const birthday = isoDay(string('birthday'))
    const errors = {}
    if (!idPattern.test(id)) errors.runId = '請重新選擇跑次。'
    if (!name || name.length > 60 || /[\u0000-\u001f\u007f]/.test(name)) errors.name = '請輸入 1 至 60 個字的姓名。'
    if (!phone) errors.phone = '請輸入有效的電話號碼，例如 0912 345 678。'
    if (!birthday || birthday < '1900-01-01' || birthday > today(now)) errors.birthday = '請輸入有效生日，日期不可晚於今天。'
    return { errors, value: { runId: id, name, phone, birthday } }
  }
  const engravingLimit = 24
  const engravingFee = 100
  const isWineCup = (sku, name) => String(sku).toUpperCase() === 'WINECUP' || String(name).includes('不鏽鋼紅酒杯')
  function preorderPricing(items, fee = engravingFee) {
    const engravingTotal = items.reduce((sum, item) => sum + (item.engraving ?
      item.customizations.slice(0, item.quantity).filter((choice) => choice.engraving.trim()).length * fee : 0), 0)
    const total = items.some((item) => item.price === null) ? null :
      items.reduce((sum, item) => sum + item.price * item.quantity, engravingTotal)
    return { total, engravingTotal }
  }

  function validatePreorder(payload, products, now = Date.now(), fee = engravingFee) {
    const text = (key) => typeof payload?.[key] === 'string' ? payload[key].trim() : ''
    const orderId = text('orderId')
    const name = text('name')
    const phone = normalizePhone(text('phone'))
    const email = text('email')
    const errors = {}
    if (!/^[A-F0-9]{24}$/.test(orderId)) errors.items = '請重新開啟預購頁。'
    if (!name || name.length > 60 || /[\u0000-\u001f\u007f]/.test(name)) errors.name = '請輸入 1 至 60 個字的姓名。'
    if (!phone) errors.phone = '請輸入有效的電話號碼。'
    if (email && (email.length > 254 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) errors.email = '請輸入有效的 Email。'

    const method = text('paymentMethod')
    const accountLast5 = text('accountLast5')
    const paymentDate = isoDay(text('paymentDate'))
    let payment = null
    if (method) {
      if (method !== 'transfer' && method !== 'linepay') errors.payment = '請選擇轉帳或 LINE Pay。'
      else if (method === 'transfer' && !/^\d{5}$/.test(accountLast5)) errors.payment = '請輸入轉出帳號後 5 碼。'
      else if (!paymentDate || paymentDate > today(now)) errors.payment = '請輸入付款日期，日期不可晚於今天。'
      else payment = { method: method === 'transfer' ? '轉帳' : 'LINE Pay', accountLast5: method === 'transfer' ? accountLast5 : '', date: paymentDate }
    } else if (accountLast5 || text('paymentDate')) {
      errors.payment = '請先選擇付款方式。'
    }

    const items = []
    const requested = payload?.items
    if (!Array.isArray(requested) || requested.length === 0 || requested.length > 30) {
      errors.items = errors.items || '請至少選一件小物。'
    } else {
      const catalog = new Map(products.map((product) => [product.sku, product]))
      const used = new Set()
      for (const item of requested) {
        const product = catalog.get(item?.sku)
        const quantity = item?.quantity
        if (!product || used.has(product.sku) || !Number.isInteger(quantity) || quantity < 1 || quantity > 10) {
          errors.items = '有商品或數量已變更，請確認每個品項的數量為 1 至 10。'
          break
        }
        used.add(product.sku)
        const colors = product.colors || []
        const personalized = !!product.engraving || colors.length > 0
        let customizations = []
        if (personalized) {
          if (!colors.length || !Array.isArray(item.customizations) || item.customizations.length !== quantity) {
            errors.items = '請確認每件商品的顏色和客製選項。'
            break
          }
          customizations = item.customizations.map((entry, index) => {
            const color = typeof entry?.color === 'string' ? entry.color.trim() : ''
            const engraving = typeof entry?.engraving === 'string' ? entry.engraving.trim() : ''
            if (!colors.includes(color)) errors.items = errors.items || product.name + '：請選擇第 ' + (index + 1) + ' 件的顏色。'
            if (/[\u0000-\u001f\u007f]/.test(engraving) || engraving.length > engravingLimit || (!product.engraving && engraving)) {
              errors.items = errors.items || '雷雕文字請填單行，最多 ' + engravingLimit + ' 字。'
            }
            return { color, engraving }
          })
          if (errors.items) break
        } else if (item.customizations?.length) {
          errors.items = '有商品的客製選項已變更，請重新選擇。'
          break
        }
        items.push({ sku: product.sku, name: product.name, price: product.price, quantity, engraving: !!product.engraving, customizations })
      }
    }
    const pricing = preorderPricing(items, fee)
    return { errors, value: { orderId, name, phone, email, items, payment, ...pricing } }
  }
  return Object.freeze({ isoDay, today, addDays, runDate, sortRuns, normalizePhone, validateCheckIn, validatePreorder, preorderPricing, isWineCup, engravingLimit, engravingFee, runId, idPattern })
})()
