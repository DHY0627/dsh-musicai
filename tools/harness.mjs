// Minimal React stand-in + renderer to exercise client.js end-to-end.
import fs from 'node:fs'

const winMap = new Map()
const winTarget = {
  addEventListener(name, handler) {
    if (!winMap.has(name)) winMap.set(name, [])
    winMap.get(name).push(handler)
  },
  removeEventListener(name, handler) {
    winMap.set(name, (winMap.get(name) || []).filter((item) => item !== handler))
  },
}

const store = new Map()
globalThis.window = Object.assign(winTarget, {
  devicePixelRatio: 1,
  AudioContext: undefined,
  localStorage: {
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => store.set(key, String(value)),
    removeItem: (key) => store.delete(key),
  },
  setTimeout,
  clearTimeout,
  setInterval,
  clearInterval,
  requestAnimationFrame: (fn) => setTimeout(() => fn(Date.now()), 16),
  cancelAnimationFrame: (id) => clearTimeout(id),
})

globalThis.document = {
  getElementById: () => null,
  head: { appendChild() {} },
  hidden: false,
  createElement(tag) {
    if (tag === 'canvas') return { width: 0, height: 0, style: {}, getContext: () => null }
    return { tag, style: {}, appendChild() {} }
  },
}

// ---------------- 假 Web Audio（导出离线渲染要能跑） ----------------
function fakeParam(value) {
  return {
    value,
    setValueAtTime(next) {
      this.value = next
      return this
    },
    linearRampToValueAtTime(next) {
      this.value = next
      return this
    },
    exponentialRampToValueAtTime(next) {
      this.value = next
      return this
    },
    setTargetAtTime(next) {
      this.value = next
      return this
    },
  }
}

function fakeBuffer(channels, length, rate) {
  const data = []
  for (let index = 0; index < channels; index += 1) data.push(new Float32Array(length))
  return {
    numberOfChannels: channels,
    length,
    sampleRate: rate,
    duration: length / rate,
    getChannelData: (channel) => data[channel],
  }
}

class FakeNode {
  connect(target) {
    return target
  }
  disconnect() {}
}

class FakeContext {
  constructor(options) {
    const opts = options || {}
    this.sampleRate = opts.sampleRate || 44100
    this.currentTime = 0
    this.destination = new FakeNode()
  }
  createGain() {
    const node = new FakeNode()
    node.gain = fakeParam(1)
    return node
  }
  createOscillator() {
    const node = new FakeNode()
    node.type = 'sine'
    node.frequency = fakeParam(440)
    node.detune = fakeParam(0)
    node.start = () => {}
    node.stop = () => {}
    return node
  }
  createBiquadFilter() {
    const node = new FakeNode()
    node.type = 'lowpass'
    node.frequency = fakeParam(1000)
    node.Q = fakeParam(1)
    return node
  }
  createBufferSource() {
    const node = new FakeNode()
    node.buffer = null
    node.playbackRate = fakeParam(1)
    node.loop = false
    node.loopStart = 0
    node.loopEnd = 0
    node.start = () => {}
    node.stop = () => {}
    return node
  }
  createBuffer(channels, length, rate) {
    return fakeBuffer(channels, length, rate)
  }
  createDynamicsCompressor() {
    const node = new FakeNode()
    node.threshold = fakeParam(-24)
    node.knee = fakeParam(30)
    node.ratio = fakeParam(12)
    node.attack = fakeParam(0.003)
    node.release = fakeParam(0.25)
    return node
  }
  decodeAudioData() {
    return Promise.resolve(fakeBuffer(1, 1024, 44100))
  }
  close() {
    return Promise.resolve()
  }
}

class FakeOfflineContext extends FakeContext {
  constructor(channels, length, rate) {
    super({ sampleRate: rate })
    this.renderLength = length
    this.renderChannels = channels
  }
  startRendering() {
    const buffer = fakeBuffer(this.renderChannels, this.renderLength, this.sampleRate)
    for (let channel = 0; channel < this.renderChannels; channel += 1) {
      const data = buffer.getChannelData(channel)
      for (let index = 0; index < data.length; index += 1) data[index] = Math.sin(index / 40) * 0.2
    }
    return Promise.resolve(buffer)
  }
}

