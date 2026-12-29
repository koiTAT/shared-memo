import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import vm from 'node:vm'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const PACKAGE_NAME = '@dsh-local/view-33e72814-d211-4097-ae6f-f967f3897a04'
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8')

test('manifest, patch and exports match the reserved package and install contract', () => {
  const pkg = JSON.parse(read('package.json'))
  assert.equal(pkg.name, PACKAGE_NAME)
  assert.equal(pkg.version, '0.1.0')
  assert.equal(pkg.private, true)
  assert.equal(pkg.type, 'module')
  assert.equal(pkg.dsh.bundle.patch, './cordis.patch.yml')
  assert.deepEqual(pkg.dsh.client, {
    platform: 'web',
    immediately: true,
    inject: [
      '@deepseek-ai/dsh-client-locale',
      '@deepseek-ai/dsh-client-ui-layout',
      '@deepseek-ai/dsh-client-ui-sidebar',
    ],
  })
  assert.deepEqual(pkg.exports, {
    '.': './index.js',
    './client': './client.js',
    './locale/*.json': './locale/*.json',
    './icon': './icon.svg',
  })
  for (const runtime of ['index.js', 'client.js', 'lib/memo.js', 'lib/service.js', 'lib/template.js', 'lib/documents.js', 'lib/workspace.js', 'lib/files.js', 'lib/docx.js', 'lib/import.js', 'cordis.patch.yml', 'locale/zh.json', 'locale/en.json', 'icon.svg', 'README.md']) {
    assert.ok(fs.existsSync(path.join(ROOT, runtime)), 'missing runtime file ' + runtime)
    const covered = pkg.files.some((entry) => entry === runtime
      || (entry.endsWith('/*.json') && runtime.startsWith(entry.slice(0, -'*.json'.length)) && runtime.endsWith('.json'))
      || runtime.startsWith(entry + '/'))
    assert.ok(covered, 'runtime file not covered by files[]: ' + runtime)
  }

  const patch = JSON.parse(read('cordis.patch.yml'))
  assert.ok(Array.isArray(patch) && patch.length === 1)
  assert.deepEqual(Object.keys(patch[0]), ['insert'])
  assert.equal(patch[0].insert.length, 1)
  const row = patch[0].insert[0]
  assert.equal(row.name, PACKAGE_NAME)
  assert.ok(row.id.startsWith(PACKAGE_NAME + ':'))
  for (const key of Object.keys(row)) assert.ok(['id', 'name'].includes(key), 'unexpected inserted row key ' + key)
  for (let index = 0; index < patch[0].insert.length; index += 1) {
    const inserted = patch[0].insert[index]
    assert.ok(inserted.id.startsWith(PACKAGE_NAME + ':'))
    assert.equal(inserted.name, PACKAGE_NAME)
  }
})

