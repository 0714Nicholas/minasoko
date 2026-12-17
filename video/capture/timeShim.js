// ページより先に読み込む、仮の時計。
// アプリの時間（Date.now・performance.now・タイマー・requestAnimationFrame・CSS のアニメーション）を
// 撮る側が 1 コマずつ進める。だからコマは、本物のアプリが 30 コマ/秒で動いたときと同じになる。
// __jump(ms) は Date.now だけを先へ進める（テストのときと同じ、時計を早める操作）。
;(() => {
  const realDateNow = Date.now.bind(Date)
  const realPerfNow = performance.now.bind(performance)
  const dateBase = realDateNow()
  const perfBase = realPerfNow()
  let vnow = 0 // 仮の経過時間（ms）
  let jump = 0 // Date.now に足す分

  Date.now = () => dateBase + vnow + jump
  performance.now = () => perfBase + vnow
  const RealDate = Date
  // new Date() も仮の時計に合わせる
  // eslint-disable-next-line no-global-assign
  Date = class extends RealDate {
    constructor(...args) {
      if (args.length === 0) super(RealDate.now())
      else super(...args)
    }
    static now() { return RealDate.now() }
  }

  let nextId = 1
  const timers = new Map()
  const schedule = (fn, ms, args, repeat) => {
    const id = nextId++
    const delay = Math.max(0, Number(ms) || 0)
    timers.set(id, { fn, args, due: vnow + delay, every: repeat ? Math.max(1, delay) : 0 })
    return id
  }
  window.setTimeout = (fn, ms, ...args) => schedule(fn, ms, args, false)
  window.setInterval = (fn, ms, ...args) => schedule(fn, ms, args, true)
  window.clearTimeout = (id) => { timers.delete(id) }
  window.clearInterval = (id) => { timers.delete(id) }

  let frames = new Map()
  window.requestAnimationFrame = (cb) => { const id = nextId++; frames.set(id, cb); return id }
  window.cancelAnimationFrame = (id) => { frames.delete(id) }

  const run = (fn, args) => {
    try { typeof fn === 'function' ? fn(...(args || [])) : (0, eval)(String(fn)) } catch (e) { console.error(e) }
  }

  const tracked = new Map()
  const stepAnimations = () => {
    for (const a of document.getAnimations()) {
      if (!tracked.has(a)) {
        tracked.set(a, vnow - (Number(a.currentTime) || 0))
        a.pause()
      }
      const start = tracked.get(a)
      const end = a.effect?.getComputedTiming().endTime
      const t = vnow - start
      if (typeof end === 'number' && Number.isFinite(end) && t >= end) {
        a.finish()
        tracked.delete(a)
      } else {
        a.currentTime = t
      }
    }
  }

  // 仮の時計を ms 進める。そのあいだに期限の来たタイマーを順に動かし、最後に 1 コマ描く
  window.__advance = (ms) => {
    const target = vnow + ms
    for (;;) {
      let soonest = null
      for (const [id, t] of timers) if (t.due <= target && (!soonest || t.due < soonest[1].due)) soonest = [id, t]
      if (!soonest) break
      const [id, t] = soonest
      vnow = Math.max(vnow, t.due)
      if (t.every) t.due += t.every
      else timers.delete(id)
      run(t.fn, t.args)
    }
    vnow = target
    stepAnimations()
    const due = frames
    frames = new Map()
    const ts = performance.now()
    for (const cb of due.values()) run(cb, [ts])
  }
  window.__jump = (ms) => { jump += ms }
  window.__clock = () => ({ vnow, jump, date: Date.now() })
})()
