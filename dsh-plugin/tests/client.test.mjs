import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import vm from 'node:vm'
import { fileURLToPath } from 'node:url'
import { apply } from '../index.js'
import { analyzeDocument } from '../lib/memo.js'
import { V3, makeTempDir, templateDoc, wPara, wTable, writeDocx } from './fixtures.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const CLIENT_CODE = fs.readFileSync(path.join(ROOT, 'client.js'), 'utf8')
const SELECTED_KEY = 'sharedMemo.selectedDocument'

// ---------- minimal HTTP host harness (same routes as routes.test.mjs) ----------

function startServer(config) {
  const routes = new Map()
  const disposers = []
  const ctx = {
    webServer: {
      register(route) {
        routes.set(route.path, route)
        return () => { routes.delete(route.path) }
      },
    },
    effect(fn) {
      const dispose = fn()
      if (typeof dispose === 'function') disposers.push(dispose)
      return dispose
    },
    logger: { info() {}, warn() {} },
  }
  apply(ctx, config)
  const server = http.createServer(async (req, res) => {
    const pathname = new URL(req.url, 'http://127.0.0.1').pathname
    const route = routes.get(pathname)
    if (!route) {
      res.writeHead(404, { 'content-type': 'text/plain' })
      res.end('not found')
      return
    }
    try {
      await route.handler(req, res)
    } catch (error) {
      if (!res.headersSent) res.writeHead(500)
      res.end(String(error))
    }
  })
  let disposed = false
  return {
    async listen() {
      await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
      return `http://127.0.0.1:${server.address().port}`
    },
    async close() {
      if (disposed) return
      disposed = true
      while (disposers.length > 0) disposers.pop()()
      await new Promise((resolve) => {
        server.close(resolve)
        server.closeAllConnections?.()
      })
    },
  }
}

// ---------- tiny hooks renderer + fake DOM for MemoPage ----------

function matchesSingleSelector(node, rawSelector) {
  let selector = rawSelector.trim()
  if (selector === '') return false
  const classMatch = /^\.([A-Za-z0-9_-]+)/.exec(selector)
  if (classMatch) {
    if (!String(node.props.className || '').split(/\s+/).includes(classMatch[1])) return false
    selector = selector.slice(classMatch[0].length)
  }
  const tagMatch = /^([a-zA-Z][a-zA-Z0-9-]*)/.exec(selector)
  if (tagMatch) {
    if (node.tag !== tagMatch[1].toLowerCase()) return false
    selector = selector.slice(tagMatch[0].length)
  }
  const notPattern = /:not\(\[([^\]=]+)(?:="([^"]*)")?\]\)/g
  let match
  while ((match = notPattern.exec(selector)) !== null) {
    const attr = match[1]
    const val = match[2]
    if (attr === 'disabled') {
      if (node.props.disabled) return false
    } else if (attr === 'tabindex') {
      if (val !== undefined && String(node.props.tabIndex ?? '') === val) return false
    }
  }
  selector = selector.replace(notPattern, '')
  const attrPattern = /\[([^\]=]+)(?:="([^"]*)")?\]/g
  while ((match = attrPattern.exec(selector)) !== null) {
    const attr = match[1]
    const expected = match[2]
    let actual
    if (attr === 'href') actual = node.props.href
    else if (attr === 'tabindex') actual = node.props.tabIndex
    else if (attr === 'disabled') actual = node.props.disabled ? '' : undefined
    else actual = node.props[attr]
    if (actual === undefined || actual === null || actual === false) return false
    if (expected !== undefined && String(actual) !== expected) return false
  }
  return true
}

function matchesSelector(node, selector) {
  return selector.split(',').some((part) => matchesSingleSelector(node, part))
}

function createClientHarness(baseUrl, storageSeed = {}) {
  const storageMap = new Map(Object.entries(storageSeed))
  const localStorage = {
    getItem(key) { return storageMap.has(key) ? storageMap.get(key) : null },
    setItem(key, value) { storageMap.set(key, String(value)) },
    removeItem(key) { storageMap.delete(key) },
    dump() { return Object.fromEntries(storageMap) },
  }

  const documentListeners = new Map()
  const windowListeners = new Map()
  const document = {
    hidden: false,
    activeElement: { focus() {}, contains() { return false } },
    styles: [],
    head: {
      appendChild(node) {
        if (node && node.dataset && node.dataset.dshPlugin) document.styles.push(node)
      },
    },
    createElement(tag) {
      return {
        tag,
        dataset: {},
        textContent: '',
        removed: false,
        remove() { this.removed = true },
      }
    },
    addEventListener(type, fn) {
      if (!documentListeners.has(type)) documentListeners.set(type, new Set())
      documentListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      documentListeners.get(type)?.delete(fn)
    },
    dispatch(type, event) {
      for (const fn of [...(documentListeners.get(type) ?? [])]) fn(event)
    },
  }

  class FakeNode {
    constructor(tag, props, children) {
      this.kind = 'node'
      this.tag = tag
      this.props = props
      this.children = children
      this.parent = null
      for (const child of children) {
        if (child instanceof FakeNode) child.parent = this
      }
      this.disabled = Boolean(props.disabled)
    }
    focus() {
      if (!this.disabled) document.activeElement = this
    }
    contains(other) {
      let cursor = other
      while (cursor) {
        if (cursor === this) return true
        cursor = cursor.parent || null
      }
      return false
    }
    querySelectorAll(selector) {
      const found = []
      const walk = (node) => {
        for (const child of node.children) {
          if (!(child instanceof FakeNode)) continue
          if (matchesSelector(child, selector)) found.push(child)
          walk(child)
        }
      }
      walk(this)
      return found
    }
    querySelector(selector) {
      return this.querySelectorAll(selector)[0] ?? null
    }
    textContent() {
      const textOf = (child) => {
        if (child === null || child === undefined) return ''
        if (typeof child === 'string' || typeof child === 'number') return String(child)
        if (child instanceof FakeNode) return child.children.map(textOf).join('')
        return ''
      }
      return this.children.map(textOf).join('')
    }
  }

  const windowObject = {
    __ModuleLoader__: { load(definition) { loaded = definition } },
    localStorage,
    addEventListener(type, fn) {
      if (!windowListeners.has(type)) windowListeners.set(type, new Set())
      windowListeners.get(type).add(fn)
    },
    removeEventListener(type, fn) {
      windowListeners.get(type)?.delete(fn)
    },
  }
  let loaded = null
  const intervalFns = new Map()
  let nextIntervalId = 1
  const sandbox = {
    window: windowObject,
    document,
    fetch: (url, options) => globalThis.fetch(new URL(url, baseUrl), options),
    AbortController,
    setInterval(fn, ms) {
      const id = nextIntervalId++
      intervalFns.set(id, { fn, ms })
      return id
    },
    clearInterval(id) {
      intervalFns.delete(id)
    },
  }
  vm.runInNewContext(CLIENT_CODE, sandbox, { filename: 'client.js' })
  assert.ok(loaded, 'client module must register with __ModuleLoader__')

  // Hooks runtime.
  const instances = new Map()
  let rootVNode = null
  let rootComponent = null
  let currentTree = null
  let currentInstance = null
  let dirty = false
  let rendering = false
  let scheduled = false

  function schedule() {
    dirty = true
    if (scheduled || rendering) return
    scheduled = true
    queueMicrotask(() => {
      scheduled = false
      flush()
    })
  }

  function h(type, props, ...children) {
    const nextProps = { ...(props || {}) }
    if (children.length === 1) nextProps.children = children[0]
    else if (children.length > 1) nextProps.children = children
    return { type, props: nextProps }
  }

  const Fragment = Symbol('Fragment')
  const React = {
    createElement: h,
    Fragment,
    useState(initial) {
      const instance = currentInstance
      const index = instance.cursor++
      if (!(index in instance.hooks)) {
        instance.hooks[index] = { value: typeof initial === 'function' ? initial() : initial }
      }
      const hook = instance.hooks[index]
      const setValue = (next) => {
        if (!instance.alive) return
        const value = typeof next === 'function' ? next(hook.value) : next
        if (Object.is(value, hook.value)) return
        hook.value = value
        schedule()
      }
      return [hook.value, setValue]
    },
    useRef(initial) {
      const instance = currentInstance
      const index = instance.cursor++
      if (!(index in instance.hooks)) instance.hooks[index] = { current: initial }
      return instance.hooks[index]
    },
    useCallback(fn) {
      return fn
    },
    useEffect(fn, deps) {
      const instance = currentInstance
      const index = instance.cursor++
      const hook = instance.hooks[index]
      const changed = hook === undefined || deps === undefined
        || !Array.isArray(hook.deps) || hook.deps.length !== deps.length
        || deps.some((dep, i) => !Object.is(dep, hook.deps[i]))
      if (changed) {
        instance.hooks[index] = { deps: deps ? [...deps] : undefined, pending: true }
        instance.pending.push({ index, fn })
      }
    },
  }

  function renderChildren(children, pathKey, env) {
    if (children === null || children === undefined || children === false || children === true) return []
    const list = Array.isArray(children) ? children : [children]
    const output = []
    list.forEach((child, index) => {
      if (child === null || child === undefined || child === false || child === true) return
      const key = child && typeof child === 'object' && !Array.isArray(child)
        ? (child.key ?? child.props?.key)
        : undefined
      const childPath = pathKey + '/' + (key !== undefined && key !== null ? 'k:' + String(key) : 'i:' + index)
      const rendered = renderVNode(child, childPath, env)
      if (Array.isArray(rendered)) output.push(...rendered)
      else if (rendered !== null && rendered !== undefined) output.push(rendered)
    })
    return output
  }

  function renderVNode(vnode, pathKey, env) {
    if (vnode === null || vnode === undefined || vnode === false || vnode === true) return null
    if (typeof vnode === 'string' || typeof vnode === 'number') return String(vnode)
    if (Array.isArray(vnode)) return renderChildren(vnode, pathKey, env)
    if (typeof vnode !== 'object' || !('type' in vnode)) return null
    if (vnode.type === Fragment) return renderChildren(vnode.props.children, pathKey + '/frag', env)
    if (typeof vnode.type === 'function') {
      const componentName = vnode.type.name || 'Anonymous'
      const instancePath = pathKey + ':' + componentName
      let instance = instances.get(instancePath)
      if (!instance) {
        instance = { path: instancePath, hooks: [], cleanups: new Map(), pending: [], cursor: 0, alive: true }
        instances.set(instancePath, instance)
      }
      env.visited.add(instancePath)
      instance.cursor = 0
      instance.pending = []
      const previous = currentInstance
      currentInstance = instance
      let output
      try {
        output = vnode.type({ ...(vnode.props || {}) })
      } finally {
        currentInstance = previous
      }
      for (const effect of instance.pending) env.effects.push({ instance, ...effect })
      if (output === undefined || output === null) return null
      return renderVNode(output, instancePath + '/r', env)
    }
    const props = vnode.props || {}
    const renderedChildren = renderChildren(props.children, pathKey + '/c', env)
    const node = new FakeNode(String(vnode.type).toLowerCase(), props, renderedChildren)
    if (props.ref && typeof props.ref === 'object') props.ref.current = node
    return node
  }

  function flush() {
    if (rendering) return
    rendering = true
    try {
      let guard = 0
      do {
        dirty = false
        const env = { effects: [], visited: new Set() }
        const tree = renderVNode(rootVNode, 'root', env)
        currentTree = tree
        for (const [instancePath, instance] of [...instances]) {
          if (env.visited.has(instancePath)) continue
          instance.alive = false
          for (const cleanup of instance.cleanups.values()) {
            try { cleanup() } catch { /* ignore cleanup errors */ }
          }
          instances.delete(instancePath)
        }
        for (const { instance, index, fn } of env.effects) {
          if (!instance.alive) continue
          const previousCleanup = instance.cleanups.get(index)
          if (previousCleanup) {
            try { previousCleanup() } catch { /* ignore cleanup errors */ }
            instance.cleanups.delete(index)
          }
          const cleanup = fn()
          if (typeof cleanup === 'function') instance.cleanups.set(index, cleanup)
        }
        guard += 1
        if (guard > 20) throw new Error('render did not settle')
      } while (dirty)
    } finally {
      rendering = false
    }
  }

  // Install the fake React and apply the plugin.
  const plugin = loaded.factory((name) => {
    assert.equal(name, 'react')
    return React
  })
  const registrations = []
  let localeDict = null
  const ctx = {
    layout: {
      panelInfo: { getSnapshot: () => ({ activePanelId: 'shared-memo' }) },
      selectPanel() {},
    },
    locale: {
      register(namespace, dicts) {
        localeDict = dicts
        return () => {}
      },
      bind() { return (key) => key },
    },
    slots: {
      inject(key, callback) { return callback() },
      register(options, component) {
        registrations.push({ options, component })
        return () => {}
      },
    },
    effect(fn) {
      const cleanup = fn()
      return cleanup
    },
  }
  plugin.apply(ctx)
  const mainEntry = registrations.find((entry) => entry.options.name === 'main')
  assert.ok(mainEntry, 'main page must be registered')
  assert.ok(localeDict && localeDict.zh, 'locale dictionaries must be registered')

  const translate = (key, vars) => {
    let text = Object.prototype.hasOwnProperty.call(localeDict.zh, key) ? localeDict.zh[key] : key
    if (vars) {
      text = text.replace(/\{(\w+)\}/g, (whole, name) => (
        Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole
      ))
    }
    return text
  }

  rootComponent = mainEntry.component
  rootVNode = h(rootComponent, { t: translate, onClose: () => {} })
  flush()

  const runtime = {
    document,
    storage: localStorage,
    translate,
    async waitFor(predicate, message = 'condition', timeout = 3000) {
      const started = Date.now()
      for (;;) {
        if (dirty && !rendering) flush()
        const value = await predicate()
        if (value) return value
        if (Date.now() - started > timeout) {
          const text = currentTree ? currentTree.textContent() : '<no tree>'
          throw new Error(`timed out waiting for ${message}; page text: ${text.slice(0, 600)}`)
        }
        await new Promise((resolve) => setTimeout(resolve, 5))
      }
    },
    tree() {
      return currentTree
    },
    all(predicate) {
      const out = []
      const walk = (node) => {
        if (node instanceof FakeNode) {
          if (predicate(node)) out.push(node)
          for (const child of node.children) walk(child)
        }
      }
      walk(currentTree)
      return out
    },
    byClass(className) {
      return runtime.all((node) => String(node.props.className || '').split(/\s+/).includes(className))
    },
    byTag(tag) {
      return runtime.all((node) => node.tag === tag)
    },
    byText(tag, text) {
      return runtime.all((node) => node.tag === tag && node.textContent().includes(text))
    },
    byId(id) {
      return runtime.all((node) => node.props.id === id)
    },
    dispatchWindow(type, event = {}) {
      for (const fn of [...(windowListeners.get(type) ?? [])]) fn(event)
    },
    intervals() {
      return [...intervalFns.values()]
    },
    runIntervals(minMs = 0) {
      for (const item of [...intervalFns.values()]) {
        if (item.ms >= minMs) item.fn()
      }
    },
    click(node) {
      assert.ok(node, 'click target must exist')
      if (node.props.disabled) return
      const event = {
        preventDefault() {},
        stopPropagation() {},
        currentTarget: node,
        target: node,
      }
      if (typeof node.props.onClick === 'function') {
        node.props.onClick(event)
        return
      }
      if (node.props.type === 'submit') {
        let cursor = node.parent
        while (cursor && cursor.tag !== 'form') cursor = cursor.parent
        if (cursor && typeof cursor.props.onSubmit === 'function') {
          cursor.props.onSubmit(event)
          return
        }
      }
      assert.fail(`node <${node.tag}> is not clickable`)
    },
    submit(node) {
      assert.ok(node, 'form must exist')
      assert.equal(typeof node.props.onSubmit, 'function', 'form has no onSubmit handler')
      node.props.onSubmit({ preventDefault() {}, stopPropagation() {}, currentTarget: node, target: node })
    },
    change(node, value) {
      assert.ok(node, 'input must exist')
      assert.equal(typeof node.props.onChange, 'function', 'input has no onChange handler')
      node.props.onChange({ target: { value }, currentTarget: node })
    },
    keydown(node, key) {
      const event = { key, shiftKey: false, preventDefault() {}, stopPropagation() {}, currentTarget: node, target: node }
      if (node && typeof node.props.onKeyDown === 'function') node.props.onKeyDown(event)
      else document.dispatch('keydown', event)
    },
    unmount() {
      for (const instance of instances.values()) {
        instance.alive = false
        for (const cleanup of instance.cleanups.values()) {
          try { cleanup() } catch { /* ignore cleanup errors */ }
        }
      }
      instances.clear()
      currentTree = null
    },
  }
  return runtime
}