window.AudioContext = FakeContext
window.OfflineAudioContext = FakeOfflineContext

let dirty = false
let instances = new Map()
let pendingEffects = []
let currentPath = ''

function sameDeps(a, b) {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false
  return true
}

function instanceAt() {
  let instance = instances.get(currentPath)
  if (!instance) {
    instance = { hooks: [], index: 0 }
    instances.set(currentPath, instance)
  }
  return instance
}

const React = {
  createElement(type, props, ...children) {
    const flat = []
    const push = (value) => {
      if (Array.isArray(value)) value.forEach(push)
      else if (value !== null && value !== undefined && value !== false) flat.push(value)
    }
    children.forEach(push)
    const merged = Object.assign({}, props || {})
    if (flat.length === 1) merged.children = flat[0]
    else if (flat.length > 1) merged.children = flat
    return { type, props: merged }
  },
  useState(initial) {
    const instance = instanceAt()
    const index = instance.index
    instance.index += 1
    if (!instance.hooks[index]) instance.hooks[index] = { state: typeof initial === 'function' ? initial() : initial }
    const slot = instance.hooks[index]
    return [
      slot.state,
      (next) => {
        const value = typeof next === 'function' ? next(slot.state) : next
        if (Object.is(value, slot.state)) return
        slot.state = value
        dirty = true
      },
    ]
  },
  useRef(initial) {
    const instance = instanceAt()
    const index = instance.index
    instance.index += 1
    if (!instance.hooks[index]) instance.hooks[index] = { ref: { current: initial } }
    return instance.hooks[index].ref
  },
  useMemo(factory, deps) {
    const instance = instanceAt()
    const index = instance.index
    instance.index += 1
    const slot = instance.hooks[index]
    if (!slot || !sameDeps(slot.deps, deps)) instance.hooks[index] = { value: factory(), deps }
    return instance.hooks[index].value
  },
  useCallback(fn, deps) {
    return React.useMemo(() => fn, deps)
  },
  useEffect(fn, deps) {
    const instance = instanceAt()
    const index = instance.index
    instance.index += 1
    const slot = instance.hooks[index]
    if (!slot || !sameDeps(slot.deps, deps)) {
      instance.hooks[index] = { deps, cleanup: slot && slot.cleanup, run: fn }
      pendingEffects.push(instance.hooks[index])
    }
  },
}

function render(node, path) {
  if (node === null || node === undefined || node === false || node === true) return null
  if (typeof node === 'string' || typeof node === 'number') return { text: String(node) }
  if (Array.isArray(node)) {
    const kids = []
    node.forEach((child, index) => {
      const out = render(child, path + '[' + index + ']')
      if (out) kids.push(out)
    })
    return { fragment: kids }
  }
  const { type, props } = node
  if (typeof type === 'function') {
    const key = path + '<' + (type.name || 'anon') + '>'
    let instance = instances.get(key)
    if (!instance) {
      instance = { hooks: [], index: 0 }
      instances.set(key, instance)
    }
    instance.index = 0
    const saved = currentPath
    currentPath = key
    const output = type(props)
    currentPath = saved
    const child = render(output, key + '/')
    const element = child || { text: '' }
    element.componentPath = key
    return element
  }
  const children = props && props.children !== undefined ? render(props.children, path + '/') : null
  const handlers = new Map()
  const element = {
    tag: type,
    props,
    children: children ? (children.fragment ? children.fragment : [children]) : [],
    addEventListener(name, handler) {
      handlers.set(name, handler)
    },
    removeEventListener(name) {
      handlers.delete(name)
    },
    dispatch(name, event) {
      const handler = handlers.get(name)
      if (handler) handler(event)
    },
    getBoundingClientRect() {
      return { left: 0, top: 0, right: 2000, bottom: 900, width: 2000, height: 900 }
    },
  }
  if (props && props.ref) props.ref.current = element
  return element
}

function textOf(node) {
  if (!node) return ''
  if (node.text !== undefined) return node.text
  if (node.fragment) return node.fragment.map(textOf).join(' ')
  return (node.children || []).map(textOf).join(' ')
}