test('locale metadata and README are complete and match the implemented v3 completion rule', () => {
  for (const locale of ['zh', 'en']) {
    const dict = JSON.parse(read('locale/' + locale + '.json'))
    assert.equal(typeof dict.meta.title, 'string')
    assert.ok(dict.meta.title.trim().length > 0)
    assert.equal(typeof dict.meta.description, 'string')
    assert.ok(dict.meta.description.length > 80)
    assert.equal('detail' in dict.meta, false, 'README is the detail fallback, so meta.detail stays unset')
  }
  assert.equal(JSON.parse(read('locale/zh.json')).meta.title, '共享备忘录')
  assert.equal(JSON.parse(read('locale/en.json')).meta.title, 'Shared memo')
  const zh = JSON.parse(read('locale/zh.json')).meta.description
  assert.match(zh, /移除该条并更新计数/)
  assert.match(zh, /第四节追加完成行/)
  assert.match(zh, /filePath/)
  assert.match(zh, /folderPath/)
  assert.match(zh, /独立文档/)
  assert.match(zh, /sharedMemo\.selectedDocument/)
  assert.match(zh, /纯文本/)
  assert.match(zh, /Word/)
  assert.match(zh, /导入/)
  assert.match(zh, /直接编辑/)
  assert.match(zh, /排序/)
  assert.match(zh, /已同步/)
  const en = JSON.parse(read('locale/en.json')).meta.description
  assert.match(en, /completion removes the record from section II/)
  assert.match(en, /filePath/)
  assert.match(en, /folderPath/)
  assert.match(en, /independent document/)
  assert.match(en, /sharedMemo\.selectedDocument/)
  assert.match(en, /plain text/)
  assert.match(en, /docx|Word/)
  assert.match(en, /import/)
  assert.match(en, /direct editing/i)
  assert.match(en, /reordering/i)
  assert.match(en, /Synced/)
  const readme = read('README.md')
  for (const term of ['写前重读', '冲突副本', '只追加', '共 N 条', 'filePath', '标记完成', '不建立数据库', '冲突取并集', 'R-日期-设备-序号', 'save_text', 'revision_conflict', 'mode:\'markdown\'', 'import-docx', 'lib/docx.js', '此类型暂不支持预览', 'set_ai', '对 AI 说的话', 'aiStatements', '有提醒', '搜索文件…（名称或标题）', '不自动重放', 'tests/features.test.mjs']) {
    assert.ok(readme.includes(term), 'README missing ' + term)
  }
  assert.ok(readme.includes('从第二节移除该条记录'))
})

test('icon is original, valid SVG geometry, within the size limit, and has no embedded resources or text', () => {
  const iconPath = path.join(ROOT, 'icon.svg')
  const stat = fs.statSync(iconPath)
  assert.ok(stat.size > 200 && stat.size <= 256 * 1024)
  const svg = fs.readFileSync(iconPath, 'utf8')
  assert.match(svg, /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="36" height="36" viewBox="0 0 36 36">/)
  assert.match(svg, /<\/svg>\s*$/)
  for (const banned of ['<script', '<style', '<image', '<foreignObject', '<text', 'onload=', 'onclick=', 'href=', 'url(']) {
    assert.equal(svg.toLowerCase().includes(banned.toLowerCase()), false, 'icon must not contain ' + banned)
  }
  assert.ok((svg.match(/<path\b/g) || []).length >= 3)
})

test('package contains no symlinks and every JavaScript entry point parses', () => {
  const walk = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      const stat = fs.lstatSync(full)
      assert.equal(stat.isSymbolicLink(), false, 'unexpected symlink: ' + full)
      if (stat.isDirectory()) walk(full)
    }
  }
  walk(ROOT)
  for (const rel of ['index.js', 'client.js', 'lib/memo.js', 'lib/service.js', 'lib/template.js', 'lib/documents.js', 'lib/workspace.js', 'lib/files.js', 'lib/docx.js', 'lib/import.js', 'tests/fixtures.mjs']) {
    const result = spawnSync(process.execPath, ['--check', path.join(ROOT, rel)], {
      encoding: 'utf8',
      env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
    })
    assert.equal(result.status, 0, `${rel} failed syntax check: ${result.stderr}`)
  }
})

