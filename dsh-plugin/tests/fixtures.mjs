import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import zlib from 'node:zlib'
import { renderTemplate } from '../lib/template.js'

/** A small but structurally faithful v3 shared memo fixture. */
export const V3 = `# 备忘录（共享版）

> 测试用备忘录。
> 最后更新：2026-12-20　｜　文档版本：v3

## 一、给协助记录者的说明

- **本文件是唯一主文档**。
- 编号 R1、R2、R3… 是稳定编号：删除某条后，其余条目的编号保持不变，不重新编号。
- 新记录用「R-日期-设备-序号」，例如 R-20261220-PC-01、R-20261220-MAC-01（现有 R1–R3 保留不变）。

### 多设备同步约定（2026-12-20 新增）

1. **写前先读**：每次修改前重新读取最新版，并检查同步盘里有没有冲突副本。
2. **只追加、不改旧行**：新记录另起编号；要修改就在该条下追加「更新（日期）：…」；完成不抹掉编号，在「四、已完成／已删除」追加「R2｜完成｜时间｜设备」。
3. **编号防撞**：新记录用「R-日期-设备-序号」，例如 R-20261220-PC-01、R-20261220-MAC-01。
4. **冲突取并集**：两边都有新增 → 全部保留、按编号去重。
5. **改动留痕**：每次改动在「五、变更日志」追加一行：时间｜设备｜动作｜编号｜摘要。

## 二、当前备忘记录（共 3 条）

### R1
- 示例记录一的内容。

### R2 — 示例项目
- 关于 示例项目的设置：目前看到的是一个 6 元左右空白的。
- 图待定，预算问题。

### R3 — 示例计划
- 关于示例计划的设计，其中包含配件、组件。
- 配件：预算先定在 100 左右。
- 组件：为定制组件类的。
- 由于有经验，项目与定制组件可以自己制作。

## 三、用户对 AI 说的话（*）

- *示例留言一（示例）
- *示例留言二（示例）

## 四、已完成／已删除

（暂无）

## 五、变更日志（只追加）

- 2026-11-08 13:11｜Windows DSH｜创建｜—｜建立备忘录，记入 R1–R3
- 2026-11-08 13:16｜Windows DSH｜规则｜—｜记入（*）规则与用户的两句（*）留言
- 2026-12-20 21:12｜Windows DSH｜整理｜—｜整理为共享版
- 2026-12-20 21:30｜Windows DSH｜规则｜—｜新增「多设备同步约定」与变更日志
`

export function makeTempDir(prefix = 'dsh-shared-memo-test-') {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix))
}

export function linesWithoutCount(text) {
  return text.split(/\r\n|\n|\r/)
}

/** Fixed local clock used by template/creation fixtures. */
export const TEMPLATE_NOW = new Date(2026, 11, 20, 12, 34, 0)

/** A fresh valid v3 document rendered from the universal template. */
export function templateDoc(title, options = {}) {
  return renderTemplate({
    title,
    now: options.now ?? TEMPLATE_NOW,
    platform: options.platform ?? 'darwin',
  })
}

/** Write a UTF-8 file (usually a memo fixture) and return its full path. */
export function writeDoc(dir, name, text) {
  const file = path.join(dir, name)
  fs.writeFileSync(file, text, 'utf8')
  return file
}

// ---------- tiny ZIP/DOCX fixture builders (no external dependencies) ----------

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let index = 0; index < 256; index += 1) {
    let value = index
    for (let bit = 0; bit < 8; bit += 1) {
      value = (value & 1) !== 0 ? (0xedb88320 ^ (value >>> 1)) : (value >>> 1)
    }
    table[index] = value >>> 0
  }
  return table
})()