// ---------- helpers ----------

function pageText(runtime) {
  return runtime.tree()?.textContent() ?? ''
}

function trigger(runtime) {
  return runtime.byClass('shm-doc-trigger')[0] ?? null
}

function openMenu(runtime) {
  const button = trigger(runtime)
  assert.ok(button, 'document selector trigger should exist')
  runtime.click(button)
}

function menuItems(runtime) {
  return runtime.byClass('shm-doc-item')
}

function itemByFile(runtime, fileName) {
  return menuItems(runtime).find((node) => node.props.title === fileName) ?? null
}

async function selectDocument(runtime, fileName) {
  openMenu(runtime)
  await runtime.waitFor(() => menuItems(runtime).length > 0, 'document menu to open')
  const item = itemByFile(runtime, fileName)
  assert.ok(item, 'menu item for ' + fileName)
  runtime.click(item)
}

function recordButton(runtime, id, label) {
  const card = runtime.byClass('shm-record').find((node) => node.querySelector('.shm-id')?.textContent() === id)
  assert.ok(card, 'record card for ' + id)
  const button = card.querySelectorAll('button').find((node) => node.textContent().includes(label))
  assert.ok(button, `button ${label} for ${id}`)
  return button
}

async function mount(dir, options = {}) {
  const server = startServer({ folderPath: dir })
  const base = await server.listen()
  const runtime = createClientHarness(base, options.storage || {})
  runtime.server = server
  runtime.close = async () => {
    runtime.unmount()
    await server.close()
  }
  return runtime
}

// ---------- tests ----------

test('client restores the stored document, switches via selector, persists only its name, and guards unsaved drafts', async (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, '备忘录.txt'), V3, 'utf8')
  fs.writeFileSync(path.join(dir, '示例 FAQ.md'), templateDoc('示例 FAQ'), 'utf8')

  const runtime = await mount(dir, { storage: { [SELECTED_KEY]: '示例 FAQ.md' } })
  t.after(() => runtime.close())

  // Stored preference is restored on first load.
  await runtime.waitFor(() => pageText(runtime).includes('还没有当前记录'), 'FAQ document to load')
  assert.equal(trigger(runtime).textContent(), '示例 FAQ')
  assert.ok(pageText(runtime).includes('读写 iCloud Drive 共享文件夹中的备忘录、纯文本与 Word 导入'))
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '示例 FAQ.md' })
  assert.equal(runtime.document.styles.length, 1)

  // Open menu: both documents listed, only the current one is checked, plus the new-document action.
  openMenu(runtime)
  await runtime.waitFor(() => menuItems(runtime).length === 3, 'document menu items')
  const checked = menuItems(runtime).filter((node) => node.props['aria-checked'] === 'true')
  assert.equal(checked.length, 1)
  assert.equal(checked[0].props.title, '示例 FAQ.md')
  assert.ok(checked[0].querySelector('.shm-doc-check').children.length >= 1, 'current document has a check glyph')
  assert.equal(itemByFile(runtime, '备忘录.txt').props['aria-checked'], 'false')
  assert.ok(runtime.byClass('shm-doc-new').length === 1)
  assert.equal(runtime.byClass('shm-doc-new')[0].textContent(), '新建文档…')

  // Escape closes the menu and returns focus to the trigger.
  runtime.keydown(runtime.byClass('shm-doc-menu')[0], 'Escape')
  await runtime.waitFor(() => runtime.byClass('shm-doc-menu').length === 0, 'menu to close on Escape')
  assert.ok(String(runtime.document.activeElement.props?.className || '').includes('shm-doc-trigger'))

  // Switch to 备忘录.txt via the selector.
  await selectDocument(runtime, '备忘录.txt')
  await runtime.waitFor(() => trigger(runtime).textContent() === '备忘录' && pageText(runtime).includes('R1'), 'switch to 备忘录.txt')
  assert.ok(pageText(runtime).includes('已切换到文件「备忘录」'))
  assert.ok(pageText(runtime).includes('示例记录一的内容'))
  assert.equal(runtime.byClass('shm-doc-menu').length, 0)
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '备忘录.txt' })

  // Clicking outside closes an open menu (document-level mousedown).
  openMenu(runtime)
  await runtime.waitFor(() => runtime.byClass('shm-doc-menu').length === 1, 'menu to open again')
  runtime.document.dispatch('mousedown', { target: {} })
  await runtime.waitFor(() => runtime.byClass('shm-doc-menu').length === 0, 'menu to close on outside click')

  // Unsaved add draft blocks switching and shows a clear notice; draft stays intact.
  runtime.click(runtime.byText('button', '新增记录')[0])
  await runtime.waitFor(() => runtime.byClass('shm-textarea').length === 1, 'add form to open')
  runtime.change(runtime.byClass('shm-textarea')[0], '未保存草稿')
  await runtime.waitFor(() => runtime.byClass('shm-textarea')[0]?.props.value === '未保存草稿', 'draft text to update')
  await selectDocument(runtime, '示例 FAQ.md')
  await runtime.waitFor(() => pageText(runtime).includes('当前有未保存的草稿'), 'draft guard notice')
  assert.equal(trigger(runtime).textContent(), '备忘录')
  assert.equal(runtime.byClass('shm-textarea')[0].props.value, '未保存草稿')
  assert.ok(pageText(runtime).includes('示例记录一的内容'))
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '备忘录.txt' })
  // Trying to open the new-document dialog with a draft is blocked too.
  runtime.click(trigger(runtime))
  await runtime.waitFor(() => runtime.byClass('shm-doc-new').length === 1, 'menu to open with draft')
  runtime.click(runtime.byClass('shm-doc-new')[0])
  await runtime.waitFor(() => pageText(runtime).includes('当前有未保存的草稿'), 'draft notice on new document')
  assert.equal(runtime.byId('shm-new-doc-name').length, 0)
  assert.equal(runtime.byClass('shm-textarea')[0].props.value, '未保存草稿')

  // Cancel the draft, then switch: old open forms are cleared on successful switch.
  runtime.click(runtime.byText('button', '取消')[0])
  await runtime.waitFor(() => runtime.byClass('shm-textarea').length === 0, 'add form to close')
  // Open an empty add form on 备忘录.txt and switch away: the form must not carry over.
  runtime.click(runtime.byText('button', '新增记录')[0])
  await runtime.waitFor(() => runtime.byClass('shm-textarea').length === 1, 'empty add form to open')
  await selectDocument(runtime, '示例 FAQ.md')
  await runtime.waitFor(() => trigger(runtime).textContent() === '示例 FAQ', 'switch to FAQ')
  await runtime.waitFor(() => pageText(runtime).includes('已切换到文件「示例 FAQ」'), 'switch notice')
  assert.equal(runtime.byClass('shm-textarea').length, 0, 'old add form must be cleared after switching')
  assert.equal(runtime.byClass('shm-confirm').length, 0)
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '示例 FAQ.md' })
  assert.ok(pageText(runtime).includes('还没有当前记录'))

  // Add a record to the FAQ document: the action carries the selected document
  // and only that file changes.
  runtime.click(runtime.byText('button', '新增记录')[0])
  await runtime.waitFor(() => runtime.byClass('shm-textarea').length === 1, 'FAQ add form')
  runtime.change(runtime.byClass('shm-textarea')[0], '来自客户端的新增')
  await runtime.waitFor(() => runtime.byClass('shm-textarea')[0]?.props.value === '来自客户端的新增', 'FAQ draft text')
  runtime.click(runtime.byText('button', '保存记录')[0])
  await runtime.waitFor(() => pageText(runtime).includes('来自客户端的新增') && pageText(runtime).includes('已新增 R-'), 'FAQ add to save')
  assert.match(pageText(runtime), /已新增 R-\d{8}-MAC-01/)
  assert.equal(trigger(runtime).textContent(), '示例 FAQ')
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '示例 FAQ.md' })
  assert.match(fs.readFileSync(path.join(dir, '示例 FAQ.md'), 'utf8'), /### R-\d{8}-MAC-01\n- 来自客户端的新增\n/)
  assert.equal(fs.readFileSync(path.join(dir, '备忘录.txt'), 'utf8'), V3)
})

