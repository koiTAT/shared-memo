import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { MemoError, analyzeDocument } from '../lib/memo.js'
import {
  docxBlocksToMarkdown,
  extractDocx,
  extractDocxBuffer,
  inferHeading,
} from '../lib/docx.js'
import { createMemoWorkspace } from '../lib/workspace.js'
import {
  TEMPLATE_NOW,
  buildDocx,
  buildZip,
  docxDocumentXml,
  makeTempDir,
  templateDoc,
  wPara,
  wTable,
  writeDoc,
  writeDocx,
} from './fixtures.mjs'

function isMemoError(code, status) {
  return (error) => error instanceof MemoError && error.code === code && error.status === status
}

function fixedWorkspace(dir) {
  return createMemoWorkspace({ folderPath: dir }, {
    platform: 'darwin',
    now: () => new Date(TEMPLATE_NOW.getTime()),
  })
}

test('extracts structured blocks from DOCX: title, headings, lists, tables, breaks/entities and Markdown heuristics', () => {
  const body = [
    wPara('项目计划', { style: 'Title' }),
    wPara('前言段落。'),
    wPara('一、背景', { style: 'Heading1' }),
    wPara('背景说明第一段。'),
    wPara('背景要点二'),
    wPara('一级列表项', { list: true }),
    wPara('二、安排', { style: 'Heading1' }),
    wTable([['事项', '负责人'], ['设计', '小王'], ['开发', '小李']]),
    wPara('1.1 细节', { style: 'Heading2' }),
    wPara('# Markdown 标题'),
    wPara('Markdown 下面正文'),
    wPara('（一）补充小节'),
    wPara('结尾说明'),
  ].join('')

  const buffer = buildDocx(body)
  const extracted = extractDocxBuffer(buffer)
  assert.equal(extracted.title, '项目计划')
  assert.equal(extracted.truncated, false)
  assert.deepEqual(extracted.counts, { headings: 6, paragraphs: 5, lists: 1, tableRows: 3 })

  const types = extracted.blocks.map((block) => block.type)
  assert.deepEqual(types, [
    'heading', 'paragraph', 'heading', 'paragraph', 'paragraph', 'list',
    'heading', 'tableRow', 'tableRow', 'tableRow', 'heading',
    'heading', 'paragraph', 'heading', 'paragraph',
  ])
  assert.equal(extracted.blocks[0].isTitle, true)
  assert.equal(extracted.blocks[0].level, 1)
  assert.deepEqual(extracted.blocks[2], { type: 'heading', level: 1, text: '一、背景' })
  assert.deepEqual(extracted.blocks[5], { type: 'list', text: '一级列表项' })
  assert.deepEqual(extracted.blocks[7].cells, ['事项', '负责人'])
  assert.equal(extracted.blocks[7].text, '事项 ｜ 负责人')
  assert.deepEqual(extracted.blocks[10], { type: 'heading', level: 2, text: '1.1 细节' })
  assert.deepEqual(extracted.blocks[11], { type: 'heading', level: 1, text: 'Markdown 标题' })
  assert.deepEqual(extracted.blocks[13], { type: 'heading', level: 2, text: '（一）补充小节' })

  // Preview/Markdown rendering keeps headings, bullets and flattened table rows.
  assert.equal(extracted.text, docxBlocksToMarkdown(extracted.blocks))
  assert.match(extracted.text, /^# 项目计划\n\n前言段落。\n\n# 一、背景/)
  assert.match(extracted.text, /\n- 一级列表项\n/)
  assert.match(extracted.text, /\| 事项 \| 负责人 \|/)
  assert.match(extracted.text, /\| 设计 \| 小王 \|/)
  assert.match(extracted.text, /\n## 1\.1 细节\n/)
  assert.match(extracted.text, /\n# Markdown 标题\n/)
  assert.match(extracted.text, /\n## （一）补充小节\n/)

  // Heuristics directly.
  assert.deepEqual(inferHeading('# Title'), { level: 1, text: 'Title' })
  assert.deepEqual(inferHeading('### Sub'), { level: 3, text: 'Sub' })
  assert.deepEqual(inferHeading('一、背景'), { level: 1, text: '一、背景' })
  assert.deepEqual(inferHeading('第二章 计划'), { level: 1, text: '第二章 计划' })
  assert.deepEqual(inferHeading('1. 概述'), { level: 1, text: '1. 概述' })
  assert.deepEqual(inferHeading('1.2 细节'), { level: 2, text: '1.2 细节' })
  assert.equal(inferHeading('普通的一句话。'), null)
  assert.equal(inferHeading('100 元的预算'), null)
})

test('DOCX extraction handles entities, tabs/breaks, outline levels and empty content', () => {
  const paragraph = '<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr>'
    + '<w:r><w:t xml:space="preserve">A &amp; B &lt;tag&gt; &#x4E2D;</w:t></w:r></w:p>'
    + '<w:p>'
    + '<w:r><w:t>first</w:t><w:tab/><w:t>second</w:t><w:br/><w:t>next line</w:t></w:r>'
    + '</w:p>'
    + '<w:p><w:pPr><w:outlineLvl w:val="1"/></w:pPr><w:r><w:t>Outlined</w:t></w:r></w:p>'
    + '<w:p><w:r><w:delText>deleted</w:delText></w:r><w:r><w:t>kept</w:t></w:r></w:p>'
  const extracted = extractDocxBuffer(buildDocx(paragraph))
  assert.equal(extracted.blocks[0].type, 'heading')
  assert.equal(extracted.blocks[0].text, 'A & B <tag> 中')
  // Tab and line break split into separate lines/blocks; deleted text is skipped.
  assert.equal(extracted.text.includes('deleted'), false)
  assert.match(extracted.text, /first/)
  assert.match(extracted.text, /second/)
  assert.match(extracted.text, /next line/)
  assert.match(extracted.text, /kept/)
  assert.ok(extracted.blocks.some((block) => block.type === 'heading' && block.level === 2 && block.text === 'Outlined'))

  const empty = extractDocxBuffer(buildDocx(''))
  assert.deepEqual(empty.blocks, [])
  assert.equal(empty.text, '')
  assert.equal(empty.title, '')
  assert.deepEqual(empty.counts, { headings: 0, paragraphs: 0, lists: 0, tableRows: 0 })
})

test('DOCX extraction reports clean errors for corrupt, missing-part and oversized input', (t) => {
  assert.throws(() => extractDocxBuffer(Buffer.from('not a zip')), isMemoError('invalid_docx', 422))
  assert.throws(() => extractDocxBuffer(Buffer.alloc(0)), isMemoError('invalid_docx', 422))

  const noDocumentXml = buildZip([
    { name: '[Content_Types].xml', data: '<Types/>' },
    { name: 'word/other.xml', data: '<x/>' },
  ])
  assert.throws(() => extractDocxBuffer(noDocumentXml), (error) => error.code === 'invalid_docx' && /word\/document\.xml/.test(error.message))

  const brokenXmlZip = buildZip([{ name: 'word/document.xml', data: '<w:document' }])
  assert.throws(() => extractDocxBuffer(brokenXmlZip), isMemoError('invalid_docx', 422))

  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const zipPath = path.join(dir, 'fake.zip')
  fs.writeFileSync(zipPath, Buffer.from('not a docx'))
  assert.throws(() => extractDocx(zipPath), (error) => error.code === 'invalid_docx' && error.details.path === zipPath)
  assert.throws(() => extractDocx(path.join(dir, 'missing.docx')), isMemoError('missing_file', 404))
})

test('imports DOCX as a new v3 memo with records, bullet conversion, logs and default naming', (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  writeDoc(dir, '备忘录.txt', templateDoc('备忘录'))
  const docxBody = [
    wPara('项目计划', { style: 'Title' }),
    wPara('前言段落。'),
    wPara('一、背景', { style: 'Heading1' }),
    wPara('背景说明第一段。'),
    wPara('背景要点二'),
    wPara('一级列表项', { list: true }),
    wPara('二、安排', { style: 'Heading1' }),
    wTable([['事项', '负责人'], ['设计', '小王']]),
    wPara('1.1 细节', { style: 'Heading2' }),
    wPara('# Markdown 标题'),
    wPara('结尾说明'),
  ].join('')
  const sourcePath = writeDocx(dir, '计划.docx', docxBody)
  const sourceBefore = fs.readFileSync(sourcePath, 'utf8')
  const ws = fixedWorkspace(dir)

  const imported = ws.importDocx({ source: '计划.docx' })
  assert.equal(imported.kind, 'memo')
  assert.equal(imported.mode, 'memo')
  assert.equal(imported.source, '计划.docx')
  assert.equal(imported.document.name, '计划.md')
  assert.equal(imported.document.kind, 'memo')
  assert.equal(imported.document.title, '项目计划')
  assert.equal(imported.selected, '计划.md')
  assert.equal(imported.result.op, 'import_docx')
  assert.equal(imported.result.mode, 'memo')
  assert.equal(imported.result.records, 4)
  assert.deepEqual(imported.result.recordTitles, ['前言', '一、背景', '二、安排', 'Markdown 标题'])
  assert.equal(fs.existsSync(imported.document.path), true)
  assert.equal(fs.readFileSync(sourcePath, 'utf8'), sourceBefore, 'the source .docx must never be modified')
  assert.ok(imported.documents.some((item) => item.name === '计划.docx' && item.kind === 'docx'))
  assert.ok(imported.documents.some((item) => item.name === '计划.md' && item.kind === 'memo'))

  const text = fs.readFileSync(imported.document.path, 'utf8')
  assert.match(text, /^# 项目计划\n\n> 共享备忘录文档（v3）/)
  assert.match(text, /## 二、当前备忘记录（共 4 条）\n\n### R-20261220-MAC-01 — 前言\n- 前言段落。\n\n### R-20261220-MAC-02 — 一、背景\n- 背景说明第一段。\n- 背景要点二\n- 一级列表项\n\n### R-20261220-MAC-03 — 二、安排\n- 事项 ｜ 负责人\n- 设计 ｜ 小王\n- 1\.1 细节\n\n### R-20261220-MAC-04 — Markdown 标题\n- 结尾说明\n\n## 三、/)
  assert.match(text, /- 2026-12-20 12:34｜Mac DSH｜创建｜—｜创建共享备忘录文档「项目计划」\n- 2026-12-20 12:34｜Mac DSH｜导入｜R-20261220-MAC-01｜从 计划\.docx 导入「前言」：1 条要点\n- 2026-12-20 12:34｜Mac DSH｜导入｜R-20261220-MAC-02｜从 计划\.docx 导入「一、背景」：3 条要点\n- 2026-12-20 12:34｜Mac DSH｜导入｜R-20261220-MAC-03｜从 计划\.docx 导入「二、安排」：3 条要点\n- 2026-12-20 12:34｜Mac DSH｜导入｜R-20261220-MAC-04｜从 计划\.docx 导入「Markdown 标题」：1 条要点\n$/)
  const parsed = analyzeDocument(text)
  assert.equal(parsed.title, '项目计划')
  assert.deepEqual(parsed.counts, { current: 4, completed: 0, changeLog: 5, records: 4 })
  assert.deepEqual(parsed.records.map((record) => record.title), ['前言', '一、背景', '二、安排', 'Markdown 标题'])
  assert.deepEqual(parsed.completedEntries, [])
  assert.deepEqual(parsed.records[1].items.map((item) => item.text), ['背景说明第一段。', '背景要点二', '一级列表项'])
  assert.deepEqual(parsed.records[2].items.map((item) => item.text), ['事项 ｜ 负责人', '设计 ｜ 小王', '1.1 细节'])
  const state = ws.getState('计划.md')
  assert.equal(state.kind, 'memo')
  assert.equal(state.state.document.counts.current, 4)

  // Default target name collision is rejected without overwriting source or existing target.
  assert.throws(() => ws.importDocx({ source: '计划.docx' }), isMemoError('document_exists', 409))
  assert.equal(fs.readFileSync(imported.document.path, 'utf8'), text)
  assert.equal(fs.readFileSync(sourcePath, 'utf8'), sourceBefore)

  // Custom target name and title are editable.
  const custom = ws.importDocx({ source: '计划.docx', name: '计划-副本.txt', title: '  新标题  ' })
  assert.equal(custom.document.name, '计划-副本.txt')
  assert.equal(custom.document.title, '新标题')
  assert.match(fs.readFileSync(custom.document.path, 'utf8'), /^# 新标题\n/)
  assert.match(fs.readFileSync(custom.document.path, 'utf8'), /创建共享备忘录文档「新标题」/)
  assert.equal(fs.readFileSync(sourcePath, 'utf8'), sourceBefore)
})

test('import mode markdown creates a text document; source and existing targets stay untouched', (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  const sourcePath = writeDocx(dir, '说明.docx', [
    wPara('说明文档', { style: 'Heading1' }),
    wPara('第一段正文。'),
    wPara('列表项', { list: true }),
    wTable([['A', 'B'], ['1', '2']]),
  ].join(''))
  const sourceBefore = fs.readFileSync(sourcePath, 'utf8')
  const ws = fixedWorkspace(dir)

  const imported = ws.importDocx({ source: '说明.docx', mode: 'markdown', name: '说明-导入.md', title: '自定义标题' })
  assert.equal(imported.kind, 'text')
  assert.equal(imported.mode, 'markdown')
  assert.equal(imported.document.name, '说明-导入.md')
  assert.equal(imported.document.kind, 'text')
  assert.equal(imported.result.records, 0)
  assert.equal(imported.selected, '说明-导入.md')
  const text = fs.readFileSync(imported.document.path, 'utf8')
  assert.equal(text, '# 说明文档\n\n第一段正文。\n\n- 列表项\n\n| A | B |\n\n| 1 | 2 |\n')
  assert.equal(fs.readFileSync(sourcePath, 'utf8'), sourceBefore)
  // The new Markdown file is classified/editable as plain text, not as a v3 memo.
  const state = ws.getState('说明-导入.md')
  assert.equal(state.kind, 'text')
  assert.equal(state.text, text)
  assert.equal(state.document.kind, 'text')
  assert.equal(ws.getState('说明.docx').kind, 'docx')

  // A DOCX without a leading H1 gets `# {title}` prepended in Markdown mode.
  writeDocx(dir, '无标题.docx', wPara('只有一段正文。'))
  const plain = ws.importDocx({ source: '无标题.docx', mode: 'markdown', name: '无标题.md', title: '补充标题' })
  assert.equal(fs.readFileSync(plain.document.path, 'utf8'), '# 补充标题\n\n只有一段正文。\n')
  assert.equal(plain.document.kind, 'text')

  // Existing target is never overwritten.
  assert.throws(
    () => ws.importDocx({ source: '说明.docx', mode: 'markdown', name: '说明-导入.md' }),
    isMemoError('document_exists', 409),
  )
  assert.equal(fs.readFileSync(imported.document.path, 'utf8'), text)
  assert.equal(fs.readFileSync(sourcePath, 'utf8'), sourceBefore)
})

test('DOCX import validates source/mode/target and rejects traversal or non-docx inputs', (t) => {
  const dir = makeTempDir()
  const escapeTarget = path.join(path.dirname(dir), `shm-import-escape-${process.pid}-${Date.now()}.md`)
  t.after(() => {
    fs.rmSync(dir, { recursive: true, force: true })
    try { fs.rmSync(escapeTarget, { force: true }) } catch { /* ignore */ }
  })
  writeDoc(dir, '普通文本.txt', 'plain')
  writeDocx(dir, '有效.docx', wPara('标题', { style: 'Heading1' }) + wPara('正文'))
  const badDocx = path.join(dir, '坏文件.docx')
  fs.writeFileSync(badDocx, Buffer.from('not a zip'))
  writeDoc(dir, '已存在.md', 'KEEP')
  const ws = fixedWorkspace(dir)
  const before = fs.readdirSync(dir).sort()

  assert.throws(() => ws.importDocx({ source: '../有效.docx' }), isMemoError('invalid_document', 400))
  assert.throws(() => ws.importDocx({ source: '/tmp/有效.docx' }), isMemoError('invalid_document', 400))
  assert.throws(() => ws.importDocx({ source: '普通文本.txt' }), isMemoError('invalid_source', 400))
  assert.throws(() => ws.importDocx({ source: '不存在.docx' }), isMemoError('document_not_found', 404))
  assert.throws(() => ws.importDocx({ source: '坏文件.docx' }), isMemoError('invalid_docx', 422))
  assert.throws(() => ws.importDocx({ source: '有效.docx', mode: 'pdf' }), isMemoError('invalid_import_mode', 400))
  assert.throws(() => ws.importDocx({ source: '有效.docx', name: '已存在.md' }), isMemoError('document_exists', 409))
  assert.throws(() => ws.importDocx({ source: '有效.docx', name: '../escape.md' }), isMemoError('invalid_document_name', 400))
  assert.throws(() => ws.importDocx({ source: '有效.docx', name: '有效.docx' }), isMemoError('invalid_document_name', 400))
  assert.throws(() => ws.importDocx({ source: 42 }), isMemoError('invalid_source', 400))
  assert.throws(() => ws.importDocx(null), isMemoError('invalid_request', 400))
  assert.throws(() => ws.importDocx([]), isMemoError('invalid_request', 400))

  assert.equal(fs.existsSync(escapeTarget), false)
  assert.equal(fs.readFileSync(path.join(dir, '已存在.md'), 'utf8'), 'KEEP')
  assert.deepEqual(fs.readdirSync(dir).sort(), before)
  // No partial target was created by the failed imports.
  assert.equal(fs.existsSync(path.join(dir, '有效.md')), false)
})

test('oversized imported sections split into continuation records with bounded bullets and logs', (t) => {
  const dir = makeTempDir()
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))
  // 65 short paragraphs + one very long paragraph (> max bullet chars).
  let body = wPara('长章节', { style: 'Heading1' })
  for (let index = 1; index <= 65; index += 1) body += wPara(`第 ${index} 条要点`)
  body += wPara('超长内容' + '甲'.repeat(4500))
  writeDocx(dir, '长文.docx', body)
  const ws = fixedWorkspace(dir)
  const imported = ws.importDocx({ source: '长文.docx' })
  const text = fs.readFileSync(imported.document.path, 'utf8')
  const parsed = analyzeDocument(text)

  assert.ok(imported.result.records >= 2)
  assert.equal(parsed.records.length, imported.result.records)
  assert.equal(parsed.changeLog.length, imported.result.records + 1)
  assert.equal(parsed.title, '长章节')
  assert.equal(parsed.records[0].title, '长章节')
  assert.ok(parsed.records[1].title.startsWith('长章节（续'))
  for (const record of parsed.records) {
    assert.ok(record.items.length <= 60, 'record lines must stay bounded: ' + record.items.length)
    assert.ok(record.plainText.length <= 8100, 'record chars must stay bounded: ' + record.plainText.length)
    for (const item of record.items) {
      assert.ok(item.text.length <= 2000, 'single bullet must be split: ' + item.text.length)
    }
  }
  // The long line was split into multiple bullets without losing characters.
  assert.match(text, /超长内容/)
  assert.ok((text.match(/甲/g) || []).length >= 4500)
  assert.ok(parsed.changeLog.slice(1).every((entry) => entry.action === '导入'))
  assert.equal(new Set(parsed.records.map((record) => record.id)).size, parsed.records.length)
  assert.equal(fs.readFileSync(path.join(dir, '长文.docx')).length > 0, true)
})