export function crc32(buffer) {
  let crc = 0xffffffff
  for (let index = 0; index < buffer.length; index += 1) {
    crc = CRC_TABLE[(crc ^ buffer[index]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

/** Build a minimal standard ZIP archive from `{ name, data, method? }` entries. */
export function buildZip(entries) {
  const localParts = []
  const centralParts = []
  let offset = 0
  for (const entry of entries) {
    const nameBuffer = Buffer.from(entry.name, 'utf8')
    const data = Buffer.isBuffer(entry.data) ? entry.data : Buffer.from(String(entry.data), 'utf8')
    const method = entry.method === undefined ? 8 : entry.method
    const compressed = method === 8 ? zlib.deflateRawSync(data) : data
    const checksum = crc32(data)
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034b50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6)
    local.writeUInt16LE(method, 8)
    local.writeUInt16LE(0, 10)
    local.writeUInt16LE(0, 12)
    local.writeUInt32LE(checksum, 14)
    local.writeUInt32LE(compressed.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuffer.length, 26)
    local.writeUInt16LE(0, 28)
    localParts.push(local, nameBuffer, compressed)

    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014b50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(method, 10)
    central.writeUInt16LE(0, 12)
    central.writeUInt16LE(0, 14)
    central.writeUInt32LE(checksum, 16)
    central.writeUInt32LE(compressed.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBuffer.length, 28)
    central.writeUInt16LE(0, 30)
    central.writeUInt16LE(0, 32)
    central.writeUInt16LE(0, 34)
    central.writeUInt16LE(0, 36)
    central.writeUInt32LE(0, 38)
    central.writeUInt32LE(offset, 42)
    centralParts.push(central, nameBuffer)
    offset += local.length + nameBuffer.length + compressed.length
  }
  const centralBuffer = Buffer.concat(centralParts)
  const eocd = Buffer.alloc(22)
  eocd.writeUInt32LE(0x06054b50, 0)
  eocd.writeUInt16LE(0, 4)
  eocd.writeUInt16LE(0, 6)
  eocd.writeUInt16LE(entries.length, 8)
  eocd.writeUInt16LE(entries.length, 10)
  eocd.writeUInt32LE(centralBuffer.length, 12)
  eocd.writeUInt32LE(offset, 16)
  eocd.writeUInt16LE(0, 20)
  return Buffer.concat([...localParts, centralBuffer, eocd])
}

export function docxDocumentXml(bodyXml) {
  return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
    + '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
    + `<w:body>${bodyXml}<w:sectPr/></w:body></w:document>`
}

/** Build a minimal `.docx` buffer with the given `<w:body>` XML. */
export function buildDocx(bodyXml, options = {}) {
  const entries = [
    { name: '[Content_Types].xml', data: '<?xml version="1.0"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"/>' },
    { name: '_rels/.rels', data: '<?xml version="1.0"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"/>' },
  ]
  if (options.documentXml !== undefined) {
    entries.push({ name: 'word/document.xml', data: options.documentXml })
  } else {
    entries.push({ name: 'word/document.xml', data: docxDocumentXml(bodyXml) })
  }
  if (Array.isArray(options.extraEntries)) entries.push(...options.extraEntries)
  return buildZip(entries)
}

export function writeDocx(dir, name, bodyXml, options = {}) {
  const file = path.join(dir, name)
  fs.writeFileSync(file, options.buffer ? options.buffer : buildDocx(bodyXml, options))
  return file
}

/** WordprocessingML helpers for test fixtures. */
export function wPara(text, options = {}) {
  let props = ''
  if (options.style) props += `<w:pStyle w:val="${options.style}"/>`
  if (options.outlineLevel !== undefined) props += `<w:outlineLvl w:val="${options.outlineLevel}"/>`
  if (options.list) props += '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="1"/></w:numPr>'
  const run = options.noRun ? text : `<w:r><w:t xml:space="preserve">${text}</w:t></w:r>`
  return `<w:p>${props ? `<w:pPr>${props}</w:pPr>` : ''}${run}</w:p>`
}

export function wTable(rows) {
  const rowXml = rows.map((cells) => `<w:tr>${cells.map((cell) => `<w:tc>${wPara(cell)}</w:tc>`).join('')}</w:tr>`).join('')
  return `<w:tbl><w:tblPr/><w:tblGrid/>${rowXml}</w:tbl>`
}

/** Multiset difference of non-empty lines: lines in `after` not accounted for by `before`. */
export function lineDiff(before, after) {
  const counts = new Map()
  for (const line of before.filter((line) => line.trim() !== '')) counts.set(line, (counts.get(line) ?? 0) + 1)
  const added = []
  for (const line of after.filter((line) => line.trim() !== '')) {
    const left = counts.get(line) ?? 0
    if (left > 0) counts.set(line, left - 1)
    else added.push(line)
  }
  const removed = []
  for (const [line, count] of counts) {
    for (let index = 0; index < count; index += 1) removed.push(line)
  }
  return { added, removed }
}