test('client new-document dialog creates, selects, validates and cancels without overwriting', async (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, '备忘录.txt'), V3, 'utf8')

  const runtime = await mount(dir)
  t.after(() => runtime.close())
  await runtime.waitFor(() => pageText(runtime).includes('R1'), 'default document to load')
  assert.equal(trigger(runtime).textContent(), '备忘录')

  // Open the new-document dialog from the selector menu.
  openMenu(runtime)
  await runtime.waitFor(() => runtime.byClass('shm-doc-new').length === 1, 'new document menu item')
  runtime.click(runtime.byClass('shm-doc-new')[0])
  await runtime.waitFor(() => runtime.byId('shm-new-doc-name').length === 1, 'new document dialog')
  assert.equal(runtime.byId('shm-new-doc-name')[0].props.value, '')
  assert.equal(runtime.byId('shm-new-doc-title')[0].props.value, '')
  const createButton = () => runtime.byText('button', '创建文档')
  assert.equal(createButton()[0].props.disabled, true, 'create disabled until name is filled')

  // Cancel closes the dialog without creating anything.
  runtime.click(runtime.byText('button', '取消').at(-1))
  await runtime.waitFor(() => runtime.byId('shm-new-doc-name').length === 0, 'dialog to close on cancel')
  assert.deepEqual(fs.readdirSync(dir), ['备忘录.txt'])
  assert.equal(trigger(runtime).textContent(), '备忘录')

  // Reopen, fill name (without extension) and title, submit.
  openMenu(runtime)
  await runtime.waitFor(() => runtime.byClass('shm-doc-new').length === 1, 'new document menu item again')
  runtime.click(runtime.byClass('shm-doc-new')[0])
  await runtime.waitFor(() => runtime.byId('shm-new-doc-name').length === 1, 'dialog reopened')
  runtime.change(runtime.byId('shm-new-doc-name')[0], '示例 FAQ')
  await runtime.waitFor(() => runtime.byId('shm-new-doc-name')[0].props.value === '示例 FAQ', 'name input update')
  runtime.change(runtime.byId('shm-new-doc-title')[0], '设备常见问题')
  await runtime.waitFor(() => runtime.byId('shm-new-doc-title')[0].props.value === '设备常见问题', 'title input update')
  runtime.click(runtime.byText('button', '创建文档')[0])
  await runtime.waitFor(
    () => runtime.byId('shm-new-doc-name').length === 0 && trigger(runtime)?.textContent() === '示例 FAQ' && pageText(runtime).includes('还没有当前记录'),
    'new document creation and switch',
  )
  assert.ok(pageText(runtime).includes('已创建并切换到文档「示例 FAQ」'))
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '示例 FAQ.md' })
  const createdPath = path.join(dir, '示例 FAQ.md')
  assert.equal(fs.existsSync(createdPath), true)
  const createdText = fs.readFileSync(createdPath, 'utf8')
  assert.match(createdText, /^# 设备常见问题\n/)
  assert.match(createdText, /^- \d{4}-\d{2}-\d{2} \d{2}:\d{2}｜(?:Mac|Windows|Linux) DSH｜创建｜—｜创建共享备忘录文档「设备常见问题」$/m)
  assert.deepEqual(analyzeDocument(createdText).counts, { current: 0, completed: 0, changeLog: 1, records: 0 })
  assert.equal(fs.readFileSync(path.join(dir, '备忘录.txt'), 'utf8'), V3)
  // Menu now lists both documents plus the create action, with the new one checked.
  openMenu(runtime)
  await runtime.waitFor(() => menuItems(runtime).length === 3, 'menu with new document')
  assert.ok(itemByFile(runtime, '示例 FAQ.md'))
  assert.equal(itemByFile(runtime, '示例 FAQ.md').props['aria-checked'], 'true')
  assert.ok(itemByFile(runtime, '备忘录.txt'))
  runtime.keydown(runtime.byClass('shm-doc-menu')[0], 'Escape')
  await runtime.waitFor(() => runtime.byClass('shm-doc-menu').length === 0, 'menu closed after creation')

  // Errors stay in the dialog and preserve the inputs: duplicate name.
  openMenu(runtime)
  await runtime.waitFor(() => runtime.byClass('shm-doc-new').length === 1, 'menu for duplicate test')
  runtime.click(runtime.byClass('shm-doc-new')[0])
  await runtime.waitFor(() => runtime.byId('shm-new-doc-name').length === 1, 'dialog for duplicate test')
  runtime.change(runtime.byId('shm-new-doc-name')[0], '备忘录.txt')
  await runtime.waitFor(() => runtime.byId('shm-new-doc-name')[0].props.value === '备忘录.txt', 'duplicate name typing')
  runtime.click(runtime.byText('button', '创建文档')[0])
  await runtime.waitFor(() => pageText(runtime).includes('同名文档已存在'), 'duplicate error in dialog')
  assert.equal(runtime.byId('shm-new-doc-name').length, 1)
  assert.equal(runtime.byId('shm-new-doc-name')[0].props.value, '备忘录.txt')
  assert.equal(fs.readFileSync(path.join(dir, '备忘录.txt'), 'utf8'), V3)
  assert.equal(fs.readdirSync(dir).filter((name) => name === '备忘录.txt').length, 1)

  // Traversal/invalid name error stays inline; nothing is created outside the folder.
  runtime.change(runtime.byId('shm-new-doc-name')[0], '../escape.md')
  await runtime.waitFor(() => runtime.byId('shm-new-doc-name')[0].props.value === '../escape.md', 'traversal name typing')
  runtime.click(runtime.byText('button', '创建文档')[0])
  await runtime.waitFor(() => pageText(runtime).includes('文档名无效'), 'traversal error in dialog')
  assert.equal(fs.existsSync(path.join(dir, '..', 'escape.md')), false)
  assert.equal(runtime.byId('shm-new-doc-name').length, 1)

  // Cancel closes the errored dialog and returns to the unchanged document view.
  const cancelButtons = runtime.byText('button', '取消')
  runtime.click(cancelButtons[cancelButtons.length - 1])
  await runtime.waitFor(() => runtime.byId('shm-new-doc-name').length === 0, 'errored dialog to close')
  assert.equal(trigger(runtime).textContent(), '示例 FAQ')
  assert.deepEqual(fs.readdirSync(dir).sort(), ['备忘录.txt', '示例 FAQ.md'])
})

test('client clears old conflict prompts and forms after a successful switch and falls back from a stale stored document', async (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, '备忘录.txt'), V3, 'utf8')
  fs.writeFileSync(path.join(dir, '示例 FAQ.md'), templateDoc('示例 FAQ'), 'utf8')

  // Stale stored document: the client falls back to the default and forgets the bad preference.
  let runtime = await mount(dir, { storage: { [SELECTED_KEY]: 'deleted.md' } })
  await runtime.waitFor(() => pageText(runtime).includes('R1') && trigger(runtime)?.textContent() === '备忘录', 'fallback to default document')
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '备忘录.txt' })

  // Tampered stored document (invalid name) also falls back cleanly.
  runtime.unmount()
  await runtime.server.close()
  runtime = await mount(dir, { storage: { [SELECTED_KEY]: '../outside.txt' } })
  await runtime.waitFor(() => pageText(runtime).includes('R1') && trigger(runtime)?.textContent() === '备忘录', 'fallback from invalid stored name')
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '备忘录.txt' })
  runtime.unmount()
  await runtime.server.close()

  // Fresh mount without storage: trigger a conflict prompt for 备忘录.txt.
  runtime = await mount(dir)
  t.after(() => runtime.close())
  await runtime.waitFor(() => pageText(runtime).includes('R1'), 'memo to load')
  fs.writeFileSync(path.join(dir, '备忘录 (conflicted copy).txt'), V3, 'utf8')

  runtime.click(recordButton(runtime, 'R2', '标记完成'))
  await runtime.waitFor(() => runtime.byClass('shm-confirm').length === 1, 'complete confirmation to open')
  runtime.click(runtime.byText('button', '确认完成')[0])
  await runtime.waitFor(() => pageText(runtime).includes('写入前发现冲突副本'), 'conflict dialog')
  assert.equal(runtime.all((node) => node.props.role === 'dialog').length, 1)
  assert.equal(fs.readFileSync(path.join(dir, '备忘录.txt'), 'utf8'), V3, 'conflict must block the write')

  // Switch documents successfully: the old document's conflict dialog and
  // completing confirmation are cleared (no carry-over to FAQ).
  await selectDocument(runtime, '示例 FAQ.md')
  await runtime.waitFor(() => trigger(runtime).textContent() === '示例 FAQ' && pageText(runtime).includes('已切换到文件「示例 FAQ」'), 'switch despite stale prompt')
  assert.equal(runtime.all((node) => node.props.role === 'dialog').length, 0, 'conflict dialog must be cleared on switch')
  assert.equal(runtime.byClass('shm-confirm').length, 0, 'old completing state must be cleared on switch')
  assert.equal(runtime.byClass('shm-banner-warn').length, 0, 'old conflict banner must not carry over')
  assert.equal(runtime.byClass('shm-textarea').length, 0)
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '示例 FAQ.md' })
  assert.ok(pageText(runtime).includes('还没有当前记录'))
  // The conflict copy and both documents remain untouched.
  assert.equal(fs.readFileSync(path.join(dir, '备忘录.txt'), 'utf8'), V3)
  assert.equal(fs.existsSync(path.join(dir, '备忘录 (conflicted copy).txt')), true)
})

test('client recovers from an empty folder error by creating the first document', async (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const runtime = await mount(dir)
  t.after(() => runtime.close())

  await runtime.waitFor(() => pageText(runtime).includes('暂时无法读取共享备忘录'), 'empty folder error page')
  assert.ok(pageText(runtime).includes('找不到可用的 v3 共享备忘录或文件夹'))
  assert.equal(trigger(runtime).textContent(), '未选择文件')
  assert.equal(runtime.byClass('shm-record').length, 0)

  // The selector is still usable on the error page: it lists no documents and
  // offers the new-document action.
  runtime.click(trigger(runtime))
  await runtime.waitFor(() => runtime.byClass('shm-doc-menu').length === 1, 'menu on error page')
  assert.equal(runtime.byClass('shm-doc-menu-empty').length, 1)
  assert.ok(pageText(runtime).includes('文件夹里还没有可预览的文件'))
  assert.equal(menuItems(runtime).length, 1)
  runtime.click(runtime.byClass('shm-doc-new')[0])
  await runtime.waitFor(() => runtime.byId('shm-new-doc-name').length === 1, 'new document dialog from error page')
  runtime.change(runtime.byId('shm-new-doc-name')[0], 'First Note')
  await runtime.waitFor(() => runtime.byId('shm-new-doc-name')[0].props.value === 'First Note', 'name input update')
  runtime.click(runtime.byText('button', '创建文档')[0])
  await runtime.waitFor(
    () => trigger(runtime)?.textContent() === 'First Note' && pageText(runtime).includes('还没有当前记录'),
    'first document to be created and selected',
  )
  assert.ok(pageText(runtime).includes('已创建并切换到文档「First Note」'))
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: 'First Note.md' })
  assert.equal(fs.existsSync(path.join(dir, 'First Note.md')), true)
  assert.match(fs.readFileSync(path.join(dir, 'First Note.md'), 'utf8'), /^# First Note\n/)
  assert.equal(runtime.byClass('shm-record').length, 0)
})


async function openSelectorAndReadGroups(runtime) {
  openMenu(runtime)
  await runtime.waitFor(() => runtime.byClass('shm-doc-menu').length === 1, 'selector menu to open')
  return runtime.byClass('shm-doc-group')
}

test('client selector lists and groups every file kind; text files get a dirty-guarded editor with save, stale and conflict flows', async (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const notesPath = path.join(dir, 'notes.md')
  fs.writeFileSync(path.join(dir, '备忘录.txt'), V3, 'utf8')
  fs.writeFileSync(notesPath, 'hello\n', 'utf8')
  fs.writeFileSync(path.join(dir, 'config.yaml'), 'a: 1\n', 'utf8')
  fs.writeFileSync(path.join(dir, 'image.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x01]))
  const docxSource = writeDocx(dir, '计划.docx', [
    wPara('计划标题', { style: 'Heading1' }),
    wPara('计划正文。'),
    wTable([['事项', '负责人'], ['设计', '小王']]),
  ].join(''))

  const runtime = await mount(dir)
  t.after(() => runtime.close())
  await runtime.waitFor(() => pageText(runtime).includes('R1'), 'default memo to load')

  // Selector groups memo / text / docx / other with icons and counts.
  let groups = await openSelectorAndReadGroups(runtime)
  assert.equal(groups.length, 4)
  assert.deepEqual(groups.map((node) => node.props.className), [
    'shm-doc-group shm-doc-group-memo',
    'shm-doc-group shm-doc-group-text',
    'shm-doc-group shm-doc-group-docx',
    'shm-doc-group shm-doc-group-other',
  ])
  assert.deepEqual(groups.map((node) => node.querySelector('.shm-doc-group-label').textContent()), ['备忘录文档1', '纯文本1', 'Word 文档1', '其他文件2'])
  for (const group of groups) {
    assert.equal(group.querySelector('.shm-doc-group-icon').children.length, 1)
    assert.equal(group.querySelector('.shm-doc-kind-icon').children.length, 1)
  }
  assert.equal(menuItems(runtime).length, 6) // 5 files + new document action
  assert.ok(itemByFile(runtime, 'config.yaml'))
  assert.ok(itemByFile(runtime, 'image.png'))
  assert.ok(itemByFile(runtime, '计划.docx'))
  runtime.keydown(runtime.byClass('shm-doc-menu')[0], 'Escape')
  await runtime.waitFor(() => runtime.byClass('shm-doc-menu').length === 0, 'menu closed')

  // Select the plain-text file: memo UI is replaced by the text editor.
  await selectDocument(runtime, 'notes.md')
  await runtime.waitFor(() => runtime.byClass('shm-text-editor-area').length === 1 && trigger(runtime).textContent() === 'notes', 'text editor to load')
  assert.ok(pageText(runtime).includes('此文件不是 v3 共享备忘录'))
  assert.ok(pageText(runtime).includes('已切换到文件「notes」'))
  assert.equal(runtime.byClass('shm-text-editor-area')[0].props.value, 'hello\n')
  assert.equal(runtime.byClass('shm-record').length, 0)
  assert.match(pageText(runtime), /6 字符 · 2 行/)
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: 'notes.md' })

  // Editing marks the text dirty, enables save/discard, and blocks switching.
  runtime.change(runtime.byClass('shm-text-editor-area')[0], 'changed text\n')
  await runtime.waitFor(() => runtime.byClass('shm-text-editor-area')[0].props.value === 'changed text\n', 'text draft update')
  await runtime.waitFor(() => runtime.byClass('shm-dirty-badge').length === 1, 'dirty badge')
  assert.equal(runtime.byText('button', '放弃修改').length, 1)
  await selectDocument(runtime, 'config.yaml')
  await runtime.waitFor(() => pageText(runtime).includes('当前有未保存的文本修改'), 'text dirty switch guard')
  assert.equal(trigger(runtime).textContent(), 'notes')
  assert.equal(runtime.byClass('shm-text-editor-area')[0].props.value, 'changed text\n')
  // New-document dialog is blocked by the same dirty guard.
  runtime.click(trigger(runtime))
  await runtime.waitFor(() => runtime.byClass('shm-doc-new').length === 1, 'menu with text draft')
  runtime.click(runtime.byClass('shm-doc-new')[0])
  await runtime.waitFor(() => pageText(runtime).includes('当前有未保存的文本修改'), 'dirty guard for new doc')
  assert.equal(runtime.byId('shm-new-doc-name').length, 0)

  // Save the text file; only the selected text file changes.
  runtime.click(runtime.byText('button', '保存文本')[0])
  await runtime.waitFor(() => pageText(runtime).includes('已保存文本文件「notes」'), 'text save notice')
  await runtime.waitFor(() => runtime.byClass('shm-dirty-badge').length === 0, 'dirty cleared after save')
  assert.equal(fs.readFileSync(notesPath, 'utf8'), 'changed text\n')
  assert.equal(runtime.byClass('shm-text-editor-area')[0].props.value, 'changed text\n')
  assert.equal(fs.readFileSync(path.join(dir, '备忘录.txt'), 'utf8'), V3)
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: 'notes.md' })

  // Discard reverts to the saved content.
  runtime.change(runtime.byClass('shm-text-editor-area')[0], 'discard me')
  await runtime.waitFor(() => runtime.byClass('shm-dirty-badge').length === 1, 'dirty before discard')
  runtime.click(runtime.byText('button', '放弃修改')[0])
  await runtime.waitFor(() => runtime.byClass('shm-text-editor-area')[0].props.value === 'changed text\n', 'discard restores draft')
  assert.ok(pageText(runtime).includes('已放弃未保存的文本修改'))
  assert.equal(fs.readFileSync(notesPath, 'utf8'), 'changed text\n')

  // Stale revision: external edit -> save is refused, inline error + reload action.
  fs.writeFileSync(notesPath, 'external edit\n', 'utf8')
  runtime.change(runtime.byClass('shm-text-editor-area')[0], 'mine\n')
  await runtime.waitFor(() => runtime.byClass('shm-dirty-badge').length === 1, 'dirty before stale save')
  runtime.click(runtime.byText('button', '保存文本')[0])
  await runtime.waitFor(() => pageText(runtime).includes('文件在读取后已被其他设备或程序修改'), 'revision conflict inline error')
  assert.equal(fs.readFileSync(notesPath, 'utf8'), 'external edit\n')
  assert.equal(runtime.byClass('shm-text-editor-area')[0].props.value, 'mine\n')
  assert.equal(runtime.byText('button', '保存文本')[0].props.disabled, true)
  runtime.click(runtime.byText('button', '重新读取最新版（放弃修改）')[0])
  await runtime.waitFor(() => runtime.byClass('shm-text-editor-area')[0].props.value === 'external edit\n', 'reload latest after conflict')
  await runtime.waitFor(() => !pageText(runtime).includes('文件在读取后已被其他设备或程序修改'), 'stale error cleared')
  assert.equal(runtime.byClass('shm-dirty-badge').length, 0)

  // Conflict copy: save shows the conflict dialog, ack saves only the main file.
  runtime.change(runtime.byClass('shm-text-editor-area')[0], 'with ack\n')
  await runtime.waitFor(() => runtime.byClass('shm-dirty-badge').length === 1, 'dirty before conflict save')
  fs.writeFileSync(path.join(dir, 'notes (conflicted copy).md'), 'COPY', 'utf8')
  runtime.click(runtime.byText('button', '保存文本')[0])
  await runtime.waitFor(() => runtime.all((node) => node.props.role === 'dialog').length === 1 && pageText(runtime).includes('写入前发现冲突副本'), 'text save conflict dialog')
  runtime.click(runtime.byText('button', '我已查看副本，继续写入当前文件')[0])
  await runtime.waitFor(() => pageText(runtime).includes('已保存文本文件「notes」'), 'conflict-acknowledged save')
  assert.equal(fs.readFileSync(notesPath, 'utf8'), 'with ack\n')
  assert.equal(fs.readFileSync(path.join(dir, 'notes (conflicted copy).md'), 'utf8'), 'COPY')
  assert.equal(runtime.all((node) => node.props.role === 'dialog').length, 0)

  // Other files: readable preview and unsupported binary message; no editor.
  await selectDocument(runtime, 'config.yaml')
  await runtime.waitFor(() => runtime.byClass('shm-other-preview').length === 1 && trigger(runtime).textContent() === 'config', 'other text preview')
  assert.equal(runtime.byClass('shm-other-preview')[0].textContent(), 'a: 1\n')
  assert.ok(pageText(runtime).includes('只读预览'))
  assert.equal(runtime.byClass('shm-text-editor-area').length, 0)
  await selectDocument(runtime, 'image.png')
  await runtime.waitFor(() => runtime.byClass('shm-unsupported').length === 1 && trigger(runtime).textContent() === 'image', 'binary unsupported notice')
  assert.ok(pageText(runtime).includes('此类型暂不支持预览'))
  assert.equal(runtime.byClass('shm-other-preview').length, 0)
  assert.equal(runtime.byClass('shm-text-editor-area').length, 0)

  // DOCX preview is read-only: extracted Markdown text + kind badge + import button.
  await selectDocument(runtime, '计划.docx')
  await runtime.waitFor(() => runtime.byClass('shm-docx-preview').length === 1 && trigger(runtime).textContent() === '计划', 'docx preview')
  assert.match(runtime.byClass('shm-docx-preview')[0].textContent(), /^# 计划标题\n\n计划正文。\n\n\| 事项 \| 负责人 \|/)
  assert.ok(pageText(runtime).includes('Word 文档 · 只读预览'))
  assert.equal(runtime.byText('button', '导入为共享备忘录…').length, 1)
  assert.equal(runtime.byClass('shm-text-editor-area').length, 0)
  assert.equal(fs.readFileSync(docxSource).length > 0, true)
})