function walk(node, visit) {
  if (!node) return
  visit(node)
  if (node.fragment) node.fragment.forEach((child) => walk(child, visit))
  ;(node.children || []).forEach((child) => walk(child, visit))
}

function find(node, predicate) {
  let found = null
  walk(node, (item) => {
    if (!found && predicate(item)) found = item
  })
  return found
}

function findAll(node, predicate) {
  const out = []
  walk(node, (item) => {
    if (predicate(item)) out.push(item)
  })
  return out
}

const calls = []
let exportUpload = null
const score = {
  version: 2,
  title: 'Demo',
  bpm: 100,
  beatsPerBar: 4,
  bars: 8,
  tracks: [{ id: 't1', name: 'Piano', kind: 'notes', instrument: 'piano', volume: 0.8, muted: false, notes: [] }],
}

globalThis.fetch = async (url, init) => {
  const address = String(url)
  const method = (init && init.method) || 'GET'
  calls.push({ address, method })
  const path = address.split('?')[0]
  const reply = (payload, status) => ({ ok: (status || 200) < 400, status: status || 200, json: async () => payload })
  if (path.endsWith('/log')) return reply({ ok: true })
  if (path.endsWith('/sample/manifest')) return reply({ ok: true, instruments: {} })
  if (path.endsWith('/export')) {
    const body = init && init.body
    const bytes = body && typeof body.byteLength === 'number' ? body.byteLength : 0
    exportUpload = { bytes, header: String.fromCharCode(...new Uint8Array(body).slice(0, 4)) }
    return reply({ ok: true, jobId: 'job-1', path: 'demo.mp3' })
  }
  if (path.endsWith('/export/status')) {
    return reply({ ok: true, job: { id: 'job-1', state: 'done', message: 'ok', path: 'demo.mp3', bytes: 4096 } })
  }
  if (path.endsWith('/files')) return reply({ ok: true, root: 'D:/git', files: [{ path: 'demo.musicai', title: 'Demo', bpm: 100, tracks: 1 }] })
  if (path.endsWith('/file')) return reply({ ok: true, path: 'demo.musicai', version: 'v1', score })
  if (path.endsWith('/create')) {
    const body = JSON.parse(init.body)
    return reply({ ok: true, path: body.path, version: 'v1', score })
  }
  if (path.endsWith('/save')) {
    const body = JSON.parse(init.body)
    return reply({ ok: true, path: body.path, version: 'v2' })
  }
  return reply({ ok: false, error: 'no route ' + path }, 404)
}

const source = fs.readFileSync('D:/git/dsh-musicai/client.js', 'utf8')
let module_ = null
window.__ModuleLoader__ = {
  load(module) {
    module_ = module
  },
}
new Function('window', 'document', 'fetch', source)(window, document, globalThis.fetch)
if (!module_) throw new Error('client.js did not register a module')

const api = module_.factory((name) => {
  if (name === 'react') return React
  throw new Error('unexpected require: ' + name)
})

const registered = { locale: null, tabs: [], panes: [] }
const ctx = {
  locale: {
    register: (ns, dicts) => {
      registered.locale = dicts
      return () => {}
    },
    bind: () => (key) => {
      const dict = registered.locale ? registered.locale.zh : {}
      return dict[key] === undefined ? key : dict[key]
    },
  },
  sidebarRightTabs: {
    register: (definition) => {
      registered.tabs.push(definition)
      return () => {}
    },
  },
  slots: {
    inject: (name, factory) => {
      let result = null
      const inner = {
        register: (definition, component) => {
          registered.panes.push({ name: definition.name, key: definition.key, component })
          return () => {}
        },
      }
      result = factory(inner)
      registered.panes.push({ injected: name, result })
      return () => {}
    },
    register: (definition, component) => {
      registered.panes.push({ name: definition.name, key: definition.key, component })
      return () => {}
    },
  },
  effect: (fn) => {
    const disposer = fn()
    return typeof disposer === 'function' ? disposer : () => {}
  },
}

