/**
 * Client half of the Shared memo bundle.
 *
 * One left-sidebar entry ("共享备忘录") opens a main-area page. The page talks
 * only to the same-origin routes registered by index.js:
 *   GET  /shared-memo/state[?document=] -> selected document + document list
 *   POST /shared-memo/action            -> add / append update / mark complete
 *   POST /shared-memo/documents         -> create a new independent document
 *
 * Every write is planned on the host against a fresh read of the document.
 * The page creates no database and never edits a document itself. The only
 * browser storage it uses is the selected-document preference in
 * localStorage (`sharedMemo.selectedDocument`) — never memo content. Both the
 * sidebar entry and the main page are registered as effects so unloading the
 * plugin removes them together.
 */
window.__ModuleLoader__.load({
  id: '@dsh-local/view-33e72814-d211-4097-ae6f-f967f3897a04',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    const { useCallback, useEffect, useRef, useState } = React

    const NS = 'sharedMemo'
    const PANEL_ID = 'shared-memo'
    const STATE_ROUTE = '/shared-memo/state'
    const ACTION_ROUTE = '/shared-memo/action'
    const DOCUMENTS_ROUTE = '/shared-memo/documents'
    const IMPORT_DOCX_ROUTE = '/shared-memo/import-docx'
    const SELECTED_DOCUMENT_KEY = 'sharedMemo.selectedDocument'
    const MAX_TEXT = 20000

    const zh = {
      panel: "共享备忘录",
      title: "共享备忘录",
      subtitle: "读写 iCloud Drive 共享文件夹中的备忘录、纯文本与 Word 导入",
      pathLabel: "当前文件",
      refresh: "重新读取",
      refreshing: "读取中…",
      refreshTitle: "重新读取当前文件最新版",
      back: "返回会话",
      backTitle: "返回当前会话",
      loading: "正在读取文件…",
      statsCurrent: "当前记录",
      statsCompleted: "已完成记录",
      statsLog: "变更日志",
      sectionCurrent: "当前记录",
      sectionCompleted: "已完成记录",
      sectionLog: "变更日志（只追加）",
      countItems: "{count} 条",
      logOrder: "最新在上",
      actionAdd: "新增记录",
      actionUpdate: "追加更新",
      actionComplete: "标记完成",
      actionCancel: "取消",
      actionSaveAdd: "保存记录",
      actionSaveUpdate: "追加更新",
      actionConfirmComplete: "确认完成",
      actionSaving: "保存中…",
      formAddLabel: "新增记录内容",
      formAddPlaceholder: "写下要记住的内容；换行会保存为多条要点。",
      formAddHint: "保存时自动分配编号（R-日期-设备-序号），已有编号保持不变；该记录会追加在第二节末尾并更新「共 N 条」，同时写入变更日志。",
      formUpdateLabel: "追加更新到 {id}",
      formUpdatePlaceholder: "补充、更正或说明进展；原记录不会被改写。",
      formUpdateHint: "保存时会在 {id} 下追加一行「更新（日期）：…」，并写入变更日志。",
      formCharCount: "{count} / {max}",
      confirmComplete: "完成后会把 {id} 的正文和已有追加更新一并从第二节删除（不另存、无撤销），并更新「共 N 条」；其他记录编号不变，第四节保留完成行，变更日志保留摘要。确认标记完成？",
      noticeAdded: "已新增 {id}，更新「共 N 条」并追加变更日志。",
      noticeAddRebased: "主文档在保存前已有新版本；已重新读取并保留最新内容，再把新增 {id} 追加到最新版、更新计数并写入变更日志。",
      noticeUpdated: "已向 {id} 追加更新，并追加变更日志。",
      noticeUpdateRebased: "主文档在保存前已有新版本；已重新读取并保留最新内容，再把对 {id} 的更新追加到最新版。",
      noticeCompleted: "已将 {id} 标记完成：已从第二节移出并更新计数，在第四节新增完成行，并追加变更日志。",
      noticeCompleteRebased: "主文档在保存前已有新版本；已重新读取并保留最新内容，再将 {id} 从第二节移出、在第四节新增完成行并写入变更日志。",
      noticeAlreadyCompleted: "主文档最新版中 {id} 已经标记完成，无需重复写入。",
      noticeReloaded: "已重新读取文件（{time}）。",
      noticeRemoteUpdated: "检测到文件已更新，已重新读取最新版。",
      noticeCancelledConflict: "已取消写入，文件未改动。",
      noticeDraftPending: "当前有未保存的草稿。请先保存或取消草稿，再切换操作。",
      emptyCurrent: "还没有当前记录。",
      emptyCompleted: "还没有已完成记录。",
      emptyLog: "还没有变更日志。",
      completedHint: "完成行保留编号、标题（旧版无标题行仍兼容）、时间与设备；对应正文已从第二节移出，改动摘要见变更日志。",
      completedMeta: "完成时间：{meta}",
      conflictBannerTitle: "发现 {count} 个冲突副本",
      conflictBannerBody: "同步盘里存在冲突副本，说明另一台设备也改动过这份文件。请先查看副本；本页不会合并、覆盖或删除副本，写入时也只修改当前文件最新版。",
      conflictCopyMeta: "修改于 {time} · {size}",
      conflictDialogTitle: "写入前发现冲突副本",
      conflictDialogBody: "当前文件所在文件夹里存在以下冲突副本：",
      conflictDialogExplain: "继续写入只会修改当前文件的最新版，不会把这些副本合并进当前文件，也不会覆盖或删除它们。请先确认已查看副本内容，避免遗漏另一台设备的修改。",
      conflictConfirm: "我已查看副本，继续写入当前文件",
      conflictCancel: "取消写入",
      errorTitle: "暂时无法读取共享备忘录",
      errorNetwork: "无法连接 DSH 宿主，请稍后重试。",
      errorMissing: "找不到可用的 v3 共享备忘录或文件夹。请确认 iCloud Drive 已同步；若文件夹里已有纯文本、Word 或其他文件，可在上方文件选择器中选择，或新建文档。",
      errorReadFailed: "读取文件失败，请检查文件权限或 iCloud 同步状态。",
      errorIncompatible: "当前文件不是受支持的 v3 共享备忘录结构（缺少「当前备忘记录」「已完成／已删除」或「变更日志」章节）。为避免破坏内容，不会写入；普通文本可在文件选择器中选择后按纯文本编辑。",
      errorWriteFailed: "写入文件失败，文件可能被其他程序占用或没有写入权限；未覆盖旧版本。",
      errorConflictCopies: "发现冲突副本，需要先确认。",
      errorRecordNotFound: "这条记录在最新主文档里已不存在，请重新读取后再试。",
      errorRecordClosed: "这条记录在最新主文档里已标记为完成或删除，未写入新内容。",
      errorDocumentChanged: "主文档在确认后已有新版本（可能有其他设备的更新）。本次未完成任何修改；已重新读取最新版，请核对后再次确认。",
      errorInvalid: "请求内容不完整或无效，请检查后重试。",
      errorTooLong: "内容超过 20,000 字上限，请缩短后重试。",
      errorRace: "文件正在被其他程序频繁修改，本次没有写入；请稍后重试。",
      errorVerification: "写入后校验失败，请重新读取文件确认内容。",
      errorGeneric: "操作失败，请稍后重试。",
      errorRefresh: "重新读取失败：{message}",
      errorDismiss: "关闭提示",
      footerReadAt: "读取于 {time}",
      footerPolicy: "每次写入前会重新读取当前文件并检查冲突副本",
      footerPolicyText: "保存前会重新读取该文本文件并检查冲突副本；不会写入 v3 记录或日志",
      footerPolicyReadOnly: "只读预览，不会修改此文件",
      footerDevice: "本机：{device}",
      statusDone: "已完成",
      statusDeleted: "已删除",
      statusClosed: "已结束",
      updateBadge: "更新 · {date}",
      documentLabel: "文件",
      documentSwitchTitle: "切换或新建文件",
      documentNone: "未选择文件",
      documentEmpty: "文件夹里还没有可预览的文件。",
      documentMenuLabel: "选择文件",
      groupMemo: "备忘录文档",
      groupText: "纯文本",
      groupDocx: "Word 文档",
      groupOther: "其他文件",
      kindMemo: "v3 备忘录",
      kindText: "纯文本",
      kindDocx: "Word 文档",
      kindOther: "其他文件",
      fileMeta: "{size} · 修改于 {time}",
      newDocument: "新建文档…",
      newDocumentTitle: "新建共享备忘录文档",
      newDocumentIntro: "会用通用 v3 模板在当前文件夹创建一份新的独立文档；默认扩展名为 .md。",
      newDocumentNameLabel: "文档名",
      newDocumentNamePlaceholder: "例如：示例 FAQ 或 新文档.txt",
      newDocumentNameHint: "不写扩展名时默认保存为 .md；只支持 .txt / .md，不能包含路径分隔符，也不能是隐藏文件或冲突副本样式。",
      newDocumentTitleLabel: "文档标题（可选）",
      newDocumentTitlePlaceholder: "默认使用文档名",
      newDocumentTitleHint: "显示在文档开头的 # 标题与创建日志里，最多 120 字。",
      newDocumentCreate: "创建文档",
      newDocumentCreating: "创建中…",
      newDocumentCancel: "取消",
      newDocumentNameRequired: "请输入文档名。",
      noticeDocumentSwitched: "已切换到文件「{name}」。",
      noticeDocumentCreated: "已创建并切换到文档「{name}」。",
      errorInvalidDocument: "文件名无效：只能选择当前文件夹里的普通文件，不能包含路径分隔符，也不能是隐藏文件或冲突副本。",
      errorDocumentNotFound: "找不到所选文件：它可能已被删除、改名、是隐藏文件或冲突副本。",
      errorDocumentName: "文档名无效：请输入不含路径分隔符的名称，不能以 . 开头或包含冲突副本标记，且只能保存为 .txt / .md。",
      errorDocumentExists: "同名文档已存在；为避免覆盖，没有创建新文档。请换一个名称。",
      errorFolderMissing: "找不到共享备忘录文件夹，请确认 iCloud Drive 已同步且 folderPath / filePath 配置正确。",
      errorDocumentTitle: "文档标题无效或超过 120 字上限，请修改后重试。",
      textEditorTitle: "纯文本文件",
      textEditorBadge: "非 v3 备忘录 · 纯文本编辑",
      textEditorHint: "此文件不是 v3 共享备忘录：没有记录编号、完成记录、变更日志或提醒。保存会按原样写入这个 UTF-8 文本文件；写入前会重新读取并校验版本。",
      textSave: "保存文本",
      textSaving: "保存中…",
      textDiscard: "放弃修改",
      textReload: "重新读取",
      textReloadTitle: "重新读取该文件最新版",
      textReloadLatest: "重新读取最新版（放弃修改）",
      textStats: "{chars} 字符 · {lines} 行",
      textDirtyBadge: "未保存",
      noticeTextSaved: "已保存文本文件「{name}」。",
      noticeTextDraftPending: "当前有未保存的文本修改。请先保存，或点击「放弃修改」后再切换文档或重新读取。",
      noticeTextDiscarded: "已放弃未保存的文本修改。",
      errorRevisionConflict: "文件在读取后已被其他设备或程序修改，本次没有保存，也没有覆盖最新版。请重新读取最新版后再保存。",
      errorRevisionRequired: "保存文本前需要先读取文件版本，请重新读取后再保存。",
      errorTextNotUtf8: "该文件不是有效的 UTF-8 文本（或包含二进制内容），不能作为纯文本编辑。",
      errorInvalidText: "文本内容无效：不能包含空字符或无法编码的字符。",
      errorFileTooLarge: "文件超过大小上限，无法读取或保存。",
      errorInvalidOperation: "当前文件类型不支持该操作。",
      errorReadOnlyDocument: "该文件是只读预览，不能保存或修改。",
      errorInvalidDocx: "无法解析这个 Word .docx 文件：它不是有效的 .docx，或已加密/损坏。",
      errorInvalidSource: "来源文件无效：只能导入当前文件夹里的 .docx 文件。",
      errorInvalidImportMode: "导入模式无效：只支持导入为共享备忘录或 Markdown。",
      errorImportFailed: "导入失败，未创建新文档。",
      docxBadge: "Word 文档 · 只读预览",
      docxHint: "只读预览由服务端从 .docx 提取：标题按 # 显示，表格按行展平。导入会新建一份共享备忘录（或 Markdown 纯文本），原 .docx 不会被修改。",
      docxImport: "导入为共享备忘录…",
      docxEmpty: "未从该文档提取到文本内容。",
      docxTruncated: "预览已截断（原文较长）。",
      docxStats: "{headings} 个标题 · {paragraphs} 段正文 · {lists} 个列表项 · {rows} 行表格",
      docxImportTitle: "导入 Word 文档",
      docxImportIntro: "将「{source}」导入为新文件；原 .docx 保持不变，也不会覆盖已有文件。",
      docxImportModeLabel: "导入方式",
      docxImportModeMemo: "导入为 v3 共享备忘录（记录 + 变更日志）",
      docxImportModeMemoHint: "用通用模板新建文档；标题作为记录标题、后续内容作为要点，并写入创建日志及每个记录的「导入」日志。",
      docxImportModeMarkdown: "仅转换为 Markdown 纯文本文件",
      docxImportModeMarkdownHint: "新建一个 .md 纯文本文件，之后按文本文件编辑；不创建 v3 记录、编号或日志。",
      docxImportNameLabel: "新文件名",
      docxImportNameHint: "默认 = 来源文件名去掉 .docx 后加 .md；可改名避免重名，只支持 .txt / .md。",
      docxImportTitleLabel: "文档标题（可选）",
      docxImportTitleHint: "用于新备忘录标题与导入记录；留空时使用提取到的标题或文件名。",
      docxImportCreate: "开始导入",
      docxImportCreating: "导入中…",
      docxImportCancel: "取消",
      noticeDocxImported: "已从「{source}」导入为共享备忘录「{name}」并切换。",
      noticeMarkdownImported: "已从「{source}」生成 Markdown 纯文本「{name}」并切换。",
      otherBadge: "其他文件 · 只读预览",
      otherHintReadable: "只读预览：仅显示文本内容，不能在插件中编辑；此文件不作为 v3 备忘录解析。",
      otherUnsupported: "此类型暂不支持预览。",
      otherTruncated: "仅显示开头部分（预览已截断）。",
      sectionAi: "对 AI 说的话",
      aiListLabel: "用户对 AI 说的话列表",
      aiEdit: "编辑",
      aiEditTitle: "编辑「对 AI 说的话」",
      aiCollapse: "收起「对 AI 说的话」",
      aiExpand: "展开「对 AI 说的话」",
      aiDialogTitle: "编辑「对 AI 说的话」",
      aiDialogHint: "每行保存为一条要点（缺少「- 」时会自动补上）；留空保存会写回「（暂无）」。保存只替换第三节内容，不改动其他章节，并在第五节追加一行「编辑｜第三节」日志；若最新版已有新版本，本次不会覆盖，需重新读取核对后再保存。",
      aiTextareaLabel: "对 AI 说的话（每行一条）",
      aiSave: "保存第三节",
      aiSaving: "保存中…",
      aiCancel: "取消",
      emptyAi: "还没有对 AI 说的话。",
      noticeAiUpdated: "已更新第三节「用户对 AI 说的话」并追加变更日志。",
      noticeAiDraftPending: "当前有未保存的对 AI 说的话修改。请先保存或取消编辑，再切换文件或重新读取。",
      errorAiStale: "第三节在编辑后已有新版本（可能有其他设备的更新）。本次没有保存，也没有覆盖最新版；已重新读取当前文档，请核对后再次保存或取消。",
      memoSearchLabel: "搜索当前备忘录",
      memoSearchPlaceholder: "搜索记录、对 AI 说的话、已完成、变更日志…",
      memoSearchClear: "清除搜索",
      memoFilterLabel: "筛选备忘录视图",
      filterAll: "全部",
      filterReminders: "有提醒",
      filterCompleted: "已完成",
      filterLogs: "变更日志",
      memoFiltersClear: "清除搜索与筛选",
      searchSummary: "找到 {total} 条匹配：当前记录 {records} · 对 AI 说的话 {ai} · 已完成 {completed} · 变更日志 {logs}",
      searchNoMatches: "没有符合搜索或筛选条件的内容。",
      searchNoRecordMatches: "没有符合搜索或筛选条件的当前记录。",
      searchNoAiMatches: "没有符合搜索条件的对 AI 说的话。",
      searchNoCompletedMatches: "没有符合搜索或筛选条件的已完成记录。",
      searchNoLogMatches: "没有符合搜索或筛选条件的变更日志。",
      docSearchLabel: "搜索文件",
      docSearchPlaceholder: "搜索文件…（名称或标题）",
      docSearchClear: "清除文件搜索",
      docSearchNoMatches: "没有匹配的文件。",
      actionEdit: "编辑",
      actionReorder: "排序",
      directEditDialogTitle: "直接编辑记录 {id}",
      directEditWarningTitle: "直接编辑会覆盖旧内容（无撤销）",
      directEditWarning: "保存后会重写该记录的标题、正文要点和已有追加更新的文字；旧内容不会另存备份，也无法撤销。提醒行会自动保留，更新日期不可修改。",
      directEditTitleLabel: "标题（可留空）",
      directEditTitleHint: "单行显示，最多 120 字；留空表示无标题。",
      directEditBodyLabel: "正文要点（每行一条）",
      directEditBodyHint: "每行保存为一个要点；至少保留一行，不能为空。请不要在这里填写「更新（日期）：…」或提醒行。",
      directEditUpdatesLabel: "已有追加更新（只可修改文字）",
      directEditUpdatesHint: "更新日期不可修改；追加更新不能新增或删除。",
      directEditUpdateLabel: "更新（{date}）",
      directEditUpdateAria: "第 {index} 条追加更新（{date}）",
      directEditRemindersLabel: "将保留的提醒行",
      directEditSave: "保存直接编辑",
      directEditSaving: "保存中…",
      directEditCancel: "取消",
      noticeDirectUpdated: "已直接编辑记录 {id}：旧文字已被覆盖，并追加变更日志。",
      noticeDirectUnchanged: "内容没有变化，未写入记录。",
      noticeDirectDraftPending: "当前有未保存的直接编辑修改。请先保存或取消编辑，再切换文件或重新读取。",
      errorDirectStale: "记录在打开直接编辑后已有新版本（可能有其他设备的更新）。本次没有保存，也没有覆盖最新版；已重新读取当前文档，请核对后再次保存或取消。",
      errorDirectTitle: "记录标题无效：必须是单行文本且不超过 120 字。",
      errorDirectRequired: "正文或更新文字不能为空，请填写后再保存。",
      errorInvalidUpdates: "追加更新无效：只能改写已有更新的文字，不能新增、删除或打乱顺序。",
      errorInvalidUpdateDate: "追加更新的日期无效或尝试修改日期；更新日期不可修改。",
      errorInvalidIds: "记录顺序无效：必须恰好包含当前全部活动记录，且不能重复或包含已完成/不存在的编号。",
      errorReorderStale: "顺序在调整后已有新版本（可能有其他设备的更新）。本次没有保存排序，也没有覆盖最新版；已重新读取当前文档，请核对后再次保存或取消。",
      actionReorderSave: "保存顺序",
      actionReorderCancel: "取消排序",
      reorderHint: "上移/下移整条记录：正文、追加更新和提醒会随记录一起移动；编号与计数不变，保存后追加排序日志并更新「最后更新」日期。",
      reorderPosition: "第 {position} / {total} 条",
      reorderMoveUp: "上移",
      reorderMoveDown: "下移",
      reorderMoveUpLabel: "上移记录 {id}",
      reorderMoveDownLabel: "下移记录 {id}",
      noticeReorderUpdated: "已调整当前记录顺序并追加变更日志。",
      noticeReorderUnchanged: "顺序没有变化，未写入记录。",
      noticeReorderDraftPending: "当前有未保存的顺序调整。请先保存顺序或取消排序，再切换文件、编辑或重新读取。",
      syncStatus: "已同步 · 更新于 {time}",
      syncStatusTitle: "页面会在窗口重新聚焦、回到前台或空闲时约每 12 秒自动读取最新版；有未保存草稿、打开对话框或正在排序时不会自动刷新。",
    }

    const en = {
      panel: "Shared memo",
      title: "Shared memo",
      subtitle: "Reads and writes memos, plain text and Word imports in a shared iCloud Drive folder",
      pathLabel: "Current file",
      refresh: "Reload",
      refreshing: "Reloading…",
      refreshTitle: "Re-read the latest version of the current file",
      back: "Back to conversation",
      backTitle: "Return to the current conversation",
      loading: "Reading the file…",
      statsCurrent: "Active records",
      statsCompleted: "Completed records",
      statsLog: "Change log",
      sectionCurrent: "Active records",
      sectionCompleted: "Completed records",
      sectionLog: "Change log (append-only)",
      countItems: "{count}",
      logOrder: "Newest first",
      actionAdd: "Add record",
      actionUpdate: "Append update",
      actionComplete: "Mark complete",
      actionCancel: "Cancel",
      actionSaveAdd: "Save record",
      actionSaveUpdate: "Append update",
      actionConfirmComplete: "Confirm completion",
      actionSaving: "Saving…",
      formAddLabel: "New record content",
      formAddPlaceholder: "Write what to remember. Line breaks become separate points.",
      formAddHint: "A record id (R-date-device-serial) is allocated on save; existing ids stay unchanged. The record is appended to section II, the “共 N 条” count is updated, and a change-log row is added.",
      formUpdateLabel: "Append an update to {id}",
      formUpdatePlaceholder: "Add a correction or progress note. The existing record is not rewritten.",
      formUpdateHint: "On save, a line “更新（date）：…” is appended under {id} in the document and a change-log row is added.",
      formCharCount: "{count} / {max}",
      confirmComplete: "Completing permanently removes {id} and all of its appended updates from section II (no archive copy, no undo) and updates the “共 N 条” count. Other ids stay stable; section IV keeps the completion row and the change log keeps a summary. Mark it complete?",
      noticeAdded: "Added {id}, updated the “共 N 条” count, and appended a change-log row.",
      noticeAddRebased: "The master document already had a newer version. It was re-read, all newer content was kept, then {id} was appended to the latest text, the count was updated, and a change-log row was added.",
      noticeUpdated: "Appended an update to {id} and added a change-log row.",
      noticeUpdateRebased: "The master document already had a newer version. It was re-read, all newer content was kept, and the update to {id} was appended to the latest text.",
      noticeCompleted: "Marked {id} complete: removed it from section II, updated the count, added its completion row to section IV, and appended a change-log row.",
      noticeCompleteRebased: "The master document already had a newer version. It was re-read, all newer content was kept, then {id} was removed from section II, its completion row was added to section IV, and a change-log row was appended.",
      noticeAlreadyCompleted: "{id} is already marked complete in the latest master document; nothing was written again.",
      noticeReloaded: "Reloaded the file ({time}).",
      noticeRemoteUpdated: "The file changed; the latest version was reloaded.",
      noticeCancelledConflict: "Write cancelled. The file was not changed.",
      noticeDraftPending: "You have an unsaved draft. Save or cancel it before switching to another action.",
      emptyCurrent: "No active records yet.",
      emptyCompleted: "No completed records yet.",
      emptyLog: "No change-log rows yet.",
      completedHint: "A completion row keeps the id, title (legacy rows without a title still parse), time and device; its body has moved out of section II, and the change log keeps the summary of each edit.",
      completedMeta: "Completed at: {meta}",
      conflictBannerTitle: "{count} conflict copy / copies found",
      conflictBannerBody: "Conflict copies exist in the sync folder, which means another device also changed this file. Please inspect them first. This page will not merge, overwrite or delete a copy, and writes only update the latest version of the current file.",
      conflictCopyMeta: "Modified {time} · {size}",
      conflictDialogTitle: "Conflict copies found before writing",
      conflictDialogBody: "These conflict copies sit beside the current file:",
      conflictDialogExplain: "Continuing writes only to the latest version of the current file. It does not merge these copies into it, overwrite them or delete them. Confirm that you have checked them so changes from the other device are not missed.",
      conflictConfirm: "I have checked the copies — write to the current file",
      conflictCancel: "Cancel write",
      errorTitle: "The shared memo cannot be read right now",
      errorNetwork: "Cannot reach the DSH host. Try again in a moment.",
      errorMissing: "No valid v3 shared memo or folder was found. Check that iCloud Drive has synced; if the folder already contains plain text, Word or other files, choose one in the file selector above, or create a document.",
      errorReadFailed: "Reading the file failed. Check the file permission or iCloud sync state.",
      errorIncompatible: "The current file is not in the supported v3 shared-memo format (it is missing the active-records, completed-records or change-log section). Nothing will be written, to avoid damaging its content; plain text files can be selected in the file selector and edited as text.",
      errorWriteFailed: "Writing the file failed, perhaps because another program holds it or it is not writable. The old version was not overwritten.",
      errorConflictCopies: "Conflict copies need to be confirmed first.",
      errorRecordNotFound: "That record no longer exists in the latest master document. Reload and try again.",
      errorRecordClosed: "That record is already marked complete or deleted in the latest master document; nothing was written.",
      errorDocumentChanged: "The master document has changed since you opened the confirmation (another device may have updated it). Nothing was completed; the latest version has been reloaded. Review it and confirm again.",
      errorInvalid: "The request is incomplete or invalid. Check it and try again.",
      errorTooLong: "The content exceeds the 20,000-character limit. Shorten it and try again.",
      errorRace: "Another program is changing the file rapidly, so nothing was written. Try again in a moment.",
      errorVerification: "Verification after writing failed. Reload the file to confirm its content.",
      errorGeneric: "The operation failed. Try again in a moment.",
      errorRefresh: "Reload failed: {message}",
      errorDismiss: "Dismiss message",
      footerReadAt: "Read at {time}",
      footerPolicy: "Every write re-reads the current file and checks for conflict copies",
      footerPolicyText: "Saving re-reads this text file and checks for conflict copies; it writes no v3 records or log rows",
      footerPolicyReadOnly: "Read-only preview; this file will not be changed",
      footerDevice: "This device: {device}",
      statusDone: "Completed",
      statusDeleted: "Deleted",
      statusClosed: "Closed",
      updateBadge: "Update · {date}",
      documentLabel: "File",
      documentSwitchTitle: "Switch or create a file",
      documentNone: "No file selected",
      documentEmpty: "This folder has no previewable files yet.",
      documentMenuLabel: "Choose a file",
      groupMemo: "Memo documents",
      groupText: "Plain text",
      groupDocx: "Word documents",
      groupOther: "Other files",
      kindMemo: "v3 memo",
      kindText: "Plain text",
      kindDocx: "Word document",
      kindOther: "Other file",
      fileMeta: "{size} · Modified {time}",
      newDocument: "New document…",
      newDocumentTitle: "New shared memo document",
      newDocumentIntro: "Creates a new independent document in the current folder from the universal v3 template; the default extension is .md.",
      newDocumentNameLabel: "File name",
      newDocumentNamePlaceholder: "For example: 示例 FAQ or new-notes.txt",
      newDocumentNameHint: "Defaults to .md when no extension is given; only .txt and .md are supported, no path separators, hidden names or conflict-copy names.",
      newDocumentTitleLabel: "Document title (optional)",
      newDocumentTitlePlaceholder: "Defaults to the file name",
      newDocumentTitleHint: "Used for the # heading at the top of the document and the creation log row; up to 120 characters.",
      newDocumentCreate: "Create document",
      newDocumentCreating: "Creating…",
      newDocumentCancel: "Cancel",
      newDocumentNameRequired: "Enter a file name.",
      noticeDocumentSwitched: "Switched to file “{name}”.",
      noticeDocumentCreated: "Created and switched to document “{name}”.",
      errorInvalidDocument: "Invalid file name: only regular files in the current folder can be selected, without path separators, hidden names or conflict copies.",
      errorDocumentNotFound: "The selected file could not be found: it may have been deleted, renamed, hidden or be a conflict copy.",
      errorDocumentName: "Invalid file name: use a plain name without path separators, not starting with “.”, not a conflict-copy name, and only with a .txt or .md extension.",
      errorDocumentExists: "A document with that name already exists; nothing was created or overwritten. Choose another name.",
      errorFolderMissing: "The shared memo folder was not found. Check that iCloud Drive has synced and that folderPath / filePath is configured correctly.",
      errorDocumentTitle: "The document title is invalid or exceeds the 120-character limit. Edit it and try again.",
      textEditorTitle: "Plain-text file",
      textEditorBadge: "Not a v3 memo · plain-text editing",
      textEditorHint: "This file is not a v3 shared memo: it has no record ids, completion records, change log or reminders. Saving writes this UTF-8 text file exactly and re-reads it first to check the revision.",
      textSave: "Save text",
      textSaving: "Saving…",
      textDiscard: "Discard changes",
      textReload: "Reload",
      textReloadTitle: "Re-read the latest version of this file",
      textReloadLatest: "Reload latest (discard changes)",
      textStats: "{chars} characters · {lines} lines",
      textDirtyBadge: "Unsaved",
      noticeTextSaved: "Saved the plain-text file “{name}”.",
      noticeTextDraftPending: "You have unsaved text changes. Save them, or click “Discard changes”, before switching files or reloading.",
      noticeTextDiscarded: "Discarded the unsaved text changes.",
      errorRevisionConflict: "The file was changed by another device or program after it was read. Nothing was saved and the newer version was not overwritten. Reload the latest version and save again.",
      errorRevisionRequired: "Reading the file version is required before saving text. Reload and try again.",
      errorTextNotUtf8: "This file is not valid UTF-8 text (or contains binary content) and cannot be edited as plain text.",
      errorInvalidText: "The text content is invalid: it must not contain NUL or unencodable characters.",
      errorFileTooLarge: "The file exceeds the size limit and cannot be read or saved.",
      errorInvalidOperation: "This operation is not supported for the current file type.",
      errorReadOnlyDocument: "This file is a read-only preview and cannot be saved or modified.",
      errorInvalidDocx: "Cannot parse this Word .docx file: it is not a valid .docx, or it is encrypted/damaged.",
      errorInvalidSource: "Invalid source file: only a .docx file in the current folder can be imported.",
      errorInvalidImportMode: "Invalid import mode: only importing as a shared memo or Markdown is supported.",
      errorImportFailed: "Import failed; no new document was created.",
      docxBadge: "Word document · read-only preview",
      docxHint: "The server extracts this read-only preview from the .docx: headings show as # and tables are flattened by row. Importing creates a new shared memo (or Markdown text) and never modifies the original .docx.",
      docxImport: "Import as shared memo…",
      docxEmpty: "No text could be extracted from this document.",
      docxTruncated: "Preview truncated (the document is long).",
      docxStats: "{headings} headings · {paragraphs} paragraphs · {lists} list items · {rows} table rows",
      docxImportTitle: "Import Word document",
      docxImportIntro: "Import “{source}” as a new file; the original .docx is not modified and existing files are never overwritten.",
      docxImportModeLabel: "Import mode",
      docxImportModeMemo: "Import as a v3 shared memo (records + change log)",
      docxImportModeMemoHint: "Creates a new document from the universal template; headings become record titles, following content becomes bullets, with a creation log and an import log per record.",
      docxImportModeMarkdown: "Convert to a Markdown plain-text file only",
      docxImportModeMarkdownHint: "Creates a new .md text file to edit as plain text; no v3 records, ids or log rows are created.",
      docxImportNameLabel: "New file name",
      docxImportNameHint: "Default = source file name without .docx plus .md; edit it to avoid a name clash. Only .txt / .md are supported.",
      docxImportTitleLabel: "Document title (optional)",
      docxImportTitleHint: "Used for the new memo title and import records; when empty, the extracted title or file name is used.",
      docxImportCreate: "Start import",
      docxImportCreating: "Importing…",
      docxImportCancel: "Cancel",
      noticeDocxImported: "Imported “{source}” as shared memo “{name}” and switched to it.",
      noticeMarkdownImported: "Created Markdown text “{name}” from “{source}” and switched to it.",
      otherBadge: "Other file · read-only preview",
      otherHintReadable: "Read-only preview: only the text content is shown and cannot be edited in the plugin; this file is not parsed as a v3 memo.",
      otherUnsupported: "Preview is not supported for this file type.",
      otherTruncated: "Only the beginning is shown (preview truncated).",
      sectionAi: "Things said to AI",
      aiListLabel: "Things said to AI",
      aiEdit: "Edit",
      aiEditTitle: "Edit things said to AI",
      aiCollapse: "Collapse things said to AI",
      aiExpand: "Expand things said to AI",
      aiDialogTitle: "Edit things said to AI",
      aiDialogHint: "Each line is saved as one bullet (a missing “- ” is added automatically); saving an empty box writes back “（暂无）”. Saving replaces only section III and appends an “编辑｜第三节” change-log row; if the latest file already changed, nothing is overwritten and you must reload, review and save again.",
      aiTextareaLabel: "Things said to AI (one per line)",
      aiSave: "Save section III",
      aiSaving: "Saving…",
      aiCancel: "Cancel",
      emptyAi: "No statements to AI yet.",
      noticeAiUpdated: "Updated section III (things said to AI) and appended a change-log row.",
      noticeAiDraftPending: "You have unsaved edits in “Things said to AI”. Save or cancel them before switching files or reloading.",
      errorAiStale: "Section III has changed since you opened this edit (another device may have updated it). Nothing was saved and the newer version was not overwritten; the latest document was reloaded — review it and save again or cancel.",
      memoSearchLabel: "Search this memo",
      memoSearchPlaceholder: "Search records, things said to AI, completed entries, change log…",
      memoSearchClear: "Clear search",
      memoFilterLabel: "Filter memo view",
      filterAll: "All",
      filterReminders: "With reminders",
      filterCompleted: "Completed",
      filterLogs: "Change log",
      memoFiltersClear: "Clear search and filters",
      searchSummary: "{total} matches: active records {records} · things said to AI {ai} · completed {completed} · change log {logs}",
      searchNoMatches: "Nothing matches the current search or filter.",
      searchNoRecordMatches: "No active records match the current search or filter.",
      searchNoAiMatches: "No statements to AI match the search.",
      searchNoCompletedMatches: "No completed entries match the current search or filter.",
      searchNoLogMatches: "No change-log rows match the current search or filter.",
      docSearchLabel: "Search files",
      docSearchPlaceholder: "Search files… (name or title)",
      docSearchClear: "Clear file search",
      docSearchNoMatches: "No files match.",
      actionEdit: "Edit",
      actionReorder: "Sort",
      directEditDialogTitle: "Edit record {id} directly",
      directEditWarningTitle: "Direct edit overwrites old text (no undo)",
      directEditWarning: "Saving rewrites this record's title, body items and existing update texts. The old content is not backed up and cannot be undone. Reminder lines are kept automatically, and update dates cannot be changed.",
      directEditTitleLabel: "Title (optional)",
      directEditTitleHint: "One line, up to 120 characters; leave empty for no title.",
      directEditBodyLabel: "Body items (one per line)",
      directEditBodyHint: "Each line becomes one bullet; keep at least one non-empty line. Do not enter “更新（日期）：…” or reminder lines here.",
      directEditUpdatesLabel: "Existing updates (text only)",
      directEditUpdatesHint: "Update dates are fixed; updates cannot be added or removed.",
      directEditUpdateLabel: "Update ({date})",
      directEditUpdateAria: "Update {index} ({date})",
      directEditRemindersLabel: "Reminder lines kept",
      directEditSave: "Save direct edit",
      directEditSaving: "Saving…",
      directEditCancel: "Cancel",
      noticeDirectUpdated: "Edited record {id} directly: old text was overwritten and a change-log row was appended.",
      noticeDirectUnchanged: "Nothing changed; nothing was written.",
      noticeDirectDraftPending: "You have unsaved direct-edit changes. Save or cancel them before switching files or reloading.",
      errorDirectStale: "This record has changed since you opened the direct edit (another device may have updated it). Nothing was saved and the newer version was not overwritten; the latest document was reloaded — review it and save again or cancel.",
      errorDirectTitle: "Invalid record title: it must be one line of text, at most 120 characters.",
      errorDirectRequired: "Body or update text cannot be empty; fill it in before saving.",
      errorInvalidUpdates: "Invalid updates: only the text of existing updates can be changed; updates cannot be added, removed or reordered.",
      errorInvalidUpdateDate: "Invalid update date or an attempt to change a date; update dates cannot be modified.",
      errorInvalidIds: "Invalid record order: it must contain exactly every active record once, with no duplicates, completed ids or unknown ids.",
      errorReorderStale: "The record order changed after you opened sorting (another device may have updated the file). Nothing was saved and the newer version was not overwritten; the latest document was reloaded — review it and save again or cancel.",
      actionReorderSave: "Save order",
      actionReorderCancel: "Cancel sorting",
      reorderHint: "Move whole records up or down: body items, updates and reminders move together; ids and counts stay unchanged. Saving appends a sort log row and refreshes the last-updated date.",
      reorderPosition: "Record {position} of {total}",
      reorderMoveUp: "Move up",
      reorderMoveDown: "Move down",
      reorderMoveUpLabel: "Move record {id} up",
      reorderMoveDownLabel: "Move record {id} down",
      noticeReorderUpdated: "Reordered active records and appended a change-log row.",
      noticeReorderUnchanged: "The order is unchanged; nothing was written.",
      noticeReorderDraftPending: "You have unsaved order changes. Save the order or cancel sorting before switching files, editing or reloading.",
      syncStatus: "Synced · updated {time}",
      syncStatusTitle: "The page re-reads the latest version when the window regains focus, becomes visible again, and about every 12 seconds while visible and idle. It never auto-refreshes with unsaved drafts, an open dialog or active sorting.",
    }

    const ERROR_KEYS = {
      network_error: "errorNetwork",
      missing_file: "errorMissing",
      read_failed: "errorReadFailed",
      incompatible: "errorIncompatible",
      write_failed: "errorWriteFailed",
      write_verification_failed: "errorVerification",
      conflict_copies: "errorConflictCopies",
      record_not_found: "errorRecordNotFound",
      record_closed: "errorRecordClosed",
      document_changed: "errorDocumentChanged",
      invalid_request: "errorInvalid",
      invalid_json: "errorInvalid",
      text_required: "errorInvalid",
      unsupported_media_type: "errorInvalid",
      payload_too_large: "errorFileTooLarge",
      text_too_long: "errorTooLong",
      write_race: "errorRace",
      method_not_allowed: "errorInvalid",
      invalid_response: "errorGeneric",
      invalid_document: "errorInvalidDocument",
      document_not_found: "errorDocumentNotFound",
      invalid_document_name: "errorDocumentName",
      document_exists: "errorDocumentExists",
      folder_missing: "errorFolderMissing",
      folder_invalid: "errorFolderMissing",
      invalid_title: "errorDocumentTitle",
      template_invalid: "errorGeneric",
      revision_conflict: "errorRevisionConflict",
      revision_required: "errorRevisionRequired",
      text_not_utf8: "errorTextNotUtf8",
      invalid_text: "errorInvalidText",
      file_too_large: "errorFileTooLarge",
      invalid_operation: "errorInvalidOperation",
      read_only_document: "errorReadOnlyDocument",
      invalid_docx: "errorInvalidDocx",
      invalid_source: "errorInvalidSource",
      invalid_import_mode: "errorInvalidImportMode",
      import_failed: "errorImportFailed",
      invalid_updates: "errorInvalidUpdates",
      invalid_update_date: "errorInvalidUpdateDate",
      invalid_ids: "errorInvalidIds",
    }

    function readStoredSelectedDocument() {
      try {
        if (typeof window === 'undefined' || !window.localStorage) return null
        const value = window.localStorage.getItem(SELECTED_DOCUMENT_KEY)
        return typeof value === 'string' && value.trim() !== '' ? value : null
      } catch (error) {
        return null
      }
    }

    function storeSelectedDocument(name) {
      try {
        if (typeof window === 'undefined' || !window.localStorage) return
        if (typeof name === 'string' && name !== '') window.localStorage.setItem(SELECTED_DOCUMENT_KEY, name)
        else window.localStorage.removeItem(SELECTED_DOCUMENT_KEY)
      } catch (error) {
        // Storage can be unavailable (private mode or blocked); selection still
        // works for this page view, it just is not remembered.
      }
    }

    function fallbackTranslate(key, vars) {
      if (!vars) return key
      return String(key).replace(/\{(\w+)\}/g, (whole, name) => (
        Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : whole
      ))
    }

    class RequestError extends Error {
      constructor(code, message, status, payload) {
        super(message)
        this.name = 'RequestError'
        this.code = code
        this.status = status
        this.payload = payload
      }
    }

    async function requestJson(url, options) {
      let response
      try {
        response = await fetch(url, Object.assign({ credentials: 'same-origin', cache: 'no-store' }, options || {}))
      } catch (error) {
        if (error && error.name === 'AbortError') throw error
        throw new RequestError('network_error', 'Network error', 0, null)
      }
      let text = ''
      try {
        text = await response.text()
      } catch (error) {
        if (error && error.name === 'AbortError') throw error
        throw new RequestError('network_error', 'Network error', response.status, null)
      }
      let payload = null
      try {
        payload = text ? JSON.parse(text) : null
      } catch (error) {
        payload = null
      }
      if (!response.ok || !payload || payload.ok === false) {
        const code = payload && typeof payload.code === 'string'
          ? payload.code
          : 'http_' + response.status
        const message = payload && typeof payload.message === 'string'
          ? payload.message
          : 'HTTP ' + response.status
        throw new RequestError(code, message, response.status, payload)
      }
      return payload
    }

    function describeError(t, error) {
      const code = error && (error.code || (error.payload && error.payload.code))
      const key = code ? ERROR_KEYS[code] : null
      if (key) return t(key)
      if (code && String(code).startsWith('http_')) return t('errorGeneric')
      return (error && error.message) || t('errorGeneric')
    }

    function formatClock(iso) {
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return '—'
      try {
        return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false })
      } catch (error) {
        return date.toISOString().slice(11, 19)
      }
    }

    function formatShortClock(iso) {
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return '—'
      try {
        return date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', hour12: false })
      } catch (error) {
        return date.toISOString().slice(11, 16)
      }
    }

    function formatCopyTime(iso) {
      const date = new Date(iso)
      if (Number.isNaN(date.getTime())) return '—'
      try {
        return date.toLocaleString(undefined, { month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false })
      } catch (error) {
        return date.toISOString().slice(0, 16).replace('T', ' ')
      }
    }

    function formatBytes(size) {
      const value = Number(size)
      if (!Number.isFinite(value) || value < 0) return '—'
      if (value < 1024) return value + ' B'
      if (value < 1024 * 1024) return (value / 1024).toFixed(value < 10240 ? 1 : 0) + ' KB'
      return (value / 1024 / 1024).toFixed(1) + ' MB'
    }

    function statusLabel(t, status) {
      if (status === '完成') return t('statusDone')
      if (status === '删除' || status === '已删除') return t('statusDeleted')
      return status || t('statusClosed')
    }

    // ---------- small inline glyphs (theme currentColor only) ----------

    function Glyph(props) {
      return h('svg', {
        className: props.className || 'shm-glyph',
        width: props.size || 14,
        height: props.size || 14,
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': true,
      }, props.children)
    }

    function RefreshGlyph() {
      return h(Glyph, null,
        h('path', { d: 'M13 6.2A5.5 5.5 0 1 0 13.3 9.5', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round' }),
        h('path', { d: 'M13.2 3.2v3.1H10.1', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function BackGlyph() {
      return h(Glyph, null,
        h('path', { d: 'M9.6 3.2L4.8 8l4.8 4.8', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function PlusGlyph() {
      return h(Glyph, null,
        h('path', { d: 'M8 3.2v9.6M3.2 8h9.6', stroke: 'currentColor', strokeWidth: 1.5, strokeLinecap: 'round' }))
    }

    function CloseGlyph() {
      return h(Glyph, null,
        h('path', { d: 'M4 4l8 8M12 4l-8 8', stroke: 'currentColor', strokeWidth: 1.45, strokeLinecap: 'round' }))
    }

    function SearchGlyph() {
      return h(Glyph, null,
        h('circle', { cx: 7, cy: 7, r: 4.1, stroke: 'currentColor', strokeWidth: 1.35 }),
        h('path', { d: 'M10.2 10.2l3.1 3.1', stroke: 'currentColor', strokeWidth: 1.45, strokeLinecap: 'round' }))
    }

    function EditGlyph() {
      return h(Glyph, null,
        h('path', { d: 'M3 13l.7-2.8L11 2.9l2.1 2.1-7.3 7.3L3 13z', stroke: 'currentColor', strokeWidth: 1.25, strokeLinejoin: 'round' }),
        h('path', { d: 'M9.9 4l2.1 2.1', stroke: 'currentColor', strokeWidth: 1.25, strokeLinecap: 'round' }))
    }

    function ArrowUpGlyph() {
      return h(Glyph, null,
        h('path', { d: 'M8 12.8V3.4M3.9 7.5L8 3.4l4.1 4.1', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function ArrowDownGlyph() {
      return h(Glyph, null,
        h('path', { d: 'M8 3.2v9.4M3.9 8.5L8 12.6l4.1-4.1', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function SortGlyph() {
      return h(Glyph, null,
        h('path', { d: 'M5 3.2v9.6M2.6 5.6L5 3.2l2.4 2.4', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }),
        h('path', { d: 'M11 12.8V3.2M8.6 10.4L11 12.8l2.4-2.4', stroke: 'currentColor', strokeWidth: 1.3, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function WarningGlyph() {
      return h(Glyph, null,
        h('path', { d: 'M8 2.1l5.6 10.1H2.4L8 2.1z', stroke: 'currentColor', strokeWidth: 1.35, strokeLinejoin: 'round' }),
        h('path', { d: 'M8 6.2v3.3', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
        h('circle', { cx: 8, cy: 11.35, r: 0.8, fill: 'currentColor' }))
    }

    function CheckGlyph() {
      return h(Glyph, null,
        h('path', { d: 'M3.2 8.4l3 3 6.6-7', stroke: 'currentColor', strokeWidth: 1.6, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function ChevronGlyph() {
      return h(Glyph, null,
        h('path', { d: 'M4.2 6.2L8 10l3.8-3.8', stroke: 'currentColor', strokeWidth: 1.45, strokeLinecap: 'round', strokeLinejoin: 'round' }))
    }

    function DocGlyph() {
      return h(Glyph, { size: 14 },
        h('path', { d: 'M4 2.2h5l3 3v8.6H4z', stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round' }),
        h('path', { d: 'M9 2.4v2.9h2.9', stroke: 'currentColor', strokeWidth: 1.25, strokeLinejoin: 'round' }))
    }

    function TextGlyph() {
      return h(Glyph, { size: 14 },
        h('path', { d: 'M4 2.2h5l3 3v8.6H4z', stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round' }),
        h('path', { d: 'M5.6 7.2h4.8M5.6 9.3h4.8M5.6 11.4h3.2', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }))
    }

    function WordGlyph() {
      return h(Glyph, { size: 14 },
        h('path', { d: 'M4 2.2h5l3 3v8.6H4z', stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round' }),
        h('path', {
          d: 'M5.4 7.8l1 3.2 1.6-2.6 1.6 2.6 1-3.2',
          stroke: 'currentColor',
          strokeWidth: 1.15,
          strokeLinecap: 'round',
          strokeLinejoin: 'round',
        }))
    }

    function OtherGlyph() {
      return h(Glyph, { size: 14 },
        h('path', { d: 'M4 2.2h5l3 3v8.6H4z', stroke: 'currentColor', strokeWidth: 1.3, strokeLinejoin: 'round' }),
        h('circle', { cx: 6.2, cy: 9.3, r: 0.75, fill: 'currentColor' }),
        h('circle', { cx: 8, cy: 9.3, r: 0.75, fill: 'currentColor' }),
        h('circle', { cx: 9.8, cy: 9.3, r: 0.75, fill: 'currentColor' }))
    }

    function KindGlyph(props) {
      const kind = props && props.kind ? props.kind : 'memo'
      if (kind === 'text') return TextGlyph()
      if (kind === 'docx') return WordGlyph()
      if (kind === 'other') return OtherGlyph()
      return DocGlyph()
    }

    function InfoGlyph() {
      return h(Glyph, null,
        h('circle', { cx: 8, cy: 8, r: 5.7, stroke: 'currentColor', strokeWidth: 1.35 }),
        h('path', { d: 'M8 7.2v4', stroke: 'currentColor', strokeWidth: 1.4, strokeLinecap: 'round' }),
        h('circle', { cx: 8, cy: 4.9, r: 0.8, fill: 'currentColor' }))
    }

    function NoteGlyph() {
      return h(Glyph, { size: 18 },
        h('rect', { x: 2.8, y: 2.4, width: 10.4, height: 11.2, rx: 2, stroke: 'currentColor', strokeWidth: 1.35 }),
        h('path', { d: 'M5.4 5.8h5.2M5.4 8.3h3.8', stroke: 'currentColor', strokeWidth: 1.35, strokeLinecap: 'round' }))
    }

    // ---------- shared view pieces ----------

    function Notice(props) {
      const { notice, t, onDismiss } = props
      if (!notice) return null
      const kind = notice.kind || 'info'
      const icon = kind === 'success' ? CheckGlyph : kind === 'error' || kind === 'warning' ? WarningGlyph : InfoGlyph
      return h('div', {
        className: 'shm-banner shm-banner-' + kind,
        role: kind === 'error' ? 'alert' : 'status',
        'aria-live': kind === 'error' ? 'assertive' : 'polite',
      },
      h('span', { className: 'shm-banner-icon' }, icon()),
      h('div', { className: 'shm-banner-text' }, notice.message),
      h('button', {
        type: 'button',
        className: 'shm-icon-btn',
        onClick: onDismiss,
        'aria-label': t('errorDismiss'),
        title: t('errorDismiss'),
      }, CloseGlyph()))
    }

    function CopyList(props) {
      const { copies, t } = props
      return h('ul', { className: 'shm-copy-list' },
        copies.map((copy, index) => h('li', {
          key: copy.path || copy.name || index,
          className: 'shm-copy-item',
        },
        h('span', { className: 'shm-copy-name' }, copy.name || '—'),
        h('span', { className: 'shm-copy-meta' }, t('conflictCopyMeta', {
          time: formatCopyTime(copy.modifiedAt),
          size: formatBytes(copy.size),
        })),
        copy.path
          ? h('code', { className: 'shm-copy-path', title: copy.path }, copy.path)
          : null)))
    }

    function ConflictBanner(props) {
      const { copies, t } = props
      if (!Array.isArray(copies) || copies.length === 0) return null
      return h('div', { className: 'shm-banner shm-banner-warn', role: 'status' },
        h('span', { className: 'shm-banner-icon' }, WarningGlyph()),
        h('div', { className: 'shm-banner-text' },
          h('strong', { className: 'shm-banner-title' }, t('conflictBannerTitle', { count: copies.length })),
          h('p', { className: 'shm-banner-p' }, t('conflictBannerBody')),
          h(CopyList, { copies, t })))
    }

    function ConflictDialog(props) {
      const { prompt, t, onConfirm, onCancel } = props
      const dialogRef = useRef(null)
      const cancelRef = useRef(null)
      const callbacks = useRef({ onConfirm, onCancel })
      callbacks.current = { onConfirm, onCancel }

      useEffect(() => {
        const previous = document.activeElement
        if (cancelRef.current) cancelRef.current.focus()
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            callbacks.current.onCancel()
            return
          }
          if (event.key !== 'Tab') return
          const root = dialogRef.current
          if (!root) return
          const nodes = Array.prototype.slice.call(root.querySelectorAll(
            'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ))
          if (nodes.length === 0) return
          const first = nodes[0]
          const last = nodes[nodes.length - 1]
          const active = document.activeElement
          if (event.shiftKey) {
            if (active === first || !root.contains(active)) {
              event.preventDefault()
              last.focus()
            }
          } else if (active === last || !root.contains(active)) {
            event.preventDefault()
            first.focus()
          }
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          document.removeEventListener('keydown', onKeyDown, true)
          if (previous && typeof previous.focus === 'function') {
            try { previous.focus() } catch (error) { /* the trigger may be gone */ }
          }
        }
      }, [])

      return h('div', {
        className: 'shm-dialog-backdrop',
        onMouseDown: (event) => {
          if (event.target === event.currentTarget) callbacks.current.onCancel()
        },
      },
      h('div', {
        className: 'shm-dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'shm-conflict-title',
        'aria-describedby': 'shm-conflict-desc',
        ref: dialogRef,
      },
      h('div', { className: 'shm-dialog-head' },
        h('span', { className: 'shm-banner-icon shm-warn-text' }, WarningGlyph()),
        h('h2', { id: 'shm-conflict-title', className: 'shm-dialog-title' }, t('conflictDialogTitle'))),
      h('p', { id: 'shm-conflict-desc', className: 'shm-dialog-text' }, t('conflictDialogBody')),
      h(CopyList, { copies: prompt.copies, t }),
      h('p', { className: 'shm-dialog-text' }, t('conflictDialogExplain')),
      h('div', { className: 'shm-dialog-actions' },
        h('button', {
          type: 'button',
          className: 'shm-btn',
          ref: cancelRef,
          onClick: () => callbacks.current.onCancel(),
        }, t('conflictCancel')),
        h('button', {
          type: 'button',
          className: 'shm-btn shm-btn-primary',
          onClick: () => callbacks.current.onConfirm(),
        }, t('conflictConfirm')))))
    }

    function RecordItems(props) {
      const { items, t } = props
      if (!Array.isArray(items) || items.length === 0) return null
      return h('div', { className: 'shm-items' },
        items.map((item, index) => {
          if (item.kind === 'update') {
            return h('div', { key: 'u' + index, className: 'shm-update' },
              h('div', { className: 'shm-update-head' }, t('updateBadge', { date: item.date })),
              h('div', { className: 'shm-update-text' }, item.text))
          }
          return h('div', { key: 'i' + index, className: 'shm-item' },
            h('span', { className: 'shm-item-dot', 'aria-hidden': true }),
            h('span', { className: 'shm-item-text' }, item.text))
        }))
    }

    function FormFooter(props) {
      const { hint, text, t } = props
      return h('div', { className: 'shm-form-foot' },
        h('span', { className: 'shm-hint' }, hint),
        h('span', { className: 'shm-charcount' }, t('formCharCount', { count: text.length, max: MAX_TEXT })))
    }

    function AddForm(props) {
      const { t, text, busy, error, onChange, onSave, onCancel } = props
      return h('form', {
        className: 'shm-form',
        onSubmit: (event) => {
          event.preventDefault()
          if (!busy && text.trim() !== '') onSave()
        },
      },
      h('label', { className: 'shm-label', htmlFor: 'shm-add-text' }, t('formAddLabel')),
      h('textarea', {
        id: 'shm-add-text',
        className: 'shm-textarea',
        rows: 4,
        value: text,
        maxLength: MAX_TEXT,
        placeholder: t('formAddPlaceholder'),
        disabled: busy,
        autoFocus: true,
        onChange: (event) => onChange(event.target.value),
        onKeyDown: (event) => {
          if (event.key === 'Escape' && !busy) {
            event.preventDefault()
            onCancel()
          }
        },
      }),
      h(FormFooter, { hint: t('formAddHint'), text, t }),
      error ? h('div', { className: 'shm-inline-error', role: 'alert' }, error) : null,
      h('div', { className: 'shm-form-actions' },
        h('button', { type: 'button', className: 'shm-btn', disabled: busy, onClick: onCancel }, t('actionCancel')),
        h('button', { type: 'submit', className: 'shm-btn shm-btn-primary', disabled: busy || text.trim() === '' }, busy ? t('actionSaving') : t('actionSaveAdd'))))
    }

    function UpdateForm(props) {
      const { id, t, text, busy, error, onChange, onSave, onCancel } = props
      return h('form', {
        className: 'shm-form shm-form-nested',
        onSubmit: (event) => {
          event.preventDefault()
          if (!busy && text.trim() !== '') onSave()
        },
      },
      h('label', { className: 'shm-label', htmlFor: 'shm-edit-' + id }, t('formUpdateLabel', { id })),
      h('textarea', {
        id: 'shm-edit-' + id,
        className: 'shm-textarea',
        rows: 3,
        value: text,
        maxLength: MAX_TEXT,
        placeholder: t('formUpdatePlaceholder'),
        disabled: busy,
        autoFocus: true,
        onChange: (event) => onChange(event.target.value),
        onKeyDown: (event) => {
          if (event.key === 'Escape' && !busy) {
            event.preventDefault()
            onCancel()
          }
        },
      }),
      h(FormFooter, { hint: t('formUpdateHint', { id }), text, t }),
      error ? h('div', { className: 'shm-inline-error', role: 'alert' }, error) : null,
      h('div', { className: 'shm-form-actions' },
        h('button', { type: 'button', className: 'shm-btn', disabled: busy, onClick: onCancel }, t('actionCancel')),
        h('button', { type: 'submit', className: 'shm-btn shm-btn-primary', disabled: busy || text.trim() === '' }, busy ? t('actionSaving') : t('actionSaveUpdate'))))
    }

    function RecordCard(props) {
      const {
        record: rec, t, busy, error,
        editing, editText, onStartEdit, onCancelEdit, onEditText, onSaveEdit,
        completing, onStartComplete, onCancelComplete, onConfirmComplete,
        onStartDirectEdit,
        reordering, reorderIndex, reorderTotal, onMoveReorder,
      } = props
      const titleId = 'shm-rec-' + rec.id
      const isReordering = reordering === true
      const index = typeof reorderIndex === 'number' ? reorderIndex : 0
      const total = typeof reorderTotal === 'number' ? reorderTotal : 1
      return h('article', {
        className: 'shm-record' + (isReordering ? ' shm-record-reorder' : ''),
        'aria-labelledby': titleId,
      },
        h('div', { className: 'shm-record-head' },
          h('h3', { id: titleId, className: 'shm-record-title' },
            h('span', { className: 'shm-id' }, rec.id),
            rec.title ? h('span', { className: 'shm-record-name' }, rec.title) : null),
          isReordering
            ? h('div', { className: 'shm-record-actions shm-reorder-actions' },
              h('span', { className: 'shm-reorder-pos' }, t('reorderPosition', { position: index + 1, total })),
              h('button', {
                type: 'button',
                className: 'shm-btn shm-btn-sm',
                disabled: busy || index <= 0,
                'aria-label': t('reorderMoveUpLabel', { id: rec.id }),
                title: t('reorderMoveUpLabel', { id: rec.id }),
                onClick: () => onMoveReorder(rec.id, -1),
              }, h(ArrowUpGlyph), t('reorderMoveUp')),
              h('button', {
                type: 'button',
                className: 'shm-btn shm-btn-sm',
                disabled: busy || index >= total - 1,
                'aria-label': t('reorderMoveDownLabel', { id: rec.id }),
                title: t('reorderMoveDownLabel', { id: rec.id }),
                onClick: () => onMoveReorder(rec.id, 1),
              }, h(ArrowDownGlyph), t('reorderMoveDown')))
            : h('div', { className: 'shm-record-actions' },
              h('button', {
                type: 'button',
                className: 'shm-btn shm-btn-sm',
                disabled: busy || editing || completing,
                title: t('directEditDialogTitle', { id: rec.id }),
                onClick: () => onStartDirectEdit(rec.id),
              }, h(EditGlyph), t('actionEdit')),
              h('button', {
                type: 'button',
                className: 'shm-btn shm-btn-sm',
                disabled: busy || editing,
                onClick: () => onStartEdit(rec.id),
              }, t('actionUpdate')),
              h('button', {
                type: 'button',
                className: 'shm-btn shm-btn-sm',
                disabled: busy || completing,
                onClick: () => onStartComplete(rec.id),
              }, t('actionComplete')))),
        !isReordering && completing ? h('div', { className: 'shm-confirm shm-confirm-danger' },
          h('span', { className: 'shm-confirm-text', role: 'alert' }, t('confirmComplete', { id: rec.id })),
          error ? h('div', { className: 'shm-inline-error', role: 'alert' }, error) : null,
          h('div', { className: 'shm-confirm-actions' },
            h('button', {
              type: 'button',
              className: 'shm-btn shm-btn-sm',
              disabled: busy,
              autoFocus: true,
              onClick: onCancelComplete,
            }, t('actionCancel')),
            h('button', {
              type: 'button',
              className: 'shm-btn shm-btn-sm shm-btn-danger',
              disabled: busy,
              onClick: () => onConfirmComplete(rec.id),
            }, t('actionConfirmComplete')))) : null,
        h(RecordItems, { items: rec.items, t }),
        !isReordering && editing ? h(UpdateForm, {
          id: rec.id,
          t,
          text: editText,
          busy,
          error,
          onChange: onEditText,
          onSave: () => onSaveEdit(rec.id),
          onCancel: onCancelEdit,
        }) : null)
    }

    function StatsRow(props) {
      const { counts, t } = props
      const cells = [
        ['shm-stat-current', counts.current, t('statsCurrent')],
        ['shm-stat-done', counts.completed, t('statsCompleted')],
        ['shm-stat-log', counts.changeLog, t('statsLog')],
      ]
      return h('div', { className: 'shm-stats' },
        cells.map((cell) => h('div', { key: cell[0], className: 'shm-stat ' + cell[0] },
          h('span', { className: 'shm-stat-value' }, String(cell[1])),
          h('span', { className: 'shm-stat-label' }, cell[2]))))
    }

    function CurrentSection(props) {
      const {
        doc, t, busy, formError, addOpen, addText, editingId, editText, completingId,
        onOpenAdd, onCancelAdd, onAddText, onSaveAdd,
        onStartEdit, onCancelEdit, onEditText, onSaveEdit,
        onStartComplete, onCancelComplete, onConfirmComplete,
        onStartDirectEdit,
        reorderMode, reorderError, canReorder,
        onStartReorder, onMoveReorder, onSaveReorder, onCancelReorder,
      } = props
      const records = Array.isArray(props.records) ? props.records : doc.activeRecords
      const emptyText = props.emptyText || t('emptyCurrent')
      const isReordering = reorderMode === true
      return h('section', { className: 'shm-section', 'aria-labelledby': 'shm-current-title' },
        h('div', { className: 'shm-section-head' },
          h('div', { className: 'shm-section-title-wrap' },
            h('h2', { id: 'shm-current-title', className: 'shm-section-title' }, t('sectionCurrent')),
            h('span', { className: 'shm-count' }, t('countItems', { count: records.length })),
            isReordering ? h('span', { className: 'shm-reorder-badge' }, t('actionReorder')) : null),
          isReordering
            ? h('div', { className: 'shm-record-actions' },
              h('button', {
                type: 'button',
                className: 'shm-btn shm-btn-sm',
                disabled: busy,
                onClick: onCancelReorder,
              }, t('actionReorderCancel')),
              h('button', {
                type: 'button',
                className: 'shm-btn shm-btn-sm shm-btn-primary',
                disabled: busy,
                onClick: onSaveReorder,
              }, busy ? t('actionSaving') : t('actionReorderSave')))
            : h('div', { className: 'shm-record-actions' },
              h('button', {
                type: 'button',
                className: 'shm-btn shm-btn-sm',
                disabled: busy || !canReorder,
                title: t('reorderHint'),
                onClick: onStartReorder,
              }, h(SortGlyph), t('actionReorder')),
              h('button', {
                type: 'button',
                className: 'shm-btn shm-btn-primary',
                disabled: busy || addOpen,
                onClick: onOpenAdd,
              }, h(PlusGlyph), t('actionAdd')))),
        isReordering ? h('p', { className: 'shm-section-note shm-reorder-hint', role: 'note' }, t('reorderHint')) : null,
        isReordering && reorderError ? h('div', { className: 'shm-inline-error', role: 'alert' }, reorderError) : null,
        !isReordering && addOpen ? h(AddForm, {
          t,
          text: addText,
          busy,
          error: formError,
          onChange: onAddText,
          onSave: onSaveAdd,
          onCancel: onCancelAdd,
        }) : null,
        records.length === 0
          ? h('div', { className: 'shm-empty' }, emptyText)
          : records.map((rec, index) => h(RecordCard, {
            key: rec.id,
            record: rec,
            t,
            busy,
            error: formError,
            editing: !isReordering && editingId === rec.id,
            editText,
            onStartEdit,
            onCancelEdit,
            onEditText,
            onSaveEdit,
            completing: !isReordering && completingId === rec.id,
            onStartComplete,
            onCancelComplete,
            onConfirmComplete,
            onStartDirectEdit,
            reordering: isReordering,
            reorderIndex: index,
            reorderTotal: records.length,
            onMoveReorder,
          })))
    }

    function CompletedSection(props) {
      const { doc, t } = props
      const entries = Array.isArray(props.entries) ? props.entries : doc.completedEntries
      const emptyText = props.emptyText || t('emptyCompleted')
      return h('section', { className: 'shm-section', 'aria-labelledby': 'shm-completed-title' },
        h('div', { className: 'shm-section-head' },
          h('div', { className: 'shm-section-title-wrap' },
            h('h2', { id: 'shm-completed-title', className: 'shm-section-title' }, t('sectionCompleted')),
            h('span', { className: 'shm-count' }, t('countItems', { count: entries.length })))),
        entries.length > 0 ? h('p', { className: 'shm-section-note' }, t('completedHint')) : null,
        entries.length === 0
          ? h('div', { className: 'shm-empty' }, emptyText)
          : entries.map((entry, index) => {
            if (!entry.parsed) {
              return h('article', { key: 'raw-' + index, className: 'shm-done' },
                h('div', { className: 'shm-done-raw' }, entry.raw || '—'))
            }
            const isDone = entry.status === '完成'
            const titleId = 'shm-done-' + index
            // New completion rows keep the record title as a fifth column and
            // no longer keep a body in section II; legacy rows may still have
            // their original record below with its own title.
            const displayTitle = (entry.record && entry.record.title) || entry.title || ''
            return h('article', { key: entry.id + '-' + index, className: 'shm-done', 'aria-labelledby': titleId },
              h('div', { className: 'shm-done-head' },
                h('h3', { id: titleId, className: 'shm-done-title' },
                  h('span', { className: 'shm-id' }, entry.id || '—'),
                  displayTitle ? h('span', { className: 'shm-record-name' }, displayTitle) : null),
                h('span', { className: 'shm-done-badge' },
                  h('span', {
                    className: isDone ? 'shm-done-dot shm-done-dot-ok' : 'shm-done-dot',
                    'aria-hidden': true,
                  }),
                  statusLabel(t, entry.status))),
              (entry.time || entry.device)
                ? h('div', { className: 'shm-done-meta' }, (() => {
                  const meta = [entry.time, entry.device].filter(Boolean).join(' · ')
                  return entry.time ? t('completedMeta', { meta }) : meta
                })())
                : null,
              entry.record ? h(RecordItems, { items: entry.record.items, t }) : null)
          }))
    }

    function LogSection(props) {
      const { entries, t } = props
      const emptyText = props.emptyText || t('emptyLog')
      const ordered = entries.slice().reverse()
      return h('section', { className: 'shm-section', 'aria-labelledby': 'shm-log-title' },
        h('div', { className: 'shm-section-head' },
          h('div', { className: 'shm-section-title-wrap' },
            h('h2', { id: 'shm-log-title', className: 'shm-section-title' }, t('sectionLog')),
            h('span', { className: 'shm-count' }, t('countItems', { count: entries.length })),
            entries.length > 1 ? h('span', { className: 'shm-order' }, t('logOrder')) : null)),
        ordered.length === 0
          ? h('div', { className: 'shm-empty' }, emptyText)
          : h('div', { className: 'shm-log', role: 'list' },
            ordered.map((entry, index) => {
              if (!entry.parsed) {
                return h('div', { key: 'raw-' + index, className: 'shm-log-row shm-log-row-raw', role: 'listitem' },
                  h('div', { className: 'shm-log-summary shm-log-span' }, entry.raw || '—'))
              }
              return h('div', { key: 'log-' + index, className: 'shm-log-row', role: 'listitem' },
                h('div', { className: 'shm-log-when' },
                  h('span', { className: 'shm-log-time' }, entry.time || '—'),
                  h('span', { className: 'shm-log-device' }, entry.device || '—')),
                h('span', { className: 'shm-log-action' }, entry.action || '—'),
                h('span', { className: 'shm-log-id' }, entry.target || '—'),
                h('div', { className: 'shm-log-summary' }, entry.summary || ''))
            })))
    }

    function AiStatementsSection(props) {
      const { doc, t, expanded, onToggle, onEdit, busy, statements, emptyText } = props
      const source = Array.isArray(statements) ? statements : (Array.isArray(doc.aiStatements) ? doc.aiStatements : [])
      const lines = source.map(aiStatementText).filter((text) => text !== '')
      const toggleLabel = t(expanded ? 'aiCollapse' : 'aiExpand')
      return h('section', { className: 'shm-section shm-ai-section', 'aria-labelledby': 'shm-ai-title' },
        h('div', { className: 'shm-section-head' },
          h('div', { className: 'shm-section-title-wrap' },
            h('h2', { id: 'shm-ai-title', className: 'shm-section-title' }, t('sectionAi')),
            h('span', { className: 'shm-count' }, t('countItems', { count: lines.length })),
            h('button', {
              type: 'button',
              className: 'shm-collapse-toggle',
              'aria-expanded': expanded ? 'true' : 'false',
              'aria-controls': 'shm-ai-body',
              'aria-label': toggleLabel,
              title: toggleLabel,
              onClick: onToggle,
            }, h('span', {
              className: 'shm-collapse-chevron' + (expanded ? ' shm-collapse-chevron-open' : ''),
              'aria-hidden': true,
            }, h(ChevronGlyph)))),
          h('button', {
            type: 'button',
            className: 'shm-btn shm-btn-sm',
            disabled: busy,
            title: t('aiEditTitle'),
            onClick: onEdit,
          }, h(EditGlyph), t('aiEdit'))),
        expanded
          ? h('div', { id: 'shm-ai-body', className: 'shm-ai-body' },
            lines.length === 0
              ? h('div', { className: 'shm-empty' }, emptyText || t('emptyAi'))
              : h('ul', { className: 'shm-ai-list', 'aria-label': t('aiListLabel') },
                lines.map((text, index) => h('li', { key: index, className: 'shm-ai-item' }, text))))
          : null)
    }

    /** The sidebar entry's glyph: a memo sheet with a completion check. */
    function MemoIcon(props) {
      const size = props.size || 16
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 16 16',
        fill: 'none',
        'aria-hidden': true,
        style: { display: 'block' },
      },
      h('path', {
        d: 'M4.5 3.2H3.6A1.8 1.8 0 0 0 1.8 5v7.1a1.8 1.8 0 0 0 1.8 1.8h1',
        stroke: 'currentColor',
        strokeWidth: 1.2,
        strokeLinecap: 'round',
      }),
      h('rect', { x: 4.5, y: 2.4, width: 9.4, height: 11.3, rx: 1.9, stroke: 'currentColor', strokeWidth: 1.3 }),
      h('path', { d: 'M6.8 5.9h4.9M6.8 8.2h3.5', stroke: 'currentColor', strokeWidth: 1.2, strokeLinecap: 'round' }),
      h('path', {
        d: 'M9.3 11.5l1 1.05 2-2.35',
        stroke: 'currentColor',
        strokeWidth: 1.35,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
      }))
    }

    function DocumentSelector(props) {
      const {
        t, documents, selectedName, open, disabled, busy,
        onToggle, onClose, onSelect, onNew,
      } = props
      const rootRef = useRef(null)
      const triggerRef = useRef(null)
      const menuRef = useRef(null)
      const [docQuery, setDocQuery] = useState('')
      const current = documents.find((doc) => doc.name === selectedName) || null
      const currentKind = current ? current.kind : 'memo'
      const currentLabel = selectedName
        ? (current ? current.displayName : selectedName)
        : t('documentNone')

      useEffect(() => {
        if (!open) setDocQuery('')
      }, [open])

      useEffect(() => {
        if (!open) return undefined
        const onPointerDown = (event) => {
          if (rootRef.current && !rootRef.current.contains(event.target)) onClose()
        }
        document.addEventListener('mousedown', onPointerDown, true)
        return () => document.removeEventListener('mousedown', onPointerDown, true)
      }, [open, onClose])

      useEffect(() => {
        if (!open || !menuRef.current) return
        const target = menuRef.current.querySelector('[aria-checked="true"]')
          || menuRef.current.querySelector('button:not([disabled])')
        if (target && typeof target.focus === 'function') target.focus()
      }, [open])

      function onMenuKeyDown(event) {
        if (event.key === 'Escape') {
          event.preventDefault()
          onClose()
          if (triggerRef.current && typeof triggerRef.current.focus === 'function') triggerRef.current.focus()
          return
        }
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp' && event.key !== 'Home' && event.key !== 'End') return
        if (!menuRef.current) return
        const nodes = Array.prototype.slice.call(menuRef.current.querySelectorAll('button:not([disabled])'))
        if (nodes.length === 0) return
        event.preventDefault()
        const index = nodes.indexOf(document.activeElement)
        let next = 0
        if (event.key === 'End') next = nodes.length - 1
        else if (event.key === 'ArrowDown') next = index < 0 ? 0 : (index + 1) % nodes.length
        else if (event.key === 'ArrowUp') next = index < 0 ? nodes.length - 1 : (index - 1 + nodes.length) % nodes.length
        nodes[next].focus()
      }

      let normalizedDocQuery = ''
      try {
        normalizedDocQuery = normalizeSearchText(docQuery.trim())
      } catch (error) {
        normalizedDocQuery = ''
      }
      const visibleDocuments = normalizedDocQuery === ''
        ? documents
        : documents.filter((doc) => normalizeSearchText(
          [doc.name, doc.displayName, doc.title].filter((part) => typeof part === 'string').join('\n'),
        ).includes(normalizedDocQuery))
      const groups = [
        { kind: 'memo', label: t('groupMemo') },
        { kind: 'text', label: t('groupText') },
        { kind: 'docx', label: t('groupDocx') },
        { kind: 'other', label: t('groupOther') },
      ]
        .map((group) => ({ ...group, items: visibleDocuments.filter((doc) => doc.kind === group.kind) }))
        .filter((group) => group.items.length > 0)

      return h('div', { className: 'shm-doc-picker', ref: rootRef },
        h('span', { className: 'shm-doc-label' }, t('documentLabel')),
        h('button', {
          type: 'button',
          className: 'shm-btn shm-btn-sm shm-doc-trigger',
          ref: triggerRef,
          disabled,
          'aria-haspopup': 'menu',
          'aria-expanded': open ? 'true' : 'false',
          'aria-controls': 'shm-doc-menu',
          'aria-label': t('documentSwitchTitle') + ' — ' + currentLabel,
          title: t('documentSwitchTitle'),
          onClick: onToggle,
        },
        h(KindGlyph, { kind: currentKind }),
        h('span', { className: 'shm-doc-current' }, currentLabel),
        h(ChevronGlyph)),
        open
          ? h('div', {
            id: 'shm-doc-menu',
            className: 'shm-doc-menu',
            role: 'menu',
            'aria-label': t('documentMenuLabel'),
            ref: menuRef,
            onKeyDown: onMenuKeyDown,
          },
          h('div', { className: 'shm-doc-search', role: 'search' },
            h('span', { className: 'shm-doc-search-icon', 'aria-hidden': true }, h(SearchGlyph)),
            h('input', {
              id: 'shm-doc-search',
              className: 'shm-input shm-doc-search-input',
              type: 'search',
              value: docQuery,
              placeholder: t('docSearchPlaceholder'),
              'aria-label': t('docSearchLabel'),
              autoComplete: 'off',
              spellCheck: false,
              disabled: busy,
              onChange: (event) => setDocQuery(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Escape') {
                  event.preventDefault()
                  event.stopPropagation()
                  onClose()
                  if (triggerRef.current && typeof triggerRef.current.focus === 'function') triggerRef.current.focus()
                }
              },
            }),
            docQuery !== ''
              ? h('button', {
                type: 'button',
                className: 'shm-doc-search-clear',
                'aria-label': t('docSearchClear'),
                title: t('docSearchClear'),
                disabled: busy,
                onClick: () => setDocQuery(''),
              }, h(CloseGlyph))
              : null),
          documents.length === 0
            ? h('div', { className: 'shm-doc-menu-empty', role: 'presentation' }, t('documentEmpty'))
            : visibleDocuments.length === 0
              ? h('div', { className: 'shm-doc-menu-empty shm-doc-search-empty', role: 'status' }, t('docSearchNoMatches'))
            : groups.map((group) => h('div', {
              key: group.kind,
              className: 'shm-doc-group shm-doc-group-' + group.kind,
              role: 'group',
              'aria-label': group.label,
            },
            h('div', { className: 'shm-doc-group-label', role: 'presentation' },
              h('span', { className: 'shm-doc-group-icon' }, h(KindGlyph, { kind: group.kind })),
              h('span', { className: 'shm-doc-group-name' }, group.label),
              h('span', { className: 'shm-doc-group-count' }, String(group.items.length))),
            group.items.map((doc) => {
              const isCurrent = doc.name === selectedName
              return h('button', {
                key: doc.name,
                type: 'button',
                className: 'shm-doc-item shm-doc-item-' + group.kind + (isCurrent ? ' shm-doc-item-current' : ''),
                role: 'menuitemradio',
                'aria-checked': isCurrent ? 'true' : 'false',
                title: doc.name,
                disabled: busy,
                onClick: () => onSelect(doc.name),
              },
              h('span', { className: 'shm-doc-check', 'aria-hidden': true }, isCurrent ? h(CheckGlyph) : null),
              h('span', { className: 'shm-doc-kind-icon', 'aria-hidden': true }, h(KindGlyph, { kind: group.kind })),
              h('span', { className: 'shm-doc-item-text' },
                h('span', { className: 'shm-doc-item-name' }, doc.displayName || doc.name),
                h('span', { className: 'shm-doc-item-file' }, doc.name + ' · ' + formatBytes(doc.size))))
            }))),
          h('div', { className: 'shm-doc-menu-sep', role: 'separator' }),
          h('button', {
            type: 'button',
            className: 'shm-doc-item shm-doc-new',
            role: 'menuitem',
            disabled: busy,
            onClick: onNew,
          },
          h('span', { className: 'shm-doc-check', 'aria-hidden': true }, h(PlusGlyph)),
          h('span', { className: 'shm-doc-item-text' },
            h('span', { className: 'shm-doc-item-name' }, t('newDocument')))))
          : null)
    }

    function NewDocumentDialog(props) {
      const { t, name, title, error, busy, onName, onTitle, onCreate, onCancel } = props
      const dialogRef = useRef(null)
      const nameRef = useRef(null)
      const callbacks = useRef({ onCreate, onCancel, busy })
      callbacks.current = { onCreate, onCancel, busy }

      useEffect(() => {
        const previous = document.activeElement
        if (nameRef.current && typeof nameRef.current.focus === 'function') nameRef.current.focus()
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            if (!callbacks.current.busy) callbacks.current.onCancel()
            return
          }
          if (event.key !== 'Tab') return
          const root = dialogRef.current
          if (!root) return
          const nodes = Array.prototype.slice.call(root.querySelectorAll(
            'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ))
          if (nodes.length === 0) return
          const first = nodes[0]
          const last = nodes[nodes.length - 1]
          const active = document.activeElement
          if (event.shiftKey) {
            if (active === first || !root.contains(active)) {
              event.preventDefault()
              last.focus()
            }
          } else if (active === last || !root.contains(active)) {
            event.preventDefault()
            first.focus()
          }
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          document.removeEventListener('keydown', onKeyDown, true)
          if (previous && typeof previous.focus === 'function') {
            try { previous.focus() } catch (error) { /* the trigger may be gone */ }
          }
        }
      }, [])

      return h('div', {
        className: 'shm-dialog-backdrop',
        onMouseDown: (event) => {
          if (event.target === event.currentTarget && !callbacks.current.busy) callbacks.current.onCancel()
        },
      },
      h('div', {
        className: 'shm-dialog shm-new-doc-dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'shm-new-doc-heading',
        'aria-describedby': 'shm-new-doc-desc',
        ref: dialogRef,
      },
      h('div', { className: 'shm-dialog-head' },
        h('span', { className: 'shm-banner-icon' }, PlusGlyph()),
        h('h2', { id: 'shm-new-doc-heading', className: 'shm-dialog-title' }, t('newDocumentTitle'))),
      h('p', { id: 'shm-new-doc-desc', className: 'shm-dialog-text' }, t('newDocumentIntro')),
      h('form', {
        className: 'shm-new-doc-form',
        onSubmit: (event) => {
          event.preventDefault()
          if (!busy) onCreate()
        },
      },
      h('div', { className: 'shm-field' },
        h('label', { className: 'shm-label', htmlFor: 'shm-new-doc-name' }, t('newDocumentNameLabel')),
        h('input', {
          id: 'shm-new-doc-name',
          ref: nameRef,
          className: 'shm-input',
          type: 'text',
          value: name,
          maxLength: 120,
          placeholder: t('newDocumentNamePlaceholder'),
          autoComplete: 'off',
          spellCheck: false,
          disabled: busy,
          autoFocus: true,
          onChange: (event) => onName(event.target.value),
        }),
        h('span', { className: 'shm-field-hint' }, t('newDocumentNameHint'))),
      h('div', { className: 'shm-field' },
        h('label', { className: 'shm-label', htmlFor: 'shm-new-doc-title' }, t('newDocumentTitleLabel')),
        h('input', {
          id: 'shm-new-doc-title',
          className: 'shm-input',
          type: 'text',
          value: title,
          maxLength: 120,
          placeholder: t('newDocumentTitlePlaceholder'),
          autoComplete: 'off',
          spellCheck: false,
          disabled: busy,
          onChange: (event) => onTitle(event.target.value),
        }),
        h('span', { className: 'shm-field-hint' }, t('newDocumentTitleHint'))),
      error ? h('div', { className: 'shm-inline-error', role: 'alert' }, error) : null,
      h('div', { className: 'shm-dialog-actions' },
        h('button', {
          type: 'button',
          className: 'shm-btn',
          disabled: busy,
          onClick: onCancel,
        }, t('newDocumentCancel')),
        h('button', {
          type: 'submit',
          className: 'shm-btn shm-btn-primary',
          disabled: busy || name.trim() === '',
        }, busy ? t('newDocumentCreating') : t('newDocumentCreate'))))))
    }

    function AiEditDialog(props) {
      const { t, value, error, busy, onChange, onSave, onCancel } = props
      const dialogRef = useRef(null)
      const textareaRef = useRef(null)
      const callbacks = useRef({ onSave, onCancel, busy })
      callbacks.current = { onSave, onCancel, busy }
      const text = typeof value === 'string' ? value : ''

      useEffect(() => {
        const previous = document.activeElement
        if (textareaRef.current && typeof textareaRef.current.focus === 'function') textareaRef.current.focus()
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            if (!callbacks.current.busy) callbacks.current.onCancel()
            return
          }
          if (event.key !== 'Tab') return
          const root = dialogRef.current
          if (!root) return
          const nodes = Array.prototype.slice.call(root.querySelectorAll(
            'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ))
          if (nodes.length === 0) return
          const first = nodes[0]
          const last = nodes[nodes.length - 1]
          const active = document.activeElement
          if (event.shiftKey) {
            if (active === first || !root.contains(active)) {
              event.preventDefault()
              last.focus()
            }
          } else if (active === last || !root.contains(active)) {
            event.preventDefault()
            first.focus()
          }
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          document.removeEventListener('keydown', onKeyDown, true)
          if (previous && typeof previous.focus === 'function') {
            try { previous.focus() } catch (error) { /* the trigger may be gone */ }
          }
        }
      }, [])

      return h('div', {
        className: 'shm-dialog-backdrop',
        onMouseDown: (event) => {
          if (event.target === event.currentTarget && !callbacks.current.busy) callbacks.current.onCancel()
        },
      },
      h('div', {
        className: 'shm-dialog shm-ai-dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'shm-ai-dialog-heading',
        'aria-describedby': 'shm-ai-dialog-desc',
        ref: dialogRef,
      },
      h('div', { className: 'shm-dialog-head' },
        h('span', { className: 'shm-banner-icon' }, h(EditGlyph)),
        h('h2', { id: 'shm-ai-dialog-heading', className: 'shm-dialog-title' }, t('aiDialogTitle'))),
      h('p', { id: 'shm-ai-dialog-desc', className: 'shm-dialog-text' }, t('aiDialogHint')),
      h('form', {
        className: 'shm-new-doc-form shm-ai-form',
        onSubmit: (event) => {
          event.preventDefault()
          if (!busy) onSave()
        },
      },
      h('div', { className: 'shm-field' },
        h('label', { className: 'shm-label', htmlFor: 'shm-ai-textarea' }, t('aiTextareaLabel')),
        h('textarea', {
          id: 'shm-ai-textarea',
          ref: textareaRef,
          className: 'shm-textarea shm-ai-textarea',
          value: text,
          rows: 8,
          placeholder: t('emptyAi'),
          spellCheck: false,
          autoComplete: 'off',
          disabled: busy,
          autoFocus: true,
          onChange: (event) => onChange(event.target.value),
          onKeyDown: (event) => {
            if ((event.metaKey || event.ctrlKey) && String(event.key).toLowerCase() === 's') {
              event.preventDefault()
              if (!busy) onSave()
            }
          },
        })),
      error ? h('div', { className: 'shm-inline-error', role: 'alert' }, error) : null,
      h('div', { className: 'shm-dialog-actions' },
        h('button', {
          type: 'button',
          className: 'shm-btn',
          disabled: busy,
          onClick: onCancel,
        }, t('aiCancel')),
        h('button', {
          type: 'submit',
          className: 'shm-btn shm-btn-primary',
          disabled: busy,
        }, busy ? t('aiSaving') : t('aiSave'))))))
    }

    function DirectEditDialog(props) {
      const {
        t, id, title, body, updates, reminders, error, busy,
        onChangeTitle, onChangeBody, onChangeUpdate, onSave, onCancel,
      } = props
      const dialogRef = useRef(null)
      const titleRef = useRef(null)
      const callbacks = useRef({ onSave, onCancel, busy })
      callbacks.current = { onSave, onCancel, busy }
      const safeUpdates = Array.isArray(updates) ? updates : []
      const safeReminders = Array.isArray(reminders) ? reminders : []
      const titleValue = typeof title === 'string' ? title : ''
      const bodyValue = typeof body === 'string' ? body : ''

      useEffect(() => {
        const previous = document.activeElement
        if (titleRef.current && typeof titleRef.current.focus === 'function') titleRef.current.focus()
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            if (!callbacks.current.busy) callbacks.current.onCancel()
            return
          }
          if (event.key !== 'Tab') return
          const root = dialogRef.current
          if (!root) return
          const nodes = Array.prototype.slice.call(root.querySelectorAll(
            'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ))
          if (nodes.length === 0) return
          const first = nodes[0]
          const last = nodes[nodes.length - 1]
          const active = document.activeElement
          if (event.shiftKey) {
            if (active === first || !root.contains(active)) {
              event.preventDefault()
              last.focus()
            }
          } else if (active === last || !root.contains(active)) {
            event.preventDefault()
            first.focus()
          }
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          document.removeEventListener('keydown', onKeyDown, true)
          if (previous && typeof previous.focus === 'function') {
            try { previous.focus() } catch (error) { /* the trigger may be gone */ }
          }
        }
      }, [])

      const formKeyDown = (event) => {
        if ((event.metaKey || event.ctrlKey) && String(event.key).toLowerCase() === 's') {
          event.preventDefault()
          if (!callbacks.current.busy) callbacks.current.onSave()
        }
      }

      return h('div', {
        className: 'shm-dialog-backdrop',
        onMouseDown: (event) => {
          if (event.target === event.currentTarget && !callbacks.current.busy) callbacks.current.onCancel()
        },
      },
      h('div', {
        className: 'shm-dialog shm-direct-dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'shm-direct-heading',
        'aria-describedby': 'shm-direct-warning',
        ref: dialogRef,
      },
      h('div', { className: 'shm-dialog-head' },
        h('span', { className: 'shm-banner-icon' }, h(EditGlyph)),
        h('h2', { id: 'shm-direct-heading', className: 'shm-dialog-title' }, t('directEditDialogTitle', { id }))),
      h('div', { id: 'shm-direct-warning', className: 'shm-direct-warning', role: 'note' },
        h('strong', { className: 'shm-direct-warning-title' }, h(WarningGlyph), t('directEditWarningTitle')),
        h('p', { className: 'shm-direct-warning-text' }, t('directEditWarning'))),
      h('form', {
        className: 'shm-new-doc-form shm-direct-form',
        onSubmit: (event) => {
          event.preventDefault()
          if (!busy) onSave()
        },
        onKeyDown: formKeyDown,
      },
      h('div', { className: 'shm-field' },
        h('label', { className: 'shm-label', htmlFor: 'shm-direct-title' }, t('directEditTitleLabel')),
        h('input', {
          id: 'shm-direct-title',
          ref: titleRef,
          className: 'shm-input',
          type: 'text',
          value: titleValue,
          maxLength: 120,
          autoComplete: 'off',
          spellCheck: false,
          disabled: busy,
          autoFocus: true,
          onChange: (event) => onChangeTitle(event.target.value),
        }),
        h('span', { className: 'shm-field-hint' }, t('directEditTitleHint'))),
      h('div', { className: 'shm-field' },
        h('label', { className: 'shm-label', htmlFor: 'shm-direct-body' }, t('directEditBodyLabel')),
        h('textarea', {
          id: 'shm-direct-body',
          className: 'shm-textarea shm-direct-body',
          value: bodyValue,
          rows: 6,
          maxLength: MAX_TEXT,
          placeholder: t('emptyCurrent'),
          autoComplete: 'off',
          spellCheck: false,
          disabled: busy,
          onChange: (event) => onChangeBody(event.target.value),
        }),
        h('span', { className: 'shm-field-hint' }, t('directEditBodyHint'))),
      safeUpdates.length > 0
        ? h('div', { className: 'shm-direct-updates' },
          h('div', { className: 'shm-field' },
            h('span', { className: 'shm-label' }, t('directEditUpdatesLabel')),
            h('span', { className: 'shm-field-hint' }, t('directEditUpdatesHint'))),
          safeUpdates.map((update, index) => h('div', { key: update.date + '-' + index, className: 'shm-direct-update' },
            h('label', {
              className: 'shm-label shm-direct-update-label',
              htmlFor: 'shm-direct-update-' + index,
            }, t('directEditUpdateLabel', { date: update.date })),
            h('textarea', {
              id: 'shm-direct-update-' + index,
              className: 'shm-textarea shm-direct-update-text',
              value: typeof update.text === 'string' ? update.text : '',
              rows: 2,
              maxLength: MAX_TEXT,
              autoComplete: 'off',
              spellCheck: false,
              disabled: busy,
              'aria-label': t('directEditUpdateAria', { index: index + 1, date: update.date }),
              onChange: (event) => onChangeUpdate(index, event.target.value),
            }))))
        : null,
      safeReminders.length > 0
        ? h('div', { className: 'shm-direct-reminders', role: 'note' },
          h('span', { className: 'shm-label' }, t('directEditRemindersLabel')),
          h('ul', { className: 'shm-direct-reminder-list' },
            safeReminders.map((reminder, index) => h('li', { key: index, className: 'shm-direct-reminder-item' }, reminder))))
        : null,
      error ? h('div', { className: 'shm-inline-error', role: 'alert' }, error) : null,
      h('div', { className: 'shm-dialog-actions' },
        h('button', {
          type: 'button',
          className: 'shm-btn',
          disabled: busy,
          onClick: onCancel,
        }, t('directEditCancel')),
        h('button', {
          type: 'submit',
          className: 'shm-btn shm-btn-primary',
          disabled: busy,
        }, busy ? t('directEditSaving') : t('directEditSave'))))))
    }

    function kindTextLabel(t, kind) {
      if (kind === 'text') return t('kindText')
      if (kind === 'docx') return t('kindDocx')
      if (kind === 'other') return t('kindOther')
      return t('kindMemo')
    }

    function KindBadge(props) {
      const { kind, t, labelKey } = props
      const resolved = kind || 'memo'
      return h('span', { className: 'shm-kind-badge shm-kind-badge-' + resolved },
        h('span', { className: 'shm-kind-badge-icon', 'aria-hidden': true }, h(KindGlyph, { kind: resolved })),
        h('span', null, labelKey ? t(labelKey) : kindTextLabel(t, resolved)))
    }

    function FileMetaLine(props) {
      const { data, t } = props
      const file = data.document || {}
      return h('div', { className: 'shm-file-meta' },
        h('span', { className: 'shm-file-name' }, file.name || '—'),
        h('span', { className: 'shm-file-meta-sep', 'aria-hidden': true }, '·'),
        h('span', null, t('fileMeta', {
          size: formatBytes(data.size !== undefined ? data.size : file.size),
          time: formatCopyTime(data.modifiedAt || file.modifiedAt),
        })))
    }

    function TextEditorSection(props) {
      const {
        data, t, busy, textDraft, dirty, error, errorCode,
        onChange, onSave, onDiscard, onReload, onReloadLatest,
      } = props
      const file = data.document || {}
      const text = typeof textDraft === 'string' ? textDraft : ''
      const chars = Array.from(text).length
      const lines = text === '' ? 0 : text.split('\n').length
      const reloadBlocked = busy || dirty || errorCode === 'revision_conflict'
      return h('section', { className: 'shm-section shm-text-section', 'aria-labelledby': 'shm-text-title' },
        h('div', { className: 'shm-section-head' },
          h('div', { className: 'shm-section-title-wrap' },
            h('h2', { id: 'shm-text-title', className: 'shm-section-title' }, t('textEditorTitle')),
            h(KindBadge, { kind: 'text', t, labelKey: 'textEditorBadge' }),
            dirty ? h('span', { className: 'shm-dirty-badge' }, t('textDirtyBadge')) : null),
          h('div', { className: 'shm-record-actions' },
            h('button', {
              type: 'button',
              className: 'shm-btn shm-btn-sm',
              title: t('textReloadTitle'),
              disabled: busy || dirty,
              onClick: onReload,
            }, h(RefreshGlyph), t('textReload')),
            dirty ? h('button', {
              type: 'button',
              className: 'shm-btn shm-btn-sm',
              disabled: busy,
              onClick: onDiscard,
            }, t('textDiscard')) : null,
            h('button', {
              type: 'button',
              className: 'shm-btn shm-btn-sm shm-btn-primary',
              disabled: busy || !dirty || errorCode === 'revision_conflict',
              onClick: onSave,
            }, busy ? t('textSaving') : t('textSave')))),
        h('p', { className: 'shm-section-note' }, t('textEditorHint')),
        h(FileMetaLine, { data, t }),
        h('form', {
          className: 'shm-form shm-text-form',
          onSubmit: (event) => {
            event.preventDefault()
            if (!busy && dirty && errorCode !== 'revision_conflict') onSave()
          },
        },
        h('label', { className: 'shm-label', htmlFor: 'shm-text-area' }, t('textEditorTitle')),
        h('textarea', {
          id: 'shm-text-area',
          className: 'shm-textarea shm-text-editor-area',
          value: text,
          rows: 16,
          spellCheck: false,
          autoComplete: 'off',
          disabled: busy,
          onChange: (event) => onChange(event.target.value),
          onKeyDown: (event) => {
            if ((event.metaKey || event.ctrlKey) && String(event.key).toLowerCase() === 's') {
              event.preventDefault()
              if (!busy && dirty && errorCode !== 'revision_conflict') onSave()
            }
          },
        }),
        error
          ? h('div', { className: 'shm-inline-error shm-text-error', role: 'alert' },
            h('span', { className: 'shm-text-error-message' }, error),
            errorCode === 'revision_conflict' && typeof onReloadLatest === 'function'
              ? h('button', {
                type: 'button',
                className: 'shm-btn shm-btn-sm',
                disabled: busy,
                onClick: onReloadLatest,
              }, h(RefreshGlyph), t('textReloadLatest'))
              : null)
          : null,
        h('div', { className: 'shm-form-foot' },
          h('span', { className: 'shm-hint' }, t('textStats', { chars, lines })),
          h('span', { className: 'shm-charcount' }, file.name || '—'))))
    }

    function DocxSection(props) {
      const { data, t, busy, onOpenImport } = props
      const file = data.document || {}
      const counts = data.counts || {}
      return h('section', { className: 'shm-section shm-docx-section', 'aria-labelledby': 'shm-docx-title' },
        h('div', { className: 'shm-section-head' },
          h('div', { className: 'shm-section-title-wrap' },
            h('h2', { id: 'shm-docx-title', className: 'shm-section-title' }, data.title || file.displayName || file.name || ''),
            h(KindBadge, { kind: 'docx', t, labelKey: 'docxBadge' })),
          h('div', { className: 'shm-record-actions' },
            h('button', {
              type: 'button',
              className: 'shm-btn shm-btn-sm shm-btn-primary',
              disabled: busy,
              onClick: onOpenImport,
            }, h(PlusGlyph), t('docxImport')))),
        h('p', { className: 'shm-section-note' }, t('docxHint')),
        h(FileMetaLine, { data, t }),
        h('p', { className: 'shm-section-note' }, t('docxStats', {
          headings: counts.headings || 0,
          paragraphs: counts.paragraphs || 0,
          lists: counts.lists || 0,
          rows: counts.tableRows || 0,
        })),
        data.truncated ? h('p', { className: 'shm-section-note' }, t('docxTruncated')) : null,
        h('pre', {
          className: 'shm-preview shm-docx-preview',
          tabIndex: 0,
          'aria-label': t('docxBadge'),
        }, data.text || t('docxEmpty')))
    }

    function OtherSection(props) {
      const { data, t } = props
      const file = data.document || {}
      return h('section', { className: 'shm-section shm-other-section', 'aria-labelledby': 'shm-other-title' },
        h('div', { className: 'shm-section-head' },
          h('div', { className: 'shm-section-title-wrap' },
            h('h2', { id: 'shm-other-title', className: 'shm-section-title' }, file.displayName || file.name || ''),
            h(KindBadge, { kind: 'other', t, labelKey: 'otherBadge' }))),
        h(FileMetaLine, { data, t }),
        data.readable
          ? h(React.Fragment, null,
            h('p', { className: 'shm-section-note' }, t('otherHintReadable')),
            data.truncated ? h('p', { className: 'shm-section-note' }, t('otherTruncated')) : null,
            h('pre', {
              className: 'shm-preview shm-other-preview',
              tabIndex: 0,
              'aria-label': t('otherHintReadable'),
            }, data.text || ''))
          : h('div', { className: 'shm-empty shm-unsupported', role: 'status' }, t('otherUnsupported')))
    }

    function ImportDocxDialog(props) {
      const {
        t, source, name, title, mode, error, busy,
        onName, onTitle, onMode, onCreate, onCancel,
      } = props
      const dialogRef = useRef(null)
      const nameRef = useRef(null)
      const callbacks = useRef({ onCreate, onCancel, busy })
      callbacks.current = { onCreate, onCancel, busy }

      useEffect(() => {
        const previous = document.activeElement
        if (nameRef.current && typeof nameRef.current.focus === 'function') nameRef.current.focus()
        const onKeyDown = (event) => {
          if (event.key === 'Escape') {
            event.preventDefault()
            if (!callbacks.current.busy) callbacks.current.onCancel()
            return
          }
          if (event.key !== 'Tab') return
          const root = dialogRef.current
          if (!root) return
          const nodes = Array.prototype.slice.call(root.querySelectorAll(
            'button:not([disabled]), [href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ))
          if (nodes.length === 0) return
          const first = nodes[0]
          const last = nodes[nodes.length - 1]
          const active = document.activeElement
          if (event.shiftKey) {
            if (active === first || !root.contains(active)) {
              event.preventDefault()
              last.focus()
            }
          } else if (active === last || !root.contains(active)) {
            event.preventDefault()
            first.focus()
          }
        }
        document.addEventListener('keydown', onKeyDown, true)
        return () => {
          document.removeEventListener('keydown', onKeyDown, true)
          if (previous && typeof previous.focus === 'function') {
            try { previous.focus() } catch (error) { /* the trigger may be gone */ }
          }
        }
      }, [])

      const modes = [
        { value: 'memo', label: t('docxImportModeMemo'), hint: t('docxImportModeMemoHint') },
        { value: 'markdown', label: t('docxImportModeMarkdown'), hint: t('docxImportModeMarkdownHint') },
      ]

      return h('div', {
        className: 'shm-dialog-backdrop',
        onMouseDown: (event) => {
          if (event.target === event.currentTarget && !callbacks.current.busy) callbacks.current.onCancel()
        },
      },
      h('div', {
        className: 'shm-dialog shm-import-dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'shm-import-heading',
        'aria-describedby': 'shm-import-desc',
        ref: dialogRef,
      },
      h('div', { className: 'shm-dialog-head' },
        h('span', { className: 'shm-banner-icon' }, WordGlyph()),
        h('h2', { id: 'shm-import-heading', className: 'shm-dialog-title' }, t('docxImportTitle'))),
      h('p', { id: 'shm-import-desc', className: 'shm-dialog-text' }, t('docxImportIntro', { source })),
      h('form', {
        className: 'shm-new-doc-form shm-import-form',
        onSubmit: (event) => {
          event.preventDefault()
          if (!busy) onCreate()
        },
      },
      h('div', { className: 'shm-field' },
        h('label', { className: 'shm-label', htmlFor: 'shm-import-name' }, t('docxImportNameLabel')),
        h('input', {
          id: 'shm-import-name',
          ref: nameRef,
          className: 'shm-input',
          type: 'text',
          value: name,
          maxLength: 120,
          placeholder: t('newDocumentNamePlaceholder'),
          autoComplete: 'off',
          spellCheck: false,
          disabled: busy,
          autoFocus: true,
          onChange: (event) => onName(event.target.value),
        }),
        h('span', { className: 'shm-field-hint' }, t('docxImportNameHint'))),
      h('div', { className: 'shm-field' },
        h('label', { className: 'shm-label', htmlFor: 'shm-import-title' }, t('docxImportTitleLabel')),
        h('input', {
          id: 'shm-import-title',
          className: 'shm-input',
          type: 'text',
          value: title,
          maxLength: 120,
          placeholder: t('newDocumentTitlePlaceholder'),
          autoComplete: 'off',
          spellCheck: false,
          disabled: busy,
          onChange: (event) => onTitle(event.target.value),
        }),
        h('span', { className: 'shm-field-hint' }, t('docxImportTitleHint'))),
      h('fieldset', { className: 'shm-field shm-fieldset' },
        h('legend', { className: 'shm-label' }, t('docxImportModeLabel')),
        modes.map((item) => h('label', {
          key: item.value,
          className: mode === item.value ? 'shm-radio shm-radio-checked' : 'shm-radio',
        },
        h('input', {
          type: 'radio',
          name: 'shm-import-mode',
          value: item.value,
          checked: mode === item.value,
          disabled: busy,
          onChange: () => onMode(item.value),
        }),
        h('span', { className: 'shm-radio-text' },
          h('span', { className: 'shm-radio-label' }, item.label),
          h('span', { className: 'shm-field-hint' }, item.hint))))),
      error ? h('div', { className: 'shm-inline-error', role: 'alert' }, error) : null,
      h('div', { className: 'shm-dialog-actions' },
        h('button', {
          type: 'button',
          className: 'shm-btn',
          disabled: busy,
          onClick: onCancel,
        }, t('docxImportCancel')),
        h('button', {
          type: 'submit',
          className: 'shm-btn shm-btn-primary',
          disabled: busy || name.trim() === '',
        }, busy ? t('docxImportCreating') : t('docxImportCreate'))))))
    }

    // ---------- main page ----------

    function stateFromPayload(payload) {
      if (!payload || typeof payload !== 'object') return null
      const kind = typeof payload.kind === 'string' ? payload.kind : (payload.state ? 'memo' : null)
      if (kind === null) return null
      if (kind === 'memo') {
        if (!payload.state || typeof payload.state !== 'object') return null
        return { kind, data: payload.state }
      }
      if (!payload.document || typeof payload.document !== 'object') return null
      if (kind === 'text') {
        if (typeof payload.text !== 'string' || typeof payload.revision !== 'string') return null
        return {
          kind,
          data: {
            kind: 'text',
            document: payload.document,
            text: payload.text,
            revision: payload.revision,
            size: payload.size,
            modifiedAt: payload.modifiedAt,
            conflictCopies: Array.isArray(payload.conflictCopies) ? payload.conflictCopies : [],
            readAt: payload.readAt,
            device: payload.device,
          },
        }
      }
      if (kind === 'docx') {
        if (typeof payload.text !== 'string') return null
        return {
          kind,
          data: {
            kind: 'docx',
            document: payload.document,
            title: payload.title,
            text: payload.text,
            truncated: payload.truncated === true,
            counts: payload.counts || {},
            characterCount: payload.characterCount,
            size: payload.size,
            modifiedAt: payload.modifiedAt,
            readAt: payload.readAt,
            device: payload.device,
          },
        }
      }
      if (kind === 'other') {
        return {
          kind,
          data: {
            kind: 'other',
            document: payload.document,
            readable: payload.readable === true,
            reason: payload.reason || null,
            text: typeof payload.text === 'string' ? payload.text : '',
            truncated: payload.truncated === true,
            size: payload.size,
            modifiedAt: payload.modifiedAt,
            readAt: payload.readAt,
            device: payload.device,
          },
        }
      }
      return null
    }

    function dataFingerprint(data) {
      if (!data) return ''
      if (typeof data.revision === 'string') return data.revision
      if (typeof data.modifiedAt === 'string') return data.modifiedAt
      if (data.document && typeof data.document.modifiedAt === 'string') return data.document.modifiedAt
      return ''
    }

    // ---------- local memo search / filter helpers (UI state only) ----------

    const MEMO_FILTER_OPTIONS = [
      ['all', 'filterAll'],
      ['reminders', 'filterReminders'],
      ['completed', 'filterCompleted'],
      ['logs', 'filterLogs'],
    ]
    const AUTO_REFRESH_INTERVAL_MS = 12000

    function aiStatementText(item) {
      if (typeof item === 'string') return item
      return item && typeof item.text === 'string' ? item.text : ''
    }

    function normalizeSearchText(value) {
      return String(value === null || value === undefined ? '' : value).toLowerCase()
    }

    function recordHasReminder(record) {
      if (!record || !Array.isArray(record.items)) return false
      return record.items.some((item) => /^提醒\s*[：:]/.test(String(item.text || '').trim()))
    }

    /** Structured editable parts of a record, with a safe fallback for older payloads. */
    function recordEditModel(record) {
      const safe = record || {}
      if (Array.isArray(safe.bodyItems) || Array.isArray(safe.updates) || Array.isArray(safe.reminders)) {
        return {
          bodyItems: (safe.bodyItems || []).map((item) => String(item)),
          updates: (safe.updates || []).map((update) => ({
            date: update && typeof update.date === 'string' ? update.date : '',
            text: update && typeof update.text === 'string' ? update.text : '',
          })),
          reminders: (safe.reminders || []).map((reminder) => String(reminder)),
        }
      }
      const bodyItems = []
      const updates = []
      const reminders = []
      for (const item of Array.isArray(safe.items) ? safe.items : []) {
        const text = String(item && item.text !== undefined ? item.text : '')
        if (item && item.kind === 'update') updates.push({ date: item.date || '', text })
        else if (/^提醒\s*[：:]/.test(text.trim())) reminders.push(text.trim())
        else bodyItems.push(text)
      }
      return { bodyItems, updates, reminders }
    }

    function recordSearchHaystack(record) {
      const parts = [record.id, record.title, record.plainText]
      for (const item of record.items || []) {
        parts.push(item.text)
        if (item.kind === 'update') parts.push('更新', item.date)
      }
      return parts.join('\n')
    }

    function completedSearchHaystack(entry) {
      const parts = [entry.id, entry.title, entry.status, entry.time, entry.device, entry.raw]
      if (entry.record) {
        parts.push(entry.record.id, entry.record.title, entry.record.plainText)
        for (const item of entry.record.items || []) parts.push(item.text)
      }
      return parts.join('\n')
    }

    function logSearchHaystack(entry) {
      if (!entry.parsed) return String(entry.raw || '')
      return [entry.time, entry.device, entry.action, entry.target, entry.summary, entry.raw].join('\n')
    }

    function matchesMemoQuery(haystack, normalizedQuery) {
      return normalizedQuery === '' || normalizeSearchText(haystack).includes(normalizedQuery)
    }

    function MemoPage(props) {
      const t = typeof props.t === 'function' ? props.t : fallbackTranslate
      const onClose = typeof props.onClose === 'function' ? props.onClose : () => {}
      const [page, setPage] = useState({ status: 'loading', kind: null, data: null, error: null })
      const [notice, setNotice] = useState(null)
      const [busy, setBusy] = useState(false)
      const [refreshing, setRefreshing] = useState(false)
      const [addOpen, setAddOpen] = useState(false)
      const [addText, setAddText] = useState('')
      const [editingId, setEditingId] = useState(null)
      const [editText, setEditText] = useState('')
      const [completingId, setCompletingId] = useState(null)
      const [conflictPrompt, setConflictPrompt] = useState(null)
      const [formError, setFormError] = useState(null)
      const [documents, setDocuments] = useState([])
      const [selectedName, setSelectedName] = useState(null)
      const [docMenuOpen, setDocMenuOpen] = useState(false)
      const [newDocOpen, setNewDocOpen] = useState(false)
      const [newDocName, setNewDocName] = useState('')
      const [newDocTitle, setNewDocTitle] = useState('')
      const [newDocError, setNewDocError] = useState(null)
      const [creatingDoc, setCreatingDoc] = useState(false)
      const [switching, setSwitching] = useState(false)
      const [textDraft, setTextDraft] = useState('')
      const [textError, setTextError] = useState(null)
      const [textErrorCode, setTextErrorCode] = useState(null)
      const [importOpen, setImportOpen] = useState(false)
      const [importMode, setImportMode] = useState('memo')
      const [importName, setImportName] = useState('')
      const [importTitle, setImportTitle] = useState('')
      const [importError, setImportError] = useState(null)
      const [importing, setImporting] = useState(false)
      const [aiExpanded, setAiExpanded] = useState(true)
      const [aiDialogOpen, setAiDialogOpen] = useState(false)
      const [aiDraft, setAiDraft] = useState('')
      const [aiInitial, setAiInitial] = useState('')
      const [aiError, setAiError] = useState(null)
      const [memoQuery, setMemoQuery] = useState('')
      const [memoFilter, setMemoFilter] = useState('all')
      const [directId, setDirectId] = useState(null)
      const [directTitle, setDirectTitle] = useState('')
      const [directBody, setDirectBody] = useState('')
      const [directUpdates, setDirectUpdates] = useState([])
      const [directInitial, setDirectInitial] = useState({ title: '', body: '', updates: [] })
      const [directError, setDirectError] = useState(null)
      const [reorderMode, setReorderMode] = useState(false)
      const [reorderIds, setReorderIds] = useState([])
      const [reorderInitial, setReorderInitial] = useState([])
      const [reorderError, setReorderError] = useState(null)
      const [syncedAt, setSyncedAt] = useState(null)

      const stateRef = useRef(page)
      const busyRef = useRef(false)
      const switchingRef = useRef(false)
      const refreshingRef = useRef(false)
      const selectedRef = useRef(null)
      const loadSeqRef = useRef(0)
      const loadRef = useRef(null)
      const textDirtyRef = useRef(false)
      const aiDirtyRef = useRef(false)
      const aiDialogOpenRef = useRef(false)
      const directDirtyRef = useRef(false)
      const directOpenRef = useRef(false)
      const reorderModeRef = useRef(false)
      const reorderDirtyRef = useRef(false)
      const autoRefreshInFlightRef = useRef(false)
      const autoRefreshIdleRef = useRef(false)
      stateRef.current = page
      const pageKind = page.kind || (page.data && page.data.kind) || 'memo'
      const textDirty = page.status === 'ready'
        && pageKind === 'text'
        && !!page.data
        && textDraft !== (page.data.text || '')
      textDirtyRef.current = textDirty
      const aiDirty = aiDialogOpen && aiDraft !== aiInitial
      aiDirtyRef.current = aiDirty
      aiDialogOpenRef.current = aiDialogOpen
      const directOpen = directId !== null
      const directDirty = directOpen && (
        directTitle !== directInitial.title
        || directBody !== directInitial.body
        || JSON.stringify(directUpdates) !== JSON.stringify(directInitial.updates)
      )
      directOpenRef.current = directOpen
      directDirtyRef.current = directDirty
      const reorderDirty = reorderMode && reorderIds.join('\u0000') !== reorderInitial.join('\u0000')
      reorderModeRef.current = reorderMode
      reorderDirtyRef.current = reorderDirty
      const autoRefreshBlocked = busy || switching || refreshing || creatingDoc || importing
        || page.status === 'loading'
        || addOpen || editingId !== null || completingId !== null
        || aiDialogOpen || aiDirty
        || directOpen || directDirty
        || reorderMode || reorderDirty
        || newDocOpen || importOpen || conflictPrompt !== null
      autoRefreshIdleRef.current = !autoRefreshBlocked

      const closeFormsFor = useCallback((data) => {
        if (!data || !data.document || !Array.isArray(data.document.activeRecords)) return
        const active = new Set(data.document.activeRecords.map((record) => record.id))
        setEditingId((current) => (current !== null && !active.has(current) ? null : current))
        setCompletingId((current) => (current !== null && !active.has(current) ? null : current))
      }, [])

      const refreshDocumentsOnly = useCallback(async () => {
        try {
          const listing = await requestJson(DOCUMENTS_ROUTE)
          if (listing && Array.isArray(listing.documents)) setDocuments(listing.documents)
        } catch (error) {
          // Keep the previous list; the selector still shows what it knows.
        }
      }, [])

      const load = useCallback(async (options) => {
        const opts = options || {}
        if (opts.manual) {
          refreshingRef.current = true
          setRefreshing(true)
        }
        const seq = ++loadSeqRef.current
        const requested = opts.document !== undefined ? opts.document : selectedRef.current
        try {
          const url = requested
            ? STATE_ROUTE + '?document=' + encodeURIComponent(requested)
            : STATE_ROUTE
          const payload = await requestJson(url, { signal: opts.signal })
          if (seq !== loadSeqRef.current) return
          const parsed = stateFromPayload(payload)
          if (!parsed) throw new RequestError('invalid_response', 'Invalid state response', 200, null)
          const { kind, data } = parsed
          const docs = Array.isArray(payload.documents) ? payload.documents : []
          const documentMeta = data && data.document ? data.document : null
          const nextSelected = typeof payload.selected === 'string' && payload.selected !== ''
            ? payload.selected
            : (documentMeta && typeof documentMeta.name === 'string' ? documentMeta.name : (requested || null))
          const previous = stateRef.current ? stateRef.current.data : null
          const previousKind = stateRef.current ? (stateRef.current.kind || (previous && previous.kind)) : null
          const previousSelected = selectedRef.current
          selectedRef.current = nextSelected
          if (nextSelected) storeSelectedDocument(nextSelected)
          const next = { status: 'ready', kind, data, error: null }
          stateRef.current = next
          setPage(next)
          setDocuments(docs)
          setSelectedName(nextSelected)
          setSyncedAt(typeof data.readAt === 'string' && data.readAt !== '' ? data.readAt : new Date().toISOString())

          const changed = previousSelected !== null && nextSelected !== null && previousSelected !== nextSelected
          const kindChanged = previousKind !== null && previousKind !== kind
          const switched = opts.switch === true || changed || kindChanged
          if (switched) {
            // A successful switch starts a fresh view of the new file: old
            // conflict prompts, open forms, drafts, import state and errors do
            // not carry over.
            setConflictPrompt(null)
            setAddOpen(false)
            setAddText('')
            setEditingId(null)
            setEditText('')
            setCompletingId(null)
            setFormError(null)
            setImportOpen(false)
            setImportError(null)
            setAiDialogOpen(false)
            setAiDraft('')
            setAiInitial('')
            setAiError(null)
            setAiExpanded(true)
            // Search and filter are local view state; a fresh document starts
            // with its complete view (never persisted anywhere).
            setMemoQuery('')
            setMemoFilter('all')
            setDirectId(null)
            setDirectTitle('')
            setDirectBody('')
            setDirectUpdates([])
            setDirectInitial({ title: '', body: '', updates: [] })
            setDirectError(null)
            setReorderMode(false)
            setReorderIds([])
            setReorderInitial([])
            setReorderError(null)
            if (kind === 'text') {
              setTextDraft(data.text || '')
              setTextError(null)
              setTextErrorCode(null)
            } else {
              setTextDraft('')
              setTextError(null)
              setTextErrorCode(null)
            }
            if (opts.switch === true) {
              const selectedDoc = docs.find((item) => item.name === nextSelected) || payload.selectedDocument || documentMeta || null
              const label = (selectedDoc && (selectedDoc.displayName || selectedDoc.name))
                || (documentMeta && (documentMeta.displayName || documentMeta.name))
                || nextSelected || ''
              if (opts.importedDocument) {
                const source = opts.sourceName || ''
                setNotice({
                  kind: 'success',
                  message: t(opts.importMode === 'markdown' ? 'noticeMarkdownImported' : 'noticeDocxImported', { source, name: label }),
                })
              } else if (opts.createdDocument) {
                setNotice({ kind: 'success', message: t('noticeDocumentCreated', { name: label }) })
              } else {
                setNotice({ kind: 'info', message: t('noticeDocumentSwitched', { name: label }) })
              }
            } else if (opts.manual) {
              setNotice({
                kind: 'info',
                message: t('noticeReloaded', { time: formatClock(data.readAt || (documentMeta && documentMeta.modifiedAt)) }),
              })
            } else if (opts.silent && !opts.suppressNotice && previous && dataFingerprint(previous) !== dataFingerprint(data)) {
              setNotice({ kind: 'info', message: t('noticeRemoteUpdated') })
            }
          } else {
            if (kind === 'memo') closeFormsFor(data)
            if (kind === 'text' && (!textDirtyRef.current || opts.forceTextReset === true)) {
              setTextDraft(data.text || '')
              setTextError(null)
              setTextErrorCode(null)
            }
            if (opts.manual) {
              setNotice({
                kind: 'info',
                message: t('noticeReloaded', { time: formatClock(data.readAt || (documentMeta && documentMeta.modifiedAt)) }),
              })
            } else if (opts.silent && !opts.suppressNotice && previous && dataFingerprint(previous) !== dataFingerprint(data)) {
              setNotice({ kind: 'info', message: t('noticeRemoteUpdated') })
            }
          }
        } catch (error) {
          if (seq !== loadSeqRef.current) return
          if (error && error.name === 'AbortError') return
          if (opts.fallbackToDefault && requested && error && (error.code === 'document_not_found' || error.code === 'invalid_document') && !opts.retried) {
            // A remembered file may have been deleted or renamed; fall back
            // once to the host's default document and forget the stale name.
            storeSelectedDocument(null)
            loadRef.current({ ...opts, document: null, fallbackToDefault: false, retried: true })
            return
          }
          const current = stateRef.current
          const message = describeError(t, error)
          if (current && current.data) {
            if (!opts.suppressNotice) {
              setNotice({ kind: 'error', message: opts.manual ? t('errorRefresh', { message }) : message })
            }
          } else {
            const next = {
              status: 'error',
              kind: null,
              data: null,
              error: {
                code: error && error.code ? error.code : 'error',
                message,
                path: (error && error.payload && error.payload.path) || null,
              },
            }
            stateRef.current = next
            setPage(next)
            // Even when the default memo cannot be read, the selector should
            // still list every file so text/docx/other files remain selectable.
            refreshDocumentsOnly()
          }
        } finally {
          if (opts.manual) {
            refreshingRef.current = false
            setRefreshing(false)
          }
        }
      }, [t, closeFormsFor, refreshDocumentsOnly])
      loadRef.current = load

      useEffect(() => {
        const controller = new AbortController()
        const stored = readStoredSelectedDocument()
        loadRef.current({
          initial: true,
          signal: controller.signal,
          document: stored || undefined,
          fallbackToDefault: true,
        })
        const runAutoRefresh = () => {
          if (!autoRefreshIdleRef.current) return
          if (busyRef.current || switchingRef.current || refreshingRef.current || document.hidden) return
          if (autoRefreshInFlightRef.current) return
          autoRefreshInFlightRef.current = true
          const pending = loadRef.current({ silent: true })
          Promise.resolve(pending).finally(() => {
            autoRefreshInFlightRef.current = false
          })
        }
        const onVisibility = () => {
          if (!document.hidden) runAutoRefresh()
        }
        window.addEventListener('focus', runAutoRefresh)
        window.addEventListener('pageshow', runAutoRefresh)
        document.addEventListener('visibilitychange', onVisibility)
        const pollTimer = typeof setInterval === 'function'
          ? setInterval(runAutoRefresh, AUTO_REFRESH_INTERVAL_MS)
          : null
        return () => {
          controller.abort()
          loadSeqRef.current += 1
          window.removeEventListener('focus', runAutoRefresh)
          window.removeEventListener('pageshow', runAutoRefresh)
          document.removeEventListener('visibilitychange', onVisibility)
          if (pollTimer !== null && typeof clearInterval === 'function') clearInterval(pollTimer)
        }
      }, [])

      function manualReload() {
        if (busyRef.current || switchingRef.current || refreshing) return
        if (aiDialogOpenRef.current) return
        if (reorderModeRef.current) {
          setNotice({ kind: 'info', message: t('noticeReorderDraftPending') })
          return
        }
        if (directOpenRef.current) {
          if (directDirtyRef.current) setNotice({ kind: 'info', message: t('noticeDirectDraftPending') })
          return
        }
        if (textDirtyRef.current) {
          setNotice({ kind: 'info', message: t('noticeTextDraftPending') })
          return
        }
        loadRef.current({ manual: true })
      }

      function resultNotice(result) {
        if (result.op === 'direct_edit') {
          if (result.changed === false) setNotice({ kind: 'info', message: t('noticeDirectUnchanged') })
          else setNotice({ kind: 'success', message: t('noticeDirectUpdated', { id: result.id }) })
          return
        }
        if (result.op === 'reorder') {
          if (result.changed === false) setNotice({ kind: 'info', message: t('noticeReorderUnchanged') })
          else setNotice({ kind: 'success', message: t('noticeReorderUpdated') })
          return
        }
        if (result.op === 'set_ai') {
          setNotice({ kind: 'success', message: t('noticeAiUpdated') })
          return
        }
        const id = result.id
        if (result.op === 'add') {
          setNotice({ kind: 'success', message: result.rebased ? t('noticeAddRebased', { id }) : t('noticeAdded', { id }) })
          return
        }
        if (result.op === 'update') {
          setNotice({ kind: 'success', message: result.rebased ? t('noticeUpdateRebased', { id }) : t('noticeUpdated', { id }) })
          return
        }
        if (result.op === 'complete') {
          if (result.alreadyCompleted) {
            setNotice({ kind: 'info', message: t('noticeAlreadyCompleted', { id }) })
          } else {
            setNotice({ kind: 'success', message: result.rebased ? t('noticeCompleteRebased', { id }) : t('noticeCompleted', { id }) })
          }
        }
      }

      async function submit(action, onSuccess, onError) {
        if (busyRef.current || switchingRef.current) return
        busyRef.current = true
        // Any in-flight state read was started before this write and must not
        // overwrite the newer state returned by the action.
        loadSeqRef.current += 1
        setBusy(true)
        setNotice(null)
        setFormError(null)
        if (action.op === 'save_text') {
          setTextError(null)
          setTextErrorCode(null)
        }
        if (action.op === 'set_ai') setAiError(null)
        if (action.op === 'direct_edit') setDirectError(null)
        if (action.op === 'reorder') setReorderError(null)
        try {
          const targetDocument = selectedRef.current
          const body = targetDocument ? Object.assign({}, action, { document: targetDocument }) : action
          const payload = await requestJson(ACTION_ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
          const parsed = stateFromPayload(payload)
          if (!parsed) throw new RequestError('invalid_response', 'Invalid action response', 200, null)
          const { kind, data } = parsed
          if (Array.isArray(payload.documents)) setDocuments(payload.documents)
          const nextSelected = typeof payload.selected === 'string' && payload.selected !== ''
            ? payload.selected
            : selectedRef.current
          if (nextSelected) {
            selectedRef.current = nextSelected
            setSelectedName(nextSelected)
            storeSelectedDocument(nextSelected)
          }
          const next = { status: 'ready', kind, data, error: null }
          stateRef.current = next
          setPage(next)
          setSyncedAt(typeof data.readAt === 'string' && data.readAt !== '' ? data.readAt : new Date().toISOString())
          setFormError(null)
          setEditingId(null)
          setCompletingId(null)
          if (kind === 'text') {
            setTextDraft(data.text || '')
            setTextError(null)
            setTextErrorCode(null)
          }
          if (typeof onSuccess === 'function') onSuccess(payload.result || {})
          if (payload.result && payload.result.op === 'save_text') {
            const file = data.document || {}
            setNotice({ kind: 'success', message: t('noticeTextSaved', { name: file.displayName || file.name || nextSelected || '' }) })
          } else {
            resultNotice(payload.result || {})
          }
        } catch (error) {
          if (error && error.name === 'AbortError') return
          const payload = error && error.payload
          if (payload && payload.code === 'conflict_copies') {
            const retryAction = Object.assign({}, action)
            delete retryAction.ackToken
            setConflictPrompt({
              action: retryAction,
              copies: Array.isArray(payload.conflictCopies) ? payload.conflictCopies : [],
              ackToken: typeof payload.ackToken === 'string' ? payload.ackToken : '',
              onSuccess,
              onError,
            })
          } else {
            const message = describeError(t, error)
            const code = error && error.code
            let friendly = message
            if (code === 'document_changed') {
              if (action.op === 'set_ai') friendly = t('errorAiStale')
              else if (action.op === 'direct_edit') friendly = t('errorDirectStale')
              else if (action.op === 'reorder') friendly = t('errorReorderStale')
            } else if (action.op === 'direct_edit') {
              if (code === 'invalid_title') friendly = t('errorDirectTitle')
              else if (code === 'text_required') friendly = t('errorDirectRequired')
              else if (code === 'invalid_updates') friendly = t('errorInvalidUpdates')
              else if (code === 'invalid_update_date') friendly = t('errorInvalidUpdateDate')
            }
            setNotice({ kind: 'error', message: friendly })
            if (action.op === 'save_text') {
              setTextError(message)
              setTextErrorCode(code || 'error')
            } else if (action.op === 'set_ai') {
              setAiError(friendly)
              if (code === 'record_not_found' || code === 'record_closed' || code === 'incompatible' || code === 'document_changed') {
                loadRef.current({ silent: true, suppressNotice: true })
              }
            } else if (action.op === 'direct_edit') {
              setDirectError(friendly)
              if (code === 'record_not_found' || code === 'record_closed' || code === 'incompatible' || code === 'document_changed') {
                loadRef.current({ silent: true, suppressNotice: true })
              }
            } else if (action.op === 'reorder') {
              setReorderError(friendly)
              if (code === 'record_not_found' || code === 'record_closed' || code === 'incompatible' || code === 'document_changed') {
                loadRef.current({ silent: true, suppressNotice: true })
              }
            } else {
              setFormError(message)
              if (code === 'record_not_found' || code === 'record_closed' || code === 'incompatible' || code === 'document_changed') {
                loadRef.current({ silent: true, suppressNotice: true })
              }
            }
            if (typeof onError === 'function') onError(error, friendly, code)
          }
        } finally {
          busyRef.current = false
          setBusy(false)
        }
      }

      function cancelConflict() {
        setConflictPrompt(null)
        setNotice({ kind: 'info', message: t('noticeCancelledConflict') })
      }

      function confirmConflict() {
        const prompt = conflictPrompt
        if (!prompt) return
        setConflictPrompt(null)
        submit(Object.assign({}, prompt.action, { ackToken: prompt.ackToken }), prompt.onSuccess, prompt.onError)
      }

      function hasUnsavedDraft() {
        return (addOpen && addText.trim() !== '')
          || (editingId !== null && editText.trim() !== '')
          || textDirtyRef.current
          || aiDirtyRef.current
          || directDirtyRef.current
          || reorderDirtyRef.current
      }

      function guardDraftSwitch() {
        if (!hasUnsavedDraft()) return false
        let message = t('noticeDraftPending')
        if (textDirtyRef.current) message = t('noticeTextDraftPending')
        else if (aiDirtyRef.current) message = t('noticeAiDraftPending')
        else if (directDirtyRef.current) message = t('noticeDirectDraftPending')
        else if (reorderDirtyRef.current) message = t('noticeReorderDraftPending')
        setNotice({
          kind: 'info',
          message,
        })
        return true
      }

      function openAdd() {
        if (busyRef.current || switchingRef.current || guardDraftSwitch()) return
        setEditingId(null)
        setEditText('')
        setCompletingId(null)
        setFormError(null)
        setAddOpen(true)
      }

      function cancelAdd() {
        if (busyRef.current) return
        setFormError(null)
        setAddOpen(false)
        setAddText('')
      }

      function saveAdd() {
        const data = stateRef.current.data
        if (!data || addText.trim() === '') return
        submit({ op: 'add', text: addText, baseRevision: data.revision }, () => {
          setAddOpen(false)
          setAddText('')
        })
      }

      function startEdit(id) {
        if (busyRef.current || switchingRef.current || guardDraftSwitch()) return
        setAddOpen(false)
        setAddText('')
        setCompletingId(null)
        setFormError(null)
        setEditingId(id)
        setEditText('')
      }

      function cancelEdit() {
        if (busyRef.current) return
        setFormError(null)
        setEditingId(null)
        setEditText('')
      }

      function saveEdit(id) {
        const data = stateRef.current.data
        if (!data || editText.trim() === '') return
        submit({ op: 'update', id, text: editText, baseRevision: data.revision }, () => {
          setEditingId(null)
          setEditText('')
        })
      }

      function startComplete(id) {
        if (busyRef.current || switchingRef.current || guardDraftSwitch()) return
        setAddOpen(false)
        setAddText('')
        setEditingId(null)
        setEditText('')
        setFormError(null)
        setCompletingId(id)
      }

      function cancelComplete() {
        if (busyRef.current) return
        setFormError(null)
        setCompletingId(null)
      }

      function confirmComplete(id) {
        const data = stateRef.current.data
        if (!data) return
        submit({ op: 'complete', id, baseRevision: data.revision }, () => {
          setCompletingId(null)
        })
      }

      function clearMemoSearch() {
        setMemoQuery('')
        setMemoFilter('all')
      }

      function openAiEditDialog() {
        if (busyRef.current || switchingRef.current || refreshingRef.current) return
        if (directOpenRef.current || reorderModeRef.current || guardDraftSwitch()) return
        const current = stateRef.current
        if (!current || current.kind !== 'memo' || !current.data || !current.data.document) return
        const statements = Array.isArray(current.data.document.aiStatements) ? current.data.document.aiStatements : []
        const initial = statements.map(aiStatementText).join('\n')
        setAiDraft(initial)
        setAiInitial(initial)
        setAiError(null)
        setAiDialogOpen(true)
      }

      function cancelAiEdit() {
        if (busyRef.current || creatingDoc || importing) return
        setAiDialogOpen(false)
        setAiDraft('')
        setAiInitial('')
        setAiError(null)
      }

      function changeAiDraft(value) {
        setAiDraft(value)
        if (aiError) setAiError(null)
      }

      function saveAiEdit() {
        if (busyRef.current || switchingRef.current) return
        const current = stateRef.current
        if (!current || current.kind !== 'memo' || !current.data) return
        submit({ op: 'set_ai', text: aiDraft, baseRevision: current.data.revision }, () => {
          setAiDialogOpen(false)
          setAiDraft('')
          setAiInitial('')
          setAiError(null)
        })
      }

      function clearDirectEditState() {
        setDirectId(null)
        setDirectTitle('')
        setDirectBody('')
        setDirectUpdates([])
        setDirectInitial({ title: '', body: '', updates: [] })
        setDirectError(null)
      }

      function openDirectEdit(id) {
        if (busyRef.current || switchingRef.current || refreshingRef.current || aiDialogOpenRef.current || reorderModeRef.current || directOpenRef.current) return
        if (guardDraftSwitch()) return
        const current = stateRef.current
        if (!current || current.kind !== 'memo' || !current.data || !current.data.document) return
        const record = (current.data.document.activeRecords || []).find((item) => item.id === id)
        if (!record) return
        const model = recordEditModel(record)
        const initial = {
          title: typeof record.title === 'string' ? record.title : '',
          body: model.bodyItems.join('\n'),
          updates: model.updates.map((update) => ({ date: update.date, text: update.text })),
        }
        setAddOpen(false)
        setAddText('')
        setEditingId(null)
        setEditText('')
        setCompletingId(null)
        setFormError(null)
        setDirectId(id)
        setDirectTitle(initial.title)
        setDirectBody(initial.body)
        setDirectUpdates(initial.updates.map((update) => ({ ...update })))
        setDirectInitial({
          title: initial.title,
          body: initial.body,
          updates: initial.updates.map((update) => ({ ...update })),
        })
        setDirectError(null)
      }

      function cancelDirectEdit() {
        if (busyRef.current || creatingDoc || importing) return
        clearDirectEditState()
      }

      function changeDirectTitle(value) {
        setDirectTitle(value)
        if (directError) setDirectError(null)
      }

      function changeDirectBody(value) {
        setDirectBody(value)
        if (directError) setDirectError(null)
      }

      function changeDirectUpdate(index, value) {
        setDirectUpdates((current) => current.map((update, itemIndex) => (
          itemIndex === index ? { ...update, text: value } : update
        )))
        if (directError) setDirectError(null)
      }

      function saveDirectEdit() {
        if (busyRef.current || switchingRef.current || directId === null) return
        const current = stateRef.current
        if (!current || current.kind !== 'memo' || !current.data) return
        const action = {
          op: 'direct_edit',
          id: directId,
          title: directTitle,
          body: directBody,
          baseRevision: current.data.revision,
        }
        if (directUpdates.length > 0) {
          action.updates = directUpdates.map((update) => ({ date: update.date, text: update.text }))
        }
        submit(action, () => {
          clearDirectEditState()
        })
      }

      function startReorder() {
        if (busyRef.current || switchingRef.current || refreshingRef.current || creatingDoc || importing) return
        if (directOpenRef.current || aiDialogOpenRef.current) return
        const current = stateRef.current
        if (!current || current.kind !== 'memo' || !current.data || !current.data.document) return
        const active = Array.isArray(current.data.document.activeRecords) ? current.data.document.activeRecords : []
        if (active.length <= 1) return
        if (guardDraftSwitch()) return
        const ids = active.map((record) => record.id)
        setAddOpen(false)
        setAddText('')
        setEditingId(null)
        setEditText('')
        setCompletingId(null)
        setFormError(null)
        setMemoQuery('')
        setMemoFilter('all')
        setReorderIds(ids)
        setReorderInitial(ids.slice())
        setReorderError(null)
        setReorderMode(true)
      }

      function cancelReorder() {
        if (busyRef.current || creatingDoc || importing) return
        setReorderMode(false)
        setReorderIds([])
        setReorderInitial([])
        setReorderError(null)
      }

      function moveReorder(id, delta) {
        if (busyRef.current || !reorderModeRef.current) return
        setReorderIds((current) => {
          const index = current.indexOf(id)
          const target = index + delta
          if (index < 0 || target < 0 || target >= current.length) return current
          const next = [...current]
          next[index] = current[target]
          next[target] = current[index]
          return next
        })
        setReorderError(null)
      }

      function saveReorder() {
        if (busyRef.current || switchingRef.current || !reorderModeRef.current) return
        const current = stateRef.current
        if (!current || current.kind !== 'memo' || !current.data) return
        submit({ op: 'reorder', ids: reorderIds.slice(), baseRevision: current.data.revision }, () => {
          setReorderMode(false)
          setReorderIds([])
          setReorderInitial([])
          setReorderError(null)
        })
      }

      function changeText(value) {
        setTextDraft(value)
        if (textError || textErrorCode) {
          setTextError(null)
          setTextErrorCode(null)
        }
      }

      function saveText() {
        if (busyRef.current || switchingRef.current) return
        const current = stateRef.current
        if (!current || current.kind !== 'text' || !current.data) return
        if (textDraft === current.data.text) return
        submit({ op: 'save_text', text: textDraft, baseRevision: current.data.revision }, () => {
          setTextError(null)
          setTextErrorCode(null)
        })
      }

      function discardTextChanges() {
        if (busyRef.current || switchingRef.current) return
        const current = stateRef.current
        if (!current || current.kind !== 'text' || !current.data) return
        setTextDraft(current.data.text || '')
        setTextError(null)
        setTextErrorCode(null)
        setNotice({ kind: 'info', message: t('noticeTextDiscarded') })
      }

      function reloadTextLatest() {
        if (busyRef.current || switchingRef.current || refreshingRef.current) return
        setTextError(null)
        setTextErrorCode(null)
        setTextDraft('')
        loadRef.current({ manual: true, forceTextReset: true })
      }

      function reloadTextFile() {
        if (busyRef.current || switchingRef.current || refreshingRef.current || textDirtyRef.current) return
        loadRef.current({ manual: true })
      }

      function toggleDocMenu() {
        if (busyRef.current || switchingRef.current || refreshingRef.current || creatingDoc || importing) return
        setDocMenuOpen((open) => !open)
      }

      function closeDocMenu() {
        setDocMenuOpen(false)
      }

      function switchDocument(name) {
        if (typeof name !== 'string' || name === '') return
        setDocMenuOpen(false)
        if (busyRef.current || switchingRef.current || refreshingRef.current || creatingDoc || importing) return
        if (name === selectedRef.current) return
        // Unsaved memo drafts and unsaved text edits block switching; the
        // draft stays as-is and a clear notice is shown.
        if (guardDraftSwitch()) return
        switchingRef.current = true
        setSwitching(true)
        loadRef.current({ document: name, switch: true }).finally(() => {
          switchingRef.current = false
          setSwitching(false)
        })
      }

      function openNewDocumentDialog() {
        setDocMenuOpen(false)
        if (busyRef.current || switchingRef.current || refreshingRef.current || creatingDoc || importing) return
        if (guardDraftSwitch()) return
        setNewDocName('')
        setNewDocTitle('')
        setNewDocError(null)
        setNewDocOpen(true)
      }

      function cancelNewDocument() {
        if (busyRef.current || creatingDoc) return
        setNewDocOpen(false)
        setNewDocError(null)
      }

      async function createNewDocument() {
        if (busyRef.current || creatingDoc) return
        const rawName = newDocName.trim()
        if (rawName === '') {
          setNewDocError(t('newDocumentNameRequired'))
          return
        }
        busyRef.current = true
        loadSeqRef.current += 1
        setBusy(true)
        setCreatingDoc(true)
        setNewDocError(null)
        setNotice(null)
        try {
          const body = { name: rawName }
          const rawTitle = newDocTitle.trim()
          if (rawTitle !== '') body.title = rawTitle
          const payload = await requestJson(DOCUMENTS_ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
          if (!payload || !payload.document || typeof payload.document.name !== 'string') {
            throw new RequestError('invalid_response', 'Invalid document response', 200, null)
          }
          const created = payload.document
          if (Array.isArray(payload.documents)) setDocuments(payload.documents)
          setNewDocOpen(false)
          setNewDocName('')
          setNewDocTitle('')
          setNewDocError(null)
          // Refresh the state route for the new document (and the file list)
          // so the selector switches to it with a clean page view.
          await loadRef.current({ document: created.name, switch: true, createdDocument: created })
        } catch (error) {
          if (error && error.name === 'AbortError') return
          const message = describeError(t, error)
          setNewDocError(message)
          setNotice({ kind: 'error', message })
        } finally {
          busyRef.current = false
          setBusy(false)
          setCreatingDoc(false)
        }
      }

      function openImportDialog() {
        if (busyRef.current || switchingRef.current || refreshingRef.current || creatingDoc || importing) return
        const current = stateRef.current
        if (!current || current.kind !== 'docx' || !current.data) return
        if (guardDraftSwitch()) return
        const file = current.data.document || {}
        const display = file.displayName || String(file.name || '').replace(/\.[^.]+$/, '')
        setImportName(display ? display + '.md' : '')
        setImportTitle(current.data.title || file.title || display || '')
        setImportMode('memo')
        setImportError(null)
        setImportOpen(true)
      }

      function cancelImportDialog() {
        if (busyRef.current || importing) return
        setImportOpen(false)
        setImportError(null)
      }

      async function createDocxImport() {
        if (busyRef.current || importing) return
        const current = stateRef.current
        if (!current || current.kind !== 'docx' || !current.data) return
        const source = current.data.document && current.data.document.name
        if (!source) return
        const body = { source, mode: importMode }
        const rawName = importName.trim()
        if (rawName !== '') body.name = rawName
        const rawTitle = importTitle.trim()
        if (rawTitle !== '') body.title = rawTitle
        busyRef.current = true
        loadSeqRef.current += 1
        setBusy(true)
        setImporting(true)
        setImportError(null)
        setNotice(null)
        try {
          const payload = await requestJson(IMPORT_DOCX_ROUTE, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify(body),
          })
          if (!payload || !payload.document || typeof payload.document.name !== 'string') {
            throw new RequestError('invalid_response', 'Invalid import response', 200, null)
          }
          const created = payload.document
          if (Array.isArray(payload.documents)) setDocuments(payload.documents)
          setImportOpen(false)
          setImportError(null)
          await loadRef.current({
            document: created.name,
            switch: true,
            importedDocument: created,
            importMode: payload.mode || importMode,
            sourceName: source,
          })
        } catch (error) {
          if (error && error.name === 'AbortError') return
          const message = describeError(t, error)
          setImportError(message)
          setNotice({ kind: 'error', message })
        } finally {
          busyRef.current = false
          setBusy(false)
          setImporting(false)
        }
      }

      const data = page.data
      const kind = page.kind || (data && data.kind) || 'memo'
      const doc = kind === 'memo' && data ? data.document : null
      const conflictCopies = data && Array.isArray(data.conflictCopies) ? data.conflictCopies : []
      const activeDocument = selectedName
        || (data && (kind === 'memo' ? data.name : (data.document && data.document.name)))
        || null
      const displayPath = data ? (kind === 'memo' ? data.path : (data.document && data.document.path)) : null
      const selectorDisabled = busy || refreshing || switching || creatingDoc || importing || page.status === 'loading'
      const actionBusy = busy || switching
      const footerReadAt = data ? data.readAt : null
      const footerDevice = data && data.device && data.device.label ? data.device.label : ''
      const footerPolicyKey = kind === 'memo' ? 'footerPolicy' : (kind === 'text' ? 'footerPolicyText' : 'footerPolicyReadOnly')

      // Search and filter are local view state only: derived on every render
      // from the in-memory memo document, never written to storage or files.
      let memoView = null
      if (kind === 'memo' && doc) {
        const normalizedQuery = normalizeSearchText(memoQuery.trim())
        const filterValue = MEMO_FILTER_OPTIONS.some((option) => option[0] === memoFilter) ? memoFilter : 'all'
        const aiAll = Array.isArray(doc.aiStatements) ? doc.aiStatements : []
        const allRecords = Array.isArray(doc.activeRecords) ? doc.activeRecords : []
        const reminderRecords = allRecords.filter(recordHasReminder)
        const showAi = filterValue === 'all'
        const showCurrent = filterValue === 'all' || filterValue === 'reminders'
        const showCompleted = filterValue === 'all' || filterValue === 'completed'
        const showLogs = filterValue === 'all' || filterValue === 'logs'
        const aiStatements = showAi
          ? aiAll.filter((item) => matchesMemoQuery(aiStatementText(item), normalizedQuery))
          : []
        const records = showCurrent
          ? (filterValue === 'reminders' ? reminderRecords : allRecords)
            .filter((record) => matchesMemoQuery(recordSearchHaystack(record), normalizedQuery))
          : []
        const completedEntries = showCompleted
          ? (Array.isArray(doc.completedEntries) ? doc.completedEntries : [])
            .filter((entry) => matchesMemoQuery(completedSearchHaystack(entry), normalizedQuery))
          : []
        const logEntries = showLogs
          ? (Array.isArray(doc.changeLog) ? doc.changeLog : [])
            .filter((entry) => matchesMemoQuery(logSearchHaystack(entry), normalizedQuery))
          : []
        const activeSearch = normalizedQuery !== '' || filterValue !== 'all'
        const totalMatches = aiStatements.length + records.length + completedEntries.length + logEntries.length
        memoView = {
          normalizedQuery,
          filterValue,
          aiStatements,
          records,
          completedEntries,
          logEntries,
          showAi,
          showCurrent,
          showCompleted,
          showLogs,
          activeSearch,
          totalMatches,
        }
      }
      const memoActiveRecords = kind === 'memo' && doc && Array.isArray(doc.activeRecords) ? doc.activeRecords : []
      const reorderRecords = reorderMode
        ? reorderIds.map((id) => memoActiveRecords.find((record) => record.id === id)).filter(Boolean)
        : []
      const canReorder = !!(memoView && kind === 'memo' && !memoView.activeSearch && memoActiveRecords.length > 1)
      const directRecord = directOpen && doc
        ? memoActiveRecords.find((record) => record.id === directId) || null
        : null
      const directReminders = directRecord ? recordEditModel(directRecord).reminders : []

      return h('div', {
        className: 'shm-page',
        'aria-busy': busy || creatingDoc || importing || switching || page.status === 'loading' || refreshing,
      },
      h('header', { className: 'shm-head' },
        h('div', { className: 'shm-head-inner' },
          h('div', { className: 'shm-head-main' },
            h('div', { className: 'shm-title-row' },
              h('span', { className: 'shm-title-icon', 'aria-hidden': true }, NoteGlyph()),
              h('h1', { className: 'shm-title' }, t('title'))),
            h('p', { className: 'shm-sub' }, t('subtitle')),
            displayPath
              ? h('p', { className: 'shm-path', title: displayPath },
                h('span', { className: 'shm-path-label' }, t('pathLabel')),
                h('code', { className: 'shm-path-code' }, displayPath))
              : null),
          h('div', { className: 'shm-head-actions' },
            h(DocumentSelector, {
              t,
              documents,
              selectedName: activeDocument,
              open: docMenuOpen,
              disabled: selectorDisabled,
              busy: busy || creatingDoc || switching || importing,
              onToggle: toggleDocMenu,
              onClose: closeDocMenu,
              onSelect: switchDocument,
              onNew: openNewDocumentDialog,
            }),
            h('button', {
              type: 'button',
              className: 'shm-btn shm-btn-sm',
              title: t('refreshTitle'),
              disabled: busy || switching || creatingDoc || importing || refreshing,
              onClick: manualReload,
            }, h(RefreshGlyph), refreshing ? t('refreshing') : t('refresh')),
            h('button', {
              type: 'button',
              className: 'shm-btn shm-btn-sm',
              title: t('backTitle'),
              onClick: onClose,
            }, h(BackGlyph), t('back'))))),
      h('main', { className: 'shm-body' },
        h('div', { className: 'shm-body-inner' },
          page.status === 'loading'
            ? h('div', { className: 'shm-state', role: 'status' },
              h('span', { className: 'shm-spinner', 'aria-hidden': true }),
              h('span', { className: 'shm-state-text' }, t('loading')))
            : null,
          page.status === 'error'
            ? h('div', { className: 'shm-state shm-error-state', role: 'alert' },
              h('span', { className: 'shm-error-icon', 'aria-hidden': true }, WarningGlyph()),
              h('h2', { className: 'shm-state-title' }, t('errorTitle')),
              h('p', { className: 'shm-state-text' }, page.error ? page.error.message : t('errorGeneric')),
              page.error && page.error.path
                ? h('code', { className: 'shm-error-path' }, page.error.path)
                : null,
              h('div', { className: 'shm-state-actions' },
                h('button', {
                  type: 'button',
                  className: 'shm-btn shm-btn-primary',
                  disabled: refreshing,
                  onClick: manualReload,
                }, h(RefreshGlyph), refreshing ? t('refreshing') : t('refresh')),
                h('button', { type: 'button', className: 'shm-btn', onClick: onClose }, h(BackGlyph), t('back'))))
            : null,
          page.status === 'ready' && data
            ? h(React.Fragment, null,
              h(Notice, { notice, t, onDismiss: () => setNotice(null) }),
              kind === 'memo' && doc && memoView
                ? h(React.Fragment, null,
                  h(ConflictBanner, { copies: conflictCopies, t }),
                  h(StatsRow, { counts: doc.counts, t }),
                  h('div', { className: 'shm-memo-tools', role: 'search', 'aria-label': t('memoSearchLabel') },
                    h('div', { className: 'shm-search-field' },
                      h('span', { className: 'shm-search-icon', 'aria-hidden': true }, h(SearchGlyph)),
                      h('input', {
                        id: 'shm-memo-search',
                        className: 'shm-input shm-search-input',
                        type: 'search',
                        value: memoQuery,
                        placeholder: t('memoSearchPlaceholder'),
                        'aria-label': t('memoSearchLabel'),
                        autoComplete: 'off',
                        spellCheck: false,
                        disabled: actionBusy || reorderMode,
                        onChange: (event) => setMemoQuery(event.target.value),
                      }),
                      memoQuery !== ''
                        ? h('button', {
                          type: 'button',
                          className: 'shm-search-clear',
                          'aria-label': t('memoSearchClear'),
                          title: t('memoSearchClear'),
                          disabled: actionBusy || reorderMode,
                          onClick: () => setMemoQuery(''),
                        }, h(CloseGlyph))
                        : null),
                    h('div', {
                      className: 'shm-filter-group',
                      role: 'group',
                      'aria-label': t('memoFilterLabel'),
                    },
                    MEMO_FILTER_OPTIONS.map((option) => h('button', {
                      key: option[0],
                      type: 'button',
                      className: 'shm-filter-btn' + (memoView.filterValue === option[0] ? ' shm-filter-btn-active' : ''),
                      'aria-pressed': memoView.filterValue === option[0] ? 'true' : 'false',
                      disabled: actionBusy || reorderMode,
                      onClick: () => setMemoFilter(option[0]),
                    }, t(option[1])))),
                    memoView.activeSearch
                      ? h('button', {
                        type: 'button',
                        className: 'shm-btn shm-btn-sm shm-tools-clear',
                        disabled: actionBusy || reorderMode,
                        onClick: clearMemoSearch,
                      }, h(CloseGlyph), t('memoFiltersClear'))
                      : null),
                  memoView.activeSearch
                    ? h('p', { className: 'shm-search-summary', role: 'status' },
                      t('searchSummary', {
                        total: memoView.totalMatches,
                        records: memoView.records.length,
                        ai: memoView.aiStatements.length,
                        completed: memoView.completedEntries.length,
                        logs: memoView.logEntries.length,
                      }))
                    : null,
                  memoView.activeSearch && memoView.totalMatches === 0
                    ? h('div', { className: 'shm-empty shm-search-empty', role: 'status' },
                      h('p', { className: 'shm-search-empty-text' }, t('searchNoMatches')),
                      h('button', {
                        type: 'button',
                        className: 'shm-btn shm-btn-sm shm-search-empty-clear',
                        onClick: clearMemoSearch,
                      }, h(CloseGlyph), t('memoFiltersClear')))
                    : h(React.Fragment, null,
                      memoView.showAi
                        ? h(AiStatementsSection, {
                          doc,
                          t,
                          expanded: aiExpanded,
                          onToggle: () => setAiExpanded((value) => !value),
                          onEdit: openAiEditDialog,
                          busy: actionBusy || reorderMode,
                          statements: memoView.aiStatements,
                          emptyText: memoView.activeSearch ? t('searchNoAiMatches') : undefined,
                        })
                        : null,
                      memoView.showCurrent
                        ? h(CurrentSection, {
                          doc,
                          records: reorderMode ? reorderRecords : memoView.records,
                          emptyText: memoView.activeSearch ? t('searchNoRecordMatches') : undefined,
                          t,
                          busy: actionBusy,
                          formError,
                          addOpen,
                          addText,
                          editingId,
                          editText,
                          completingId,
                          onOpenAdd: openAdd,
                          onCancelAdd: cancelAdd,
                          onAddText: setAddText,
                          onSaveAdd: saveAdd,
                          onStartEdit: startEdit,
                          onCancelEdit: cancelEdit,
                          onEditText: setEditText,
                          onSaveEdit: saveEdit,
                          onStartComplete: startComplete,
                          onCancelComplete: cancelComplete,
                          onConfirmComplete: confirmComplete,
                          onStartDirectEdit: openDirectEdit,
                          reorderMode,
                          reorderError,
                          canReorder,
                          onStartReorder: startReorder,
                          onMoveReorder: moveReorder,
                          onSaveReorder: saveReorder,
                          onCancelReorder: cancelReorder,
                        })
                        : null,
                      memoView.showCompleted
                        ? h(CompletedSection, {
                          doc,
                          t,
                          entries: memoView.completedEntries,
                          emptyText: memoView.activeSearch ? t('searchNoCompletedMatches') : undefined,
                        })
                        : null,
                      memoView.showLogs
                        ? h(LogSection, {
                          entries: memoView.logEntries,
                          t,
                          emptyText: memoView.activeSearch ? t('searchNoLogMatches') : undefined,
                        })
                        : null))
                : kind === 'text'
                  ? h(React.Fragment, null,
                    h(ConflictBanner, { copies: conflictCopies, t }),
                    h(TextEditorSection, {
                      data,
                      t,
                      busy: actionBusy,
                      textDraft,
                      dirty: textDirty,
                      error: textError,
                      errorCode: textErrorCode,
                      onChange: changeText,
                      onSave: saveText,
                      onDiscard: discardTextChanges,
                      onReload: reloadTextFile,
                      onReloadLatest: reloadTextLatest,
                    }))
                  : kind === 'docx'
                    ? h(DocxSection, { data, t, busy: actionBusy, onOpenImport: openImportDialog })
                    : h(OtherSection, { data, t }))
            : null)),
      data
        ? h('footer', { className: 'shm-foot' },
          h('div', { className: 'shm-foot-inner' },
            h('span', { className: 'shm-foot-group' },
              h('span', {
                className: 'shm-sync-status',
                'aria-live': 'polite',
                title: t('syncStatusTitle'),
              }, t('syncStatus', { time: formatShortClock(syncedAt || footerReadAt) })),
              h('span', { className: 'shm-foot-sep', 'aria-hidden': true }, '·'),
              h('span', null, t('footerReadAt', { time: formatClock(footerReadAt) })),
              footerDevice
                ? h(React.Fragment, null,
                  h('span', { className: 'shm-foot-sep', 'aria-hidden': true }, '·'),
                  h('span', null, t('footerDevice', { device: footerDevice })))
                : null),
            h('span', { className: 'shm-foot-policy' }, t(footerPolicyKey))))
        : null,
      newDocOpen
        ? h(NewDocumentDialog, {
          t,
          name: newDocName,
          title: newDocTitle,
          error: newDocError,
          busy: busy || creatingDoc,
          onName: setNewDocName,
          onTitle: setNewDocTitle,
          onCreate: createNewDocument,
          onCancel: cancelNewDocument,
        })
        : null,
      importOpen && data && kind === 'docx'
        ? h(ImportDocxDialog, {
          t,
          source: data.document ? data.document.name : '',
          name: importName,
          title: importTitle,
          mode: importMode,
          error: importError,
          busy: busy || importing,
          onName: setImportName,
          onTitle: setImportTitle,
          onMode: setImportMode,
          onCreate: createDocxImport,
          onCancel: cancelImportDialog,
        })
        : null,
      aiDialogOpen && kind === 'memo' && doc
        ? h(AiEditDialog, {
          t,
          value: aiDraft,
          error: aiError,
          busy: busy || switching,
          onChange: changeAiDraft,
          onSave: saveAiEdit,
          onCancel: cancelAiEdit,
        })
        : null,
      directOpen && kind === 'memo' && doc
        ? h(DirectEditDialog, {
          t,
          id: directId,
          title: directTitle,
          body: directBody,
          updates: directUpdates,
          reminders: directReminders,
          error: directError,
          busy: busy || switching,
          onChangeTitle: changeDirectTitle,
          onChangeBody: changeDirectBody,
          onChangeUpdate: changeDirectUpdate,
          onSave: saveDirectEdit,
          onCancel: cancelDirectEdit,
        })
        : null,
      conflictPrompt
        ? h(ConflictDialog, {
          prompt: conflictPrompt,
          t,
          onConfirm: confirmConflict,
          onCancel: cancelConflict,
        })
        : null)
    }

    // ---------- styles (only host theme tokens, plus transparent/currentColor) ----------

    const STYLES = `
.shm-page { display: flex; flex: 1 1 auto; min-height: 0; min-width: 0; flex-direction: column; box-sizing: border-box; color: var(--dsw-alias-label-primary); font-size: 13px; line-height: 1.5; }
.shm-head { flex: none; width: 100%; box-sizing: border-box; padding: 24px clamp(20px, 3vw, 40px) 12px; }
.shm-head-inner { display: flex; align-items: flex-start; justify-content: space-between; gap: 16px; max-width: 1040px; margin: 0 auto; flex-wrap: wrap; }
.shm-head-main { min-width: 0; flex: 1 1 280px; }
.shm-title-row { display: flex; align-items: center; gap: 8px; min-width: 0; }
.shm-title-icon { display: inline-flex; color: var(--dsw-alias-brand-primary); flex: none; }
.shm-title { margin: 0; font-size: 17px; font-weight: 600; line-height: 1.4; letter-spacing: 0.01em; }
.shm-sub { margin: 4px 0 0; font-size: 12px; color: var(--dsw-alias-label-secondary); }
.shm-path { display: flex; flex-wrap: wrap; align-items: baseline; gap: 4px 8px; margin: 7px 0 0; font-size: 11px; color: var(--dsw-alias-label-tertiary); min-width: 0; }
.shm-path-label { flex: none; }
.shm-path-code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; font-size: 11px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; word-break: break-all; }
.shm-head-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; flex: none; }
.shm-doc-picker { position: relative; display: inline-flex; align-items: center; gap: 5px; min-width: 0; }
.shm-doc-label { font-size: 11px; color: var(--dsw-alias-label-tertiary); white-space: nowrap; }
.shm-doc-trigger { max-width: 260px; gap: 6px; }
.shm-doc-trigger .shm-glyph { color: var(--dsw-alias-label-secondary); }
.shm-doc-current { flex: 0 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.shm-doc-menu { position: absolute; top: calc(100% + 6px); right: 0; z-index: 40; box-sizing: border-box; display: flex; flex-direction: column; gap: 2px; min-width: 236px; max-width: min(340px, 86vw); max-height: min(360px, 60vh); overflow-y: auto; padding: 6px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 10px; background: var(--dsw-alias-bg-overlay); box-shadow: 0 14px 36px var(--dsw-alias-bg-mask-3, var(--dsw-alias-border-l2)); }
.shm-doc-menu-empty { padding: 8px 9px; font-size: 11px; line-height: 1.55; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.shm-doc-group { display: flex; flex-direction: column; gap: 2px; min-width: 0; }
.shm-doc-group + .shm-doc-group { margin-top: 4px; padding-top: 4px; border-top: 1px solid var(--dsw-alias-border-l1); }
.shm-doc-group-label { display: flex; align-items: center; gap: 5px; padding: 3px 8px 2px; font-size: 10px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); }
.shm-doc-group-icon { display: inline-flex; align-items: center; color: var(--dsw-alias-label-tertiary); }
.shm-doc-group-name { flex: 1 1 auto; min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.shm-doc-group-count { flex: none; font-variant-numeric: tabular-nums; opacity: 0.8; }
.shm-doc-kind-icon { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 16px; height: 16px; color: var(--dsw-alias-label-tertiary); }
.shm-doc-item { display: flex; align-items: center; gap: 8px; width: 100%; box-sizing: border-box; min-height: 34px; padding: 6px 8px; border: 0; border-radius: 7px; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; line-height: 1.35; text-align: left; cursor: pointer; }
.shm-doc-item:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.shm-doc-item:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: -1px; }
.shm-doc-item:disabled { opacity: 0.5; cursor: default; }
.shm-doc-item-current { background: var(--dsw-alias-bg-layer-2); }
.shm-doc-check { display: inline-flex; align-items: center; justify-content: center; flex: none; width: 16px; height: 16px; color: var(--dsw-alias-brand-primary); }
.shm-doc-item-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; flex: 1 1 auto; }
.shm-doc-item-name { font-size: 12px; font-weight: 500; overflow-wrap: anywhere; }
.shm-doc-item-file { font-size: 10px; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.shm-doc-menu-sep { flex: none; height: 1px; margin: 4px 2px; background: var(--dsw-alias-border-l1); }
.shm-doc-new .shm-doc-check { color: var(--dsw-alias-label-secondary); }
.shm-doc-new .shm-doc-item-name { color: var(--dsw-alias-label-secondary); }
.shm-body { flex: 1 1 auto; min-height: 0; min-width: 0; overflow-y: auto; padding: 0 clamp(20px, 3vw, 40px) 26px; box-sizing: border-box; }
.shm-body-inner { display: flex; flex-direction: column; gap: 14px; width: 100%; max-width: 1040px; margin: 0 auto; min-width: 0; }
.shm-foot { flex: none; width: 100%; box-sizing: border-box; padding: 0 clamp(20px, 3vw, 40px) 12px; }
.shm-foot-inner { display: flex; align-items: center; justify-content: space-between; gap: 8px 16px; flex-wrap: wrap; max-width: 1040px; margin: 0 auto; padding-top: 9px; border-top: 1px solid var(--dsw-alias-border-l1); font-size: 11px; color: var(--dsw-alias-label-tertiary); line-height: 1.45; }
.shm-foot-group { display: inline-flex; align-items: center; gap: 6px; flex-wrap: wrap; font-variant-numeric: tabular-nums; }
.shm-foot-sep { opacity: 0.6; }
.shm-foot-policy { min-width: 0; overflow-wrap: anywhere; }

.shm-btn { display: inline-flex; align-items: center; justify-content: center; gap: 6px; box-sizing: border-box; min-height: 32px; padding: 0 12px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 7px; background: transparent; color: var(--dsw-alias-label-primary); font: inherit; font-size: 12px; font-weight: 500; line-height: 1.2; white-space: nowrap; cursor: pointer; }
.shm-btn:hover:not(:disabled) { background: var(--dsw-alias-interactive-bg-hover); }
.shm-btn:active:not(:disabled) { background: var(--dsw-alias-interactive-bg-active, var(--dsw-alias-interactive-bg-hover)); }
.shm-btn:disabled { opacity: 0.5; cursor: default; }
.shm-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 2px; }
.shm-btn-sm { min-height: 30px; padding: 0 11px; font-size: 12px; }
.shm-btn-primary { background: var(--dsw-alias-brand-primary); border-color: var(--dsw-alias-brand-primary); color: var(--dsw-alias-label-on-color, var(--dsw-alias-bg-base)); }
.shm-btn-primary:hover:not(:disabled) { background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-brand-primary)); border-color: var(--dsw-alias-button-primary-hover, var(--dsw-alias-brand-primary)); }
.shm-btn-primary:active:not(:disabled) { background: var(--dsw-alias-button-primary-hover, var(--dsw-alias-brand-primary)); }
.shm-btn-danger { border-color: var(--dsw-alias-state-error-primary); color: var(--dsw-alias-state-error-primary); }
.shm-btn-danger:hover:not(:disabled) { background: var(--dsw-alias-bg-layer-2); border-color: var(--dsw-alias-state-error-primary); }
.shm-icon-btn { display: inline-flex; flex: none; align-items: center; justify-content: center; width: 26px; height: 26px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--dsw-alias-label-secondary); cursor: pointer; }
.shm-icon-btn:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.shm-icon-btn:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.shm-glyph { display: block; flex: none; }

.shm-banner { display: flex; align-items: flex-start; gap: 10px; box-sizing: border-box; padding: 11px 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 10px; background: var(--dsw-alias-bg-layer-1); font-size: 12px; line-height: 1.6; color: var(--dsw-alias-label-secondary); }
.shm-banner-info { border-color: var(--dsw-alias-border-l2); }
.shm-banner-success { border-color: var(--dsw-alias-state-success-primary); }
.shm-banner-warn { border-color: var(--dsw-alias-state-warn-primary); align-items: flex-start; padding: 13px 14px; }
.shm-banner-error { border-color: var(--dsw-alias-state-error-primary); }
.shm-banner-icon { display: inline-flex; flex: none; align-items: center; justify-content: center; margin-top: 2px; color: var(--dsw-alias-label-secondary); }
.shm-banner-info .shm-banner-icon { color: var(--dsw-alias-brand-primary); }
.shm-banner-success .shm-banner-icon { color: var(--dsw-alias-state-success-primary); }
.shm-banner-warn .shm-banner-icon { color: var(--dsw-alias-state-warn-primary); }
.shm-banner-error .shm-banner-icon { color: var(--dsw-alias-state-error-primary); }
.shm-banner-text { flex: 1 1 auto; min-width: 0; overflow-wrap: anywhere; }
.shm-banner-title { display: block; margin-bottom: 2px; font-size: 13px; font-weight: 600; color: var(--dsw-alias-label-primary); }
.shm-banner-p { margin: 0; }
.shm-warn-text { color: var(--dsw-alias-state-warn-primary); }

.shm-copy-list { list-style: none; margin: 8px 0 0; padding: 0; display: flex; flex-direction: column; gap: 4px; }
.shm-copy-item { display: flex; flex-wrap: wrap; align-items: baseline; justify-content: space-between; gap: 2px 12px; padding: 5px 8px; border-radius: 6px; background: var(--dsw-alias-bg-layer-2); min-width: 0; }
.shm-copy-name { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; font-size: 11px; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.shm-copy-meta { font-size: 11px; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; white-space: nowrap; }
.shm-copy-path { flex: 1 1 100%; min-width: 0; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; font-size: 10.5px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; word-break: break-all; }

.shm-stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 10px; }
.shm-stat { box-sizing: border-box; display: flex; flex-direction: column; gap: 2px; min-width: 0; padding: 11px 13px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 11px; background: var(--dsw-alias-bg-layer-1); }
.shm-stat-value { font-size: 21px; font-weight: 600; line-height: 1.2; font-variant-numeric: tabular-nums; }
.shm-stat-label { font-size: 11px; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }

.shm-section { display: flex; flex-direction: column; gap: 9px; min-width: 0; }
.shm-section-head { display: flex; align-items: center; justify-content: space-between; gap: 10px; flex-wrap: wrap; min-height: 32px; }
.shm-section-title-wrap { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; min-width: 0; }
.shm-section-title { margin: 0; font-size: 13px; font-weight: 600; line-height: 1.4; letter-spacing: 0.01em; }
.shm-count { display: inline-flex; align-items: center; padding: 1px 7px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-tertiary); font-size: 10px; line-height: 1.6; font-variant-numeric: tabular-nums; white-space: nowrap; }
.shm-order { font-size: 10px; color: var(--dsw-alias-label-tertiary); }
.shm-section-note { margin: -3px 0 0; font-size: 11px; line-height: 1.55; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }

.shm-record, .shm-done { display: flex; flex-direction: column; gap: 9px; box-sizing: border-box; min-width: 0; padding: 13px 15px 14px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 11px; background: var(--dsw-alias-bg-layer-1); }
.shm-record-head, .shm-done-head { display: flex; align-items: flex-start; justify-content: space-between; gap: 8px 12px; flex-wrap: wrap; }
.shm-record-title, .shm-done-title { display: flex; align-items: center; flex-wrap: wrap; gap: 5px 8px; min-width: 0; margin: 0; font-size: 14px; font-weight: 600; line-height: 1.45; overflow-wrap: anywhere; }
.shm-record-name { font-weight: 600; overflow-wrap: anywhere; }
.shm-id { display: inline-flex; align-items: center; flex: none; padding: 2px 7px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 5px; background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-secondary); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; font-size: 10.5px; font-weight: 600; line-height: 1.5; letter-spacing: 0.01em; font-variant-numeric: tabular-nums; white-space: nowrap; }
.shm-record-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; flex: none; }
.shm-items { display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.shm-item { display: flex; align-items: flex-start; gap: 8px; min-width: 0; font-size: 13px; line-height: 1.65; }
.shm-item-dot { flex: none; width: 4px; height: 4px; margin-top: 8px; border-radius: 50%; background: var(--dsw-alias-label-tertiary); }
.shm-item-text { min-width: 0; overflow-wrap: anywhere; white-space: pre-wrap; }
.shm-update { display: flex; flex-direction: column; gap: 2px; box-sizing: border-box; min-width: 0; padding: 7px 10px; border: 1px solid var(--dsw-alias-border-l1); border-left: 2px solid var(--dsw-alias-brand-primary); border-radius: 6px; background: var(--dsw-alias-bg-layer-2); }
.shm-update-head { font-size: 10px; font-weight: 600; line-height: 1.5; color: var(--dsw-alias-label-tertiary); letter-spacing: 0.01em; }
.shm-update-text { font-size: 13px; line-height: 1.6; overflow-wrap: anywhere; white-space: pre-wrap; }

.shm-form { display: flex; flex-direction: column; gap: 8px; box-sizing: border-box; min-width: 0; padding: 13px 15px 14px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 11px; background: var(--dsw-alias-bg-layer-1); }
.shm-form-nested { border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-2); padding: 11px 12px 12px; }
.shm-label { font-size: 12px; font-weight: 600; line-height: 1.45; color: var(--dsw-alias-label-primary); }
.shm-textarea { display: block; box-sizing: border-box; width: 100%; min-height: 78px; resize: vertical; padding: 9px 11px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 7px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 1.65; }
.shm-textarea::placeholder { color: var(--dsw-alias-label-tertiary); opacity: 1; }
.shm-textarea:focus { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; border-color: var(--dsw-alias-brand-primary); }
.shm-textarea:disabled { opacity: 0.65; }
.shm-field { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.shm-input { display: block; box-sizing: border-box; width: 100%; height: 34px; padding: 0 10px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 7px; background: var(--dsw-alias-bg-base); color: var(--dsw-alias-label-primary); font: inherit; font-size: 13px; line-height: 1.4; }
.shm-input::placeholder { color: var(--dsw-alias-label-tertiary); opacity: 1; }
.shm-input:focus { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; border-color: var(--dsw-alias-brand-primary); }
.shm-input:disabled { opacity: 0.65; }
.shm-field-hint { font-size: 11px; line-height: 1.55; color: var(--dsw-alias-label-tertiary); overflow-wrap: anywhere; }
.shm-new-doc-form { display: flex; flex-direction: column; gap: 11px; margin-top: 12px; }
.shm-new-doc-form .shm-dialog-actions { margin-top: 4px; }
.shm-fieldset { margin: 0; padding: 0; border: 0; }
.shm-radio { display: flex; align-items: flex-start; gap: 7px; box-sizing: border-box; padding: 7px 9px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); cursor: pointer; }
.shm-radio + .shm-radio { margin-top: 5px; }
.shm-radio-checked { border-color: var(--dsw-alias-brand-primary); background: var(--dsw-alias-bg-layer-2); }
.shm-radio input { flex: none; margin: 3px 0 0; accent-color: var(--dsw-alias-brand-primary); }
.shm-radio-text { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.shm-radio-label { font-size: 12px; font-weight: 500; line-height: 1.45; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.shm-kind-badge { display: inline-flex; align-items: center; gap: 4px; min-width: 0; padding: 1px 7px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; background: var(--dsw-alias-bg-layer-2); font-size: 10px; line-height: 1.6; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.shm-kind-badge-icon { display: inline-flex; align-items: center; color: var(--dsw-alias-label-secondary); }
.shm-dirty-badge { display: inline-flex; align-items: center; padding: 1px 7px; border: 1px solid var(--dsw-alias-state-warn-primary); border-radius: 999px; background: var(--dsw-alias-bg-layer-2); font-size: 10px; line-height: 1.6; color: var(--dsw-alias-state-warn-primary); white-space: nowrap; }
.shm-file-meta { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 8px; min-width: 0; font-size: 11px; line-height: 1.55; color: var(--dsw-alias-label-tertiary); }
.shm-file-name { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; font-size: 11px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.shm-file-meta-sep { opacity: 0.6; }
.shm-text-editor-area { min-height: 340px; resize: vertical; font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; font-size: 12px; line-height: 1.7; white-space: pre-wrap; tab-size: 2; }
.shm-text-form { gap: 7px; }
.shm-text-error { display: flex; align-items: center; justify-content: space-between; gap: 8px; flex-wrap: wrap; }
.shm-text-error-message { flex: 1 1 240px; min-width: 0; overflow-wrap: anywhere; }
.shm-preview { box-sizing: border-box; margin: 0; max-height: min(60vh, 560px); overflow: auto; padding: 13px 15px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 11px; background: var(--dsw-alias-bg-layer-1); color: var(--dsw-alias-label-primary); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; font-size: 12px; line-height: 1.7; white-space: pre-wrap; overflow-wrap: anywhere; word-break: break-word; tab-size: 2; }
.shm-preview:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.shm-unsupported { color: var(--dsw-alias-label-secondary); }
.shm-memo-tools { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; box-sizing: border-box; min-width: 0; }
.shm-search-field { position: relative; display: flex; align-items: center; flex: 1 1 280px; min-width: 0; }
.shm-search-icon { position: absolute; left: 10px; top: 50%; transform: translateY(-50%); display: inline-flex; align-items: center; color: var(--dsw-alias-label-tertiary); pointer-events: none; }
.shm-search-input { box-sizing: border-box; width: 100%; height: 34px; padding: 0 32px 0 31px; font-size: 12px; }
.shm-search-clear { position: absolute; right: 4px; top: 50%; transform: translateY(-50%); display: inline-flex; align-items: center; justify-content: center; width: 26px; height: 26px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; }
.shm-search-clear:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.shm-filter-group { display: inline-flex; align-items: center; gap: 2px; flex-wrap: wrap; box-sizing: border-box; padding: 2px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 9px; background: var(--dsw-alias-bg-layer-1); }
.shm-filter-btn { display: inline-flex; align-items: center; justify-content: center; min-height: 28px; padding: 0 10px; border: 0; border-radius: 7px; background: transparent; color: var(--dsw-alias-label-secondary); font: inherit; font-size: 12px; line-height: 1.3; white-space: nowrap; cursor: pointer; }
.shm-filter-btn:hover { color: var(--dsw-alias-label-primary); background: var(--dsw-alias-interactive-bg-hover); }
.shm-filter-btn-active, .shm-filter-btn-active:hover { background: var(--dsw-alias-bg-layer-2); color: var(--dsw-alias-label-primary); font-weight: 600; box-shadow: inset 0 0 0 1px var(--dsw-alias-border-l2); }
.shm-filter-btn:focus-visible, .shm-search-clear:focus-visible, .shm-collapse-toggle:focus-visible, .shm-doc-search-clear:focus-visible { outline: 2px solid var(--dsw-alias-brand-primary); outline-offset: 1px; }
.shm-tools-clear { flex: none; }
.shm-search-summary { margin: -4px 0 0; font-size: 11px; line-height: 1.55; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; font-variant-numeric: tabular-nums; }
.shm-search-empty { display: flex; flex-direction: column; align-items: center; gap: 10px; }
.shm-search-empty-text { margin: 0; }
.shm-search-empty-clear { margin: 0; }
.shm-collapse-toggle { display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; }
.shm-collapse-toggle:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.shm-collapse-chevron { display: inline-flex; transform: rotate(-90deg); transition: transform 0.15s ease; }
.shm-collapse-chevron-open { transform: rotate(0deg); }
.shm-ai-body { min-width: 0; }
.shm-ai-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 5px; min-width: 0; }
.shm-ai-item { position: relative; box-sizing: border-box; padding: 7px 11px 7px 25px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); font-size: 12px; line-height: 1.6; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; white-space: pre-wrap; }
.shm-ai-item::before { content: ""; position: absolute; left: 12px; top: 15px; width: 5px; height: 5px; border-radius: 50%; background: var(--dsw-alias-brand-primary); }
.shm-ai-textarea { min-height: 150px; resize: vertical; font-size: 12px; line-height: 1.65; }
.shm-ai-dialog { max-width: 600px; }
.shm-doc-search { position: sticky; top: -6px; z-index: 2; display: flex; align-items: center; flex: none; padding: 2px 1px 5px; background: var(--dsw-alias-bg-overlay); }
.shm-doc-search-icon { position: absolute; left: 10px; top: 50%; transform: translateY(-56%); display: inline-flex; align-items: center; color: var(--dsw-alias-label-tertiary); pointer-events: none; }
.shm-doc-search-input { box-sizing: border-box; width: 100%; height: 32px; padding: 0 30px 0 30px; font-size: 12px; }
.shm-doc-search-clear { position: absolute; right: 4px; top: 50%; transform: translateY(-56%); display: inline-flex; align-items: center; justify-content: center; width: 24px; height: 24px; padding: 0; border: 0; border-radius: 6px; background: transparent; color: var(--dsw-alias-label-tertiary); cursor: pointer; }
.shm-doc-search-clear:hover { background: var(--dsw-alias-interactive-bg-hover); color: var(--dsw-alias-label-primary); }
.shm-doc-search-clear:disabled { opacity: 0.5; cursor: default; }
.shm-doc-search-empty { padding: 10px 8px; }
.shm-filter-btn:disabled, .shm-search-clear:disabled, .shm-tools-clear:disabled { opacity: 0.5; cursor: default; }
.shm-sync-status { display: inline-flex; align-items: center; gap: 5px; color: var(--dsw-alias-label-secondary); white-space: nowrap; font-variant-numeric: tabular-nums; }
.shm-sync-status::before { content: ""; display: inline-block; flex: none; width: 5px; height: 5px; border-radius: 50%; background: var(--dsw-alias-brand-primary); }
.shm-reorder-badge { display: inline-flex; align-items: center; padding: 1px 8px; border: 1px solid var(--dsw-alias-brand-primary); border-radius: 999px; background: var(--dsw-alias-bg-layer-2); font-size: 10px; line-height: 1.6; color: var(--dsw-alias-brand-primary); white-space: nowrap; }
.shm-reorder-hint { margin: 0; }
.shm-record-reorder { border-color: var(--dsw-alias-brand-primary); }
.shm-reorder-actions { gap: 5px; }
.shm-reorder-pos { display: inline-flex; align-items: center; padding: 1px 6px; border-radius: 999px; background: var(--dsw-alias-bg-layer-2); font-size: 10px; line-height: 1.6; color: var(--dsw-alias-label-secondary); white-space: nowrap; font-variant-numeric: tabular-nums; }
.shm-direct-dialog { max-width: 620px; }
.shm-direct-form { gap: 10px; }
.shm-direct-warning { display: flex; flex-direction: column; gap: 4px; box-sizing: border-box; margin-top: 10px; padding: 10px 12px; border: 1px solid var(--dsw-alias-state-warn-primary); border-radius: 9px; background: var(--dsw-alias-bg-layer-2); font-size: 12px; line-height: 1.6; }
.shm-direct-warning-title { display: flex; align-items: center; gap: 6px; color: var(--dsw-alias-state-warn-primary); font-weight: 600; }
.shm-direct-warning-text { margin: 0; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.shm-direct-body { min-height: 128px; resize: vertical; font-size: 13px; line-height: 1.65; }
.shm-direct-updates { display: flex; flex-direction: column; gap: 8px; box-sizing: border-box; padding: 10px 12px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 9px; background: var(--dsw-alias-bg-layer-1); }
.shm-direct-update { display: flex; flex-direction: column; gap: 4px; min-width: 0; }
.shm-direct-update-label { color: var(--dsw-alias-label-primary); }
.shm-direct-update-text { min-height: 54px; resize: vertical; }
.shm-direct-reminders { display: flex; flex-direction: column; gap: 4px; box-sizing: border-box; padding: 8px 11px; border: 1px dashed var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-1); }
.shm-direct-reminder-list { list-style: none; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 3px; font-size: 12px; line-height: 1.55; color: var(--dsw-alias-label-secondary); }
.shm-direct-reminder-item { overflow-wrap: anywhere; }
.shm-form-foot { display: flex; align-items: flex-start; justify-content: space-between; gap: 6px 14px; flex-wrap: wrap; font-size: 11px; line-height: 1.55; }
.shm-hint { color: var(--dsw-alias-label-tertiary); min-width: 0; flex: 1 1 220px; overflow-wrap: anywhere; }
.shm-charcount { color: var(--dsw-alias-label-tertiary); font-size: 10px; white-space: nowrap; font-variant-numeric: tabular-nums; }
.shm-form-actions { display: flex; align-items: center; justify-content: flex-end; gap: 7px; flex-wrap: wrap; }

.shm-confirm { display: flex; align-items: center; justify-content: space-between; gap: 8px 12px; flex-wrap: wrap; box-sizing: border-box; padding: 9px 11px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 8px; background: var(--dsw-alias-bg-layer-2); font-size: 12px; line-height: 1.55; }
.shm-confirm-danger { border-color: var(--dsw-alias-state-error-primary); }
.shm-confirm-text { flex: 1 1 240px; min-width: 0; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; }
.shm-confirm .shm-inline-error { flex: 1 1 100%; margin: 0; }
.shm-confirm-actions { display: flex; align-items: center; gap: 6px; flex-wrap: wrap; flex: none; }
.shm-inline-error { box-sizing: border-box; margin: 0; padding: 7px 10px; border: 1px solid var(--dsw-alias-state-error-primary); border-radius: 7px; font-size: 12px; line-height: 1.55; color: var(--dsw-alias-state-error-primary); overflow-wrap: anywhere; }

.shm-done { background: var(--dsw-alias-bg-layer-1); gap: 7px; }
.shm-done-badge { display: inline-flex; align-items: center; gap: 5px; flex: none; padding: 2px 8px; border-radius: 999px; border: 1px solid var(--dsw-alias-border-l1); background: var(--dsw-alias-bg-layer-2); font-size: 10px; line-height: 1.6; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.shm-done-dot { width: 5px; height: 5px; border-radius: 50%; background: var(--dsw-alias-label-tertiary); }
.shm-done-dot-ok { background: var(--dsw-alias-state-success-primary); }
.shm-done-meta { font-size: 11px; color: var(--dsw-alias-label-tertiary); font-variant-numeric: tabular-nums; overflow-wrap: anywhere; }
.shm-done .shm-item { font-size: 12px; color: var(--dsw-alias-label-secondary); }
.shm-done .shm-items { opacity: 0.92; }
.shm-done-raw { font-size: 12px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.shm-muted { font-size: 12px; color: var(--dsw-alias-label-tertiary); line-height: 1.6; }

.shm-empty { box-sizing: border-box; padding: 22px 16px; border: 1px dashed var(--dsw-alias-border-l2); border-radius: 11px; text-align: center; font-size: 12px; line-height: 1.6; color: var(--dsw-alias-label-tertiary); }

.shm-log { overflow: hidden; border: 1px solid var(--dsw-alias-border-l1); border-radius: 11px; background: var(--dsw-alias-bg-layer-1); }
.shm-log-row { display: grid; grid-template-columns: 116px 58px minmax(82px, 158px) minmax(0, 1fr); align-items: start; gap: 4px 10px; box-sizing: border-box; padding: 10px 13px; border-top: 1px solid var(--dsw-alias-border-l1); font-size: 12px; line-height: 1.6; }
.shm-log-row:first-child { border-top: 0; }
.shm-log-row-raw { grid-template-columns: minmax(0, 1fr); }
.shm-log-span { grid-column: 1 / -1; }
.shm-log-when { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
.shm-log-time { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; font-size: 11px; line-height: 1.65; color: var(--dsw-alias-label-secondary); white-space: nowrap; font-variant-numeric: tabular-nums; }
.shm-log-device { font-size: 11px; line-height: 1.5; color: var(--dsw-alias-label-tertiary); white-space: nowrap; }
.shm-log-action { display: inline-flex; justify-self: start; align-items: center; padding: 1px 7px; border: 1px solid var(--dsw-alias-border-l1); border-radius: 999px; background: var(--dsw-alias-bg-layer-2); font-size: 11px; line-height: 1.6; color: var(--dsw-alias-label-secondary); white-space: nowrap; }
.shm-log-id { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; font-size: 11px; line-height: 1.65; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.shm-log-summary { min-width: 0; color: var(--dsw-alias-label-primary); overflow-wrap: anywhere; white-space: pre-wrap; }

.shm-state { display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 10px; min-height: 260px; padding: 32px 16px; text-align: center; color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.65; }
.shm-state-text { margin: 0; max-width: 600px; overflow-wrap: anywhere; }
.shm-state-title { margin: 0; font-size: 15px; font-weight: 600; line-height: 1.45; color: var(--dsw-alias-label-primary); }
.shm-state-actions { display: flex; align-items: center; justify-content: center; gap: 8px; flex-wrap: wrap; margin-top: 4px; }
.shm-error-state { box-sizing: border-box; min-height: 0; margin-top: 18px; padding: 28px 20px; border: 1px solid var(--dsw-alias-state-error-primary); border-radius: 11px; background: var(--dsw-alias-bg-layer-1); }
.shm-error-icon { display: inline-flex; color: var(--dsw-alias-state-error-primary); }
.shm-error-path { display: block; max-width: 100%; padding: 5px 8px; border-radius: 6px; background: var(--dsw-alias-bg-layer-2); font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, "Liberation Mono", monospace; font-size: 11px; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; word-break: break-all; }
.shm-spinner { width: 22px; height: 22px; box-sizing: border-box; border: 2px solid var(--dsw-alias-border-l2); border-top-color: var(--dsw-alias-brand-primary); border-radius: 50%; animation: shm-spin 0.9s linear infinite; }
@keyframes shm-spin { to { transform: rotate(360deg); } }

.shm-dialog-backdrop { position: fixed; inset: 0; z-index: 1000; display: flex; align-items: center; justify-content: center; box-sizing: border-box; padding: 20px; background: var(--dsw-alias-bg-mask-2, var(--dsw-alias-bg-overlay)); }
.shm-dialog { box-sizing: border-box; width: min(560px, 100%); max-height: calc(100vh - 48px); overflow: auto; padding: 18px 20px 16px; border: 1px solid var(--dsw-alias-border-l2); border-radius: 14px; background: var(--dsw-alias-bg-overlay); color: var(--dsw-alias-label-primary); box-shadow: 0 20px 54px var(--dsw-alias-bg-mask-3, var(--dsw-alias-border-l2)); }
.shm-dialog-head { display: flex; align-items: center; gap: 8px; margin-bottom: 8px; }
.shm-dialog-title { margin: 0; font-size: 15px; font-weight: 600; line-height: 1.45; overflow-wrap: anywhere; }
.shm-dialog-text { margin: 8px 0 0; font-size: 12px; line-height: 1.65; color: var(--dsw-alias-label-secondary); overflow-wrap: anywhere; }
.shm-dialog-actions { display: flex; align-items: center; justify-content: flex-end; gap: 8px; flex-wrap: wrap; margin-top: 16px; }

@media (max-width: 760px) {
  .shm-head { padding-top: 20px; }
  .shm-doc-trigger { max-width: min(210px, 46vw); }
  .shm-doc-menu { right: auto; left: 0; }
  .shm-text-editor-area { min-height: 260px; }
  .shm-memo-tools { gap: 6px; }
  .shm-search-field { flex-basis: 100%; }
  .shm-filter-group { flex: 1 1 auto; }
  .shm-filter-btn { flex: 1 1 0; padding: 0 8px; }
  .shm-tools-clear { flex: 0 0 auto; }
  .shm-direct-dialog { padding: 15px 14px 14px; }
  .shm-reorder-actions { width: 100%; justify-content: space-between; }
  .shm-reorder-pos { flex: 1 1 100%; justify-content: center; }
  .shm-stat { padding: 9px 10px; }
  .shm-stat-value { font-size: 18px; }
  .shm-log-row { grid-template-columns: minmax(0, 1fr) auto; gap: 3px 10px; }
  .shm-log-when { flex-direction: row; align-items: baseline; gap: 7px; grid-column: 1; grid-row: 1; }
  .shm-log-action { grid-column: 2; grid-row: 1; justify-self: end; }
  .shm-log-id { grid-column: 1 / -1; grid-row: 2; }
  .shm-log-summary { grid-column: 1 / -1; grid-row: 3; }
  .shm-dialog-backdrop { padding: 12px; align-items: flex-end; }
  .shm-dialog { max-height: calc(100vh - 24px); }
}
@media (prefers-reduced-motion: reduce) {
  .shm-spinner { animation: none; }
}
`

    function mountStyles() {
      const style = document.createElement('style')
      style.dataset.dshPlugin = 'view-33e72814-shared-memo'
      style.textContent = STYLES
      document.head.appendChild(style)
      return () => { style.remove() }
    }

    return {
      inject: ['slots', 'layout', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'shared-memo: dictionaries')
        ctx.effect(mountStyles, 'shared-memo: styles')
        const t = ctx.locale.bind(NS)

        // A disposal while the page is selected must return to the Conversation,
        // but must never reset a different panel the user moved to.
        ctx.effect(() => () => {
          try {
            const info = ctx.layout && ctx.layout.panelInfo && ctx.layout.panelInfo.getSnapshot
              ? ctx.layout.panelInfo.getSnapshot()
              : null
            if (info && info.activePanelId === PANEL_ID) ctx.layout.selectPanel(null)
          } catch (error) {
            // Layout teardown or a newer page may already own the selection.
          }
        }, 'shared-memo: panel ownership')

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => ({
            t,
            onClose: () => { ctx.layout.selectPanel(null) },
          }),
        }, MemoPage))

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: 30,
          locale: NS,
          label: () => t('panel'),
        }, MemoIcon))
      },
    }
  },
})