test('client DOCX import dialog validates names, imports as Markdown and as a new v3 memo', async (t) => {
  const dir = makeTempDir()
  const escapePath = path.join(path.dirname(dir), `shm-client-escape-${process.pid}-${Date.now()}.md`)
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true })
    try { fs.rmSync(escapePath, { force: true }) } catch { /* ignore */ }
  })
  fs.writeFileSync(path.join(dir, '备忘录.txt'), V3, 'utf8')
  const docxSource = writeDocx(dir, '计划.docx', [
    wPara('项目计划', { style: 'Title' }),
    wPara('开场说明。'),
    wPara('一、背景', { style: 'Heading1' }),
    wPara('背景正文。'),
    wTable([['事项', '负责人'], ['设计', '小王']]),
  ].join(''))
  const docxBefore = fs.readFileSync(docxSource)

  const runtime = await mount(dir)
  t.after(() => runtime.close())
  await runtime.waitFor(() => pageText(runtime).includes('R1'), 'memo to load')

  async function openImport() {
    await selectDocument(runtime, '计划.docx')
    await runtime.waitFor(() => runtime.byClass('shm-docx-preview').length === 1 && trigger(runtime).textContent() === '计划', 'docx preview for import')
    runtime.click(runtime.byText('button', '导入为共享备忘录…')[0])
    await runtime.waitFor(() => runtime.byId('shm-import-name').length === 1, 'import dialog to open')
  }

  await openImport()
  assert.equal(runtime.byId('shm-import-name')[0].props.value, '计划.md')
  assert.equal(runtime.byId('shm-import-title')[0].props.value, '项目计划')
  const radios = () => runtime.all((node) => node.props.type === 'radio')
  assert.equal(radios().length, 2)
  assert.equal(radios().find((node) => node.props.value === 'memo').props.checked, true)
  assert.ok(pageText(runtime).includes('将「计划.docx」导入为新文件'))

  // Traversal target name fails inline and keeps the dialog open.
  runtime.change(runtime.byId('shm-import-name')[0], '../escape.md')
  await runtime.waitFor(() => runtime.byId('shm-import-name')[0].props.value === '../escape.md', 'traversal target typing')
  runtime.click(runtime.byText('button', '开始导入')[0])
  await runtime.waitFor(() => pageText(runtime).includes('文档名无效'), 'import name error')
  assert.equal(runtime.byId('shm-import-name').length, 1)
  assert.equal(fs.existsSync(escapePath), false)
  assert.equal(fs.existsSync(path.join(dir, '计划.md')), false)

  // Switch to Markdown mode and import.
  runtime.change(runtime.byId('shm-import-name')[0], '计划.md')
  await runtime.waitFor(() => runtime.byId('shm-import-name')[0].props.value === '计划.md', 'markdown name restored')
  runtime.change(radios().find((node) => node.props.value === 'markdown'), 'markdown')
  await runtime.waitFor(() => radios().find((node) => node.props.value === 'markdown').props.checked === true, 'markdown mode selected')
  runtime.click(runtime.byText('button', '开始导入')[0])
  await runtime.waitFor(
    () => runtime.byId('shm-import-name').length === 0 && runtime.byClass('shm-text-editor-area').length === 1 && trigger(runtime).textContent() === '计划',
    'markdown import switched to editor',
  )
  assert.ok(pageText(runtime).includes('已从「计划.docx」生成 Markdown 纯文本「计划」并切换。'))
  const markdownText = fs.readFileSync(path.join(dir, '计划.md'), 'utf8')
  assert.match(markdownText, /^# 项目计划\n\n开场说明。/)
  assert.match(markdownText, /\| 事项 \| 负责人 \|/)
  assert.equal(runtime.byClass('shm-text-editor-area')[0].props.value, markdownText)
  assert.equal(fs.readFileSync(docxSource).equals(docxBefore), true)
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '计划.md' })

  // Import again as a memo: default name now collides, so the error is shown
  // inline, then a new name succeeds as a v3 memo with records.
  await openImport()
  assert.equal(runtime.byId('shm-import-name')[0].props.value, '计划.md')
  runtime.click(runtime.byText('button', '开始导入')[0])
  await runtime.waitFor(() => pageText(runtime).includes('同名文档已存在'), 'duplicate import error')
  assert.equal(runtime.byId('shm-import-name').length, 1)
  runtime.change(runtime.byId('shm-import-name')[0], '计划-备忘录.md')
  await runtime.waitFor(() => runtime.byId('shm-import-name')[0].props.value === '计划-备忘录.md', 'memo import target name')
  runtime.click(runtime.byText('button', '开始导入')[0])
  await runtime.waitFor(
    () => runtime.byId('shm-import-name').length === 0 && runtime.byClass('shm-record').length === 2 && trigger(runtime).textContent() === '计划-备忘录',
    'memo import switched to records',
  )
  assert.ok(pageText(runtime).includes('已从「计划.docx」导入为共享备忘录「计划-备忘录」并切换。'))
  assert.ok(pageText(runtime).includes('项目计划'))
  assert.ok(pageText(runtime).includes('一、背景'))
  assert.ok(pageText(runtime).includes('开场说明。'))
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '计划-备忘录.md' })
  const memoText = fs.readFileSync(path.join(dir, '计划-备忘录.md'), 'utf8')
  assert.match(memoText, /### R-\d{8}-MAC-01 — 前言\n- 开场说明。/)
  assert.match(memoText, /### R-\d{8}-MAC-02 — 一、背景\n- 背景正文。\n- 事项 ｜ 负责人\n- 设计 ｜ 小王/)
  assert.equal(fs.readFileSync(docxSource).equals(docxBefore), true)
})

test('client shows the error page when only non-memo files exist, still lists them, and opens them explicitly', async (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, 'only.md'), 'plain only\n', 'utf8')
  writeDocx(dir, 'only.docx', wPara('仅文档', { style: 'Heading1' }))
  const runtime = await mount(dir)
  t.after(() => runtime.close())

  await runtime.waitFor(() => pageText(runtime).includes('暂时无法读取共享备忘录'), 'no-memo error page')
  assert.ok(pageText(runtime).includes('当前文件不是受支持的 v3 共享备忘录结构'))
  // The selector still lists the text/docx files once the error page fetched the list.
  await runtime.waitFor(() => trigger(runtime).textContent() === '未选择文件', 'no selected file')
  openMenu(runtime)
  await runtime.waitFor(() => menuItems(runtime).length === 3, 'menu lists non-memo files')
  const groups = runtime.byClass('shm-doc-group')
  assert.equal(groups.length, 2)
  assert.ok(itemByFile(runtime, 'only.md'))
  assert.ok(itemByFile(runtime, 'only.docx'))
  const mdItem = itemByFile(runtime, 'only.md')
  runtime.click(mdItem)
  await runtime.waitFor(() => runtime.byClass('shm-text-editor-area').length === 1 && trigger(runtime).textContent() === 'only', 'select first text file')
  assert.equal(runtime.byClass('shm-text-editor-area')[0].props.value, 'plain only\n')
  assert.ok(pageText(runtime).includes('已切换到文件「only」'))
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: 'only.md' })
})