test('client dictionaries cover every literal translate call and CSS uses only --dsw-alias-* colour tokens', () => {
  const code = read('client.js')
  const zhMatch = code.match(/const zh = \{([\s\S]*?)\n    \}\n\n    const en = \{/)
  assert.ok(zhMatch, 'zh dictionary block found')
  const enMatch = code.match(/const en = \{([\s\S]*?)\n    \}\n\n    const ERROR_KEYS = \{/)
  assert.ok(enMatch, 'en dictionary block found')
  const keysOf = (block) => [...block.matchAll(/^      ([A-Za-z0-9_]+):/gm)].map((match) => match[1])
  const zhKeys = keysOf(zhMatch[1])
  const enKeys = keysOf(enMatch[1])
  assert.deepEqual([...zhKeys].sort(), [...enKeys].sort())
  assert.equal(new Set(zhKeys).size, zhKeys.length)
  const used = new Set([...code.matchAll(/\bt\('([A-Za-z0-9_]+)'/g)].map((match) => match[1]))
  for (const key of used) {
    assert.ok(zhKeys.includes(key), 'missing zh key ' + key)
    assert.ok(enKeys.includes(key), 'missing en key ' + key)
  }
  const errorBlock = code.match(/const ERROR_KEYS = \{([\s\S]*?)\n    \}/)
  assert.ok(errorBlock)
  for (const match of errorBlock[1].matchAll(/:\s*'([A-Za-z0-9_]+)'/g)) {
    assert.ok(zhKeys.includes(match[1]), 'missing zh error key ' + match[1])
  }

  const styles = code.match(/const STYLES = `([\s\S]*?)`\n\n    function mountStyles/)
  assert.ok(styles, 'STYLES block found')
  const css = styles[1]
  assert.equal(/#[0-9a-fA-F]{3,8}\b/.test(css), false, 'literal hex colour in CSS')
  assert.equal(/\brgba?\(|\bhsla?\(/.test(css), false, 'literal rgb/hsl colour in CSS')
  const tokens = [...css.matchAll(/--dsw-[a-z0-9-]+/g)].map((match) => match[0])
  assert.ok(tokens.length > 20)
  for (const token of tokens) assert.ok(token.startsWith('--dsw-alias-'), 'non-alias colour token: ' + token)
  assert.equal(css.includes('@import'), false)
  // The only browser storage allowed is the selected-document preference.
  assert.ok(code.includes("const SELECTED_DOCUMENT_KEY = 'sharedMemo.selectedDocument'"))
  const storageCalls = [...code.matchAll(/localStorage\.(getItem|setItem|removeItem)\(([^)]*)\)/g)]
  assert.equal(storageCalls.length, 3, 'expected get/set/remove for the selected-document preference only')
  for (const match of storageCalls) {
    assert.match(match[2], /^\s*SELECTED_DOCUMENT_KEY\s*(?:,\s*name)?\s*$/, 'unexpected localStorage access: ' + match[0])
  }
  assert.equal(
    /localStorage\.[a-zA-Z]+\([^)]*(?:addText|editText|newDocText|newDocName|document\.document|payload|state\.data)/.test(code),
    false,
    'memo content must never be persisted to browser storage',
  )
  assert.equal(code.includes('document.body.appendChild'), false)
  assert.equal(/require\(['"]@deepseek-ai\//.test(code), false, 'no Harness Client package may be required')
  assert.equal(/from ['"]@deepseek-ai\//.test(code), false)
})

test('client registers both sidebar launcher and main page, cleans up on disposal, and only resets its own selected panel', () => {
  const code = read('client.js')
  const loaded = []
  const fakeReact = {
    createElement: () => null,
    Fragment: Symbol('Fragment'),
    useCallback: (fn) => fn,
    useEffect: () => {},
    useRef: (value) => ({ current: value }),
    useState: (value) => [value, () => {}],
  }
  const sandbox = {
    window: { __ModuleLoader__: { load(definition) { loaded.push(definition) } } },
  }
  vm.runInNewContext(code, sandbox, { filename: 'client.js' })
  assert.equal(loaded.length, 1)
  assert.equal(loaded[0].id, PACKAGE_NAME)
  assert.equal(typeof loaded[0].factory, 'function')
  const plugin = loaded[0].factory((name) => {
    assert.equal(name, 'react')
    return fakeReact
  })
  assert.deepEqual([...plugin.inject], ['slots', 'layout', 'locale'])
  assert.equal(typeof plugin.apply, 'function')

  function runApply(activePanelId) {
    const registrations = []
    const injectKeys = []
    const cleanups = []
    const selections = []
    const localeRegistrations = []
    const styles = []
    const fakeDocument = {
      createElement(tag) {
        return { tag, dataset: {}, textContent: '', removed: false, remove() { this.removed = true } }
      },
      head: { appendChild(node) { styles.push(node) } },
    }
    sandbox.document = fakeDocument
    const ctx = {
      layout: {
        panelInfo: { getSnapshot: () => ({ activePanelId }) },
        selectPanel(id) { selections.push(id) },
      },
      locale: {
        register(ns, dicts) {
          localeRegistrations.push({ ns, dicts })
          return () => {}
        },
        bind() { return (key) => key },
      },
      slots: {
        inject(key, callback) {
          injectKeys.push(key)
          const dispose = callback()
          cleanups.push(dispose)
          return dispose
        },
        register(options, component) {
          const entry = { options, component, active: true }
          registrations.push(entry)
          return () => { entry.active = false }
        },
      },
      effect(fn) {
        const cleanup = fn()
        if (typeof cleanup === 'function') cleanups.push(cleanup)
        return cleanup
      },
    }
    plugin.apply(ctx)
    return { registrations, injectKeys, cleanups, selections, localeRegistrations, styles, fakeDocument }
  }

  const first = runApply('shared-memo')
  assert.deepEqual(first.injectKeys, ['main', 'sidebar.panellist'])
  const main = first.registrations.find((entry) => entry.options.name === 'main')
  const launcher = first.registrations.find((entry) => entry.options.name === 'sidebar.panellist')
  assert.ok(main && launcher)
  assert.equal(main.options.key, 'shared-memo')
  assert.equal(main.options.locale, 'sharedMemo')
  assert.equal(launcher.options.id, 'shared-memo')
  assert.equal(launcher.options.order, 30)
  assert.equal(launcher.options.locale, 'sharedMemo')
  assert.equal(typeof launcher.options.label, 'function')
  assert.equal(launcher.options.label(), 'panel')
  const injected = main.options.inject()
  assert.equal(typeof injected.t, 'function')
  injected.onClose()
  assert.deepEqual(first.selections, [null])
  first.cleanups.forEach((cleanup) => cleanup())
  assert.equal(main.active, false)
  assert.equal(launcher.active, false)
  assert.equal(first.styles[0].removed, true)
  // Disposing while still on the plugin page returns to the Conversation.
  assert.deepEqual(first.selections, [null, null])

  const second = runApply('conversation')
  second.cleanups.forEach((cleanup) => cleanup())
  // Another panel was selected when the plugin unloaded; leave it alone.
  assert.deepEqual(second.selections, [])
})

test('README documents the configuration path and the completion removal semantics', () => {
  const readme = read('README.md')
  assert.ok(readme.includes('cordis.patch.yml'))
  assert.ok(readme.includes("filePath: '~/Library/Mobile Documents/com~apple~CloudDocs/SharedMemo/备忘录.txt'"))
  assert.ok(readme.includes('不会把副本内容合并进主文档，也不会覆盖、改名或删除副本'))
  assert.ok(readme.includes('4. **标记完成**'))
  for (const term of [
    'folderPath',
    'defaultDocument',
    'POST /shared-memo/documents',
    'GET /shared-memo/state',
    'sharedMemo.selectedDocument',
    '新建文档',
    'lib/template.js',
    'document_not_found',
    'document_exists',
    '路径穿越',
    '/shared-memo/import-docx',
    'save_text',
    'mode:\'markdown\'',
    '纯文本',
    'DOCX',
    'lib/docx.js',
    'tests/docx.test.mjs',
    'tests/files.test.mjs',
    'direct_edit',
    'reorder',
    '直接编辑',
    '调整当前记录顺序：',
    '已同步 · 更新于',
  ]) {
    assert.ok(readme.includes(term), 'README missing multi-document term: ' + term)
  }
})