// slots.inject in the plugin calls ctx.slots.register directly; wire the inner register through ctx.slots.register
ctx.slots.inject = (name, factory) => {
  const result = factory()
  if (result && result.inject) registered.panes.push({ injected: name, result })
  return () => {}
}

api.apply(ctx)

const pane = registered.panes.find((item) => item.component)
if (!pane) throw new Error('panel component not registered: ' + JSON.stringify(registered.panes.map((item) => item.name || item.injected)))
const Panel = pane.component
const injected = registered.panes.find((item) => item.injected)
const t = injected && injected.result && injected.result.t ? injected.result.t : (key) => key

let tree = render({ type: Panel, props: { sessionId: 's1', t } }, 'root')

async function flush(rounds) {
  for (let round = 0; round < (rounds || 8); round += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0))
    if (!dirty) continue
    dirty = false
    tree = render({ type: Panel, props: { sessionId: 's1', t } }, 'root')
    const effects = pendingEffects.slice()
    pendingEffects = []
    for (const effect of effects) {
      if (typeof effect.cleanup === 'function') effect.cleanup()
      const cleanup = effect.run()
      effect.cleanup = typeof cleanup === 'function' ? cleanup : undefined
    }
  }
}

const results = []
function check(name, ok, extra) {
  results.push({ name, ok: Boolean(ok), extra })
}

dirty = true
await flush(10)
check('gate shows file entry', textOf(tree).indexOf('Demo') !== -1, textOf(tree).slice(0, 160))

const entry = find(tree, (node) => node.tag === 'button' && textOf(node).indexOf('Demo') !== -1)
check('gate entry exists', Boolean(entry))
if (entry) {
  entry.props.onClick()
  await flush(10)
}

const grid = find(tree, (node) => node.props && node.props.onMouseDown && node.props.style && node.props.style.cursor === 'crosshair')
check('editor grid mounted', Boolean(grid))

const keys = findAll(tree, (node) => node.props && node.props.title && /^[A-G]#?-?\d$/.test(String(node.props.title)))
check('61 piano keys', keys.length === 61, 'keys=' + keys.length)

if (grid) {
  grid.props.onMouseDown({ button: 0, clientX: 120, clientY: 40, ctrlKey: false, metaKey: false, preventDefault() {}, stopPropagation() {} })
  await flush(8)
  const notes = findAll(tree, (node) => node.props && typeof node.props.title === 'string' && node.props.title.indexOf(' · ') !== -1)
  check('grid click inserts note', notes.length === 1, 'notes=' + notes.length)
  await new Promise((resolve) => setTimeout(resolve, 1400))
  await flush(6)
  const saves = calls.filter((call) => call.address.indexOf('/save') !== -1)
  check('save request fired', saves.length >= 1, 'saves=' + saves.length)
}

const play = find(tree, (node) => node.tag === 'button' && textOf(node).indexOf('transport.play') !== -1)
check('play button present', Boolean(play))

const exportButton = find(tree, (node) => node.tag === 'button' && textOf(node).indexOf('editor.export') !== -1)
check('export button present', Boolean(exportButton))
if (exportButton) {
  exportButton.props.onClick()
  for (let attempt = 0; attempt < 60 && exportUpload === null; attempt += 1) {
    await new Promise((resolve) => setTimeout(resolve, 100))
    await flush(4)
  }
  check('export upload fired', exportUpload !== null, 'upload=' + JSON.stringify(exportUpload))
  check('export upload is wav', exportUpload !== null && exportUpload.header === 'RIFF', JSON.stringify(exportUpload))
  check('export upload has data', exportUpload !== null && exportUpload.bytes > 44, JSON.stringify(exportUpload))
  await flush(10)
}

const failed = results.filter((item) => !item.ok)
for (const item of results) console.log((item.ok ? 'PASS ' : 'FAIL ') + item.name + (item.ok ? '' : ' :: ' + (item.extra || '')))
if (failed.length > 0) {
  console.log('--- text ---')
  console.log(textOf(tree).slice(0, 500))
}
console.log(failed.length === 0 ? 'ALL PASS' : 'FAILURES: ' + failed.length)
process.exit(failed.length === 0 ? 0 : 1)