test('client AI statements section collapses, edits via dialog, and handles validation, stale, conflict and dirty guards', async (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const memoPath = path.join(dir, '备忘录.txt')
  const otherPath = path.join(dir, 'other.md')
  fs.writeFileSync(memoPath, V3, 'utf8')
  fs.writeFileSync(otherPath, 'untouched\n', 'utf8')
  const runtime = await mount(dir)
  t.after(() => runtime.close())
  await runtime.waitFor(() => pageText(runtime).includes('R1') && runtime.byClass('shm-ai-item').length === 2, 'memo and AI statements to load')
  assert.ok(pageText(runtime).includes('对 AI 说的话'))
  assert.deepEqual(runtime.byClass('shm-ai-item').map((node) => node.textContent()), [
    '*示例留言一（示例）',
    '*示例留言二（示例）',
  ])
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '备忘录.txt' })

  // Collapsible section: statements hide but the heading/count and toggle remain.
  const toggle = () => runtime.all((node) => node.props['aria-controls'] === 'shm-ai-body')[0]
  assert.equal(toggle().props['aria-expanded'], 'true')
  runtime.click(toggle())
  await runtime.waitFor(() => runtime.byClass('shm-ai-body').length === 0, 'AI body collapsed')
  assert.equal(runtime.byClass('shm-ai-item').length, 0)
  assert.ok(pageText(runtime).includes('对 AI 说的话'))
  assert.equal(toggle().props['aria-expanded'], 'false')
  runtime.click(toggle())
  await runtime.waitFor(() => runtime.byClass('shm-ai-item').length === 2, 'AI body expanded')
  assert.equal(toggle().props['aria-expanded'], 'true')

  // Edit dialog prefills one statement per line; saving normalizes bullets.
  runtime.click(runtime.byText('button', '编辑')[0])
  await runtime.waitFor(() => runtime.byClass('shm-ai-dialog').length === 1 && runtime.byId('shm-ai-textarea').length === 1, 'AI edit dialog to open')
  assert.equal(runtime.byId('shm-ai-textarea')[0].props.value, '*示例留言一（示例）\n*示例留言二（示例）')
  runtime.change(runtime.byId('shm-ai-textarea')[0], '- *新的第一句\n第二句\n  第三句  ')
  await runtime.waitFor(() => runtime.byId('shm-ai-textarea')[0].props.value === '- *新的第一句\n第二句\n  第三句  ', 'AI draft typed')
  runtime.click(runtime.byText('button', '保存第三节')[0])
  await runtime.waitFor(
    () => runtime.byClass('shm-ai-dialog').length === 0 && runtime.byClass('shm-ai-item').length === 3 && pageText(runtime).includes('已更新第三节「用户对 AI 说的话」并追加变更日志。'),
    'AI statements saved',
  )
  assert.deepEqual(runtime.byClass('shm-ai-item').map((node) => node.textContent()), ['*新的第一句', '第二句', '第三句'])
  const afterFirstSave = fs.readFileSync(memoPath, 'utf8')
  assert.match(afterFirstSave, /## 三、用户对 AI 说的话（\*）\n\n- \*新的第一句\n- 第二句\n- 第三句\n\n## 四、已完成／已删除/)
  assert.match(afterFirstSave, /｜编辑｜第三节｜更新「用户对 AI 说的话」\n$/)
  assert.equal(runtime.byClass('shm-record').length, 3)
  assert.equal(runtime.byClass('shm-log-row').length, 5)
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '备忘录.txt' })

  // Server validation errors stay inline in the dialog; draft and file survive.
  runtime.click(runtime.byText('button', '编辑')[0])
  await runtime.waitFor(() => runtime.byId('shm-ai-textarea').length === 1, 'AI dialog reopened for validation')
  const hugeDraft = 'x'.repeat(20001)
  runtime.change(runtime.byId('shm-ai-textarea')[0], hugeDraft)
  await runtime.waitFor(() => runtime.byId('shm-ai-textarea')[0].props.value.length === 20001, 'huge AI draft typed')
  runtime.click(runtime.byText('button', '保存第三节')[0])
  await runtime.waitFor(() => runtime.byClass('shm-inline-error').length === 1 && pageText(runtime).includes('内容超过 20,000 字上限'), 'AI validation error inline')
  assert.equal(runtime.byClass('shm-ai-dialog').length, 1)
  assert.equal(runtime.byId('shm-ai-textarea')[0].props.value, hugeDraft)
  assert.equal(fs.readFileSync(memoPath, 'utf8'), afterFirstSave)

  // Unsaved AI edits block switching files (dirty guard); the dialog stays put.
  runtime.click(trigger(runtime))
  await runtime.waitFor(() => runtime.byClass('shm-doc-menu').length === 1 && menuItems(runtime).length === 3, 'menu opens behind dirty AI dialog')
  runtime.click(itemByFile(runtime, 'other.md'))
  await runtime.waitFor(() => pageText(runtime).includes('当前有未保存的对 AI 说的话修改'), 'AI dirty guard notice')
  assert.equal(trigger(runtime).textContent(), '备忘录')
  assert.equal(runtime.byClass('shm-ai-dialog').length, 1)
  assert.equal(runtime.byId('shm-ai-textarea')[0].props.value, hugeDraft)
  assert.equal(fs.existsSync(otherPath), true)
  assert.equal(fs.readFileSync(otherPath, 'utf8'), 'untouched\n')

  // Cancel discards the draft and never writes.
  runtime.click(runtime.byText('button', '取消')[0])
  await runtime.waitFor(() => runtime.byClass('shm-ai-dialog').length === 0, 'AI dialog cancelled')
  assert.equal(runtime.byClass('shm-ai-item').length, 3)
  assert.equal(fs.readFileSync(memoPath, 'utf8'), afterFirstSave)

  // External edit makes the page revision stale: save is refused (409
  // document_changed), nothing is auto-replayed or overwritten, the draft and
  // dialog stay, the latest version is reloaded, and the inline error explains.
  const externalText = afterFirstSave.replace('- *新的第一句', '- *新的第一句\n- *外部设备新增语句')
  assert.notEqual(externalText, afterFirstSave)
  fs.writeFileSync(memoPath, externalText, 'utf8')
  runtime.click(runtime.byText('button', '编辑')[0])
  await runtime.waitFor(
    () => runtime.byId('shm-ai-textarea').length === 1 && runtime.byId('shm-ai-textarea')[0].props.value === '*新的第一句\n第二句\n第三句',
    'AI dialog reopened with page revision',
  )
  runtime.change(runtime.byId('shm-ai-textarea')[0], '*我的过期草稿')
  await runtime.waitFor(() => runtime.byId('shm-ai-textarea')[0].props.value === '*我的过期草稿', 'stale draft typed')
  runtime.click(runtime.byText('button', '保存第三节')[0])
  await runtime.waitFor(
    () => runtime.byClass('shm-ai-dialog').length === 1
      && runtime.byClass('shm-inline-error').length === 1
      && pageText(runtime).includes('第三节在编辑后已有新版本')
      && runtime.byClass('shm-ai-item').length === 4,
    'stale AI save rejected with inline error and latest reloaded',
  )
  assert.equal(fs.readFileSync(memoPath, 'utf8'), externalText, 'stale draft must not overwrite the external edit')
  assert.equal(runtime.byId('shm-ai-textarea')[0].props.value, '*我的过期草稿')
  assert.equal((fs.readFileSync(memoPath, 'utf8').match(/｜编辑｜第三节｜/g) || []).length, 1)
  assert.ok(runtime.byClass('shm-ai-item').some((node) => node.textContent() === '*外部设备新增语句'))
  runtime.click(runtime.byText('button', '取消')[0])
  await runtime.waitFor(() => runtime.byClass('shm-ai-dialog').length === 0, 'stale AI dialog cancelled')
  assert.equal(fs.readFileSync(memoPath, 'utf8'), externalText)

  // Conflict copy: save opens the confirmation above the edit dialog; only
  // after acknowledgement is the main file updated, and the copy is untouched.
  const copyPath = path.join(dir, '备忘录 (conflicted copy).txt')
  fs.writeFileSync(copyPath, 'CONFLICT COPY\n', 'utf8')
  runtime.click(runtime.byText('button', '编辑')[0])
  await runtime.waitFor(() => runtime.byId('shm-ai-textarea').length === 1, 'AI dialog reopened for conflict')
  runtime.change(runtime.byId('shm-ai-textarea')[0], '*冲突确认后的语句')
  await runtime.waitFor(() => runtime.byId('shm-ai-textarea')[0].props.value === '*冲突确认后的语句', 'conflict draft typed')
  runtime.click(runtime.byText('button', '保存第三节')[0])
  await runtime.waitFor(
    () => pageText(runtime).includes('写入前发现冲突副本')
      && runtime.byText('button', '我已查看副本，继续写入当前文件').length === 1
      && runtime.byClass('shm-ai-dialog').length === 1,
    'AI save conflict confirmation',
  )
  assert.equal(fs.readFileSync(memoPath, 'utf8'), externalText, 'conflict prompt must block the write')
  runtime.click(runtime.byText('button', '我已查看副本，继续写入当前文件')[0])
  await runtime.waitFor(
    () => runtime.byClass('shm-ai-dialog').length === 0
      && runtime.all((node) => node.props.role === 'dialog').length === 0
      && runtime.byClass('shm-ai-item').length === 1
      && runtime.byClass('shm-ai-item')[0].textContent() === '*冲突确认后的语句'
      && pageText(runtime).includes('已更新第三节「用户对 AI 说的话」并追加变更日志。'),
    'conflict-acknowledged AI save completed',
  )
  const afterConflict = fs.readFileSync(memoPath, 'utf8')
  assert.match(afterConflict, /## 三、用户对 AI 说的话（\*）\n\n- \*冲突确认后的语句\n\n## 四、已完成／已删除/)
  assert.match(afterConflict, /存在冲突副本，已确认仅写入主文档/)
  assert.equal(afterConflict.includes('外部设备新增语句'), false)
  assert.equal(fs.readFileSync(copyPath, 'utf8'), 'CONFLICT COPY\n')
  assert.equal(runtime.all((node) => node.props.role === 'dialog').length, 0)

  // Empty input clears section III back to the placeholder with a log row.
  runtime.click(runtime.byText('button', '编辑')[0])
  await runtime.waitFor(() => runtime.byId('shm-ai-textarea').length === 1 && runtime.byId('shm-ai-textarea')[0].props.value === '*冲突确认后的语句', 'AI dialog reopened for clear')
  runtime.change(runtime.byId('shm-ai-textarea')[0], '   ')
  await runtime.waitFor(() => runtime.byId('shm-ai-textarea')[0].props.value === '   ', 'empty AI draft typed')
  runtime.click(runtime.byText('button', '保存第三节')[0])
  // The conflict copy still exists, so this save asks for acknowledgement again.
  await runtime.waitFor(
    () => pageText(runtime).includes('写入前发现冲突副本')
      && runtime.byText('button', '我已查看副本，继续写入当前文件').length === 1
      && runtime.byClass('shm-ai-dialog').length === 1,
    'empty clear conflict confirmation',
  )
  assert.equal(fs.readFileSync(memoPath, 'utf8'), afterConflict)
  runtime.click(runtime.byText('button', '我已查看副本，继续写入当前文件')[0])
  await runtime.waitFor(
    () => runtime.byClass('shm-ai-dialog').length === 0 && runtime.byClass('shm-ai-item').length === 0 && pageText(runtime).includes('还没有对 AI 说的话。'),
    'AI section cleared',
  )
  assert.match(fs.readFileSync(memoPath, 'utf8'), /## 三、用户对 AI 说的话（\*）\n\n（暂无）\n\n## 四、已完成／已删除/)
  assert.equal(fs.existsSync(path.join(dir, '备忘录 (conflicted copy).txt')), true)
  assert.equal(fs.readFileSync(path.join(dir, '备忘录 (conflicted copy).txt'), 'utf8'), 'CONFLICT COPY\n')
  assert.equal(fs.readFileSync(otherPath, 'utf8'), 'untouched\n')
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '备忘录.txt' })
})

test('client memo search and filters cover records, AI statements, completed entries and logs without persisting view state', async (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const memoPath = path.join(dir, '备忘录.txt')
  fs.writeFileSync(memoPath, V3.replace('- 图待定，预算问题。', '- 图待定，预算问题。\n- 提醒：2026-12-25 复核预算\n- 标记：DEMO-ALPHA').replace('- 由于有经验，项目与定制组件可以自己制作。', '- 由于有经验，项目与定制组件可以自己制作。\n- 标记：demo-beta'), 'utf8')
  const runtime = await mount(dir)
  t.after(() => runtime.close())
  await runtime.waitFor(() => runtime.byClass('shm-record').length === 3 && runtime.byClass('shm-ai-item').length === 2, 'memo view to load')
  const search = () => runtime.byId('shm-memo-search')[0]
  const filterButton = (label) => {
    const button = runtime.byClass('shm-filter-btn').find((node) => node.textContent() === label)
    assert.ok(button, 'filter button ' + label)
    return button
  }
  const summary = () => runtime.byClass('shm-search-summary')[0]?.textContent() ?? ''

  // Toolbar: search field + four filter choices, default 全部.
  assert.ok(search(), 'memo search input should exist')
  assert.deepEqual(runtime.byClass('shm-filter-btn').map((node) => node.textContent()), ['全部', '有提醒', '已完成', '变更日志'])
  assert.equal(filterButton('全部').props['aria-pressed'], 'true')
  assert.equal(summary(), '')
  assert.equal(runtime.byClass('shm-log-row').length, 4)

  // Query filters records, AI statements, completed entries and logs and shows counts.
  runtime.change(search(), '预算')
  await runtime.waitFor(() => runtime.byClass('shm-record').length === 2 && summary().includes('找到 2 条匹配'), 'search 预算')
  assert.equal(summary(), '找到 2 条匹配：当前记录 2 · 对 AI 说的话 0 · 已完成 0 · 变更日志 0')
  assert.deepEqual(runtime.byClass('shm-record').map((node) => node.querySelector('.shm-id').textContent()), ['R2', 'R3'])
  assert.equal(pageText(runtime).includes('示例记录'), false)
  assert.equal(runtime.byClass('shm-ai-item').length, 0)
  assert.ok(pageText(runtime).includes('没有符合搜索条件的对 AI 说的话'))
  assert.equal(runtime.byClass('shm-done').length, 0)
  assert.equal(runtime.byClass('shm-log-row').length, 0)
  assert.ok(pageText(runtime).includes('没有符合搜索或筛选条件的变更日志'))
  assert.equal(search().props.value, '预算')
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '备忘录.txt' })

  // Case-insensitive matching for Latin ids/log text.
  runtime.change(search(), 'DEMO')
  await runtime.waitFor(() => runtime.byClass('shm-record').length === 2 && summary().includes('当前记录 2'), 'case-insensitive search')
  assert.deepEqual(runtime.byClass('shm-record').map((node) => node.querySelector('.shm-id').textContent()), ['R2', 'R3'])

  // AI statements are searched too.
  runtime.change(search(), '留言二')
  await runtime.waitFor(() => runtime.byClass('shm-ai-item').length === 1 && runtime.byClass('shm-record').length === 0, 'search AI statements')
  assert.equal(runtime.byClass('shm-ai-item')[0].textContent(), '*示例留言二（示例）')
  assert.equal(summary(), '找到 1 条匹配：当前记录 0 · 对 AI 说的话 1 · 已完成 0 · 变更日志 0')
  assert.equal(runtime.byClass('shm-done').length, 0)
  assert.equal(runtime.byClass('shm-log-row').length, 0)

  // No matches -> global empty state + counts; clear restores everything.
  runtime.change(search(), 'zzz-no-match')
  await runtime.waitFor(() => runtime.byClass('shm-search-empty').length === 1 && runtime.byClass('shm-record').length === 0 && runtime.byClass('shm-ai-item').length === 0, 'search empty state')
  assert.equal(summary(), '找到 0 条匹配：当前记录 0 · 对 AI 说的话 0 · 已完成 0 · 变更日志 0')
  assert.ok(pageText(runtime).includes('没有符合搜索或筛选条件的内容。'))
  assert.equal(runtime.byClass('shm-log-row').length, 0)
  runtime.click(runtime.byClass('shm-search-empty-clear')[0])
  await runtime.waitFor(() => search().props.value === '' && runtime.byClass('shm-record').length === 3 && runtime.byClass('shm-ai-item').length === 2 && summary() === '', 'clear from empty state')
  assert.equal(runtime.byClass('shm-log-row').length, 4)

  // 有提醒 shows only records containing a reminder; other views are hidden.
  runtime.click(filterButton('有提醒'))
  await runtime.waitFor(() => runtime.byClass('shm-filter-btn-active')[0].textContent() === '有提醒' && runtime.byClass('shm-record').length === 1, 'filter reminders')
  assert.equal(summary(), '找到 1 条匹配：当前记录 1 · 对 AI 说的话 0 · 已完成 0 · 变更日志 0')
  assert.ok(runtime.byClass('shm-record')[0].textContent().includes('提醒：2026-12-25 复核预算'))
  assert.equal(runtime.byClass('shm-ai-section').length, 0)
  assert.equal(runtime.byClass('shm-done').length, 0)
  assert.equal(runtime.byClass('shm-log-row').length, 0)
  runtime.change(search(), '配件')
  await runtime.waitFor(() => runtime.byClass('shm-search-empty').length === 1 && runtime.byClass('shm-record').length === 0, 'reminder filter plus non-matching search')
  assert.equal(summary(), '找到 0 条匹配：当前记录 0 · 对 AI 说的话 0 · 已完成 0 · 变更日志 0')
  runtime.click(runtime.byClass('shm-tools-clear')[0])
  await runtime.waitFor(() => search().props.value === '' && filterButton('全部').props['aria-pressed'] === 'true' && runtime.byClass('shm-record').length === 3 && summary() === '', 'clear filters')

  // Complete R2 through the UI: the completion row keeps and displays the title.
  runtime.click(recordButton(runtime, 'R2', '标记完成'))
  await runtime.waitFor(() => runtime.byClass('shm-confirm').length === 1, 'complete confirmation')
  runtime.click(runtime.byText('button', '确认完成')[0])
  await runtime.waitFor(() => runtime.byClass('shm-record').length === 2 && runtime.byClass('shm-done').length === 1 && runtime.byClass('shm-log-row').length === 5, 'complete R2')
  const doneTitle = runtime.byClass('shm-done-title')[0].textContent()
  const doneMeta = runtime.byClass('shm-done-meta')[0].textContent()
  assert.ok(doneTitle.includes('R2') && doneTitle.includes('示例项目'), 'completion row must show the retained record title: ' + doneTitle)
  assert.match(doneMeta, /完成时间：\d{4}-\d{2}-\d{2} \d{2}:\d{2}/)
  assert.ok(doneMeta.includes('Mac DSH'))
  assert.match(fs.readFileSync(memoPath, 'utf8'), /- R2｜完成｜\d{4}-\d{2}-\d{2} \d{2}:\d{2}｜Mac DSH｜示例项目/)

  // 已完成 shows only the completion view; search matches the retained title.
  runtime.click(filterButton('已完成'))
  await runtime.waitFor(() => runtime.byClass('shm-filter-btn-active')[0].textContent() === '已完成' && runtime.byClass('shm-done').length === 1 && runtime.byClass('shm-record').length === 0, 'filter completed')
  assert.equal(summary(), '找到 1 条匹配：当前记录 0 · 对 AI 说的话 0 · 已完成 1 · 变更日志 0')
  assert.equal(runtime.byClass('shm-ai-section').length, 0)
  assert.equal(runtime.byClass('shm-log-row').length, 0)
  assert.ok(runtime.byClass('shm-done-title')[0].textContent().includes('示例项目'))
  runtime.change(search(), '周边')
  await runtime.waitFor(() => runtime.byClass('shm-search-empty').length === 1 && runtime.byClass('shm-done').length === 0, 'completed search no match')
  runtime.change(search(), '项目')
  await runtime.waitFor(() => runtime.byClass('shm-done').length === 1 && runtime.byClass('shm-search-empty').length === 0, 'completed search title match')
  assert.equal(summary(), '找到 1 条匹配：当前记录 0 · 对 AI 说的话 0 · 已完成 1 · 变更日志 0')
  runtime.click(runtime.byClass('shm-tools-clear')[0])
  await runtime.waitFor(() => search().props.value === '' && filterButton('全部').props['aria-pressed'] === 'true' && runtime.byClass('shm-done').length === 1 && runtime.byClass('shm-record').length === 2, 'clear completed filter')

  // 变更日志 shows only logs; search covers time/device/action/target/summary.
  runtime.click(filterButton('变更日志'))
  await runtime.waitFor(() => runtime.byClass('shm-filter-btn-active')[0].textContent() === '变更日志' && runtime.byClass('shm-log-row').length === 5 && runtime.byClass('shm-record').length === 0, 'filter logs')
  assert.equal(summary(), '找到 5 条匹配：当前记录 0 · 对 AI 说的话 0 · 已完成 0 · 变更日志 5')
  assert.equal(runtime.byClass('shm-ai-section').length, 0)
  assert.equal(runtime.byClass('shm-done').length, 0)
  runtime.change(search(), '完成')
  await runtime.waitFor(() => runtime.byClass('shm-log-row').length === 1 && summary().includes('变更日志 1'), 'search completion log')
  assert.equal(runtime.byClass('shm-log-row')[0].textContent().includes('标记为完成'), true)
  assert.equal(summary(), '找到 1 条匹配：当前记录 0 · 对 AI 说的话 0 · 已完成 0 · 变更日志 1')
  runtime.change(search(), 'WINDOWS')
  await runtime.waitFor(() => runtime.byClass('shm-log-row').length === 4 && summary().includes('变更日志 4'), 'case-insensitive log search')
  assert.equal(runtime.byClass('shm-log-row').every((node) => node.textContent().includes('Windows DSH')), true)
  runtime.click(runtime.byClass('shm-tools-clear')[0])
  await runtime.waitFor(() => search().props.value === '' && filterButton('全部').props['aria-pressed'] === 'true' && runtime.byClass('shm-record').length === 2 && runtime.byClass('shm-done').length === 1 && runtime.byClass('shm-ai-item').length === 2 && runtime.byClass('shm-log-row').length === 5, 'clear log filter')
  // Search/filter state never reaches browser storage.
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '备忘录.txt' })
})

test('client file selector search filters all groups by name/displayName/title while keeping group icons and new-doc entry', async (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  fs.writeFileSync(path.join(dir, '备忘录.txt'), V3, 'utf8')
  fs.writeFileSync(path.join(dir, 'notes.md'), 'hello\n', 'utf8')
  writeDocx(dir, '计划.docx', wPara('计划标题', { style: 'Heading1' }) + wPara('计划正文'))
  fs.writeFileSync(path.join(dir, 'data.yaml'), 'a: 1\n', 'utf8')
  const runtime = await mount(dir)
  t.after(() => runtime.close())
  await runtime.waitFor(() => pageText(runtime).includes('R1'), 'memo to load')

  openMenu(runtime)
  await runtime.waitFor(() => runtime.byClass('shm-doc-menu').length === 1 && runtime.byId('shm-doc-search').length === 1, 'file menu search field')
  const docSearch = () => runtime.byId('shm-doc-search')[0]
  assert.equal(docSearch().props.value, '')
  assert.deepEqual(runtime.byClass('shm-doc-group-label').map((node) => node.textContent()), ['备忘录文档1', '纯文本1', 'Word 文档1', '其他文件1'])
  assert.equal(menuItems(runtime).length, 5) // 4 files + new-document action
  assert.ok(runtime.byClass('shm-doc-new').length === 1)

  // Match by display name/file name in the docx group.
  runtime.change(docSearch(), '计划')
  await runtime.waitFor(() => runtime.byClass('shm-doc-group').length === 1 && menuItems(runtime).length === 2, 'file search 计划')
  assert.equal(runtime.byClass('shm-doc-group')[0].props.className.includes('shm-doc-group-docx'), true)
  assert.equal(runtime.byClass('shm-doc-group-label')[0].textContent(), 'Word 文档1')
  assert.equal(runtime.byClass('shm-doc-group-icon').length, 1)
  assert.equal(runtime.byClass('shm-doc-kind-icon').length, 1)
  assert.ok(itemByFile(runtime, '计划.docx'))
  assert.ok(runtime.byClass('shm-doc-new').length === 1, 'new-document entry stays available during file search')
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '备忘录.txt' })

  // Match the memo by its document title (not file name / display name).
  runtime.change(docSearch(), '共享版')
  await runtime.waitFor(() => runtime.byClass('shm-doc-group').length === 1 && runtime.byClass('shm-doc-group-label')[0].textContent() === '备忘录文档1', 'file search by memo title')
  assert.ok(itemByFile(runtime, '备忘录.txt'))
  assert.equal(menuItems(runtime).length, 2)

  // Match by file name extension in the text group.
  runtime.change(docSearch(), 'notes')
  await runtime.waitFor(() => runtime.byClass('shm-doc-group-label')[0].textContent() === '纯文本1', 'file search notes')
  assert.ok(itemByFile(runtime, 'notes.md'))

  // No match: explicit empty state, only the new-document entry remains.
  runtime.change(docSearch(), 'zzz-no-file')
  await runtime.waitFor(() => runtime.byClass('shm-doc-search-empty').length === 1 && runtime.byClass('shm-doc-group').length === 0, 'file search empty state')
  assert.ok(pageText(runtime).includes('没有匹配的文件。'))
  assert.equal(runtime.byClass('shm-doc-search-empty')[0].textContent(), '没有匹配的文件。')
  assert.equal(menuItems(runtime).length, 1)
  assert.ok(runtime.byClass('shm-doc-new').length === 1)

  // Clear button restores all groups; the query is local only.
  runtime.click(runtime.byClass('shm-doc-search-clear')[0])
  await runtime.waitFor(() => docSearch().props.value === '' && menuItems(runtime).length === 5 && runtime.byClass('shm-doc-group').length === 4, 'file search cleared')
  assert.deepEqual(runtime.byClass('shm-doc-group-label').map((node) => node.textContent()), ['备忘录文档1', '纯文本1', 'Word 文档1', '其他文件1'])

  // Filtering then selecting a file works; reopening starts with a fresh empty query.
  runtime.change(docSearch(), 'notes')
  await runtime.waitFor(() => menuItems(runtime).length === 2, 'filtered file list')
  runtime.click(itemByFile(runtime, 'notes.md'))
  await runtime.waitFor(() => trigger(runtime).textContent() === 'notes' && runtime.byClass('shm-text-editor-area').length === 1, 'switch via filtered file item')
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: 'notes.md' })
  openMenu(runtime)
  await runtime.waitFor(() => runtime.byId('shm-doc-search').length === 1, 'file menu reopened')
  assert.equal(runtime.byId('shm-doc-search')[0].props.value, '')
  assert.equal(menuItems(runtime).length, 5)
  assert.equal(runtime.byClass('shm-doc-group').length, 4)
  // Escape while focus is in the file search field closes the menu; query resets.
  runtime.change(runtime.byId('shm-doc-search')[0], '计划')
  await runtime.waitFor(() => menuItems(runtime).length === 2, 'filtered again')
  runtime.keydown(runtime.byId('shm-doc-search')[0], 'Escape')
  await runtime.waitFor(() => runtime.byClass('shm-doc-menu').length === 0, 'escape closes file menu from search input')
  openMenu(runtime)
  await runtime.waitFor(() => runtime.byId('shm-doc-search').length === 1 && menuItems(runtime).length === 5, 'query reset after escape')
  assert.equal(runtime.byId('shm-doc-search')[0].props.value, '')
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: 'notes.md' })
})

function recordCard(runtime, id) {
  return runtime.byClass('shm-record').find((card) => card.querySelector('.shm-id')?.textContent() === id) ?? null
}

function recordIds(runtime) {
  return runtime.byClass('shm-record').map((card) => card.querySelector('.shm-id')?.textContent() ?? '')
}

function localDateStamp(date = new Date()) {
  const pad = (value) => String(value).padStart(2, '0')
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`
}

test('client direct edit modal prefills title/body/updates, warns about overwrite, saves, validates, guards drafts, handles stale and conflicts', async (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const memoPath = path.join(dir, '备忘录.txt')
  fs.writeFileSync(memoPath, V3.replace('- 图待定，预算问题。', '- 图待定，预算问题。\n- 更新（2026-12-20）：旧更新文字\n- 提醒：2026-12-25 复核预算'), 'utf8')
  fs.writeFileSync(path.join(dir, 'other.md'), 'other\n', 'utf8')
  const runtime = await mount(dir)
  t.after(() => runtime.close())
  await runtime.waitFor(() => runtime.byClass('shm-record').length === 3 && pageText(runtime).includes('旧更新文字'), 'memo with update and reminder')
  assert.equal(runtime.byClass('shm-record').every((card) => card.querySelectorAll('button').some((button) => button.textContent().includes('编辑'))), true)
  const saveButton = () => runtime.byText('button', '保存直接编辑')[0]
  const titleInput = () => runtime.byId('shm-direct-title')[0]
  const bodyInput = () => runtime.byId('shm-direct-body')[0]
  const updateInput = (index = 0) => runtime.byId('shm-direct-update-' + index)[0]

  // Opening pre-fills editable parts; reminder and update date are shown read-only.
  runtime.click(recordButton(runtime, 'R2', '编辑'))
  await runtime.waitFor(() => runtime.byClass('shm-direct-dialog').length === 1 && titleInput(), 'direct edit dialog')
  assert.equal(titleInput().props.value, '示例项目')
  assert.equal(bodyInput().props.value, '关于 示例项目的设置：目前看到的是一个 6 元左右空白的。\n图待定，预算问题。')
  assert.equal(updateInput().props.value, '旧更新文字')
  assert.equal(runtime.byId('shm-direct-update-0').length, 1)
  assert.equal(runtime.byId('shm-direct-date-0').length, 0)
  const dialogText = runtime.byClass('shm-direct-dialog')[0].textContent()
  assert.ok(dialogText.includes('直接编辑会覆盖旧内容（无撤销）'))
  assert.ok(dialogText.includes('旧内容不会另存备份，也无法撤销'))
  assert.ok(dialogText.includes('更新（2026-12-20）'))
  assert.ok(dialogText.includes('将保留的提醒行'))
  assert.ok(dialogText.includes('提醒：2026-12-25 复核预算'))
  assert.ok(dialogText.includes('直接编辑记录 R2'))
  assert.ok(dialogText.includes('标题（可留空）'))
  assert.equal(pageText(runtime).includes('新建文档'), false)
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '备忘录.txt' })

  // Saving without changes is a clean no-op; the modal closes and no log/date change is written.
  runtime.click(saveButton())
  await runtime.waitFor(() => runtime.byClass('shm-direct-dialog').length === 0 && pageText(runtime).includes('内容没有变化，未写入记录。'), 'direct edit no-op')
  assert.equal(fs.readFileSync(memoPath, 'utf8'), V3.replace('- 图待定，预算问题。', '- 图待定，预算问题。\n- 更新（2026-12-20）：旧更新文字\n- 提醒：2026-12-25 复核预算'))
  assert.equal(runtime.byClass('shm-log-row').length, 4)

  // Field validation errors stay inline in the modal and do not lose the draft.
  runtime.click(recordButton(runtime, 'R2', '编辑'))
  await runtime.waitFor(() => titleInput(), 'direct edit reopen for validation')
  runtime.change(titleInput(), '长'.repeat(121))
  await runtime.waitFor(() => titleInput().props.value.length === 121, 'long title typed')
  runtime.click(saveButton())
  await runtime.waitFor(
    () => runtime.byClass('shm-direct-dialog').length === 1
      && runtime.byClass('shm-direct-dialog')[0].querySelector('.shm-inline-error')?.textContent().includes('记录标题无效'),
    'direct edit title validation error',
  )
  assert.equal(titleInput().props.value, '长'.repeat(121))
  assert.equal(fs.readFileSync(memoPath, 'utf8').includes('直接编辑：'), false)
  runtime.click(runtime.byText('button', '取消')[0])
  await runtime.waitFor(() => runtime.byClass('shm-direct-dialog').length === 0, 'direct edit cancel after validation')

  // Successful edit rewrites title/body/update text, keeps the update date and reminder, logs and rerenders.
  runtime.click(recordButton(runtime, 'R2', '编辑'))
  await runtime.waitFor(() => titleInput(), 'direct edit reopen for save')
  runtime.change(titleInput(), '预算复核（新）')
  runtime.change(bodyInput(), '新的正文一\n新的正文二')
  runtime.change(updateInput(), '新的更新文字')
  await runtime.waitFor(() => titleInput().props.value === '预算复核（新）' && bodyInput().props.value === '新的正文一\n新的正文二' && updateInput().props.value === '新的更新文字', 'direct edit draft typed')
  runtime.click(saveButton())
  await runtime.waitFor(() => runtime.byClass('shm-direct-dialog').length === 0 && pageText(runtime).includes('已直接编辑记录 R2'), 'direct edit saved')
  assert.match(fs.readFileSync(memoPath, 'utf8'), new RegExp('### R2 — 预算复核（新）\\n- 新的正文一\\n- 新的正文二\\n- 更新（2026-12-20）：新的更新文字\\n- 提醒：2026-12-25 复核预算'))
  assert.match(fs.readFileSync(memoPath, 'utf8'), /^> 最后更新：\d{4}-\d{2}-\d{2}　｜　文档版本：v3$/m)
  assert.equal(fs.readFileSync(memoPath, 'utf8').includes(localDateStamp()), true)
  assert.ok(recordCard(runtime, 'R2').textContent().includes('预算复核（新）'))
  assert.ok(recordCard(runtime, 'R2').textContent().includes('新的更新文字'))
  assert.ok(recordCard(runtime, 'R2').textContent().includes('提醒：2026-12-25 复核预算'))
  assert.equal(runtime.byClass('shm-log-row').length, 5)
  assert.ok(runtime.byClass('shm-log-row')[0].textContent().includes('直接编辑：预算复核（新） / 新的正文一 / 新的正文二'))
  assert.ok(pageText(runtime).includes('编辑R2'))
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '备忘录.txt' })

  // Dirty direct-edit drafts block switching files and keep the modal input intact.
  const afterFirstSave = fs.readFileSync(memoPath, 'utf8')
  runtime.click(recordButton(runtime, 'R2', '编辑'))
  await runtime.waitFor(() => titleInput(), 'direct edit reopen for dirty guard')
  runtime.change(titleInput(), '未保存草稿标题')
  await runtime.waitFor(() => titleInput().props.value === '未保存草稿标题', 'dirty draft typed')
  runtime.click(trigger(runtime))
  await runtime.waitFor(() => runtime.byClass('shm-doc-menu').length === 1, 'file menu opens while direct draft dirty')
  runtime.click(itemByFile(runtime, 'other.md'))
  await runtime.waitFor(() => pageText(runtime).includes('当前有未保存的直接编辑修改'), 'direct edit dirty guard notice')
  assert.equal(trigger(runtime).textContent(), '备忘录')
  assert.equal(runtime.byClass('shm-direct-dialog').length, 1)
  assert.equal(titleInput().props.value, '未保存草稿标题')
  assert.equal(fs.readFileSync(memoPath, 'utf8'), afterFirstSave)
  runtime.click(runtime.byText('button', '取消')[0])
  await runtime.waitFor(() => runtime.byClass('shm-direct-dialog').length === 0, 'cancel dirty direct edit')
  assert.ok(recordCard(runtime, 'R2').textContent().includes('预算复核（新）'))
  assert.equal(fs.readFileSync(memoPath, 'utf8'), afterFirstSave)

  // Stale revision: external edit -> save refused (409), inline error + draft kept, latest reloaded, never overwritten.
  const externalText = afterFirstSave.replace('- 新的正文一', '- 新的正文一\n- 外部设备新增内容')
  fs.writeFileSync(memoPath, externalText, 'utf8')
  runtime.click(recordButton(runtime, 'R2', '编辑'))
  await runtime.waitFor(() => titleInput() && bodyInput().props.value === '新的正文一\n新的正文二', 'direct edit reopened before external change')
  runtime.change(bodyInput(), '过期草稿正文')
  await runtime.waitFor(() => bodyInput().props.value === '过期草稿正文', 'stale direct draft typed')
  runtime.click(saveButton())
  await runtime.waitFor(
    () => runtime.byClass('shm-direct-dialog').length === 1
      && runtime.byClass('shm-direct-dialog')[0].querySelector('.shm-inline-error')?.textContent().includes('记录在打开直接编辑后已有新版本')
      && pageText(runtime).includes('外部设备新增内容'),
    'stale direct edit rejected and reloaded',
  )
  assert.equal(bodyInput().props.value, '过期草稿正文')
  assert.equal(fs.readFileSync(memoPath, 'utf8'), externalText)
  assert.equal(fs.readFileSync(memoPath, 'utf8').includes('过期草稿正文'), false)
  assert.equal(runtime.byClass('shm-log-row').length, 5)
  runtime.click(runtime.byText('button', '取消')[0])
  await runtime.waitFor(() => runtime.byClass('shm-direct-dialog').length === 0 && recordCard(runtime, 'R2').textContent().includes('外部设备新增内容'), 'cancel stale direct edit and keep reloaded latest')

  // Conflict copy: save prompts above the modal; confirming writes only the main file.
  const copyPath = path.join(dir, '备忘录 (conflicted copy).txt')
  fs.writeFileSync(copyPath, 'DIRECT CONFLICT COPY\n', 'utf8')
  runtime.click(recordButton(runtime, 'R2', '编辑'))
  await runtime.waitFor(() => titleInput() && bodyInput().props.value.includes('外部设备新增内容'), 'direct edit reopened for conflict')
  runtime.change(bodyInput(), '确认后的正文')
  await runtime.waitFor(() => bodyInput().props.value === '确认后的正文', 'conflict direct draft typed')
  runtime.click(saveButton())
  await runtime.waitFor(
    () => pageText(runtime).includes('写入前发现冲突副本')
      && runtime.byText('button', '我已查看副本，继续写入当前文件').length === 1
      && runtime.byClass('shm-direct-dialog').length === 1,
    'direct edit conflict confirmation',
  )
  assert.equal(fs.readFileSync(memoPath, 'utf8'), externalText)
  runtime.click(runtime.byText('button', '我已查看副本，继续写入当前文件')[0])
  await runtime.waitFor(
    () => runtime.byClass('shm-direct-dialog').length === 0
      && runtime.all((node) => node.props.role === 'dialog').length === 0
      && recordCard(runtime, 'R2').textContent().includes('确认后的正文')
      && pageText(runtime).includes('已直接编辑记录 R2'),
    'confirmed direct edit saved',
  )
  const afterConflict = fs.readFileSync(memoPath, 'utf8')
  assert.match(afterConflict, /### R2 — 预算复核（新）\n- 确认后的正文\n- 更新（2026-12-20）：新的更新文字\n- 提醒：2026-12-25 复核预算/)
  assert.equal(afterConflict.includes('外部设备新增内容'), false)
  assert.ok(runtime.byClass('shm-log-row')[0].textContent().includes('存在冲突副本，已确认仅写入主文档'))
  assert.equal(fs.readFileSync(copyPath, 'utf8'), 'DIRECT CONFLICT COPY\n')
  assert.equal(fs.existsSync(path.join(dir, 'other.md')), true)
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '备忘录.txt' })
})

test('client reorder mode moves active records up/down, saves whole blocks with log, cancels, guards drafts, reports stale and disables at <2 records', async (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const memoPath = path.join(dir, '备忘录.txt')
  fs.writeFileSync(memoPath, V3, 'utf8')
  fs.writeFileSync(path.join(dir, 'other.md'), 'other\n', 'utf8')
  const runtime = await mount(dir)
  t.after(() => runtime.close())
  await runtime.waitFor(() => recordIds(runtime).join(',') === 'R1,R2,R3', 'records loaded')
  const sortButton = () => runtime.byText('button', '排序')[0]
  const moveButton = (label) => runtime.all((node) => node.props['aria-label'] === label)[0]
  assert.ok(sortButton())
  assert.equal(sortButton().props.disabled, false)
  assert.equal(runtime.byClass('shm-reorder-hint').length, 0)
  const originalFile = fs.readFileSync(memoPath, 'utf8')

  // Enter sorting mode: whole blocks remain visible with up/down controls only.
  runtime.click(sortButton())
  await runtime.waitFor(() => runtime.byClass('shm-reorder-hint').length === 1 && runtime.byText('button', '保存顺序').length === 1 && runtime.byText('button', '取消排序').length === 1, 'reorder mode open')
  assert.deepEqual(recordIds(runtime), ['R1', 'R2', 'R3'])
  assert.equal(runtime.byClass('shm-record-reorder').length, 3)
  assert.deepEqual(runtime.byClass('shm-reorder-pos').map((node) => node.textContent()), ['第 1 / 3 条', '第 2 / 3 条', '第 3 / 3 条'])
  assert.equal(runtime.byText('button', '新增记录').length, 0)
  assert.equal(moveButton('上移记录 R1').props.disabled, true)
  assert.equal(moveButton('下移记录 R3').props.disabled, true)
  assert.equal(moveButton('上移记录 R3').props.disabled, false)
  assert.equal(moveButton('下移记录 R1').props.disabled, false)
  assert.ok(runtime.byText('button', '上移').length >= 3)
  assert.ok(runtime.byText('button', '下移').length >= 3)
  assert.ok(pageText(runtime).includes('整条记录'))
  assert.ok(pageText(runtime).includes('编号与计数不变'))

  // Move R3 up twice: R3, R1, R2. Cards keep their title/body/update content.
  runtime.click(moveButton('上移记录 R3'))
  await runtime.waitFor(() => recordIds(runtime).join(',') === 'R1,R3,R2', 'first move')
  assert.equal(moveButton('上移记录 R3').props.disabled, false)
  runtime.click(moveButton('上移记录 R3'))
  await runtime.waitFor(() => recordIds(runtime).join(',') === 'R3,R1,R2', 'second move')
  assert.equal(moveButton('上移记录 R3').props.disabled, true)
  assert.deepEqual(runtime.byClass('shm-reorder-pos').map((node) => node.textContent()), ['第 1 / 3 条', '第 2 / 3 条', '第 3 / 3 条'])
  assert.ok(recordCard(runtime, 'R2').textContent().includes('示例项目'))
  assert.ok(recordCard(runtime, 'R1').textContent().includes('示例记录一的内容'))
  assert.equal(fs.readFileSync(memoPath, 'utf8'), originalFile, 'moving in the editor must not write until saved')

  // Save: order persisted, ids/counts unchanged, whole blocks preserved, sort log + date header updated.
  runtime.click(runtime.byText('button', '保存顺序')[0])
  await runtime.waitFor(() => runtime.byClass('shm-reorder-hint').length === 0 && pageText(runtime).includes('已调整当前记录顺序并追加变更日志。'), 'reorder saved')
  assert.deepEqual(recordIds(runtime), ['R3', 'R1', 'R2'])
  const afterSave = fs.readFileSync(memoPath, 'utf8')
  assert.match(afterSave, /### R3 — 示例计划[\s\S]*### R1\n- 示例记录一的内容。\n\n### R2 — 示例项目\n- 关于 示例项目的设置：目前看到的是一个 6 元左右空白的。\n- 图待定，预算问题。\n\n## 三、/)
  assert.match(afterSave, /^## 二、当前备忘记录（共 3 条）$/m)
  assert.match(afterSave, /^- \d{4}-\d{2}-\d{2} \d{2}:\d{2}｜Mac DSH｜排序｜—｜调整当前记录顺序：R3 \/ R1 \/ R2$/m)
  const today = localDateStamp()
  assert.match(afterSave, new RegExp('^> 最后更新：' + today + '　｜　文档版本：v3$', 'm'))
  assert.equal(runtime.byClass('shm-log-row').length, 5)
  assert.ok(runtime.byClass('shm-log-row')[0].textContent().includes('排序'))
  assert.ok(runtime.byClass('shm-log-row')[0].textContent().includes('调整当前记录顺序：R3 / R1 / R2'))
  assert.ok(runtime.byText('button', '新增记录').length === 1)
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '备忘录.txt' })

  // No-op save with no moves posts the same order, gets changed:false and does not write or log.
  runtime.click(sortButton())
  await runtime.waitFor(() => runtime.byClass('shm-reorder-hint').length === 1, 'reorder reopened for no-op')
  runtime.click(runtime.byText('button', '保存顺序')[0])
  await runtime.waitFor(() => runtime.byClass('shm-reorder-hint').length === 0 && pageText(runtime).includes('顺序没有变化，未写入记录。'), 'reorder no-op save')
  assert.equal(fs.readFileSync(memoPath, 'utf8'), afterSave)

  // Cancel discards a moved draft and never writes.
  runtime.click(sortButton())
  await runtime.waitFor(() => runtime.byClass('shm-reorder-hint').length === 1, 'reorder reopened for cancel')
  runtime.click(moveButton('上移记录 R2'))
  await runtime.waitFor(() => recordIds(runtime).join(',') === 'R3,R2,R1', 'draft move before cancel')
  runtime.click(runtime.byText('button', '取消排序')[0])
  await runtime.waitFor(() => runtime.byClass('shm-reorder-hint').length === 0 && recordIds(runtime).join(',') === 'R3,R1,R2', 'reorder cancelled')
  assert.equal(fs.readFileSync(memoPath, 'utf8'), afterSave)
  assert.equal(runtime.byClass('shm-log-row').length, 5)

  // Dirty sort drafts block switching away; the draft order and mode stay.
  runtime.click(sortButton())
  await runtime.waitFor(() => runtime.byClass('shm-reorder-hint').length === 1, 'reorder reopened for guard')
  runtime.click(moveButton('上移记录 R2'))
  await runtime.waitFor(() => recordIds(runtime).join(',') === 'R3,R2,R1', 'dirty reorder draft')
  runtime.click(trigger(runtime))
  await runtime.waitFor(() => runtime.byClass('shm-doc-menu').length === 1, 'menu opens during dirty sort')
  runtime.click(itemByFile(runtime, 'other.md'))
  await runtime.waitFor(() => pageText(runtime).includes('当前有未保存的顺序调整'), 'reorder dirty guard notice')
  assert.equal(trigger(runtime).textContent(), '备忘录')
  assert.equal(runtime.byClass('shm-reorder-hint').length, 1)
  assert.deepEqual(recordIds(runtime), ['R3', 'R2', 'R1'])
  assert.equal(fs.readFileSync(memoPath, 'utf8'), afterSave)
  runtime.click(runtime.byText('button', '取消排序')[0])
  await runtime.waitFor(() => runtime.byClass('shm-reorder-hint').length === 0 && recordIds(runtime).join(',') === 'R3,R1,R2', 'cancel after guard')

  // Stale sort fails inline, keeps the draft/mode, reloads latest and does not write stale order.
  runtime.click(sortButton())
  await runtime.waitFor(() => runtime.byClass('shm-reorder-hint').length === 1, 'reorder reopened for stale')
  runtime.click(moveButton('上移记录 R2'))
  await runtime.waitFor(() => recordIds(runtime).join(',') === 'R3,R2,R1', 'stale reorder draft')
  const externalText = afterSave.replace('- 示例记录一的内容。', '- 示例记录一的内容。\n- 外部设备补充')
  fs.writeFileSync(memoPath, externalText, 'utf8')
  runtime.click(runtime.byText('button', '保存顺序')[0])
  await runtime.waitFor(
    () => runtime.byClass('shm-inline-error').length === 1
      && pageText(runtime).includes('顺序在调整后已有新版本')
      && pageText(runtime).includes('外部设备补充'),
    'stale reorder rejected and latest reloaded',
  )
  assert.equal(runtime.byClass('shm-reorder-hint').length, 1)
  assert.deepEqual(recordIds(runtime), ['R3', 'R2', 'R1'])
  assert.equal(fs.readFileSync(memoPath, 'utf8'), externalText)
  assert.equal(runtime.byClass('shm-log-row').length, 5)
  runtime.click(runtime.byText('button', '取消排序')[0])
  await runtime.waitFor(() => runtime.byClass('shm-reorder-hint').length === 0 && recordIds(runtime).join(',') === 'R3,R1,R2', 'cancel stale reorder')
  assert.ok(recordCard(runtime, 'R1').textContent().includes('外部设备补充'))

  // Sorting is disabled with zero or one active record.
  const zeroDir = makeTempDir()
  const oneDir = makeTempDir()
  t.after(() => {
    fs.rmSync(zeroDir, { recursive: true, force: true })
    fs.rmSync(oneDir, { recursive: true, force: true })
  })
  fs.writeFileSync(path.join(zeroDir, '备忘录.txt'), templateDoc('空文档'), 'utf8')
  fs.writeFileSync(path.join(oneDir, '备忘录.txt'), templateDoc('单条').replace(
    '## 二、当前备忘记录（共 0 条）\n\n（暂无）',
    '## 二、当前备忘记录（共 1 条）\n\n### R1 — 唯一\n- 唯一内容',
  ), 'utf8')
  const zeroRuntime = await mount(zeroDir)
  t.after(() => zeroRuntime.close())
  await zeroRuntime.waitFor(() => pageText(zeroRuntime).includes('还没有当前记录'), 'zero-record memo loaded')
  assert.equal(zeroRuntime.byText('button', '排序')[0].props.disabled, true)
  const oneRuntime = await mount(oneDir)
  t.after(() => oneRuntime.close())
  await oneRuntime.waitFor(() => oneRuntime.byClass('shm-record').length === 1, 'single-record memo loaded')
  assert.equal(oneRuntime.byText('button', '排序')[0].props.disabled, true)
})

test('client auto-refreshes on visibility/focus/pageshow and idle polling, shows sync status, and skips while drafts or modals are open', async (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const memoPath = path.join(dir, '备忘录.txt')
  fs.writeFileSync(memoPath, V3, 'utf8')
  const runtime = await mount(dir)
  let closed = false
  t.after(async () => { if (!closed) await runtime.close() })
  await runtime.waitFor(() => runtime.byClass('shm-record').length === 3 && pageText(runtime).includes('R1'), 'initial memo load')
  const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
  const intervals = runtime.intervals()
  assert.equal(intervals.length, 1)
  assert.ok(intervals[0].ms >= 10000 && intervals[0].ms <= 15000, 'poll interval should be about 10–15 seconds')
  const syncText = () => runtime.byClass('shm-sync-status')[0]?.textContent() ?? ''
  assert.match(syncText(), /^已同步 · 更新于 \d{2}:\d{2}$/)
  assert.ok(pageText(runtime).includes('读取于'))
  assert.equal(runtime.byClass('shm-sync-status')[0].props.title.includes('大约') || runtime.byClass('shm-sync-status')[0].props.title.includes('约每 12 秒'), true)

  // Returning to the tab (visibilitychange) pulls in an external edit.
  const visibleText = V3.replace('- 示例记录一的内容。', '- 示例记录一的内容。\n- 可见性刷新新增')
  fs.writeFileSync(memoPath, visibleText, 'utf8')
  assert.equal(pageText(runtime).includes('可见性刷新新增'), false)
  runtime.document.dispatch('visibilitychange', {})
  await runtime.waitFor(() => pageText(runtime).includes('可见性刷新新增'), 'visibility refresh')
  await runtime.waitFor(() => pageText(runtime).includes('检测到文件已更新，已重新读取最新版。'), 'silent update notice')
  assert.match(syncText(), /^已同步 · 更新于 \d{2}:\d{2}$/)
  await sleep(5)

  // Window focus pulls the next external edit.
  const focusText = visibleText.replace('- 图待定，预算问题。', '- 图待定，预算问题。\n- 聚焦刷新新增')
  fs.writeFileSync(memoPath, focusText, 'utf8')
  runtime.dispatchWindow('focus', {})
  await runtime.waitFor(() => pageText(runtime).includes('聚焦刷新新增'), 'focus refresh')
  await sleep(5)

  // pageshow (returning to the page) also refreshes.
  const showText = focusText.replace('- 图待定，预算问题。', '- 图待定，预算问题。\n- 返回页面刷新新增')
  fs.writeFileSync(memoPath, showText, 'utf8')
  runtime.dispatchWindow('pageshow', {})
  await runtime.waitFor(() => pageText(runtime).includes('返回页面刷新新增'), 'pageshow refresh')
  await sleep(5)

  // The idle poll timer performs the same silent refresh.
  const pollText = showText.replace('- 图待定，预算问题。', '- 图待定，预算问题。\n- 定时轮询新增')
  fs.writeFileSync(memoPath, pollText, 'utf8')
  assert.equal(pageText(runtime).includes('定时轮询新增'), false)
  runtime.runIntervals(10000)
  await runtime.waitFor(() => pageText(runtime).includes('定时轮询新增'), 'poll refresh')
  await sleep(5)

  // An open add form with an unsaved draft blocks every auto-refresh trigger and preserves the draft.
  runtime.click(runtime.byText('button', '新增记录')[0])
  await runtime.waitFor(() => runtime.byId('shm-add-text').length === 1, 'add form opened')
  runtime.change(runtime.byId('shm-add-text')[0], '本地未保存的新增草稿')
  await runtime.waitFor(() => runtime.byId('shm-add-text')[0].props.value === '本地未保存的新增草稿', 'add draft typed')
  const formExternal = pollText.replace('- 图待定，预算问题。', '- 图待定，预算问题。\n- 有表单草稿时外部写入')
  fs.writeFileSync(memoPath, formExternal, 'utf8')
  runtime.document.dispatch('visibilitychange', {})
  runtime.dispatchWindow('focus', {})
  runtime.dispatchWindow('pageshow', {})
  runtime.runIntervals(10000)
  await sleep(90)
  assert.equal(pageText(runtime).includes('有表单草稿时外部写入'), false, 'auto refresh must not run while an add-form draft is open')
  assert.equal(runtime.byId('shm-add-text')[0].props.value, '本地未保存的新增草稿')
  assert.equal(fs.readFileSync(memoPath, 'utf8'), formExternal)
  runtime.click(runtime.byText('button', '取消')[0])
  await runtime.waitFor(() => runtime.byId('shm-add-text').length === 0, 'add form cancelled')
  runtime.dispatchWindow('focus', {})
  await runtime.waitFor(() => pageText(runtime).includes('有表单草稿时外部写入'), 'refresh resumes after cancelling add form')
  await sleep(5)

  // An open direct-edit modal (even before edits) blocks refresh and keeps its local input untouched.
  runtime.click(recordButton(runtime, 'R2', '编辑'))
  await runtime.waitFor(() => runtime.byId('shm-direct-title').length === 1, 'direct edit dialog opened')
  runtime.change(runtime.byId('shm-direct-title')[0], '本地直接编辑草稿')
  await runtime.waitFor(() => runtime.byId('shm-direct-title')[0].props.value === '本地直接编辑草稿', 'direct edit draft typed')
  const modalExternal = formExternal.replace('- 图待定，预算问题。', '- 图待定，预算问题。\n- 有模态草稿时外部写入')
  fs.writeFileSync(memoPath, modalExternal, 'utf8')
  runtime.document.dispatch('visibilitychange', {})
  runtime.dispatchWindow('focus', {})
  runtime.dispatchWindow('pageshow', {})
  runtime.runIntervals(10000)
  await sleep(90)
  assert.equal(pageText(runtime).includes('有模态草稿时外部写入'), false, 'auto refresh must not run while a modal/draft is open')
  assert.equal(runtime.byId('shm-direct-title')[0].props.value, '本地直接编辑草稿')
  assert.equal(runtime.byClass('shm-direct-dialog').length, 1)
  runtime.click(runtime.byText('button', '取消')[0])
  await runtime.waitFor(() => runtime.byClass('shm-direct-dialog').length === 0, 'direct edit modal cancelled')
  runtime.document.dispatch('visibilitychange', {})
  await runtime.waitFor(() => pageText(runtime).includes('有模态草稿时外部写入'), 'refresh resumes after closing modal')
  assert.equal(pageText(runtime).includes('本地直接编辑草稿'), false)

  // No new persistence: only the selected filename is in localStorage, and polling stops on unmount.
  assert.deepEqual(runtime.storage.dump(), { [SELECTED_KEY]: '备忘录.txt' })
  assert.equal(runtime.intervals().length, 1)
  runtime.unmount()
  assert.equal(runtime.intervals().length, 0)
  await runtime.server.close()
  closed = true
})
