/**
 * Client half of the scratchpad panel.
 *
 * The Host owns the notes (durable JSON + attachment files under the DSH data
 * directory); this module is the panel UI over `/api/scratchpad/*` and also
 * migrates notes written by the browser-only first version.
 */
window.__ModuleLoader__.load({
  id: '@chaiyahang/dsh-scratchpad',
  factory(require) {
    const React = require('react');
    const h = React.createElement;
    const { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } = React;

    /** Locale namespace and the `main` key / sidebar id share one identifier. */
    const NS = 'scratchpad';
    /** Keep in sync with package.json; tests/version.test.mjs guards the pair. */
    const VERSION = '0.11.0';
    const PANEL_ID = 'scratchpad';
    const PANEL_ORDER = -1;
    const RIGHT_TAB_ID = '@chaiyahang/dsh-scratchpad/panel';
    const SCRATCHPAD_TOOL_NAMES = ['scratchpad_list', 'scratchpad_search', 'scratchpad_read', 'scratchpad_create', 'scratchpad_append', 'scratchpad_update', 'scratchpad_delete', 'scratchpad_archive', 'scratchpad_attach'];
    const STYLE_ID = '@chaiyahang/dsh-scratchpad/panel.css';
    const API = '/api/scratchpad';
    const LEGACY_DB = 'dsh-scratchpad-panel';
    const MIGRATION_FLAG = 'dsh-scratchpad-panel:host-migrated';
    const SAVE_DELAY = 300;
    const POLL_DELAY = 4000;
    /** Long notes scroll inside a bounded editor/preview instead of growing the composer off-screen. */
    const MAX_EDITOR_HEIGHT = 360;
    const MAX_MARKDOWN_RENDER_CHARS = 100_000;
    const UNDO_DELAY_MS = 8000;
    const TRASH_RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
    const MAX_ATTACHMENT_BYTES = 25 * 1024 * 1024;
    const DEFAULT_RUNTIME_CONFIG = {
      maxAttachmentBytes: MAX_ATTACHMENT_BYTES,
      trashRetentionDays: 7,
      pollIntervalMs: POLL_DELAY,
      saveDelayMs: SAVE_DELAY,
    };
    /** Mirror the Host's import limits, so an oversized backup is refused before it is read. */
    const IMPORT_MAX_BYTES = 100 * 1024 * 1024;
    const MAX_IMPORT_NOTES = 5000;
    /** Feed render cap: show a slice up front, grow on demand or by cursor. */
    const INITIAL_RENDER = 80;
    const RENDER_STEP = 80;
    /** Text-file preview reads at most this many bytes, so a log paste cannot stall the panel. */
    const TEXT_PREVIEW_LIMIT = 200 * 1024;
    /** Extensions previewed as plain text when the browser gave no usable MIME type. */
    const TEXT_PREVIEW_EXTENSIONS = new Set([
      'txt', 'text', 'md', 'markdown', 'json', 'jsonl', 'ndjson', 'csv', 'tsv', 'log',
      'yaml', 'yml', 'toml', 'ini', 'cfg', 'conf', 'env', 'xml', 'html', 'htm', 'css',
      'js', 'mjs', 'cjs', 'jsx', 'ts', 'tsx', 'py', 'rb', 'go', 'rs', 'java', 'kt', 'swift',
      'c', 'h', 'cpp', 'hpp', 'cs', 'sh', 'bash', 'zsh', 'fish', 'bat', 'ps1', 'sql', 'graphql',
    ]);
    /** Line counts above this, or DP tables above this many cells, skip the LCS fallback. */
    const DIFF_MAX_LINES = 2000;
    const DIFF_MAX_CELLS = 250000;
    /** Unchanged runs longer than this fold to two lines at each edge plus a skip row. */
    const DIFF_CONTEXT = 2;

    const DICTS = {
      en: {
        'panel.title': 'Scratchpad',
        'panel.subtitle': 'Capture an idea, keep it. Saved by the Host, readable by the Agent.',
        'panel.version': 'Version',
        'panel.new': 'New note',
        'panel.search': 'Search notes, supports after:7d',
        'panel.listTitle': 'All notes',
        'panel.notesTab': 'Notes',
        'panel.loading': 'Loading notes…',
        'panel.empty': 'No notes yet. Write your first idea above.',
        'panel.noResults': 'No note matches your search.',
        'panel.showMore': 'Show more',
        'panel.clearSearch': 'Clear search',
        'panel.archiveMatches': 'Found in archive — view',
        'panel.restored': 'Note restored.',
        'panel.dismissToast': 'Dismiss',
        'panel.loadError': 'Could not read the note store. Check that the plugin host side is running.',
        'panel.offline': 'Connection lost — retrying…',
        'panel.storage': 'Attachments',
        'panel.draftRestored': 'Restored an unsaved draft.',
        'panel.deleted': 'Note deleted — kept for 7 days.',
        'panel.undo': 'Undo',
        'panel.updatedElsewhere': 'This note was just updated in another window or by the Agent.',
        'panel.localData': 'Notes stored locally in ~/.dsh/scratchpad/.',
        'panel.dictation': 'Voice input (hold Fn / system dictation)',
        'archive.title': 'Archive',
        'archive.empty': 'Archive is empty.',
        'archive.restore': 'Restore to notes',
        'data.exportMd': 'Export MD',
        'data.exportMdHint': 'Export every note as one Markdown file (text only, no attachments)',
        'data.clearBackups': 'Clear all backups',
        'data.clearBackupsHint': 'Delete every snapshot. The notes themselves stay; this cannot be undone',
        'data.restoreSnapshot': 'Restore from snapshot…',
        'data.restoreSnapshotTitle': 'Restore from snapshot',
        'data.restoreSnapshotNote': 'Restoring replaces current notes with the chosen snapshot. A snapshot of the current state is taken first.',
        'data.restoreSnapshotEmpty': 'No snapshots are available.',
        'data.restoreSnapshotConfirm': 'Restore',
        'data.restoreSnapshotRestored': 'Snapshot restored.',
        'data.restoreSnapshotFailed': 'Could not restore the snapshot',
        'data.snapshotCounts': 'notes',
        'data.snapshotArchived': 'archived',
        'data.snapshotTrashed': 'trash',
        'data.clearBackupsTitle': 'Clear all backups?',
        'data.clearBackupsCount': 'Snapshots to delete:',
        'data.clearBackupsNote': 'Daily snapshots, plus the ones taken before an import or an empty-trash. Your notes stay. This cannot be undone.',
        'data.clearBackupsNone': 'There are no snapshots to clear.',
        'data.clearBackupsConfirm': 'Clear',
        'data.clearBackupsCancel': 'Cancel',
        'data.backupsCleared': 'Backups cleared:',
        'data.clearBackupsFailed': 'Could not clear the backups',
        'data.exportEmpty': '(empty)',
        'editor.copyCode': 'Copy',
        'file.screenshot': 'Screenshot',
        'tags.deleteTag': 'Delete tag',
        'tags.deletedEverywhere': 'Tag removed from all notes:',
        'tags.deleteFailed': 'Some tag removals failed',
        'tags.rename': 'Rename tag',
        'tags.renamed': 'Tag renamed:',
        'tags.renameFailed': 'Some tag renames failed',
        'trash.confirmDelete': 'Sure? Delete forever',
        'trash.title': 'Trash',
        'trash.back': 'Back to notes',
        'trash.empty': 'Trash is empty.',
        'trash.restore': 'Restore',
        'trash.deleteForever': 'Delete forever',
        'trash.emptyAll': 'Empty trash',
        'trash.confirmEmpty': 'Sure? Delete all',
        'trash.expiresPrefix': 'auto-deletes in',
        'trash.expiresSuffix': 'days',
        'trash.emptied': 'Trash emptied. A snapshot taken just before still holds the notes — "Clear all backups" removes it.',
        'trash.deletedForever': 'Deleted. Earlier snapshots may still hold it — "Clear all backups" removes them.',
        'todos.title': 'To-dos',
        'todos.empty': 'No open to-dos. Write "- [ ] something" in any note and it shows up here.',
        'todos.openGroup': 'Open',
        'todos.doneGroup': 'Completed',
        'todos.openNote': 'Open the note',
        'history.title': 'History',
        'history.open': 'Version history',
        'history.restore': 'Restore',
        'history.empty': 'No earlier versions yet.',
        'history.close': 'Close',
        'history.toggle': 'Click to toggle full text',
        'history.diff': 'Compare',
        'history.diffHide': 'Close diff',
        'history.diffSame': 'Same as the current text.',
        'history.diffTruncated': 'Too long to diff line by line; restore or expand to compare.',
        'history.diffSkip': 'unchanged lines',
        'editor.placeholder': 'Jot an idea down…',
        'editor.image': 'Image',
        'editor.file': 'File',
        'editor.chars': 'chars',
        'editor.saving': 'Saving…',
        'editor.saved': 'Saved',
        'editor.saveFailed': 'Save failed',
        'editor.rejected': 'Skipped (over the attachment size limit or unreadable):',
        'editor.uploadDiscarded': 'The upload finished after you switched notes; its files were not attached.',
        'editor.conflict': 'This note changed elsewhere while you were editing.',
        'editor.conflictOverwrite': 'Keep my version',
        'editor.conflictAdopt': 'Use the saved version',
        'editor.foldNew': 'New note…',
        'editor.jot': 'Jot it down',
        'editor.jotHint': '⌘/Ctrl+Enter — finish this note and start the next',
        'editor.bold': 'Bold',
        'editor.italic': 'Italic',
        'editor.strike': 'Strikethrough',
        'editor.code': 'Inline code',
        'editor.heading': 'Heading',
        'editor.ul': 'Bulleted list',
        'editor.ol': 'Numbered list',
        'editor.table': 'Table',
        'editor.mdGroup': 'Markdown formatting',
        'editor.remove': 'Remove attachment',
        'editor.rename': 'Rename',
        'note.pin': 'Pin note',
        'note.unpin': 'Unpin note',
        'note.delete': 'Delete note',
        'note.confirmDelete': 'Sure?',
        'note.untitled': 'Empty note',
        'group.pinned': 'Pinned',
        'group.today': 'Today',
        'group.yesterday': 'Yesterday',
        'note.pinnedFlag': 'Pinned',
        'group.pinned': 'Pinned',
        'group.today': 'Today',
        'group.yesterday': 'Yesterday',
        'note.open': 'Open note',
        'note.send': 'Send to conversation',
        'note.copyText': 'Copy note text',
        'note.copied': 'Copied note text',
        'note.exportMd': 'Export as Markdown',
        'note.exportedMd': 'Markdown file saved',
        'note.attachments': 'Attachments',
        'editor.send': 'Send to chat',
        'editor.preview': 'Preview',
        'editor.edit': 'Edit',
        'editor.emptyPreview': 'Nothing to preview yet.',
        'editor.previewTruncated': 'Preview truncated: showing the first 100,000 characters.',
        'editor.task': 'Task',
        'shortcut.open': 'Open scratchpad',
        'shortcut.new': 'New note',
        'shortcut.search': 'Search notes',
        'shortcut.openShort': 'Open',
        'shortcut.newShort': 'New',
        'shortcut.searchShort': 'Search',
        'data.export': 'Export',
        'data.exportAll': 'Export all',
        'data.exportSelected': 'Export selected',
        'data.exportedSelected': 'Exported',
        'data.importFileCount': 'Notes in file:',
        'data.importReplaceHint': 'Notes with the same id are replaced by the version in the file.',
        'data.exportHint': 'Download every note, attachments included, as one JSON file.',
        'data.import': 'Import',
        'menu.more': 'More actions',
        'menu.views': 'Views',
        'data.importHint': 'Merge notes from a JSON backup; notes with the same id are replaced.',
        'data.importing': 'Importing…',
        'data.imported': 'Import complete.',
        'data.importInvalid': 'That file is not a scratchpad backup.',
        'data.importTooLarge': 'That file is larger than 100 MB and cannot be imported.',
        'data.importTruncated': 'Only the first 5000 notes are imported; left out:',
        'data.importSkipped': 'skipped (invalid or over the text limit):',
        'data.importMissing': 'missing attachment payloads:',
        'data.importFailed': 'Import failed',
        'data.importNew': 'new notes',
        'data.importReplace': 'replaced notes',
        'data.importMode': 'Import mode',
        'data.importModeMerge': 'Merge',
        'data.importModeReplace': 'Replace all',
        'data.importTrashedKept': 'kept in trash:',
        'data.importTrashedHint': 'Notes with the same id that are in the trash stay deleted; an old backup does not restore them.',
        'data.importRemoved': 'notes removed:',
        'data.importReplaceModeHint': 'Replace all makes the store match this backup: every current note not in the file is deleted, including notes in the trash.',
        'data.importConfirm': 'Import now',
        'data.importCancel': 'Cancel',
        'data.exportFailed': 'Export failed',
        'data.exportTooLarge': 'The attachments exceed 100 MB in total. Export a selection, or use Export MD.',
        'panel.select': 'Select',
        'panel.cancelSelect': 'Cancel',
        'panel.selectedCount': 'Selected',
        'panel.selectAll': 'Select all',
        'panel.selectNone': 'Clear',
        'panel.addTag': 'Add tag',
        'tags.add': 'Add tag…',
        'tags.remove': 'Remove tag',
        'tags.all': 'All',
        'tags.filter': 'Filter by tag',
        'tags.privateHint': 'Notes with this tag are hidden from the Agent\'s tools; clear it with the Private button on the note.',
        'note.private': 'Private',
        'note.privateTag': 'private',
        'note.privateOn': 'Mark this note private: the Agent\'s tools cannot see it.',
        'note.privateOff': 'Make this note visible to the Agent\'s tools again.',
        'note.privateFull': 'This note already has 12 tags. Remove one, then mark it private.',
        'lightbox.close': 'Close preview',
        'lightbox.previous': 'Previous attachment',
        'lightbox.next': 'Next attachment',
        'lightbox.download': 'Download',
        'lightbox.send': 'Send to chat',
        'lightbox.saveNote': 'Save as note',
        'lightbox.textLoading': 'Reading file…',
        'lightbox.textError': 'Could not read this text file.',
        'lightbox.textTruncated': 'Showing the first 200 KB of this file.',
        'selection.save': 'Save to Scratchpad',
        'selection.saving': 'Saving…',
        'selection.saved': 'Saved',
        'selection.failed': 'Save failed',
        'sidebar.openTodos': 'Open to-dos',
        'command.note': 'Scratchpad',
        'command.noteDesc': 'Open the Scratchpad panel',
        'input.noteHint': 'Insert note text',
        'tool.list': 'List notes',
        'tool.search': 'Search notes',
        'tool.read': 'Read note',
        'tool.create': 'Create note',
        'tool.append': 'Append to note',
        'tool.update': 'Update note',
        'tool.delete': 'Delete note',
        'tool.archive': 'Archive note',
        'tool.attach': 'Attach file',
        'tool.open': 'Open Scratchpad',
        'tool.running': 'Running…',
        'tool.done': 'Done',
        'tool.failed': 'Failed',
      },
      zh: {
        'panel.title': '便签',
        'panel.subtitle': '随手记下想法；Host 持久化，Agent 也能读写。',
        'panel.version': '版本',
        'panel.new': '新建便签',
        'panel.search': '搜索便签，支持 after:7d',
        'panel.listTitle': '全部便签',
        'panel.notesTab': '便签',
        'panel.loading': '正在加载便签…',
        'panel.empty': '还没有便签，在上面写下第一条想法吧。',
        'panel.noResults': '没有匹配的便签。',
        'panel.showMore': '显示更多',
        'panel.clearSearch': '清除搜索',
        'panel.archiveMatches': '归档中有匹配 — 查看',
        'panel.restored': '已恢复到便签列表。',
        'panel.dismissToast': '点击关闭',
        'panel.loadError': '无法读取便签存储，请确认插件 Host 端已加载。',
        'panel.offline': '连接中断，正在重试…',
        'panel.storage': '附件占用',
        'panel.draftRestored': '已恢复上次未保存的草稿。',
        'panel.deleted': '便签已删除，7 天内可恢复。',
        'panel.undo': '撤销',
        'panel.updatedElsewhere': '此便签刚被其他窗口或 Agent 更新。',
        'panel.localData': '数据在本机 ~/.dsh/scratchpad/。',
        'panel.dictation': '语音说话（按住 Fn / 系统听写）',
        'archive.title': '归档',
        'archive.empty': '归档是空的。',
        'archive.restore': '恢复到便签',
        'data.exportMd': '导出 MD',
        'data.exportMdHint': '把全部便签导出为一个 Markdown 文件（文本出口，不含附件）',
        'data.clearBackups': '清除所有备份',
        'data.clearBackupsHint': '删除全部快照（备份）。便签本身不受影响；此操作无法撤销',
        'data.restoreSnapshot': '从快照恢复…',
        'data.restoreSnapshotTitle': '从快照恢复',
        'data.restoreSnapshotNote': '恢复会用所选快照替换当前便签；恢复前会先为当前状态创建一份快照。',
        'data.restoreSnapshotEmpty': '没有可用快照。',
        'data.restoreSnapshotConfirm': '恢复',
        'data.restoreSnapshotRestored': '已从快照恢复。',
        'data.restoreSnapshotFailed': '无法恢复快照',
        'data.snapshotCounts': '条便签',
        'data.snapshotArchived': '归档',
        'data.snapshotTrashed': '回收站',
        'data.clearBackupsTitle': '清除所有备份？',
        'data.clearBackupsCount': '将删除的快照：',
        'data.clearBackupsNote': '包括每日快照，以及导入、清空回收站前自动留的快照。便签本身不受影响；此操作无法撤销。',
        'data.clearBackupsNone': '当前没有快照可清除。',
        'data.clearBackupsConfirm': '清除',
        'data.clearBackupsCancel': '取消',
        'data.backupsCleared': '已清除备份：',
        'data.clearBackupsFailed': '清除备份失败',
        'data.exportEmpty': '（空）',
        'editor.copyCode': '复制',
        'file.screenshot': '截图',
        'tags.deleteTag': '删除标签',
        'tags.deletedEverywhere': '已从所有便签移除标签：',
        'tags.deleteFailed': '部分标签删除失败',
        'tags.rename': '重命名标签',
        'tags.renamed': '已重命名标签：',
        'tags.renameFailed': '部分标签重命名失败',
        'trash.confirmDelete': '确认彻底删除？',
        'trash.title': '回收站',
        'trash.back': '返回便签',
        'trash.empty': '回收站是空的。',
        'trash.restore': '恢复',
        'trash.deleteForever': '彻底删除',
        'trash.emptyAll': '清空回收站',
        'trash.confirmEmpty': '确认全部删除？',
        'trash.expiresPrefix': '剩',
        'trash.expiresSuffix': '天自动清除',
        'trash.emptied': '回收站已清空；清理前的快照仍留有这些便签，可用「清除所有备份」抹除。',
        'trash.deletedForever': '已删除；之前的快照里可能仍有备份，可用「清除所有备份」抹除。',
        'todos.title': '待办',
        'todos.empty': '没有未完成的待办。在便签里写「- [ ] 事情」，就会汇总到这里。',
        'todos.openGroup': '未完成',
        'todos.doneGroup': '已完成',
        'todos.openNote': '打开便签',
        'history.title': '历史版本',
        'history.open': '查看历史版本',
        'history.restore': '恢复此版本',
        'history.empty': '还没有更早的版本。',
        'history.close': '关闭',
        'history.toggle': '点击展开 / 收起全文',
        'history.diff': '对比',
        'history.diffHide': '收起对比',
        'history.diffSame': '与当前内容相同。',
        'history.diffTruncated': '内容过长，无法逐行对比；可恢复或展开全文查看。',
        'history.diffSkip': '行未变化',
        'editor.placeholder': '随手记点什么…',
        'editor.image': '图片',
        'editor.file': '文件',
        'editor.chars': '字符',
        'editor.saving': '保存中…',
        'editor.saved': '已保存',
        'editor.saveFailed': '保存失败',
        'editor.rejected': '已跳过（超过附件大小上限或无法上传）：',
        'editor.uploadDiscarded': '上传完成时已切换便签，附件未挂到新便签。',
        'editor.conflict': '编辑期间此便签在其他地方被修改过。',
        'editor.conflictOverwrite': '保留我的版本',
        'editor.conflictAdopt': '改用已保存版本',
        'editor.foldNew': '记一条…',
        'editor.jot': '记一下',
        'editor.jotHint': '⌘/Ctrl+Enter · 结束这条并开始下一条',
        'editor.bold': '加粗',
        'editor.italic': '斜体',
        'editor.strike': '删除线',
        'editor.code': '行内代码',
        'editor.heading': '标题',
        'editor.ul': '无序列表',
        'editor.ol': '有序列表',
        'editor.table': '表格',
        'editor.mdGroup': 'Markdown 格式',
        'editor.remove': '移除附件',
        'editor.rename': '重命名',
        'note.pin': '置顶',
        'note.unpin': '取消置顶',
        'note.delete': '删除便签',
        'note.confirmDelete': '确认？',
        'note.untitled': '空白便签',
        'group.pinned': '置顶',
        'group.today': '今天',
        'group.yesterday': '昨天',
        'note.pinnedFlag': '置顶',
        'group.pinned': '置顶',
        'group.today': '今天',
        'group.yesterday': '昨天',
        'note.open': '打开便签',
        'note.send': '发送到对话',
        'note.copyText': '复制正文',
        'note.copied': '已复制便签正文',
        'note.exportMd': '导出为 Markdown',
        'note.exportedMd': '已导出 Markdown 文件',
        'note.attachments': '附件',
        'editor.send': '发到对话',
        'editor.preview': '预览',
        'editor.edit': '编辑',
        'editor.emptyPreview': '还没有内容可预览。',
        'editor.previewTruncated': '预览已截断：仅显示前 100,000 个字符。',
        'editor.task': '待办',
        'shortcut.open': '打开便签',
        'shortcut.new': '新建便签',
        'shortcut.search': '搜索便签',
        'shortcut.openShort': '打开',
        'shortcut.newShort': '新建',
        'shortcut.searchShort': '搜索',
        'data.export': '导出',
        'data.exportAll': '导出全部',
        'data.exportSelected': '导出所选',
        'data.exportedSelected': '已导出',
        'data.importFileCount': '文件包含',
        'data.importReplaceHint': '同 id 的便签会被文件中的版本覆盖。',
        'data.exportHint': '把全部便签（含附件）导出为一个 JSON 文件。',
        'data.import': '导入',
        'menu.more': '更多操作',
        'menu.views': '视图',
        'data.importHint': '从 JSON 备份合并导入；同 id 的便签会被替换。',
        'data.importing': '导入中…',
        'data.imported': '导入完成。',
        'data.importInvalid': '不是有效的便签备份文件。',
        'data.importTooLarge': '文件超过 100 MB，无法导入。',
        'data.importTruncated': '只导入前 5000 条便签，未导入：',
        'data.importSkipped': '未导入（格式无效或超过正文上限）：',
        'data.importMissing': '缺失附件：',
        'data.importFailed': '导入失败',
        'data.importNew': '新增',
        'data.importReplace': '替换',
        'data.importMode': '导入方式',
        'data.importModeMerge': '合并',
        'data.importModeReplace': '替换整库',
        'data.importTrashedKept': '回收站中保留',
        'data.importTrashedHint': '回收站中同 id 的便签保持删除；旧备份不会把它们恢复。',
        'data.importRemoved': '将删除',
        'data.importReplaceModeHint': '替换整库会让便签库与这份备份完全一致：备份中没有的当前便签都会被删除，包括回收站里的便签。',
        'data.importConfirm': '确认导入',
        'data.importCancel': '取消',
        'data.exportFailed': '导出失败',
        'data.exportTooLarge': '附件总量超过 100 MB。请导出所选便签，或改用「导出 MD」。',
        'panel.select': '多选',
        'panel.cancelSelect': '取消',
        'panel.selectedCount': '已选',
        'panel.selectAll': '全选',
        'panel.selectNone': '全不选',
        'panel.addTag': '加标签',
        'tags.add': '添加标签…',
        'tags.remove': '移除标签',
        'tags.all': '全部',
        'tags.filter': '按标签筛选',
        'tags.privateHint': '带此标签的便签对 Agent 工具不可见；要取消，请用便签上的「私密」按钮。',
        'note.private': '私密',
        'note.privateTag': '私密',
        'note.privateOn': '设为私密：Agent 工具看不到这条便签。',
        'note.privateOff': '取消私密：Agent 工具重新可以访问这条便签。',
        'note.privateFull': '这条便签已有 12 个标签，先删掉一个再设为私密。',
        'lightbox.close': '关闭预览',
        'lightbox.previous': '上一张',
        'lightbox.next': '下一张',
        'lightbox.download': '下载',
        'lightbox.send': '发到对话',
        'lightbox.saveNote': '存为便签',
        'lightbox.textLoading': '正在读取文件…',
        'lightbox.textError': '无法读取该文本文件。',
        'lightbox.textTruncated': '仅显示文件前 200 KB。',
        'selection.save': '存为便签',
        'selection.saving': '保存中…',
        'selection.saved': '已存为便签',
        'selection.failed': '保存失败',
        'sidebar.openTodos': '未完成待办',
        'command.note': '便签',
        'command.noteDesc': '打开便签面板',
        'input.noteHint': '插入便签正文',
        'tool.list': '列出便签',
        'tool.search': '搜索便签',
        'tool.read': '读取便签',
        'tool.create': '新建便签',
        'tool.append': '追加便签',
        'tool.update': '更新便签',
        'tool.delete': '删除便签',
        'tool.archive': '归档便签',
        'tool.attach': '添加附件',
        'tool.open': '打开便签',
        'tool.running': '执行中…',
        'tool.done': '完成',
        'tool.failed': '失败',
      },
    };

    /** Panel styles: theme tokens only, so light and dark both follow the shell. */
    const CSS = `
    .dsh-sp{display:flex;justify-content:center;height:100%;min-height:0;overflow:hidden;background:var(--dsw-alias-bg-base);color:var(--dsw-alias-label-primary);font-family:inherit;--dsh-sp-accent:var(--dsw-alias-brand-primary);--dsh-sp-accent-text:var(--dsw-alias-brand-text);--dsh-sp-ease:cubic-bezier(.2,0,0,1)}
    .dsh-sp button:active:not(:disabled){transform:translateY(1px)}
    @media (prefers-reduced-motion:reduce){.dsh-sp *,.dsh-sp *::before,.dsh-sp *::after{transition:none!important;animation:none!important}}
    .dsh-sp__cols{display:flex;gap:16px;flex:1;min-height:0}
    .dsh-sp__composerCol{flex:0 0 380px;display:flex;flex-direction:column;gap:10px;min-width:0;padding-bottom:20px}
    .dsh-sp__composerCol .dsh-sp__editor{flex:0 1 auto;min-height:0}
    .dsh-sp__feedCol{flex:1;min-width:0;display:flex;flex-direction:column;gap:10px;min-height:0}
    .dsh-sp__listScroll{flex:1;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:10px;padding:2px 12px 20px 0}
    .dsh-sp__composerFold{display:flex;align-items:center;gap:8px;width:100%;border:1px dashed var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);border-radius:12px;padding:8px 12px;font-size:12px;font-family:inherit;cursor:pointer}
    .dsh-sp__composerFold:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
    .dsh-sp__showMore{flex:none;border:1px dashed var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);border-radius:12px;padding:8px 12px;font-size:12px;font-family:inherit;cursor:pointer}
    .dsh-sp__showMore:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
    .dsh-sp[data-narrow="true"] .dsh-sp__cols{flex-direction:column}
    .dsh-sp[data-narrow="true"] .dsh-sp__composerCol{flex:none;width:auto}
    .dsh-sp[data-narrow="true"] .dsh-sp__subtitle{display:none}
    .dsh-sp[data-narrow="true"] .dsh-sp__about{display:none}
    .dsh-sp[data-compact="true"] .dsh-sp__composerCol{flex-basis:320px}
    .dsh-sp__inner{display:flex;flex-direction:column;gap:14px;width:100%;max-width:1100px;min-height:0;height:100%;padding:20px 24px 0;box-sizing:border-box}
.dsh-sp__header{flex:none;display:flex;align-items:flex-start;gap:16px;flex-wrap:wrap}
.dsh-sp__titles{flex:1 1 160px;min-width:0}
.dsh-sp__titleRow{display:flex;align-items:center;gap:8px;flex-wrap:wrap}
.dsh-sp__title{margin:0;font-size:17px;font-weight:600;line-height:1.3;color:var(--dsw-alias-label-primary)}
.dsh-sp__kbd{flex:none;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;padding:2px 4px;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);font-family:inherit;white-space:nowrap;letter-spacing:.02em}
.dsh-sp__version{flex:none;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);font-family:inherit;white-space:nowrap}
.dsh-sp__subtitle{margin:3px 0 0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);letter-spacing:.01em}
.dsh-sp__search{flex:0 1 260px;min-width:140px;box-sizing:border-box;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border-radius:8px;padding:8px 10px 8px 32px;font-size:13px;font-family:inherit;line-height:1.4;outline:none;transition:border-color .1s var(--dsh-sp-ease)}
.dsh-sp__search::placeholder{color:var(--dsw-alias-label-secondary);opacity:.85}
.dsh-sp__search:focus{border-color:var(--dsh-sp-accent)}
.dsh-sp__new{flex:none;display:inline-flex;align-items:center;gap:6px;border:none;border-radius:8px;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);padding:8px 12px;font-size:12px;font-weight:600;font-family:inherit;line-height:1.4;letter-spacing:.02em;cursor:pointer;transition:opacity .1s var(--dsh-sp-ease)}
.dsh-sp__new:hover{opacity:.9}
    .dsh-sp__new:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
    .dsh-sp__jotKbd{opacity:.6;margin-left:5px;font-weight:500}
.dsh-sp__searchGroup{flex:1 1 240px;max-width:300px;min-width:170px;display:flex;align-items:center;gap:6px}
.dsh-sp__searchWrap{position:relative;flex:1 1 auto;min-width:0}
.dsh-sp__searchIcon{position:absolute;left:10px;top:50%;transform:translateY(-50%);color:var(--dsw-alias-label-secondary);pointer-events:none;display:flex}
.dsh-sp__searchWrap .dsh-sp__search{width:100%}
.dsh-sp__search--kbd{padding-right:58px}
.dsh-sp__kbdIn{position:absolute;right:10px;top:50%;transform:translateY(-50%);pointer-events:none}
.dsh-sp__editor{flex:none;display:flex;flex-direction:column;gap:10px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);border-radius:12px;padding:12px 16px;transition:border-color .1s var(--dsh-sp-ease)}
    .dsh-sp__editor:focus-within{border-color:var(--dsh-sp-accent)}
    .dsh-sp__mdGroup{display:inline-flex;align-items:center;gap:2px;background:var(--dsw-alias-bg-layer-2);border-radius:8px;padding:2px}
    .dsh-sp__mdBtn{min-width:26px;height:28px;border:none;background:transparent;color:var(--dsw-alias-label-secondary);border-radius:6px;cursor:pointer;font-family:inherit;line-height:1;display:inline-flex;align-items:center;justify-content:center;padding:0}
    .dsh-sp__mdBtn:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-1)}
    .dsh-sp__mdBtn svg{width:15px;height:15px}
.dsh-sp__editor[data-drag="true"]{border-color:var(--dsw-alias-brand-primary);background:var(--dsw-alias-bg-layer-2)}
    .dsh-sp__textarea{width:100%;box-sizing:border-box;border:none;background:transparent;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:13px;line-height:1.65;resize:none;outline:none;flex:0 1 auto;min-height:160px;max-height:360px;overflow-y:auto;padding:0;display:block}
    .dsh-sp__preview{width:100%;box-sizing:border-box;flex:0 1 auto;min-height:160px;max-height:360px;overflow-y:auto;font-size:13px;line-height:1.65;padding:0;color:var(--dsw-alias-label-primary)}
.dsh-sp__previewEmpty{font-size:13px;color:var(--dsw-alias-label-secondary)}
.dsh-sp__mdH{margin:2px 0 6px;line-height:1.35;color:var(--dsw-alias-label-primary);font-weight:600}
.dsh-sp__mdH1{font-size:15px}
.dsh-sp__mdH2{font-size:13px}
.dsh-sp__mdH3{font-size:13px}
.dsh-sp__mdP{margin:0 0 6px;white-space:pre-wrap;word-break:break-word}
.dsh-sp__mdList{margin:0 0 6px;padding-left:20px}
.dsh-sp__mdList li{margin:1px 0;word-break:break-word}
.dsh-sp__mdTask{display:flex;align-items:flex-start;gap:8px;margin:2px 0}
.dsh-sp__mdCheck{flex:none;margin:3px 0 0;accent-color:var(--dsh-sp-accent);cursor:pointer}
.dsh-sp__mdTaskText{word-break:break-word}
.dsh-sp__mdTaskText[data-done="true"]{color:var(--dsw-alias-label-secondary);text-decoration:line-through}
.dsh-sp__mdPreWrap{position:relative;margin:0 0 8px}
.dsh-sp__mdPreWrap .dsh-sp__mdPre{margin:0}
.dsh-sp__mdCopy{position:absolute;top:6px;right:6px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);border-radius:6px;padding:2px 8px;font-size:12px;font-family:inherit;line-height:1.4;cursor:pointer}
.dsh-sp__mdCopy:hover{color:var(--dsw-alias-label-primary)}
.dsh-sp__mdPre{margin:0 0 8px;padding:8px 10px;background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;overflow-x:auto;font-size:12px;line-height:1.55}
.dsh-sp__mdCode{font-family:ui-monospace,SFMono-Regular,Menlo,monospace;font-size:12px;background:var(--dsw-alias-bg-layer-2);border-radius:4px;padding:0 4px}
.dsh-sp__mdLink{color:var(--dsh-sp-accent);text-decoration:underline;text-underline-offset:2px;word-break:break-all}
.dsh-sp__mdLink:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dsh-sp__mdQuote{margin:0 0 6px;padding-left:10px;border-left:2px solid var(--dsw-alias-border-l2);color:var(--dsw-alias-label-secondary)}
.dsh-sp__tags{display:flex;flex-wrap:wrap;align-items:center;gap:6px;min-height:26px}
.dsh-sp__tag{display:inline-flex;align-items:center;gap:3px;max-width:180px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-secondary);border-radius:999px;padding:1px 6px;font-size:12px;line-height:1.6}
.dsh-sp__tagRemove{border:none;background:transparent;color:var(--dsw-alias-label-secondary);cursor:pointer;font-size:12px;line-height:1;padding:0 1px}
.dsh-sp__tagRemove:hover{color:var(--dsw-alias-state-error-primary)}
.dsh-sp__tagInput{flex:1;min-width:110px;border:none;background:transparent;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:12px;line-height:1.6;outline:none;padding:2px 0}
.dsh-sp__tagInput::placeholder{color:var(--dsw-alias-label-secondary);opacity:.85}
.dsh-sp__filters{flex:none;display:flex;gap:6px;flex-wrap:wrap;padding:2px 0}
.dsh-sp__navRow{flex:none;display:flex;align-items:center;gap:8px;position:relative}
.dsh-sp__segmented{display:inline-flex;align-items:center;gap:2px;background:var(--dsw-alias-bg-layer-2);border-radius:8px;padding:2px}
.dsh-sp__tab{border:none;background:transparent;color:var(--dsw-alias-label-secondary);border-radius:6px;padding:4px 10px;font-size:12px;line-height:1.5;letter-spacing:.01em;cursor:pointer;white-space:nowrap;display:inline-flex;align-items:center;gap:6px;min-height:28px;transition:color .1s var(--dsh-sp-ease),background .1s var(--dsh-sp-ease)}
.dsh-sp__tab:hover{color:var(--dsw-alias-label-primary)}
.dsh-sp__tab[aria-selected="true"]{background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-weight:600}
.dsh-sp__tab:focus-visible{outline:2px solid var(--dsh-sp-accent);outline-offset:1px}
.dsh-sp__tabCount{font-size:12px;color:var(--dsw-alias-label-secondary);font-weight:400}
.dsh-sp__tab[aria-selected="true"] .dsh-sp__tabCount{color:var(--dsh-sp-accent-text)}
.dsh-sp__kebab{min-width:28px;height:28px;border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);border-radius:8px;cursor:pointer;display:inline-flex;align-items:center;justify-content:center;padding:0}
.dsh-sp__kebab:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dsh-sp__menuWrap{position:relative;display:inline-flex}
.dsh-sp__menu{position:absolute;top:32px;right:0;z-index:50;min-width:150px;background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:4px;box-shadow:0 8px 28px color-mix(in srgb,var(--dsw-alias-label-primary) 18%,transparent);animation:dshSpMenu .15s var(--dsh-sp-ease)}
@keyframes dshSpMenu{from{opacity:0;transform:translateY(-2px)}to{opacity:1;transform:none}}
.dsh-sp__menuItem{display:flex;width:100%;align-items:center;gap:8px;border:none;background:transparent;color:var(--dsw-alias-label-primary);border-radius:6px;padding:6px 10px;font-size:12px;line-height:1.5;letter-spacing:.01em;cursor:pointer;text-align:left;text-decoration:none}
.dsh-sp__menuItem:hover,.dsh-sp__menuItem:focus-visible{background:var(--dsw-alias-bg-layer-2);outline:none}
.dsh-sp__charCount{flex:none;font-size:12px;color:var(--dsw-alias-label-secondary);white-space:nowrap;letter-spacing:.01em}
.dsh-sp__filter{flex:none;min-height:26px;border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);border-radius:999px;padding:3px 10px;font-size:12px;font-family:inherit;line-height:1.4;cursor:pointer;white-space:nowrap;transition:background .1s var(--dsh-sp-ease),color .1s var(--dsh-sp-ease)}
.dsh-sp__filter:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dsh-sp__filter[data-active="true"]{border-color:var(--dsh-sp-accent);color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2);font-weight:500}
.dsh-sp__noteTags{display:flex;flex-wrap:wrap;gap:4px;margin-top:6px}
    .dsh-sp__noteTag{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:2px 8px}
    .dsh-sp__privateTag{display:inline-flex;align-items:center;gap:3px}
    .dsh-sp__privateTag svg{flex:none}
.dsh-sp__textarea::placeholder{color:var(--dsw-alias-label-secondary);opacity:.85}
.dsh-sp__tiles{display:flex;flex-wrap:wrap;gap:8px}
.dsh-sp__tile{position:relative;width:56px;height:56px;border-radius:8px;overflow:hidden;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);flex:none}
.dsh-sp__tileOpen{display:flex;align-items:center;justify-content:center;width:100%;height:100%;border:none;background:transparent;padding:0;cursor:pointer;color:var(--dsw-alias-label-secondary);text-decoration:none;font-family:inherit}
.dsh-sp__tileOpen:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:-2px}
.dsh-sp__tileImg{width:100%;height:100%;object-fit:cover;display:block}
.dsh-sp__tileExt{font-size:12px;font-weight:700;letter-spacing:.04em;line-height:1}
.dsh-sp__tileRemove{position:absolute;top:2px;right:2px;width:20px;height:20px;border:none;border-radius:50%;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);cursor:pointer;font-size:12px;line-height:1;display:flex;align-items:center;justify-content:center;padding:0}
.dsh-sp__tileRename{position:absolute;top:2px;left:2px;width:18px;height:18px;border:none;border-radius:50%;background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);cursor:pointer;font-size:12px;line-height:1;display:flex;align-items:center;justify-content:center;padding:0;opacity:0;transition:opacity .12s ease}
.dsh-sp__tile:hover .dsh-sp__tileRename,.dsh-sp__tile:focus-within .dsh-sp__tileRename{opacity:1}
.dsh-sp__tile[data-renaming="true"]{width:160px}
.dsh-sp__tileRenameInput{width:100%;border:none;background:transparent;color:var(--dsw-alias-label-primary);font:inherit;font-size:12px;padding:0 4px;outline:1px solid var(--dsw-alias-brand-primary)}
.dsh-sp__tileName{position:absolute;left:3px;right:3px;bottom:3px;font-size:12px;line-height:1.3;color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-overlay);border-radius:4px;padding:0 4px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;text-align:center;pointer-events:none}
.dsh-sp__tileRemove:hover{color:var(--dsw-alias-state-error-primary)}
    .dsh-sp__bar{display:flex;align-items:center;gap:6px;flex-wrap:wrap;min-height:26px}
.dsh-sp__iconBtn{display:inline-flex;align-items:center;gap:5px;border:1px solid var(--dsw-alias-border-l1);background:transparent;color:var(--dsw-alias-label-secondary);border-radius:7px;padding:4px 8px;font-size:12px;font-family:inherit;line-height:1.4;cursor:pointer}
.dsh-sp__iconBtn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dsh-sp__iconBtn:disabled{opacity:.45;cursor:default}
.dsh-sp__iconBtn:disabled:hover{background:transparent;color:var(--dsw-alias-label-secondary)}
.dsh-sp__iconBtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dsh-sp__barSpacer{flex:1}
.dsh-sp__textBtn{flex:none;border:none;background:transparent;color:var(--dsw-alias-label-secondary);font-size:12px;line-height:1.5;font-family:inherit;padding:2px 6px;border-radius:6px;cursor:pointer;text-decoration:none;white-space:nowrap;letter-spacing:.01em}
.dsh-sp__textBtn:hover{color:var(--dsw-alias-label-primary);background:var(--dsw-alias-bg-layer-2)}
.dsh-sp__textBtn:disabled{opacity:.5;cursor:default}
.dsh-sp__textBtn:disabled:hover{background:transparent;color:var(--dsw-alias-label-secondary)}
.dsh-sp__textBtn[data-danger="true"]{color:var(--dsw-alias-state-error-primary)}
.dsh-sp__textBtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px}
.dsh-sp__status{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.dsh-sp__status[data-error="true"]{color:var(--dsw-alias-state-error-primary)}
.dsh-sp__notice{flex:none;font-size:12px;line-height:1.5;color:var(--dsw-alias-state-warn-primary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.dsh-sp__conflict{flex:none;display:flex;align-items:center;gap:2px;flex-wrap:wrap;font-size:12px;line-height:1.5;color:var(--dsw-alias-state-warn-primary)}
.dsh-sp__trash{flex:none;display:flex;align-items:center;gap:2px;flex-wrap:wrap;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary)}
.dsh-sp__list{display:flex;flex-direction:column;gap:10px}
    .dsh-sp__listHeader{display:flex;align-items:baseline;justify-content:flex-start;gap:8px;row-gap:6px;flex-wrap:wrap;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);padding-top:2px}
    .dsh-sp__listHeader span{white-space:nowrap}
    .dsh-sp__headerActions{margin-left:auto;display:flex;align-items:baseline;gap:8px;flex-wrap:wrap;justify-content:flex-end}
    .dsh-sp__about{background:var(--dsw-alias-bg-layer-1);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;padding:8px 12px;display:flex;flex-direction:row;flex-wrap:wrap;gap:6px 16px;align-items:center;font-size:12px;color:var(--dsw-alias-label-secondary)}
    .dsh-sp__aboutRow{display:flex;align-items:center;gap:8px}
    .dsh-sp__aboutFull{flex-basis:100%}
    .dsh-sp__aboutNote{margin-top:2px;word-break:break-all}
.dsh-sp__note{border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);border-radius:12px;padding:8px 12px 10px;transition:border-color .1s var(--dsh-sp-ease)}
.dsh-sp__note:hover{border-color:var(--dsh-sp-accent)}
.dsh-sp__pinnedFlag{display:inline-flex;align-items:center;gap:3px;font-size:12px;color:var(--dsh-sp-accent-text)}
.dsh-sp__noteTools{display:flex;align-items:center;gap:2px;margin-left:auto;opacity:.4;transition:opacity .1s var(--dsh-sp-ease)}
.dsh-sp__note:hover .dsh-sp__noteTools,.dsh-sp__note:focus-within .dsh-sp__noteTools{opacity:1}
    @media (hover:none){.dsh-sp__noteTools{opacity:1;transition:none}}
    @media (hover:none){.dsh-sp__tileRename{opacity:1;transition:none}}
    @media (pointer:coarse){.dsh-sp__noteBtn{min-width:34px;height:34px}.dsh-sp__tileRemove,.dsh-sp__tileRename{width:26px;height:26px}}
    .dsh-sp__note[data-active="true"]{border-color:var(--dsh-sp-accent)}
.dsh-sp__note[data-cursor="true"]{outline:2px solid var(--dsh-sp-accent);outline-offset:-2px}
.dsh-sp__note.dsh-sp__note--pinned,.dsh-sp__note.dsh-sp__note--pinned[data-active="true"]{border-color:var(--dsh-sp-accent);background:color-mix(in srgb,var(--dsh-sp-accent) 5%,transparent)}
.dsh-sp__noteTop{display:flex;align-items:center;justify-content:space-between;gap:8px;margin-bottom:5px;min-height:24px}
.dsh-sp__noteTime{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);white-space:nowrap;letter-spacing:.01em}
.dsh-sp__groupHead{display:flex;align-items:center;gap:8px;font-size:12px;color:var(--dsw-alias-label-secondary);margin:8px 0 0;letter-spacing:.02em}
.dsh-sp__groupHead::after{content:'';flex:1;height:1px;background:var(--dsw-alias-border-l1)}
.dsh-sp__noteBtn{display:inline-flex;align-items:center;justify-content:center;min-width:28px;height:28px;border:none;background:transparent;color:var(--dsw-alias-label-secondary);border-radius:7px;cursor:pointer;padding:0 4px;font-size:12px;font-family:inherit;line-height:1}
.dsh-sp__noteBtn svg{width:15px;height:15px}
.dsh-sp__noteBtn:hover{background:var(--dsw-alias-bg-layer-2);color:var(--dsw-alias-label-primary)}
.dsh-sp__noteBtn:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:1px}
.dsh-sp__noteBtn[data-pinned="true"]{color:var(--dsw-alias-brand-primary)}
.dsh-sp__noteBtn[data-danger="true"]{color:var(--dsw-alias-state-error-primary)}
.dsh-sp__noteOpen{display:block;width:100%;text-align:left;border:none;background:transparent;padding:0;color:var(--dsw-alias-label-primary);cursor:pointer;font-family:inherit}
.dsh-sp__noteOpen:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;border-radius:6px}
.dsh-sp__noteText{margin:0;font-size:13px;line-height:1.65;white-space:pre-wrap;word-break:break-word;display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
.dsh-sp__noteTitle{font-weight:600;color:var(--dsw-alias-label-primary)}
.dsh-sp__noteText mark.dsh-sp__hit,.dsh-sp__noteTag mark.dsh-sp__hit{background:var(--dsw-alias-state-warn-tertiary);color:var(--dsw-alias-state-warn-label);border-radius:3px;padding:0 1px}
.dsh-sp__noteText[data-empty="true"]{color:var(--dsw-alias-label-secondary);font-style:italic}
.dsh-sp__noteAttach{display:flex;flex-wrap:wrap;align-items:center;gap:6px;margin-top:7px}
.dsh-sp__thumb{width:30px;height:30px;border-radius:6px;overflow:hidden;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-2);display:flex;align-items:center;justify-content:center;font-size:12px;font-weight:700;letter-spacing:.03em;color:var(--dsw-alias-label-secondary);flex:none;text-decoration:none;cursor:pointer;padding:0;font-family:inherit}
.dsh-sp__lightboxFrame{width:min(880px,88vw);height:86vh;border:none;border-radius:8px;background:var(--dsw-alias-bg-layer-1)}
.dsh-sp__lightboxBar{position:absolute;top:14px;left:50%;transform:translateX(-50%);display:flex;align-items:center;gap:10px;max-width:70vw;padding:4px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1)}
.dsh-sp__lightboxName{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-primary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsh-sp__lightboxCount{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);white-space:nowrap}
.dsh-sp__modal{position:fixed;top:50%;left:50%;transform:translate(-50%,-50%);z-index:60;display:flex;flex-direction:column;gap:10px;width:min(420px,86vw);border:1px solid var(--dsw-alias-border-l1);border-radius:12px;background:var(--dsw-alias-bg-layer-1);padding:16px;box-shadow:0 12px 40px color-mix(in srgb,var(--dsw-alias-label-primary) 25%,transparent)}
.dsh-sp__modalTitle{font-size:13px;font-weight:600;line-height:1.5;color:var(--dsw-alias-label-primary)}
.dsh-sp__modalFile{font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary);word-break:break-all}
.dsh-sp__modalRow{display:flex;gap:14px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-primary)}
.dsh-sp__modalWarn{color:var(--dsw-alias-state-warn-primary);font-weight:600}
.dsh-sp__modalNote{font-size:12px;line-height:1.6;color:var(--dsw-alias-state-warn-primary)}
.dsh-sp__toast{position:fixed;bottom:24px;left:50%;transform:translateX(-50%);z-index:70;max-width:80vw;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;background:var(--dsw-alias-label-primary);color:var(--dsw-alias-bg-base);border-radius:999px;padding:8px 18px;font-size:12px;line-height:1.5;font-family:inherit;box-shadow:0 6px 24px color-mix(in srgb,var(--dsw-alias-label-primary) 25%,transparent);cursor:pointer}
    .dsh-sp__chipBtn{border:1px solid var(--dsw-alias-border-l1);border-radius:999px;padding:1px 10px}
    .dsh-sp__chipBtn:hover{border-color:var(--dsh-sp-accent)}
    /* Same line box as the tag chips beside it, so the row sits on one baseline. */
    .dsh-sp__privateToggle{display:inline-flex;align-items:center;gap:4px;line-height:1.6}
    .dsh-sp__privateToggle svg{flex:none}
    .dsh-sp__privateToggle[aria-pressed="true"]{border-color:var(--dsh-sp-accent);background:color-mix(in srgb,var(--dsh-sp-accent) 8%,transparent);color:var(--dsh-sp-accent-text)}
    .dsh-sp__privateToggle[aria-pressed="true"]:hover{border-color:var(--dsh-sp-accent)}
    .dsh-sp__filterTag{display:inline-flex;align-items:center;border:1px solid var(--dsw-alias-border-l1);border-radius:999px;transition:border-color .12s ease}
    .dsh-sp__filterTag:hover{border-color:var(--dsh-sp-accent)}
    .dsh-sp__filterTag[data-active="true"]{border-color:var(--dsh-sp-accent);background:var(--dsw-alias-bg-layer-2)}
    .dsh-sp__filterTag .dsh-sp__filter{border:none;background:transparent;padding:1px 4px 1px 10px}
    .dsh-sp__filterTag .dsh-sp__filter:hover{background:transparent;border:none}
    .dsh-sp__tagDel{border:none;background:transparent;color:var(--dsw-alias-label-secondary);padding:1px 9px 1px 2px;font-size:12px;line-height:1.6;cursor:pointer;opacity:.4;transition:opacity .1s var(--dsh-sp-ease)}
    .dsh-sp__tagRenameBtn{border:none;background:transparent;color:var(--dsw-alias-label-secondary);padding:1px 2px 1px 6px;font-size:12px;line-height:1.6;cursor:pointer;opacity:.4;transition:opacity .1s var(--dsh-sp-ease)}
    .dsh-sp__filterTag:hover .dsh-sp__tagDel,.dsh-sp__filterTag:hover .dsh-sp__tagRenameBtn,.dsh-sp__filterTag:focus-within .dsh-sp__tagDel,.dsh-sp__filterTag:focus-within .dsh-sp__tagRenameBtn{opacity:1}
    @media (hover:none){.dsh-sp__tagDel,.dsh-sp__tagRenameBtn{opacity:1;transition:none}}
    .dsh-sp__tagRenameBtn:hover{color:var(--dsh-sp-accent-text)}
    .dsh-sp__tagRenameInput{flex:1;min-width:0;width:90px;border:none;background:transparent;color:var(--dsw-alias-label-primary);font-family:inherit;font-size:12px;line-height:1.5;outline:1px solid var(--dsh-sp-accent);border-radius:4px;padding:1px 4px}
    .dsh-sp__tagDel:hover{color:var(--dsw-alias-state-error-primary)}
    .dsh-sp__tile[data-confirm="true"]{border-color:var(--dsw-alias-state-error-primary)}
    .dsh-sp__tileRemove[data-confirm="true"]{background:var(--dsw-alias-state-error-primary);color:var(--dsw-alias-label-on-color)}
    .dsh-sp__emptyActions{display:flex;gap:10px;flex-wrap:wrap;justify-content:center}
    .dsh-sp__archiveJump{border-color:var(--dsh-sp-accent-text);color:var(--dsh-sp-accent-text);font-weight:600}
    .dsh-sp__archiveJump:hover{background:color-mix(in srgb,var(--dsh-sp-accent) 8%,transparent)}
.dsh-sp__listScroll,.dsh-sp__textarea,.dsh-sp__preview,.dsh-sp__historyList{scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l2) transparent}
.dsh-sp__listScroll::-webkit-scrollbar,.dsh-sp__textarea::-webkit-scrollbar,.dsh-sp__preview::-webkit-scrollbar,.dsh-sp__historyList::-webkit-scrollbar{width:8px;height:8px}
.dsh-sp__listScroll::-webkit-scrollbar-thumb,.dsh-sp__textarea::-webkit-scrollbar-thumb,.dsh-sp__preview::-webkit-scrollbar-thumb,.dsh-sp__historyList::-webkit-scrollbar-thumb{background:var(--dsw-alias-border-l2);border-radius:4px}
.dsh-sp__listScroll::-webkit-scrollbar-track,.dsh-sp__textarea::-webkit-scrollbar-track,.dsh-sp__preview::-webkit-scrollbar-track,.dsh-sp__historyList::-webkit-scrollbar-track{background:transparent}
.dsh-sp__note[data-selected="true"]{border-color:var(--dsh-sp-accent);background:color-mix(in srgb,var(--dsh-sp-accent) 5%,transparent)}
.dsh-sp__bulkBar{display:flex;align-items:center;gap:8px;flex-wrap:wrap;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);padding:7px 12px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-2)}
.dsh-sp__bulkInput{flex:1;min-width:120px;border:1px solid var(--dsw-alias-border-l1);background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);border-radius:7px;padding:3px 8px;font-size:12px;font-family:inherit;line-height:1.5;outline:none}
.dsh-sp__thumbImg{width:100%;height:100%;object-fit:cover;display:block}
.dsh-sp__empty{flex:1;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;padding:32px 0;color:var(--dsw-alias-label-secondary);font-size:13px;line-height:1.6;text-align:center}
.dsh-sp__emptyIcon{color:var(--dsw-alias-border-l2)}
.dsh-sp__lightbox{position:fixed;inset:0;z-index:60;background:var(--dsw-alias-bg-overlay);display:flex;align-items:center;justify-content:center;padding:44px}
.dsh-sp__lightboxImg{max-width:100%;max-height:100%;object-fit:contain;border-radius:8px;display:block}
.dsh-sp__lightboxTextWrap{display:flex;flex-direction:column;align-items:center;gap:8px;max-width:100%;max-height:100%;min-width:0}
.dsh-sp__lightboxText{width:min(880px,88vw);max-height:80vh;overflow:auto;margin:0;padding:14px 16px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.55;white-space:pre-wrap;word-break:break-word;box-sizing:border-box}
.dsh-sp__lightboxNote{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);padding:10px 14px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1)}
.dsh-sp__lightboxClose{position:absolute;top:14px;right:14px;width:30px;height:30px;border:1px solid var(--dsw-alias-border-l1);border-radius:8px;background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-primary);font-size:15px;line-height:1;cursor:pointer;display:flex;align-items:center;justify-content:center;padding:0}
.dsh-sp__todoNote{display:flex;flex-direction:column;gap:2px}
.dsh-sp__todoRef{display:flex;align-items:center;gap:8px;width:100%;border:none;background:transparent;padding:0 0 4px;text-align:left;cursor:pointer;font-family:inherit}
.dsh-sp__todoRef:focus-visible{outline:2px solid var(--dsw-alias-brand-primary);outline-offset:2px;border-radius:6px}
.dsh-sp__todoRefText{flex:1;min-width:0;font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.dsh-sp__todoRef:hover .dsh-sp__todoRefText{color:var(--dsh-sp-accent)}
.dsh-sp__agentFlag{flex:none;display:inline-flex;align-items:center;gap:4px;font-size:12px;line-height:1.5;color:var(--dsw-alias-brand-text);border:1px solid currentColor;border-radius:999px;padding:0 7px 0 6px}
.dsh-sp__history{flex:1 1 auto;min-height:0;display:flex;flex-direction:column;gap:10px}
.dsh-sp__historyList{flex:1 1 auto;min-height:0;overflow-y:auto;display:flex;flex-direction:column;gap:10px;padding-right:12px}
.dsh-sp__historyBar{background:var(--dsw-alias-bg-layer-2);border:1px solid var(--dsw-alias-border-l1);border-radius:10px;padding:8px 12px}
.dsh-sp__historyTitle{font-size:12px;font-weight:600;line-height:1.5;color:var(--dsw-alias-label-primary)}
.dsh-sp__historyItem{border:1px solid var(--dsw-alias-border-l1);border-radius:8px;padding:6px 10px;background:var(--dsw-alias-bg-layer-2)}
.dsh-sp__historyMeta{display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;line-height:1.6;color:var(--dsw-alias-label-secondary)}
.dsh-sp__historyActions{display:flex;align-items:center;gap:8px}
.dsh-sp__historyText{margin-top:2px;font-size:12px;line-height:1.6;white-space:pre-wrap;word-break:break-word;display:-webkit-box;-webkit-line-clamp:4;-webkit-box-orient:vertical;overflow:hidden;cursor:pointer}
.dsh-sp__historyText[data-expanded="true"]{display:block;-webkit-line-clamp:unset}
.dsh-sp__diff{margin-top:4px;max-height:260px;overflow:auto;border:1px solid var(--dsw-alias-border-l1);border-radius:6px;background:var(--dsw-alias-bg-layer-1);font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:1.55;scrollbar-width:thin;scrollbar-color:var(--dsw-alias-border-l2) transparent}
.dsh-sp__diffRow{padding:0 8px;white-space:pre-wrap;word-break:break-word;color:var(--dsw-alias-label-secondary)}
.dsh-sp__diffRow[data-kind="add"]{background:var(--dsw-alias-file-diff-added-bg);color:var(--dsw-alias-label-primary)}
.dsh-sp__diffRow[data-kind="del"]{background:var(--dsw-alias-file-diff-deleted-bg);color:var(--dsw-alias-label-primary)}
.dsh-sp__diffSkip{padding:1px 8px;font-size:12px;color:var(--dsw-alias-label-secondary);background:var(--dsw-alias-bg-layer-2);border-top:1px solid var(--dsw-alias-border-l1);border-bottom:1px solid var(--dsw-alias-border-l1)}
.dsh-sp__mdTableWrap{margin:0 0 8px;overflow-x:auto}
.dsh-sp__mdTable{border-collapse:collapse;font-size:12px;line-height:1.55}
.dsh-sp__mdTable th,.dsh-sp__mdTable td{border:1px solid var(--dsw-alias-border-l1);padding:4px 8px;text-align:left;vertical-align:top;word-break:break-word}
.dsh-sp__mdTable th{background:var(--dsw-alias-bg-layer-2);font-weight:600}
    .dsh-sp__trailBadge{display:inline-flex;align-items:center;justify-content:center;min-width:16px;height:16px;padding:0 4px;border-radius:999px;background:var(--dsw-alias-brand-primary);color:var(--dsw-alias-bg-base);font-size:10px;line-height:1;font-weight:600;box-sizing:border-box}
    .dsh-sp__toolCard{display:flex;flex-direction:column;gap:6px;border:1px solid var(--dsw-alias-border-l1);border-radius:10px;background:var(--dsw-alias-bg-layer-1);padding:8px 10px;color:var(--dsw-alias-label-primary)}
    .dsh-sp__toolHead{display:flex;align-items:center;gap:8px}
    .dsh-sp__toolAction{font-weight:600;font-size:12px}
    .dsh-sp__toolStatus{font-size:12px;color:var(--dsw-alias-label-secondary)}
    .dsh-sp__toolCard[data-state="error"] .dsh-sp__toolStatus{color:var(--dsw-alias-state-error-primary)}
    .dsh-sp__toolLine{font-size:12px;line-height:1.5;color:var(--dsw-alias-label-secondary);overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
`;

    // ---------------------------------------------------------------------
    // Host API
    // ---------------------------------------------------------------------

    async function apiJson(path, init) {
      const response = await fetch(path, { cache: 'no-store', ...init });
      let body = null;
      try {
        body = await response.json();
      } catch {}
      if (!response.ok || !body || body.ok !== true) {
        const error = new Error(body?.error?.message || `HTTP ${response.status}`);
        error.status = response.status;
        error.body = body;
        throw error;
      }
      return body;
    }

    /** Download name for an export: scratchpad-<UTC stamp>.<extension>. */
    function exportFileName(extension) {
      return `scratchpad-${new Date().toISOString().slice(0, 19).replace(/[-:T]/g, '')}.${extension}`;
    }

    /**
     * Turn a finished export response into a download. A refused export throws
     * with the server's own message and status, so the panel can show why —
     * an oversized one names its exits — instead of a bare status code or a
     * page navigated to the error body.
     */
    async function downloadResponse(response, fileName) {
      if (!response.ok) {
        let message = 'HTTP ' + response.status;
        try {
          message = (await response.json())?.error?.message || message;
        } catch {}
        throw Object.assign(new Error(message), { status: response.status });
      }
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    }

    /** Combined snapshot: the live list and the trash ride one conditional poll. */
    async function fetchSnapshot(since) {
      return apiJson(since > 0 ? API + '/notes?include=trash&since=' + since : API + '/notes?include=trash');
    }

    /** Paginated summaries (or full bodies for search/todo) from the Host. */
    async function fetchViewPage({ view, query, tag, limit, offset = 0, full = false, since = 0, todos = false }) {
      const parsed = parseQuery(query || '');
      const summaryView = todos ? 'notes' : view;
      const params = {
        view: summaryView,
        limit,
        offset,
        since,
        full: full || parsed.terms.length > 0,
      };
      if (summaryView === 'trash') {
        // Trash keeps the old unfiltered listing.
      } else {
        if (parsed.terms.length > 0) params.terms = parsed.terms;
        if (parsed.after > 0) params.after = parsed.after;
        if (parsed.before > 0) params.before = parsed.before;
        if (summaryView === 'notes' && tag) params.tag = tag;
      }
      return fetchSummary(params);
    }

    async function fetchSummary(params = {}) {
      const q = new URLSearchParams();
      if (params.view) q.set('view', params.view);
      if (params.limit) q.set('limit', String(params.limit));
      if (params.offset) q.set('offset', String(params.offset));
      if (params.since) q.set('since', String(params.since));
      if (params.tag) q.set('tag', params.tag);
      if (params.terms && params.terms.length) q.set('terms', JSON.stringify(params.terms));
      if (params.after) q.set('after', String(params.after));
      if (params.before) q.set('before', String(params.before));
      if (params.full) q.set('full', '1');
      return apiJson(`${API}/notes/summary?${q.toString()}`);
    }

    async function fetchNoteItem(id) {
      return apiJson(`${API}/notes/item?id=${encodeURIComponent(id)}`);
    }

    function isTruncatedNote(note) {
      return Boolean(note && (note.excerptTruncated || (typeof note.textLength === 'number' && typeof note.text === 'string' && note.textLength > note.text.length)));
    }

    /** A list summary carries only the excerpt; fetch the full body on demand. */
    async function fullNoteOf(note) {
      if (!isTruncatedNote(note)) return note;
      const body = await fetchNoteItem(note.id);
      return body.note;
    }

    /**
     * Save one note. `baseUpdatedAt` is the updatedAt the caller last synced:
     * when provided and the stored note moved on, the Host refuses with 409 and
     * its current version. Omitting it saves unconditionally. `checkpoint`
     * marks an explicit save (⌘S, 记一下) whose previous text always enters
     * history, bypassing the burst-merge window.
     */
    async function saveNoteRemote(note, baseUpdatedAt, checkpoint) {
      const body = baseUpdatedAt === undefined ? { note } : { note, baseUpdatedAt };
      if (checkpoint === true) body.checkpoint = true;
      return apiJson(`${API}/notes`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    }

    async function deleteNoteRemote(id, permanent) {
      return apiJson(API + '/notes/delete', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(permanent === true ? { id, permanent: true } : { id }),
      });
    }

    async function emptyTrashRemote() {
      await apiJson(`${API}/notes/delete`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ emptyTrash: true }),
      });
    }

    /** How many snapshots "Clear all backups" would remove. */
    function snapshotCountRemote() {
      return apiJson(`${API}/snapshots`);
    }

    /** Remove every snapshot. The Host only does it for a request that says so. */
    function clearSnapshotsRemote() {
      return apiJson(`${API}/snapshots`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ confirm: true }),
      });
    }

    /** Restore the store to one dated snapshot; the Host snapshots current state first. */
    function restoreSnapshotRemote(name) {
      return apiJson(`${API}/snapshots/restore`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ name }),
      });
    }

    /** Rename/remove one tag across all live notes in one Host mutation. */
    function bulkTagRemote(op, tag, nextName) {
      const body = op === 'rename' ? { op, tag, nextName } : { op, tag };
      return apiJson(`${API}/tags/bulk`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
    }

    async function uploadAttachment(file) {
      const query = new URLSearchParams({ name: file.name || 'attachment', type: file.type || '' });
      const body = await apiJson(`${API}/files?${query.toString()}`, {
        method: 'POST',
        headers: { 'content-type': 'application/octet-stream' },
        body: file,
      });
      return body.attachment;
    }

    const IMAGE_MAX_EDGE = 1600;
    const IMAGE_COMPRESS_THRESHOLD = 1.5 * 1024 * 1024;
    const THUMB_EDGE = 96;

    async function decodeImage(file) {
      if (!file.type.startsWith('image/') || file.type === 'image/gif') return null;
      try {
        return await createImageBitmap(file);
      } catch {
        return null;
      }
    }

    function canvasToBlob(canvas, type, quality) {
      return new Promise((resolve) => canvas.toBlob(resolve, type, quality));
    }

    /** Downscale big pasted/dropped images to ≤1600px webp (original when no win). */
    async function compressImage(file, bitmap) {
      const decoded = bitmap || (await decodeImage(file));
      const oversized = decoded !== null && Math.max(decoded.width, decoded.height) > IMAGE_MAX_EDGE;
      if (file.size <= IMAGE_COMPRESS_THRESHOLD && !oversized) return file;
      if (!decoded) return file;
      try {
        const scale = Math.min(1, IMAGE_MAX_EDGE / Math.max(decoded.width, decoded.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(decoded.width * scale));
        canvas.height = Math.max(1, Math.round(decoded.height * scale));
        const ctx2d = canvas.getContext('2d');
        ctx2d.fillStyle = '#ffffff';
        ctx2d.fillRect(0, 0, canvas.width, canvas.height);
        ctx2d.drawImage(decoded, 0, 0, canvas.width, canvas.height);
        const blob = await canvasToBlob(canvas, 'image/jpeg', 0.85);
        if (!blob || blob.size >= file.size) return file;
        const name = (file.name || 'image').replace(/\.[^.]+$/, '') + '.jpg';
        return new File([blob], name, { type: 'image/jpeg', lastModified: Date.now() });
      } catch {
        return file;
      }
    }

    /** 96px webp thumbnail for the feed tiles/thumbs. */
    async function makeThumb(file, bitmap) {
      try {
        const decoded = bitmap || (await decodeImage(file));
        if (!decoded) return null;
        const scale = Math.min(1, THUMB_EDGE / Math.max(decoded.width, decoded.height));
        const canvas = document.createElement('canvas');
        canvas.width = Math.max(1, Math.round(decoded.width * scale));
        canvas.height = Math.max(1, Math.round(decoded.height * scale));
        canvas.getContext('2d').drawImage(decoded, 0, 0, canvas.width, canvas.height);
        const blob = await canvasToBlob(canvas, 'image/webp', 0.8);
        if (!blob || blob.size === 0) return null;
        const name = (file.name || 'thumb').replace(/\.[^.]+$/, '') + '.t.webp';
        return new File([blob], name, { type: 'image/webp', lastModified: Date.now() });
      } catch {
        return null;
      }
    }

    async function deleteRemoteFile(attachment) {
      try {
        await apiJson(`${API}/files/delete`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ id: attachment.id, storedName: attachment.storedName }),
        });
      } catch {}
    }

    /**
     * File the thumbnail the panel just made for an image that came without
     * one. The Host records it as cache — the note's text and update time stay
     * as they were — so the feed keeps its order and an open editor never
     * conflicts over it.
     */
    async function setThumbRemote(noteId, attachmentId, thumbName) {
      await apiJson(`${API}/files/thumb`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ id: noteId, attachmentId, thumbName }),
      });
    }

    /**
     * Make the thumbnail for an image that arrived without one. Only the
     * panel's own upload makes one, so an image the Agent attached or an
     * import brought in has none — and the feed, which asks for the thumbnail
     * route, then decodes the full image for every card that shows it.
     */
    async function backfillThumb(noteId, attachment) {
      const blob = await fetchScratchpadBlob(attachment);
      // decodeImage reads the type off the file, and the route serves exotic
      // image types as opaque bytes: hand it the attachment's own type.
      const thumb = blob ? await makeThumb(new File([blob], attachment.name, { type: attachment.type })) : null;
      if (!thumb) return;
      const uploaded = await uploadAttachment(thumb);
      await setThumbRemote(noteId, attachment.id, uploaded.storedName);
    }

    function attachmentUrl(id, download, variant) {
      const query = new URLSearchParams({ id });
      if (variant === 'thumb') query.set('variant', 'thumb');
      if (download) query.set('download', '1');
      return API + '/files?' + query.toString();
    }

    /** Hand a generated text file (a single note's Markdown) to the browser as a download. */
    function downloadTextFile(text, fileName) {
      const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 30000);
    }

    // ---------------------------------------------------------------------
    // Handoff to the conversation composer
    // ---------------------------------------------------------------------

    /**
     * One-shot handoff. The panel queues the text and selects the conversation
     * panel; the session-scoped bridge in `conversation.input.left` consumes it
     * once the composer exists. An unconsumed handoff expires so a later session
     * never receives a draft the user no longer expects.
     */
    const HANDOFF_TTL = 20000;
    const composerHandoff = { text: '', attachments: [], at: 0 };

    function queueComposerText(text, attachments = []) {
      composerHandoff.text = text;
      composerHandoff.attachments = attachments;
      composerHandoff.at = Date.now();
    }

    function takeComposerText() {
      const { text, attachments, at } = composerHandoff;
      composerHandoff.text = '';
      composerHandoff.attachments = [];
      if ((text === '' && attachments.length === 0) || Date.now() - at > HANDOFF_TTL) return null;
      return { text, attachments };
    }

    /** Read one Host attachment into a browser Blob for the composer intake. */
    async function fetchScratchpadBlob(attachment) {
      try {
        const response = await fetch(`${API}/files?id=${encodeURIComponent(attachment.id)}`, { cache: 'no-store' });
        if (!response.ok) return null;
        return await response.blob();
      } catch {
        return null;
      }
    }

    /**
     * Attach Host files through the conversation's own draft-attachment path: the
     * same `createDrafts` + `addAttachments` pair the composer uses for drops and
     * pastes, so images are encoded and files staged exactly like a user upload.
     *
     * @returns draft descriptors that were added, and the attachments that were not.
     */
    async function attachConversationFiles({ attachments, sessionId, sessions, inputActions, readFile }) {
      const failed = [];
      if (!Array.isArray(attachments) || attachments.length === 0) return { attached: [], failed };
      if (sessionId === undefined || typeof inputActions?.addAttachments !== 'function') {
        return { attached: [], failed: [...attachments] };
      }
      let conversation;
      try {
        conversation = sessions?.scope?.(sessionId)?.get?.('conversation');
      } catch {}
      if (!conversation || typeof conversation.createDrafts !== 'function') {
        return { attached: [], failed: [...attachments] };
      }
      const files = [];
      for (const attachment of attachments) {
        try {
          const blob = await readFile(attachment);
          if (!blob) {
            failed.push(attachment);
            continue;
          }
          files.push(new File([blob], attachment.name || 'attachment', { type: attachment.type || blob.type || '' }));
        } catch {
          failed.push(attachment);
        }
      }
      if (files.length === 0) return { attached: [], failed };
      // Mirrors the official composer drop handler (dsh-client-ui-conversation
      // apply.ts): the Host stages uploads for ordinary Sessions only, while a
      // subagent continuation's images travel inline. `createDrafts`'s third
      // parameter is that boolean; omitting it leaves it undefined (falsy) and
      // sends ordinary-session images down the inline path.
      let uploadImages = false;
      try {
        uploadImages = sessions?.binding?.(sessionId)?.session?.getSnapshot?.()?.subagent === null;
      } catch {}
      let drafts;
      try {
        drafts = conversation.createDrafts(sessionId, files, uploadImages);
      } catch {
        return { attached: [], failed: [...attachments] };
      }
      try {
        if (inputActions.addAttachments(drafts.map((draft) => draft.id)) === false) throw new Error('composer locked');
        return { attached: drafts, failed };
      } catch {
        try {
          conversation.releaseDraftAttachments?.(drafts);
        } catch {}
        return { attached: [], failed: [...attachments] };
      }
    }

    /**
     * Open an http(s) URL outside the panel. Webviews differ in how they route
     * new windows, so every link click goes through window.open explicitly
     * instead of relying on default anchor navigation.
     */
    function openExternal(url) {
      if (!/^https?:\/\//i.test(url)) return;
      try {
        window.open(url, '_blank', 'noopener,noreferrer');
      } catch {}
    }

    /** Clipboard write with an execCommand fallback for restricted webviews. */
    function copyText(text) {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).catch(() => fallbackCopy(text));
        return;
      }
      fallbackCopy(text);
    }

    function fallbackCopy(text) {
      try {
        const area = document.createElement('textarea');
        area.value = text;
        area.style.position = 'fixed';
        area.style.opacity = '0';
        document.body.appendChild(area);
        area.select();
        document.execCommand('copy');
        area.remove();
      } catch {}
    }

    // ---------------------------------------------------------------------
    // Lightweight Markdown rendering (no dependencies, no raw HTML)
    // ---------------------------------------------------------------------

    /**
     * Split a plain-text chunk into text + <mark> spans around the search
     * needle (case-insensitive). No needle → the chunk passes through as-is.
     */
    function highlightNodes(chunk, needle, keyBase) {
      const source = String(chunk);
      const terms = Array.isArray(needle)
        ? needle
        : (typeof needle === 'string' && needle.trim() !== '' ? [needle.trim()] : []);
      if (terms.length === 0) return [source];
      // Match on the width-folded text when folding keeps the length, so a
      // half-width query highlights full-width text; a length-changing fold
      // cannot index the source, and that chunk falls back to case-folding.
      const folded = foldText(source);
      const flat = folded.length === source.length;
      const haystack = flat ? folded : source.toLowerCase();
      const spans = [];
      for (const term of terms) {
        const probe = (flat ? foldText(term) : String(term).toLowerCase()).trim();
        if (probe === '') continue;
        let at = haystack.indexOf(probe);
        while (at >= 0) {
          spans.push([at, at + probe.length]);
          at = haystack.indexOf(probe, at + probe.length);
        }
      }
      if (spans.length === 0) return [source];
      spans.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
      const parts = [];
      let cursor = 0;
      let count = 0;
      for (const [from, to] of spans) {
        if (from < cursor) continue;
        if (from > cursor) parts.push(source.slice(cursor, from));
        parts.push(h('mark', { key: `${keyBase}-${count++}`, className: 'dsh-sp__hit' }, source.slice(from, to)));
        cursor = to;
      }
      if (cursor < source.length) parts.push(source.slice(cursor));
      return parts;
    }

    /** Width- and case-insensitive search form. NFKC folds full-width letters,
     * punctuation and spaces onto their ASCII shapes, so a query typed in one
     * width matches notes written in the other; toLowerCase handles the rest. */
    function foldText(value) {
      return String(value).normalize('NFKC').toLowerCase();
    }

    /**
     * Inline spans: code, bold, italic. Text stays plain React children.
     *
     * The link alternative carries two negative lookaheads. Without them a
     * "[" whose link never closes made the regex scan to the end of the text
     * and backtrack — once per "[", quadratic: a hundred thousand characters
     * of "[a[a[a…" froze the preview for ten seconds. Each attempt now stops
     * at the next "[" (label) or "(" (target), which keeps the scan linear.
     * The lookaheads are lazy on purpose: a greedy one runs to the end of the
     * text first and walks back, which is the same rescan all over again.
     */
    function renderInline(text, needle) {
      const source = String(text);
      const pattern = /(`[^`\n]+`|\*\*[^*\n]+\*\*|~~[^~\n]+~~|\*[^*\n]+\*|\[(?![^\]\n]*?\[)[^\]\n]+\]\((?![^)\s]*?\()[^)\s]+\)|https?:[/][/][^\s<>()\u0022\u0027\u201c\u201d\u2018\u2019\u2026\u2014\u3000-\u303f\uff00-\uffef\u4e00-\u9fff]+)/g;
      const nodes = [];
      let cursor = 0;
      let index = 0;
      let hit = 0;
      let match;
      const pushLink = (linkUrl, label) => {
        index += 1;
        nodes.push(h('a', { key: index, className: 'dsh-sp__mdLink', href: linkUrl, target: '_blank', rel: 'noopener noreferrer', onClick: (event) => { event.preventDefault(); event.stopPropagation(); openExternal(linkUrl); } }, label));
      };
      while ((match = pattern.exec(source)) !== null) {
        if (match.index > cursor) nodes.push(...highlightNodes(source.slice(cursor, match.index), needle, `p${hit++}`));
        const token = match[0];
        if (token.startsWith('`')) {
          nodes.push(h('code', { key: `c${index++}`, className: 'dsh-sp__mdCode' }, highlightNodes(token.slice(1, -1), needle, `c${index}${hit++}`)));
        } else if (token.startsWith('**')) {
          nodes.push(h('strong', { key: `b${index++}` }, highlightNodes(token.slice(2, -2), needle, `b${index}${hit++}`)));
        } else if (token.startsWith('~~')) {
          nodes.push(h('del', { key: `s${index++}` }, highlightNodes(token.slice(2, -2), needle, `s${index}${hit++}`)));
        } else if (token.startsWith('*')) {
          nodes.push(h('em', { key: `e${index++}` }, highlightNodes(token.slice(1, -1), needle, `e${index}${hit++}`)));
        } else if (token.startsWith('[')) {
          const link = /^\[([^\]\n]+)\]\(([^)\s]+)\)$/.exec(token);
          // Only http(s) targets become anchors; anything else stays literal
          // text so a crafted note can never script the panel. mailto: is
          // left out on purpose: the desktop shell blocks that scheme, so a
          // link would look clickable and do nothing. Its label stays.
          if (link !== null && /^https?:[/][/]/i.test(link[2])) {
            pushLink(link[2], renderInline(link[1], needle));
          } else {
            nodes.push(link !== null && /^mailto:/i.test(link[2]) ? link[1] : token);
          }
        } else {
          const url = token.replace(/[.,;:!?]+$/, '');
          pushLink(url, highlightNodes(url, needle, `u${index}${hit++}`));
          if (url.length < token.length) nodes.push(token.slice(url.length));
        }
        cursor = match.index + token.length;
      }
      if (cursor < source.length) nodes.push(...highlightNodes(source.slice(cursor), needle, `p${hit++}`));
      return nodes;
    }

    /** Split a markdown table row into trimmed cells, honoring \| escapes. */
    function splitTableRow(row) {
      return row.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split(/(?<!\\)\|/).map((cellText) => cellText.replace(/\\\|/g, '|').trim());
    }

    /** GFM column alignment from a separator cell: :---, :---:, ---:. */
    function tableAlign(mark) {
      const spec = String(mark || '').trim();
      const left = spec.startsWith(':');
      const right = spec.endsWith(':');
      if (left && right) return { textAlign: 'center' };
      if (right) return { textAlign: 'right' };
      if (left) return { textAlign: 'left' };
      return null;
    }

    /**
     * Block rendering for notes. Supports headings (#..###), unordered and
     * ordered lists, task items (`- [ ]` / `- [x]`), fenced code, blockquotes,
     * GFM tables and paragraphs. Task boxes call `onToggleTask(lineIndex)`
     * with the raw source line.
     */
    function renderMarkdown(text, onToggleTask, taskLabel, copyLabel, needle) {
      const lines = String(text).split('\n');
      const blocks = [];
      let i = 0;
      while (i < lines.length) {
        const line = lines[i];
        if (/^\s*```/.test(line)) {
          const code = [];
          const start = i;
          i += 1;
          while (i < lines.length && !/^\s*```/.test(lines[i])) {
            code.push(lines[i]);
            i += 1;
          }
          i += 1;
          blocks.push(h('div', { key: `pre${start}`, className: 'dsh-sp__mdPreWrap' },
            h('button', {
              type: 'button',
              className: 'dsh-sp__mdCopy',
              onClick: (event) => {
                copyText(code.join('\n'));
                const button = event.currentTarget;
                button.textContent = '✓';
                window.setTimeout(() => { button.textContent = copyLabel; }, 1200);
              },
            }, copyLabel),
            h('pre', { className: 'dsh-sp__mdPre' }, h('code', null, code.join('\n')))));
          continue;
        }
        const heading = /^(#{1,3})\s+(.*)$/.exec(line);
        if (heading !== null) {
          const level = heading[1].length;
          blocks.push(h(`h${level + 1}`, {
            key: `h${i}`,
            className: `dsh-sp__mdH dsh-sp__mdH${level}`,
          }, renderInline(heading[2], needle)));
          i += 1;
          continue;
        }
        const task = /^\s*[-*]\s+\[([ xX])\]\s?(.*)$/.exec(line);
        if (task !== null) {
          const done = task[1].toLowerCase() === 'x';
          const lineIndex = i;
          blocks.push(h('div', { key: `task${i}`, className: 'dsh-sp__mdTask' },
            h('input', {
              type: 'checkbox',
              className: 'dsh-sp__mdCheck',
              checked: done,
              'aria-label': task[2] || taskLabel,
              onChange: () => onToggleTask(lineIndex),
            }),
            h('span', {
              className: 'dsh-sp__mdTaskText',
              'data-done': done ? 'true' : 'false',
            }, renderInline(task[2], needle))));
          i += 1;
          continue;
        }
        const tableHeader = /^\s*\|(.+)\|\s*$/.exec(line);
        if (tableHeader !== null && i + 1 < lines.length
          && /^\s*\|?[\s:|-]+\|?\s*$/.test(lines[i + 1]) && lines[i + 1].includes('-')) {
          const start = i;
          const headerCells = splitTableRow(tableHeader[1]);
          const alignCells = splitTableRow(lines[i + 1]);
          i += 2;
          const bodyRows = [];
          while (i < lines.length && /^\s*\|/.test(lines[i])) {
            bodyRows.push(splitTableRow(lines[i]));
            i += 1;
          }
          const alignFor = (index) => tableAlign(alignCells[index]);
          blocks.push(h('div', { key: `tbl${start}`, className: 'dsh-sp__mdTableWrap' },
            h('table', { className: 'dsh-sp__mdTable' },
              h('thead', null, h('tr', null, headerCells.map((cellText, index) => h('th', { key: index, style: alignFor(index) }, renderInline(cellText))))),
              h('tbody', null, bodyRows.map((row, rowIndex) => h('tr', { key: rowIndex },
                row.map((cellText, index) => h('td', { key: index, style: alignFor(index) }, renderInline(cellText)))))))));
          continue;
        }
        if (/^\s*[-*]\s+/.test(line)) {
          const items = [];
          const start = i;
          while (i < lines.length && /^\s*[-*]\s+/.test(lines[i]) && !/^\s*[-*]\s+\[[ xX]\]/.test(lines[i])) {
            items.push(h('li', { key: `li${i}` }, renderInline(lines[i].replace(/^\s*[-*]\s+/, ''), needle)));
            i += 1;
          }
          blocks.push(h('ul', { key: `ul${start}`, className: 'dsh-sp__mdList' }, items));
          continue;
        }
        if (/^\s*\d+\.\s+/.test(line)) {
          const items = [];
          const start = i;
          while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
            items.push(h('li', { key: `li${i}` }, renderInline(lines[i].replace(/^\s*\d+\.\s+/, ''), needle)));
            i += 1;
          }
          blocks.push(h('ol', { key: `ol${start}`, className: 'dsh-sp__mdList' }, items));
          continue;
        }
        if (/^\s*>\s?/.test(line)) {
          const quoted = [];
          const start = i;
          while (i < lines.length && /^\s*>\s?/.test(lines[i])) {
            quoted.push(lines[i].replace(/^\s*>\s?/, ''));
            i += 1;
          }
          blocks.push(h('blockquote', { key: `q${start}`, className: 'dsh-sp__mdQuote' }, renderInline(quoted.join('\n'), needle)));
          continue;
        }
        if (line.trim() === '') {
          i += 1;
          continue;
        }
        const paragraph = [];
        const start = i;
        while (i < lines.length && lines[i].trim() !== ''
          && !/^\s*(```|#{1,3}\s|[-*]\s|\d+\.\s|>\s?)/.test(lines[i])) {
          paragraph.push(lines[i]);
          i += 1;
        }
        blocks.push(h('p', { key: `p${start}`, className: 'dsh-sp__mdP' }, renderInline(paragraph.join('\n'), needle)));
      }
      return blocks;
    }

    const HTML_ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'', nbsp: ' ' };

    function decodeEntities(text) {
      return String(text).replace(/&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g, (entity, body) => {
        if (body[0] === '#') {
          const code = (body[1] === 'x' || body[1] === 'X') ? parseInt(body.slice(2), 16) : parseInt(body.slice(1), 10);
          return Number.isFinite(code) && code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
        }
        const named = HTML_ENTITIES[body.toLowerCase()];
        return named !== undefined ? named : entity;
      });
    }

    function attributeOf(attrs, name) {
      const match = new RegExp(name + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))', 'i').exec(attrs || '');
      if (match === null) return '';
      return match[1] !== undefined ? match[1] : match[2] !== undefined ? match[2] : match[3];
    }

    /** An opening <script or <style tag; stripElements drops the whole element. */
    const REMOVED_ELEMENT = /<(script|style)\b/gi;
    const REMOVED_CLOSE = { script: /<\/script>/gi, style: /<\/style>/gi };

    /**
     * Drop <script>/<style> elements. Searched with two anchored regexes
     * instead of one lazy `[\s\S]*?`: on a paste whose element never closes,
     * that rescans the rest of the text for every opening tag — quadratic,
     * minutes for a few hundred KB, on the panel's own thread. An element
     * left open stays in the text, as it did.
     */
    function stripElements(html) {
      let kept = '';
      let cursor = 0;
      REMOVED_ELEMENT.lastIndex = 0;
      for (let open; (open = REMOVED_ELEMENT.exec(html)) !== null;) {
        const close = REMOVED_CLOSE[open[1].toLowerCase()];
        close.lastIndex = open.index;
        const shut = close.exec(html);
        if (shut === null) break;
        kept += html.slice(cursor, open.index);
        cursor = shut.index + shut[0].length;
        REMOVED_ELEMENT.lastIndex = cursor;
      }
      return kept + html.slice(cursor);
    }

    /**
     * Convert clipboard HTML to Markdown; null when the HTML carries no real
     * formatting (those pastes keep the browser's plain-text default). A small
     * self-contained tokenizer — no DOMParser — so it runs and tests in Node:
     * headings, lists, tables, fenced code, blockquotes, links, images and
     * inline marks; anything unrecognized keeps its text. It is scanned
     * linearly throughout: a page can put anything on the clipboard, and the
     * paste runs on the panel's thread.
     */
    function htmlToMarkdown(html) {
      const source = stripElements(String(html)).trim();
      if (source === '' || source.length > 500000) return null;
      if (!/<(?:h[1-6]|b[\s>]|strong|i[\s>]|em[\s>]|u[\s>]|s[\s>]|strike|del[\s>]|ul[\s>]|ol[\s>]|li[\s>]|table[\s>]|pre[\s>]|blockquote|a[\s>]|img[\s>]|br[\s>])/i.test(source)) return null;

      const blocks = [];
      let inline = '';
      let quoteDepth = 0;
      let preText = null;
      let headingMark = null;
      let anchor = null;
      const lists = [];
      let table = null;
      let row = null;
      let cellTag = null;

      const squeeze = (text) => text.replace(/\s+/g, ' ');
      const emit = () => {
        const text = inline.trim();
        inline = '';
        if (text === '') return;
        const parts = text.split('\n').map((part) => part.trim()).filter((part) => part !== '');
        const top = lists[lists.length - 1];
        for (let index = 0; index < parts.length; index += 1) {
          if (top) {
            const pad = '  '.repeat(lists.length - 1);
            blocks.push(index === 0
              ? pad + (top.ordered ? top.index + '. ' : '- ') + parts[index]
              : pad + '  ' + parts[index]);
          } else {
            blocks.push('> '.repeat(quoteDepth) + parts[index]);
          }
        }
        if (top && parts.length > 0) lists[lists.length - 1].index += 1;
        if (headingMark !== null && lists.length === 0) {
          const last = blocks.length - 1;
          blocks[last] = headingMark + ' ' + blocks[last];
          headingMark = null;
        }
      };

      const renderTable = (data) => {
        const width = Math.max(1, ...data.rows.map((item) => item.cells.length));
        const line = (cells) => '| ' + cells.map((item) => item.text.replace(/\|/g, '\\|'))
          .concat(Array(Math.max(0, width - cells.length)).fill(''))
          .join(' | ') + ' |';
        const out = [line(data.rows[0].cells), '| ' + Array(width).fill('---').join(' | ') + ' |'];
        for (let index = 1; index < data.rows.length; index += 1) out.push(line(data.rows[index].cells));
        return out;
      };

      const pushText = (raw) => {
        if (raw === '') return;
        if (preText !== null) {
          preText += decodeEntities(raw);
          return;
        }
        if (table !== null && cellTag === null) return;
        inline += squeeze(decodeEntities(raw));
      };

      const tagHead = /<\/?([a-zA-Z][a-zA-Z0-9]*)\b/y;
      /** Start of the text not pushed yet: a "<" that opens no tag stays part of it. */
      let text = 0;
      for (let at = source.indexOf('<'); at >= 0;) {
        // The closing ">" is looked up first. A "<" with none left after it
        // opens no tag, and neither does any later "<" — so the scan ends
        // here instead of re-reading the tail for each of them, as one
        // backtracking regex did (quadratic on a paste like "<a <a <a …").
        const end = source.indexOf('>', at);
        if (end < 0) break;
        tagHead.lastIndex = at;
        const head = tagHead.exec(source);
        if (head === null) {
          at = source.indexOf('<', at + 1);
          continue;
        }
        pushText(source.slice(text, at));
        const token = source.slice(at, end + 1);
        const attrs = source.slice(at + head[0].length, end);
        const tag = head[1].toLowerCase();
        const closing = token[1] === '/';
        text = end + 1;
        at = source.indexOf('<', text);
        if (preText !== null && !(closing && tag === 'pre')) continue;
        if (closing) {
          switch (tag) {
            case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
            case 'p': case 'div':
              emit();
              blocks.push('');
              break;
            case 'ul': case 'ol':
              emit();
              lists.pop();
              if (lists.length === 0) blocks.push('');
              break;
            case 'li':
              emit();
              break;
            case 'blockquote':
              emit();
              quoteDepth = Math.max(0, quoteDepth - 1);
              if (quoteDepth === 0) blocks.push('');
              break;
            case 'strong': case 'b': inline += '**'; break;
            case 'em': case 'i': inline += '*'; break;
            case 'del': case 's': case 'strike': inline += '~~'; break;
            case 'code': inline += '`'; break;
            case 'a': {
              const at = anchor ? anchor.at : 0;
              const href = anchor ? anchor.href : '';
              const text = inline.slice(at);
              inline = inline.slice(0, at);
              anchor = null;
              // mailto: addresses are kept as their plain text: the desktop
              // shell blocks that scheme, so a link to it would do nothing.
              inline += /^https?:\/\//i.test(href) && text.trim() !== '' ? '[' + text + '](' + href + ')' : text;
              break;
            }
            case 'td': case 'th':
              if (table !== null && row !== null) row.cells.push({ text: squeeze(inline).trim(), header: cellTag === 'th' });
              inline = '';
              cellTag = null;
              break;
            case 'tr':
              if (table !== null && row !== null && row.cells.length > 0) table.rows.push(row);
              row = null;
              break;
            case 'table':
              if (table !== null && table.rows.length > 0) {
                blocks.push(...renderTable(table));
                blocks.push('');
              }
              table = null;
              break;
            default: break;
          }
        } else {
          switch (tag) {
            case 'h1': case 'h2': case 'h3': case 'h4': case 'h5': case 'h6':
              emit();
              headingMark = '#'.repeat(Math.min(Number(tag[1]), 3));
              break;
            case 'ul':
              emit();
              lists.push({ ordered: false, index: 1 });
              break;
            case 'ol':
              emit();
              lists.push({ ordered: true, index: 1 });
              break;
            case 'blockquote':
              emit();
              quoteDepth += 1;
              break;
            case 'table':
              emit();
              table = { rows: [] };
              break;
            case 'tr':
              if (table !== null) row = { cells: [] };
              break;
            case 'td': case 'th':
              cellTag = tag;
              inline = '';
              break;
            case 'pre':
              emit();
              preText = '';
              break;
            case 'a':
              anchor = { href: attributeOf(attrs, 'href'), at: inline.length };
              break;
            case 'img': {
              const src = attributeOf(attrs, 'src');
              const alt = squeeze(decodeEntities(attributeOf(attrs, 'alt')));
              if (/^https?:\/\//i.test(src)) inline += '[' + (alt || 'image') + '](' + src + ')';
              break;
            }
            case 'br':
              inline += cellTag !== null ? ' ' : '\n';
              break;
            case 'hr':
              emit();
              blocks.push('---');
              blocks.push('');
              break;
            case 'strong': case 'b': inline += '**'; break;
            case 'em': case 'i': inline += '*'; break;
            case 'del': case 's': case 'strike': inline += '~~'; break;
            case 'code': inline += '`'; break;
            default: break;
          }
        }
      }
      pushText(source.slice(text));
      emit();
      if (preText !== null) {
        blocks.push('```\n' + preText.replace(/\n+$/, '') + '\n```');
        preText = null;
      }
      if (table !== null && table.rows.length > 0) blocks.push(...renderTable(table));
      const markdown = blocks.join('\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+|\n+$/g, '');
      return markdown === '' ? null : markdown + '\n';
    }

    /** One-line-ish card excerpt: markers become glyphs instead of raw syntax. */
    /** Wrap (or unwrap) a markdown marker around text[start:end]. */
    function wrapMarkdown(text, start, end, marker) {
      const selected = text.slice(start, end);
      if (selected.startsWith(marker) && selected.endsWith(marker) && selected.length >= marker.length * 2) {
        const inner = selected.slice(marker.length, selected.length - marker.length);
        return { text: text.slice(0, start) + inner + text.slice(end), start, end: start + inner.length };
      }
      return { text: text.slice(0, start) + marker + selected + marker + text.slice(end), start: start + marker.length, end: start + marker.length + selected.length };
    }

    /**
     * Toggle a line-level marker (heading / list) across the affected lines,
     * expanded from text[start:end] to whole lines. Lines that all carry the
     * marker lose it; otherwise any existing block marker is replaced with the
     * target one. Ordered lists are numbered by position, blank lines inside a
     * multi-line selection stay blank, and the returned span covers the
     * rewritten lines so a repeated click toggles them back.
     */
    function toggleLinePrefix(text, start, end, kind) {
      const lineStart = text.lastIndexOf('\n', start - 1) + 1;
      let lineEnd = text.indexOf('\n', end);
      if (lineEnd < 0) lineEnd = text.length;
      const lines = text.slice(lineStart, lineEnd).split('\n');
      const blockMarker = /^\s*(?:#{1,3}\s+|[-*]\s+\[[ xX]\]\s?|[-*]\s+|\d+\.\s+)/;
      const kindMarker = {
        heading: /^\s*#{1,3}\s+/,
        ul: /^\s*[-*]\s+(?:\[[ xX]\]\s?)?/,
        task: /^\s*[-*]\s+\[[ xX]\]\s?/,
        ol: /^\s*\d+\.\s+/,
      }[kind];
      const allMarked = lines.some((line) => kindMarker.test(line))
        && lines.every((line) => line.trim() === '' || kindMarker.test(line));
      let counter = 0;
      const next = lines.map((line) => {
        if (allMarked) return line.replace(kindMarker, '');
        if (line.trim() === '' && lines.length > 1) return line;
        const bare = line.replace(blockMarker, '');
        if (kind === 'ol') return `${++counter}. ${bare}`;
        if (kind === 'task') return '- [ ] ' + bare;
        return (kind === 'heading' ? '## ' : '- ') + bare;
      });
      const body = next.join('\n');
      return { text: text.slice(0, lineStart) + body + text.slice(lineEnd), start: lineStart, end: lineStart + body.length };
    }

    /**
     * Markdown list continuation for Enter at a collapsed caret. Returns the
     * rewritten text and caret span, or null when Enter should do its normal
     * newline. On a list line with content it inserts the next prefix; on an
     * EMPTY list item it strips the marker and leaves the list.
     *
     * Pure so the editing command can be unit-tested without a textarea.
     */
    function continueListOnEnter(value, start, end) {
      if (start !== end) return null;
      const lineStart = value.lastIndexOf('\n', start - 1) + 1;
      const lineEnd = value.indexOf('\n', start) === -1 ? value.length : value.indexOf('\n', start);
      const line = value.slice(lineStart, start);
      const atLineEnd = start === lineEnd;
      const trimmed = line.trimStart();
      const indent = line.slice(0, line.length - trimmed.length);
      let prefix = null;
      let markerLength = 0;
      let nextPrefix = null;
      const isDash = trimmed[0] === '-' || trimmed[0] === '*';
      const isTask = isDash && trimmed.length >= 6 && trimmed[1] === ' ' && trimmed[2] === '['
        && (trimmed[3] === ' ' || trimmed[3] === 'x' || trimmed[3] === 'X') && trimmed[4] === ']' && trimmed[5] === ' ';
      const isBullet = !isTask && isDash && trimmed.length >= 2 && trimmed[1] === ' ';
      const dotAt = trimmed.indexOf('. ');
      const isOrdered = !isTask && !isBullet && dotAt > 0
        && trimmed.slice(0, dotAt).split('').every((ch) => ch >= '0' && ch <= '9');
      if (isTask) {
        prefix = indent + trimmed.slice(0, 6);
        markerLength = 6;
        nextPrefix = indent + trimmed[0] + ' [ ] ';
      } else if (isBullet) {
        prefix = indent + trimmed.slice(0, 2);
        markerLength = 2;
        nextPrefix = prefix;
      } else if (isOrdered) {
        const num = trimmed.slice(0, dotAt);
        prefix = indent + num + '. ';
        markerLength = num.length + 2;
        nextPrefix = indent + (Number(num) + 1) + '. ';
      }
      if (prefix === null) return null;
      // Empty item means the whole line is nothing but its marker. Checked
      // against the line itself: value.slice(start, lineEnd) is always '' at
      // line end, which made Enter treat every list line as empty and drop it.
      const body = trimmed.slice(markerLength).trim();
      if (atLineEnd && body === '') {
        // Empty item: exit the list by stripping the prefix from this line.
        const kept = [value.slice(0, lineStart + indent.length), value.slice(start)];
        return { text: kept.join(''), start: kept[0].length, end: kept[0].length };
      }
      const parts = [value.slice(0, start), '\n' + nextPrefix, value.slice(start)];
      const caret = start + 1 + nextPrefix.length;
      return { text: parts.join(''), start: caret, end: caret };
    }

    function toPlainExcerpt(text) {
      return String(text).split('\n').map((line) => line
        .replace(/^\s*[-*]\s+\[([ xX])\]\s?/, (_, mark) => (mark.toLowerCase() === 'x' ? '☑ ' : '☐ '))
        .replace(/^\s*#{1,3}\s+/, '')
        .replace(/^\s*[-*]\s+/, '• ')
        .replace(/^\s*\d+\.\s+/, '')
        .replace(/\*\*([^*]+)\*\*/g, '$1')
        .replace(/`([^`]+)`/g, '$1')
        .replace(/\*([^*]+)\*/g, '$1')).join('\n');
    }

    /** A card shows its first few lines only; a log paste can run to a million characters. */
    const PREVIEW_CHARS = 2000;

    /**
     * The head of a note's text, cut at a line boundary when there is one.
     * Cards, trash cards, the to-do group headers and the collapsed history
     * rows are built from this instead of the full text, so what they cost to
     * render does not grow with the note — and neither does typing, since
     * every keystroke re-renders the feed.
     */
    function previewText(text) {
      const source = String(text);
      if (source.length <= PREVIEW_CHARS) return source;
      const head = source.slice(0, PREVIEW_CHARS);
      const lineEnd = head.lastIndexOf('\n');
      return lineEnd > 0 ? head.slice(0, lineEnd) : head;
    }

    const TASK_LINE_PATTERN = /^\s*[-*]\s+\[([ xX])\]\s?(.*)$/;

    /** Every `- [ ]` / `- [x]` task line of a note, in source order. */
    function collectTasks(note) {
      const tasks = [];
      const lines = String(note.text).split('\n');
      for (let index = 0; index < lines.length; index += 1) {
        const match = TASK_LINE_PATTERN.exec(lines[index]);
        if (match !== null) tasks.push({ lineIndex: index, done: match[1].toLowerCase() === 'x', text: match[2] });
      }
      return tasks;
    }

    /** First non-task line of the note, as the group header in the to-do view. */
    function excerptOf(note) {
      const first = toPlainExcerpt(previewText(note.text)).split('\n').find((line) => line.trim() !== '');
      return first ? (first.length > 60 ? first.slice(0, 60) + '…' : first) : '';
    }

    /** Only the arrow keys move the feed cursor. */
    function cursorStep(key) {
      if (key === 'ArrowDown') return 1;
      if (key === 'ArrowUp') return -1;
      return 0;
    }

    /** Whether the event target is a text-entry surface (never hijack its keys). */
    function isEditableTarget(target) {
      if (target === null || typeof target !== 'object') return false;
      const tag = target.tagName;
      return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable === true;
    }

    /**
     * Whether the panel handles a drag itself. Files always are. Everything
     * else is claimed as well, because a link dropped on the page would
     * navigate away from it — except plain text headed for a text field,
     * which the browser inserts natively.
     */
    function panelTakesDrag(dataTransfer, target) {
      if (Array.from(dataTransfer?.types ?? []).includes('Files')) return true;
      return !isEditableTarget(target);
    }

    /** The tags that keep a note away from the Agent's tools — the Host applies the same rule. */
    function isPrivateTag(tag) {
      const folded = String(tag).normalize('NFKC').toLowerCase();
      return folded === 'private' || folded === '私密';
    }

    /** The Host's tag cap per note; the private toggle needs one free slot. */
    const MAX_TAGS = 12;

    /**
     * Tags with the private marker set or cleared. Both spellings count as the
     * marker, so a note tagged in the other language turns off too. Null means
     * the note is at the tag cap and the marker does not fit.
     */
    function applyPrivate(tags, on, label) {
      const kept = tags.filter((tag) => !isPrivateTag(tag));
      if (!on) return kept;
      // Already private: keep the spelling the note was marked with.
      if (kept.length < tags.length) return tags;
      return kept.length >= MAX_TAGS ? null : [...kept, label];
    }

    /**
     * Split the search box into match terms plus time-window tokens:
     * `after:7d` / `after:2026-11-01` / `before:30d` / `before:2026-12-31`.
     * A `"quoted phrase"` is one term, spaces included; unquoted words are
     * separate terms and every term must match (AND). Unknown tokens stay
     * as terms so ordinary searches are unaffected.
     */
    function parseQuery(raw) {
      let after = 0;
      let before = 0;
      const terms = [];
      const termRe = /"([^"]*)"|(\S+)/g;
      let match;
      while ((match = termRe.exec(String(raw)))) {
        const token = match[1] !== undefined ? match[1] : match[2];
        const timeMatch = /^(after|before):(.+)$/i.exec(token);
        if (timeMatch !== null) {
          const isAfter = timeMatch[1].toLowerCase() === 'after';
          const value = timeMatch[2].toLowerCase();
          const relative = /^(\d+)([dwm])$/.exec(value);
          const absolute = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
          if (relative !== null) {
            const unit = relative[2] === 'd' ? 86400000 : relative[2] === 'w' ? 604800000 : 2592000000;
            const moment = Date.now() - Number(relative[1]) * unit;
            if (isAfter) after = moment;
            else before = moment;
          } else if (absolute !== null) {
            if (isAfter) after = new Date(absolute[1] + '-' + absolute[2] + '-' + absolute[3] + 'T00:00:00').getTime();
            else before = new Date(absolute[1] + '-' + absolute[2] + '-' + absolute[3] + 'T23:59:59.999').getTime();
          } else {
            terms.push(token);
          }
          continue;
        }
        const term = token.replace(/^"+|"+$/g, '');
        if (term.trim() !== '' && !terms.includes(term)) terms.push(term);
      }
      return { terms, needle: terms.join(' '), after, before };
    }

    // ---------------------------------------------------------------------
    // Unsaved-draft recovery
    // ---------------------------------------------------------------------

    const DRAFT_KEY = 'dsh-scratchpad-panel:draft';

    function readDraft() {
      try {
        const raw = window.localStorage.getItem(DRAFT_KEY);
        if (raw === null) return null;
        const parsed = JSON.parse(raw);
        if (parsed === null || typeof parsed !== 'object' || typeof parsed.text !== 'string') return null;
        return {
          id: typeof parsed.id === 'string' ? parsed.id : null,
          text: parsed.text,
          tags: Array.isArray(parsed.tags) ? parsed.tags : [],
          pinned: parsed.pinned === true,
          createdAt: Number(parsed.createdAt) || 0,
          updatedAt: Number(parsed.updatedAt) || 0,
          baseUpdatedAt: Number(parsed.baseUpdatedAt) || 0,
          attachments: Array.isArray(parsed.attachments) ? parsed.attachments : [],
        };
      } catch {
        return null;
      }
    }

    function writeDraft(note, baseUpdatedAt = 0) {
      try {
        if (!note.id && note.text.trim() === '' && note.tags.length === 0 && note.attachments.length === 0) {
          window.localStorage.removeItem(DRAFT_KEY);
          return;
        }
        window.localStorage.setItem(DRAFT_KEY, JSON.stringify({
          id: note.id,
          text: note.text,
          tags: note.tags,
          pinned: note.pinned,
          createdAt: note.createdAt,
          updatedAt: note.updatedAt,
          baseUpdatedAt,
          attachments: note.attachments,
        }));
      } catch {}
    }

    function clearDraft() {
      try {
        window.localStorage.removeItem(DRAFT_KEY);
      } catch {}
    }

    // ---------------------------------------------------------------------
    // Focus requests and the open shortcut
    // ---------------------------------------------------------------------

    /** Set when the shortcut asks for the panel; consumed by the panel that mounts. */
    let scratchpadFocusPending = false;
    const scratchpadFocusListeners = new Set();
    /** Display text of the bindings that actually registered, per action. */
    const activeShortcutHints = { open: '', new: '', search: '' };

    function markScratchpadFocus() {
      scratchpadFocusPending = true;
      for (const listener of [...scratchpadFocusListeners]) {
        try {
          listener();
        } catch {}
      }
    }

    function takeScratchpadFocus() {
      if (!scratchpadFocusPending) return false;
      scratchpadFocusPending = false;
      return true;
    }

    function onScratchpadFocusRequest(listener) {
      scratchpadFocusListeners.add(listener);
      return () => scratchpadFocusListeners.delete(listener);
    }

    /** Set when the new-note shortcut fires; consumed by the mounted panel. */
    let scratchpadNewPending = false;
    const scratchpadNewListeners = new Set();

    function markScratchpadNew() {
      scratchpadNewPending = true;
      for (const listener of [...scratchpadNewListeners]) {
        try {
          listener();
        } catch {}
      }
    }

    function takeScratchpadNew() {
      if (!scratchpadNewPending) return false;
      scratchpadNewPending = false;
      return true;
    }

    function onScratchpadNewRequest(listener) {
      scratchpadNewListeners.add(listener);
      return () => scratchpadNewListeners.delete(listener);
    }

    /** Set when the search shortcut fires; consumed by the mounted panel. */
    let scratchpadSearchPending = false;
    const scratchpadSearchListeners = new Set();

    function markScratchpadSearch() {
      scratchpadSearchPending = true;
      for (const listener of [...scratchpadSearchListeners]) {
        try {
          listener();
        } catch {}
      }
    }

    function takeScratchpadSearch() {
      if (!scratchpadSearchPending) return false;
      scratchpadSearchPending = false;
      return true;
    }

    function onScratchpadSearchRequest(listener) {
      scratchpadSearchListeners.add(listener);
      return () => scratchpadSearchListeners.delete(listener);
    }

    function isMacPlatform() {
      try {
        return /Mac|iPhone|iPad|iPod/.test(navigator.platform || navigator.userAgent);
      } catch {
        return false;
      }
    }

    /**
     * Editable shortcut candidates, most natural first. Registration validates
     * every declared default against the reserved/conflicting tables, so a later
     * candidate is tried only when an earlier one is rejected by this host.
     */
    const OPEN_SHORTCUTS = [
      { id: 'scratchpad.open', labelKey: 'shortcut.open', slot: 'open', code: 'KeyS', modifiers: ['primary', 'shift'], mac: '⌘⇧S', other: 'Ctrl+Shift+S', web: true, titleHint: true },
      { id: 'scratchpad.open.alt-s', labelKey: 'shortcut.open', slot: 'open', code: 'KeyS', modifiers: ['primary', 'alt'], mac: '⌘⌥S', other: 'Ctrl+Alt+S', web: false },
      { id: 'scratchpad.open.alt-n', labelKey: 'shortcut.open', slot: 'open', code: 'KeyN', modifiers: ['primary', 'alt'], mac: '⌘⌥N', other: 'Ctrl+Alt+N', web: false },
    ];
    const NEW_SHORTCUTS = [
      { id: 'scratchpad.new', labelKey: 'shortcut.new', slot: 'new', code: 'KeyN', modifiers: ['primary', 'shift'], mac: '⌘⇧N', other: 'Ctrl+Shift+N', web: false, titleHint: true },
      { id: 'scratchpad.new.alt-s', labelKey: 'shortcut.new', slot: 'new', code: 'KeyS', modifiers: ['primary', 'alt', 'shift'], mac: '⌘⌥⇧S', other: 'Ctrl+Alt+Shift+S', web: false },
    ];
    const SEARCH_SHORTCUTS = [
      { id: 'scratchpad.search', labelKey: 'shortcut.search', slot: 'search', code: 'KeyF', modifiers: ['primary', 'shift'], mac: '⌘⇧F', other: 'Ctrl+Shift+F', web: false, titleHint: true },
      // DSH core binds session.fork to primary+alt+KeyF on desktop; the
      // fallback deliberately adds Shift so it can never claim the core combo.
      { id: 'scratchpad.search.alt', labelKey: 'shortcut.search', slot: 'search', code: 'KeyF', modifiers: ['primary', 'alt', 'shift'], mac: '⌘⌥⇧F', other: 'Ctrl+Alt+Shift+F', web: false },
    ];

    function shortcutCandidates(variants, t, onRun) {
      const mac = isMacPlatform();
      return variants.map((variant) => ({
        hint: mac ? variant.mac : variant.other,
        slot: variant.slot,
        titleHint: variant.titleHint === true,
        definition: {
          id: variant.id,
          label: () => t(variant.labelKey),
          aliases: ['scratchpad', 'notes', '便签', '随手记'],
          defaults: {
            'desktop:macos': { code: variant.code, modifiers: variant.modifiers },
            'desktop:windows': { code: variant.code, modifiers: variant.modifiers },
            'desktop:linux': { code: variant.code, modifiers: variant.modifiers },
            ...variant.web ? {
              'web:macos': { code: variant.code, modifiers: variant.modifiers },
              'web:windows': { code: variant.code, modifiers: variant.modifiers },
            } : {},
          },
          regions: ['page', 'editable', 'terminal'],
          modals: [],
          resolve: () => ({ status: 'handled', run: onRun }),
        },
      }));
    }

    /**
     * Register one candidate per slot: the first that the host accepts. The
     * remaining variants are fallbacks, not extra shortcuts; trying them after
     * a success would put duplicate commands in the catalog and could claim a
     * key combination that a later core module needs (see GitHub issue #2).
     */
    function registerShortcutGroups(register, candidates) {
      const groups = new Map();
      for (const candidate of candidates) {
        if (!groups.has(candidate.slot)) groups.set(candidate.slot, []);
        groups.get(candidate.slot).push(candidate);
      }
      const disposers = [];
      const registered = [];
      const failures = [];
      for (const group of groups.values()) {
        for (const candidate of group) {
          try {
            disposers.push(register(candidate.definition));
            registered.push(candidate);
            break;
          } catch (error) {
            failures.push({ candidate, error });
          }
        }
      }
      return { disposers, registered, failures };
    }

    // ---------------------------------------------------------------------
    // One-time migration of notes written by the browser-only first version
    // ---------------------------------------------------------------------

    function legacyGetAll(db, table) {
      return new Promise((resolve) => {
        try {
          const request = db.transaction(table, 'readonly').objectStore(table).getAll();
          request.onsuccess = () => resolve(Array.isArray(request.result) ? request.result : []);
          request.onerror = () => resolve([]);
        } catch {
          resolve([]);
        }
      });
    }

    function legacyGet(db, table, key) {
      return new Promise((resolve) => {
        try {
          const request = db.transaction(table, 'readonly').objectStore(table).get(key);
          request.onsuccess = () => resolve(request.result || null);
          request.onerror = () => resolve(null);
        } catch {
          resolve(null);
        }
      });
    }

    async function legacyDatabaseExists() {
      try {
        if (typeof window.indexedDB.databases === 'function') {
          const databases = await window.indexedDB.databases();
          return Array.isArray(databases) && databases.some((database) => database && database.name === LEGACY_DB);
        }
      } catch {}
      return true;
    }

    function openLegacyDb() {
      return new Promise((resolve, reject) => {
        const request = window.indexedDB.open(LEGACY_DB, 1);
        request.onsuccess = () => resolve(request.result);
        request.onerror = () => reject(request.error);
      });
    }

    /** Whether the Host will never accept this item, however often it is retried. */
    function isPermanentRejection(error) {
      return error?.status === 400 || error?.status === 413;
    }

    async function migrateLegacyNotes() {
      try {
        if (window.localStorage.getItem(MIGRATION_FLAG) === '1') return;
        if (!(await legacyDatabaseExists())) {
          window.localStorage.setItem(MIGRATION_FLAG, '1');
          return;
        }
        const db = await openLegacyDb();
        let stranded = 0;
        try {
          const notes = await legacyGetAll(db, 'notes');
          const hasFiles = db.objectStoreNames.contains('files');
          for (const note of notes) {
            if (!note || typeof note !== 'object' || typeof note.id !== 'string') continue;
            const attachments = [];
            for (const attachment of Array.isArray(note.attachments) ? note.attachments : []) {
              const blob = hasFiles ? await legacyGet(db, 'files', attachment.id) : null;
              if (!blob) continue;
              try {
                const file = new File([blob], attachment.name || 'attachment', { type: attachment.type || blob.type || '' });
                const uploaded = await uploadAttachment(file);
                attachments.push({ ...uploaded, kind: typeof attachment.kind === 'string' ? attachment.kind : uploaded.kind });
              } catch (error) {
                // An attachment the Host will not take (over 25 MB, say) is
                // left behind rather than lost; anything transient aborts the
                // migration so it runs again next time.
                if (!isPermanentRejection(error)) throw error;
                stranded += 1;
              }
            }
            try {
              await saveNoteRemote({
                id: note.id,
                text: typeof note.text === 'string' ? note.text : '',
                pinned: note.pinned === true,
                createdAt: Number(note.createdAt) || Date.now(),
                updatedAt: Number(note.updatedAt) || Date.now(),
                attachments,
              });
            } catch (error) {
              // Same split: a note the Host refuses for good (over the text
              // cap) stays in the legacy store instead of blocking the rest.
              if (!isPermanentRejection(error)) throw error;
              stranded += 1;
            }
          }
        } finally {
          db.close();
        }
        // The legacy store is dropped only once everything came across; what
        // it could not take stays there, kept and out of the way.
        if (stranded === 0) window.indexedDB.deleteDatabase(LEGACY_DB);
        if (stranded > 0) console.warn(`[scratchpad] ${stranded} legacy item(s) were not migrated and remain in the browser-local store`);
        window.localStorage.setItem(MIGRATION_FLAG, '1');
      } catch (error) {
        console.warn('[scratchpad] could not migrate the browser-local notes; they are left untouched', error);
      }
    }

    // ---------------------------------------------------------------------
    // Small helpers
    // ---------------------------------------------------------------------

    function newId() {
      if (window.crypto && typeof window.crypto.randomUUID === 'function') return window.crypto.randomUUID();
      return `n-${Date.now()}-${Math.random().toString(16).slice(2)}`;
    }

    function sortNotes(list) {
      return [...list].sort((left, right) => (Number(right.pinned) - Number(left.pinned)) || (right.updatedAt - left.updatedAt));
    }

    /** Trash order: most recently deleted first. */
    function sortByDeleted(list) {
      return [...list].sort((left, right) => (right.deletedAt || 0) - (left.deletedAt || 0));
    }

    /** Archive order: most recently archived first. */
    function sortByArchived(list) {
      return [...list].sort((left, right) => (right.archivedAt || 0) - (left.archivedAt || 0));
    }

    function emptyEditor() {
      return { id: null, text: '', tags: [], pinned: false, createdAt: 0, updatedAt: 0, attachments: [] };
    }

    function withId(editor) {
      if (editor.id) return editor;
      const now = Date.now();
      return { ...editor, id: newId(), createdAt: now, updatedAt: now };
    }

    function copyOf(note) {
      return { ...note, attachments: Array.isArray(note.attachments) ? [...note.attachments] : [] };
    }

    function validInstant(ts) {
      return Number.isFinite(ts) && ts > 0 && ts <= 8.64e15 ? ts : 0;
    }

    /** Safe ISO for a <time dateTime>; never throws on a bad stored timestamp. */
    function isoTime(ts) {
      return new Date(validInstant(ts)).toISOString();
    }

    function formatTime(ts) {
      if (!ts) return '';
      const date = new Date(validInstant(ts));
      const now = new Date();
      const pad = (value) => String(value).padStart(2, '0');
      const clock = [pad(date.getHours()), pad(date.getMinutes())].join(':');
      const day = [pad(date.getMonth() + 1), pad(date.getDate())].join('-');
      if (date.getFullYear() !== now.getFullYear()) {
        return [date.getFullYear(), day].join('-') + ' ' + clock;
      }
      const sameDay = date.getFullYear() === now.getFullYear() && date.getMonth() === now.getMonth() && date.getDate() === now.getDate();
      return sameDay ? clock : day + ' ' + clock;
    }

    function extensionOf(name) {
      const dot = typeof name === 'string' ? name.lastIndexOf('.') : -1;
      if (dot <= 0 || dot === name.length - 1) return 'FILE';
      return name.slice(dot + 1).toUpperCase().slice(0, 4);
    }

    /** Text-like attachments the preview can show read-only (MIME type or file extension). */
    function isTextAttachment(attachment) {
      if (!attachment || attachment.kind === 'image') return false;
      const type = String(attachment.type || '').toLowerCase();
      if (type === 'application/pdf') return false;
      if (type.startsWith('text/')) return true;
      if (/^application\/(?:json|xml|x-yaml|yaml|javascript|x-javascript|x-sh|toml|sql|graphql)(?:[;+]|$)/.test(type)) return true;
      if (/\+json$|\+xml$/.test(type)) return true;
      const name = String(attachment.name || '');
      const dot = name.lastIndexOf('.');
      if (dot < 0 || dot === name.length - 1) return false;
      return TEXT_PREVIEW_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
    }

    /** A filesystem-safe `.md` file name taken from the note's first non-empty line. */
    function noteMarkdownFileName(note) {
      const first = String(note?.text || '').split('\n')
        .map((line) => line.replace(/^[\s>#]+/, '').replace(/^(?:[-*+]|\d+[.)])\s+/, '').trim())
        .find((line) => line !== '') || '';
      const base = first.slice(0, 40).replace(/[\\/:*?"<>|\u0000-\u001f]+/g, ' ').trim() || 'note';
      return base + '.md';
    }

    /**
     * Line diff of an earlier version against the current text. Common head
     * and tail are stripped before the LCS, so a one-line edit in a long note
     * stays cheap; oversized inputs fall back to "removed block + added block"
     * instead of allocating the whole table. Unchanged runs fold to context.
     */
    function diffLines(older, newer) {
      const a = String(older ?? '').replace(/\r\n?/g, '\n').split('\n');
      const b = String(newer ?? '').replace(/\r\n?/g, '\n').split('\n');
      if (a.length > DIFF_MAX_LINES || b.length > DIFF_MAX_LINES) return { rows: null, truncated: true };
      let head = 0;
      while (head < a.length && head < b.length && a[head] === b[head]) head += 1;
      let tail = 0;
      while (tail < a.length - head && tail < b.length - head && a[a.length - 1 - tail] === b[b.length - 1 - tail]) tail += 1;
      const midA = a.slice(head, a.length - tail);
      const midB = b.slice(head, b.length - tail);
      const raw = [];
      for (let i = 0; i < head; i += 1) raw.push({ kind: 'same', text: a[i] });
      if (midA.length === 0) {
        for (const line of midB) raw.push({ kind: 'add', text: line });
      } else if (midB.length === 0) {
        for (const line of midA) raw.push({ kind: 'del', text: line });
      } else if (midA.length * midB.length > DIFF_MAX_CELLS) {
        for (const line of midA) raw.push({ kind: 'del', text: line });
        for (const line of midB) raw.push({ kind: 'add', text: line });
      } else {
        const n = midA.length;
        const m = midB.length;
        const width = m + 1;
        const table = new Uint32Array((n + 1) * width);
        for (let i = n - 1; i >= 0; i -= 1) {
          for (let j = m - 1; j >= 0; j -= 1) {
            table[i * width + j] = midA[i] === midB[j]
              ? table[(i + 1) * width + j + 1] + 1
              : Math.max(table[(i + 1) * width + j], table[i * width + j + 1]);
          }
        }
        let i = 0;
        let j = 0;
        while (i < n && j < m) {
          if (midA[i] === midB[j]) {
            raw.push({ kind: 'same', text: midA[i] });
            i += 1;
            j += 1;
          } else if (table[(i + 1) * width + j] >= table[i * width + j + 1]) {
            raw.push({ kind: 'del', text: midA[i] });
            i += 1;
          } else {
            raw.push({ kind: 'add', text: midB[j] });
            j += 1;
          }
        }
        while (i < n) raw.push({ kind: 'del', text: midA[i++] });
        while (j < m) raw.push({ kind: 'add', text: midB[j++] });
      }
      for (let k = 0; k < tail; k += 1) raw.push({ kind: 'same', text: a[a.length - tail + k] });
      // Fold long unchanged runs so the rows a user reads are the changes.
      const rows = [];
      for (let index = 0; index < raw.length;) {
        if (raw[index].kind !== 'same') {
          rows.push(raw[index]);
          index += 1;
          continue;
        }
        let end = index;
        while (end < raw.length && raw[end].kind === 'same') end += 1;
        const count = end - index;
        if (count > DIFF_CONTEXT * 2 + 1) {
          for (let k = 0; k < DIFF_CONTEXT; k += 1) rows.push(raw[index + k]);
          rows.push({ kind: 'skip', count: count - DIFF_CONTEXT * 2 });
          for (let k = DIFF_CONTEXT; k > 0; k -= 1) rows.push(raw[end - k]);
        } else {
          for (let k = index; k < end; k += 1) rows.push(raw[k]);
        }
        index = end;
      }
      return { rows, truncated: false };
    }

    function formatSize(bytes) {
      if (!bytes) return '';
      if (bytes < 1024) return `${bytes} B`;
      if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
      return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
    }

    // ---------------------------------------------------------------------
    // Artwork
    // ---------------------------------------------------------------------

    function LineIcon({ size = 14, children }) {
      return h('svg', {
        viewBox: '0 0 24 24',
        width: size,
        height: size,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.7,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        focusable: 'false',
        style: { display: 'block', flex: 'none' },
      }, children);
    }

    function PanelIcon({ size }) {
      return h('svg', {
        viewBox: '0 0 24 24',
        width: size,
        height: size,
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 1.6,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': true,
        focusable: 'false',
        'data-dsh-panel-entry': PANEL_ID,
        style: { display: 'block' },
      },
      h('rect', { x: 4.5, y: 3, width: 15, height: 18, rx: 2.5 }),
      h('path', { d: 'M8.5 8.5h7' }),
      h('path', { d: 'M8.5 12h7' }),
      h('path', { d: 'M8.5 15.5h4.5' }));
    }

    function PlusIcon() {
      return h(LineIcon, null, h('path', { d: 'M12 5v14' }), h('path', { d: 'M5 12h14' }));
    }

    function ImageIcon() {
      return h(LineIcon, null,
        h('rect', { x: 3.5, y: 4.5, width: 17, height: 15, rx: 2.5 }),
        h('circle', { cx: 9, cy: 10, r: 1.6 }),
        h('path', { d: 'M4.5 17l4.7-4.4 3.4 3 3-2.6 4 4' }));
    }

    function FileIcon() {
      return h(LineIcon, null,
        h('path', { d: 'M13.5 3.5H7a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9z' }),
        h('path', { d: 'M13.5 3.5V9H19' }),
        h('path', { d: 'M8.5 13h7' }),
        h('path', { d: 'M8.5 16.5h4.5' }));
    }

    function PinIcon() {
      return h(LineIcon, { size: 13 },
        h('path', { d: 'M9 3.5h6' }),
        h('path', { d: 'M10.5 3.5v5l-2.5 3.5h8L13.5 8.5v-5' }),
        h('path', { d: 'M12 12v8.5' }));
    }

    function TrashIcon({ size = 13 }) {
      return h(LineIcon, { size },
        h('path', { d: 'M4.5 6.5h15' }),
        h('path', { d: 'M9.5 6.5V4.8a1 1 0 0 1 1-1h3a1 1 0 0 1 1 1v1.7' }),
        h('path', { d: 'M6.5 6.5l.9 12a2 2 0 0 0 2 1.9h5.2a2 2 0 0 0 2-1.9l.9-12' }),
        h('path', { d: 'M10.5 10.5v6' }),
        h('path', { d: 'M13.5 10.5v6' }));
    }

    function SparkIcon({ size = 10 }) {
      return h('svg', {
        viewBox: '0 0 24 24',
        width: size,
        height: size,
        'aria-hidden': true,
        focusable: 'false',
        style: { display: 'block' },
      },
      h('path', { fill: 'currentColor', d: 'M11 3.5c.65 3.7 2.9 5.85 6.6 6.5-3.7.65-5.95 2.8-6.6 6.5-.65-3.7-2.9-5.85-6.6-6.5 3.7-.65 5.95-2.8 6.6-6.5z' }),
      h('path', { fill: 'currentColor', d: 'M18.6 14.2c.3 1.7 1.3 2.7 3 3-1.7.3-2.7 1.3-3 3-.3-1.7-1.3-2.7-3-3 1.7-.3 2.7-1.3 3-3z' }));
    }

    function SearchIcon({ size = 34 }) {
      return h(LineIcon, { size },
        h('circle', { cx: 11, cy: 11, r: 6.5 }),
        h('path', { d: 'm16 16 4.5 4.5' }));
    }

    /** Pastes often arrive as anonymous "image.png" — give them a speakable name. */
    const PASTE_NAME_PATTERN = /^image([\s\d_-]*)\.(png|jpe?g|gif|webp|avif|bmp)$/i;
    function screenshotName(label, extension) {
      const d = new Date();
      const pad = (value) => String(value).padStart(2, '0');
      return label + ' ' + d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()) + ' ' + pad(d.getHours()) + pad(d.getMinutes()) + '.' + extension;
    }

    function DownloadIcon() {
      return h(LineIcon, { size: 13 },
        h('path', { d: 'M12 3.5v11' }),
        h('path', { d: 'm7 10.5 5 5 5-5' }),
        h('path', { d: 'M4.5 20.5h15' }));
    }

    function CopyIcon() {
      return h(LineIcon, { size: 13 },
        h('rect', { x: 8.5, y: 8.5, width: 11, height: 11, rx: 2 }),
        h('path', { d: 'M5.5 15.5h-1a1.5 1.5 0 0 1-1.5-1.5V4.5A1.5 1.5 0 0 1 4.5 3H14a1.5 1.5 0 0 1 1.5 1.5V5.5' }));
    }

    function MarkdownIcon() {
      return h(LineIcon, { size: 13 },
        h('path', { d: 'M5 18V6l7 7 7-7v12' }));
    }

    function KebabIcon({ size = 14 }) {
      return h(LineIcon, { size },
        h('circle', { cx: 12, cy: 5, r: 1.6, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 12, cy: 12, r: 1.6, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 12, cy: 19, r: 1.6, fill: 'currentColor', stroke: 'none' }));
    }

    function SendIcon() {
      return h(LineIcon, { size: 13 },
        h('path', { d: 'M20.5 3.5 3.5 10.5l7 3 3 7z' }),
        h('path', { d: 'M20.5 3.5 10.5 13.5' }));
    }
    function EyeIcon() {
      return h(LineIcon, { size: 13 },
        h('path', { d: 'M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z' }),
        h('circle', { cx: 12, cy: 12, r: 3 }));
    }
    function PencilIcon() {
      return h(LineIcon, { size: 13 },
        h('path', { d: 'M17 3a2.83 2.83 0 1 1 4 4L7.5 20.5 2 22l1.5-5.5Z' }));
    }
    function LockIcon() {
      return h(LineIcon, { size: 11 },
        h('rect', { x: 5, y: 11, width: 14, height: 10, rx: 2 }),
        h('path', { d: 'M8 11V7a4 4 0 0 1 8 0v4' }));
    }
    /** A note's `#tag` label. A private tag leads with a lock: the Agent's tools cannot see the note. */
    function NoteTag({ tag, terms, hint }) {
      const hidden = isPrivateTag(tag);
      return h('span', {
        className: hidden ? 'dsh-sp__noteTag dsh-sp__privateTag' : 'dsh-sp__noteTag',
        title: hidden ? hint : undefined,
      }, ...(hidden ? [h(LockIcon, { key: 'lock' })] : []), ...highlightNodes(`#${tag}`, terms, `tag-${tag}`));
    }
    function BoldIcon() {
      return h(LineIcon, { size: 15 },
        h('path', { d: 'M6 12h9a4 4 0 0 1 0 8H7a4 4 0 0 1-4-4V5a2 2 0 0 1 2-2h7a4 4 0 0 1 0 8' }));
    }
    function ItalicIcon() {
      return h(LineIcon, { size: 15 },
        h('path', { d: 'M19 4h-9' }),
        h('path', { d: 'M14 20H5' }),
        h('path', { d: 'm15 4-6 16' }));
    }
    function StrikethroughIcon() {
      return h(LineIcon, { size: 15 },
        h('path', { d: 'M16 4H9a3 3 0 0 0-2.83 4' }),
        h('path', { d: 'M14 12a4 4 0 0 1 0 8H6' }),
        h('path', { d: 'M4 12h16' }));
    }
    function CodeIcon() {
      return h(LineIcon, { size: 15 },
        h('path', { d: 'm16 18 6-6-6-6' }),
        h('path', { d: 'm8 6-6 6 6 6' }));
    }

    function HeadingIcon() {
      return h(LineIcon, { size: 15 },
        h('text', { x: 12, y: 16.2, fontSize: 12, fontWeight: 600, textAnchor: 'middle', fill: 'currentColor', stroke: 'none', fontFamily: 'inherit' }, 'H2'));
    }

    function ListIcon() {
      return h(LineIcon, { size: 15 },
        h('path', { d: 'M9 6h11' }),
        h('path', { d: 'M9 12h11' }),
        h('path', { d: 'M9 18h11' }),
        h('circle', { cx: 4.5, cy: 6, r: 1.1 }),
        h('circle', { cx: 4.5, cy: 12, r: 1.1 }),
        h('circle', { cx: 4.5, cy: 18, r: 1.1 }));
    }

    function ListOrderedIcon() {
      return h(LineIcon, { size: 15 },
        h('path', { d: 'M10 6h10' }),
        h('path', { d: 'M10 12h10' }),
        h('path', { d: 'M10 18h10' }),
        h('text', { x: 4.5, y: 8.8, fontSize: 8, fontWeight: 600, textAnchor: 'middle', fill: 'currentColor', stroke: 'none', fontFamily: 'inherit' }, '1'),
        h('text', { x: 4.5, y: 14.8, fontSize: 8, fontWeight: 600, textAnchor: 'middle', fill: 'currentColor', stroke: 'none', fontFamily: 'inherit' }, '2'),
        h('text', { x: 4.5, y: 20.8, fontSize: 8, fontWeight: 600, textAnchor: 'middle', fill: 'currentColor', stroke: 'none', fontFamily: 'inherit' }, '3'));
    }

    function TaskIcon() {
      return h(LineIcon, { size: 15 },
        h('rect', { x: 3.5, y: 3.5, width: 17, height: 17, rx: 3 }),
        h('path', { d: 'm8 12.2 2.6 2.6L16.4 9' }));
    }

    function TableIcon() {
      return h(LineIcon, { size: 15 },
        h('rect', { x: 3.5, y: 4.5, width: 17, height: 15, rx: 2 }),
        h('path', { d: 'M3.5 9.5h17' }),
        h('path', { d: 'M3.5 14.5h17' }),
        h('path', { d: 'M12 4.5v15' }));
    }

    function EmptyIcon() {
      return h(LineIcon, { size: 34 },
        h('rect', { x: 4.5, y: 3, width: 15, height: 18, rx: 2.5 }),
        h('path', { d: 'M8.5 8.5h7' }),
        h('path', { d: 'M8.5 12h7' }),
        h('path', { d: 'M8.5 15.5h4.5' }));
    }

    function TasksIcon() {
      return h(LineIcon, { size: 34 },
        h('rect', { x: 4, y: 3.5, width: 16, height: 17, rx: 2.5 }),
        h('path', { d: 'm8 9 1.6 1.6L13 7.2' }),
        h('path', { d: 'M15.5 10H17' }),
        h('path', { d: 'm8 15.5 1.6 1.6L13 13.7' }),
        h('path', { d: 'M15.5 16.5H17' }));
    }

    // ---------------------------------------------------------------------
    // Attachments
    // ---------------------------------------------------------------------

    function AttachmentTile({ attachment, confirming, onRemove, onRename, onOpen, t }) {
      const [renaming, setRenaming] = useState(false);
      const [draft, setDraft] = useState(attachment.name);
      const commitRename = () => {
        setRenaming(false);
        const next = draft.trim();
        if (next !== '' && next !== attachment.name) onRename(attachment, next);
      };
      const label = attachment.kind === 'image' ? attachment.name : `${attachment.name} (${formatSize(attachment.size)})`;
      const body = attachment.kind === 'image'
        ? h('button', {
          type: 'button',
          className: 'dsh-sp__tileOpen',
          title: label,
          onClick: () => onOpen(attachment),
        }, h('img', { className: 'dsh-sp__tileImg', src: attachmentUrl(attachment.id, false, 'thumb'), alt: '', loading: 'lazy', decoding: 'async' }))
        : attachment.type === 'application/pdf'
          ? h('button', {
            type: 'button',
            className: 'dsh-sp__tileOpen',
            title: label,
            onClick: () => onOpen(attachment),
          }, h('span', { className: 'dsh-sp__tileExt' }, extensionOf(attachment.name)))
          : h('a', {
            className: 'dsh-sp__tileOpen',
            href: attachmentUrl(attachment.id, true),
            download: attachment.name,
            title: label,
          }, h('span', { className: 'dsh-sp__tileExt' }, extensionOf(attachment.name)));
      if (renaming) {
        return h('div', { className: 'dsh-sp__tile', 'data-renaming': 'true' },
          h('input', {
            className: 'dsh-sp__tileRenameInput',
            value: draft,
            autoFocus: true,
            'aria-label': t('editor.rename'),
            onChange: (event) => setDraft(event.target.value),
            onClick: (event) => event.stopPropagation(),
            onKeyDown: (event) => {
              if (event.key === 'Enter') commitRename();
              if (event.key === 'Escape') setRenaming(false);
            },
            onBlur: commitRename,
          }));
      }
      return h('div', { className: 'dsh-sp__tile', 'data-confirm': confirming ? 'true' : 'false' },
        body,
        h('button', {
          type: 'button',
          className: 'dsh-sp__tileRename',
          'aria-label': t('editor.rename'),
          title: t('editor.rename'),
          onClick: (event) => {
            event.stopPropagation();
            setDraft(attachment.name);
            setRenaming(true);
          },
        }, '✎'),
        h('button', {
          type: 'button',
          className: 'dsh-sp__tileRemove',
          'data-confirm': confirming ? 'true' : 'false',
          'aria-label': confirming ? t('note.confirmDelete') : t('editor.remove'),
          title: confirming ? t('note.confirmDelete') : t('editor.remove'),
          onClick: () => onRemove(attachment),
        }, confirming ? '!' : '×'),
        h('span', { className: 'dsh-sp__tileName', title: label }, attachment.name));
    }

    function NoteThumb({ attachment, onOpen }) {
      const title = attachment.kind === 'image' ? attachment.name : `${attachment.name} (${formatSize(attachment.size)})`;
      const previewable = typeof onOpen === 'function' && (attachment.kind === 'image' || attachment.type === 'application/pdf' || isTextAttachment(attachment));
      if (previewable) {
        return h('button', {
          type: 'button',
          className: 'dsh-sp__thumb',
          title,
          onClick: (event) => {
            event.stopPropagation();
            onOpen(attachment);
          },
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') event.stopPropagation();
          },
        },
        attachment.kind === 'image'
          ? h('img', { className: 'dsh-sp__thumbImg', src: attachmentUrl(attachment.id, false, 'thumb'), alt: '', loading: 'lazy', decoding: 'async' })
          : extensionOf(attachment.name));
      }
      if (attachment.kind === 'image') {
        return h('span', { className: 'dsh-sp__thumb', title },
          h('img', { className: 'dsh-sp__thumbImg', src: attachmentUrl(attachment.id, false, 'thumb'), alt: '', loading: 'lazy', decoding: 'async' }));
      }
      return h('span', { className: 'dsh-sp__thumb', title }, extensionOf(attachment.name));
    }

    /**
     * Read-only preview for a text-like attachment: fetch the file, show at
     * most the first 200 KB as plain text (React escapes it; nothing is
     * interpreted as HTML), and say so when the file was cut.
     */
    function TextPreview({ attachment, t }) {
      const [state, setState] = useState({ status: 'loading', text: '', truncated: false });
      useEffect(() => {
        let live = true;
        setState({ status: 'loading', text: '', truncated: false });
        void (async () => {
          try {
            const response = await fetch(`${API}/files?id=${encodeURIComponent(attachment.id)}`, { cache: 'no-store' });
            if (!response.ok) throw new Error('HTTP ' + response.status);
            const blob = await response.blob();
            const truncated = blob.size > TEXT_PREVIEW_LIMIT;
            const text = await (truncated ? blob.slice(0, TEXT_PREVIEW_LIMIT) : blob).text();
            if (live) setState({ status: 'ready', text, truncated });
          } catch {
            if (live) setState({ status: 'error', text: '', truncated: false });
          }
        })();
        return () => { live = false; };
      }, [attachment.id]);
      if (state.status === 'loading') {
        return h('div', { className: 'dsh-sp__lightboxNote', role: 'status', onClick: (event) => event.stopPropagation() }, t('lightbox.textLoading'));
      }
      if (state.status === 'error') {
        return h('div', { className: 'dsh-sp__lightboxNote', role: 'alert', onClick: (event) => event.stopPropagation() }, t('lightbox.textError'));
      }
      return h('div', { className: 'dsh-sp__lightboxTextWrap', onClick: (event) => event.stopPropagation() },
        h('pre', { className: 'dsh-sp__lightboxText' }, state.text),
        state.truncated ? h('div', { className: 'dsh-sp__lightboxNote' }, t('lightbox.textTruncated')) : null);
    }

    function Lightbox({ attachment, attachments, onNavigate, onClose, t, onSend, onSaveNote }) {
      const list = Array.isArray(attachments) ? attachments : [];
      const index = list.findIndex((item) => item.id === attachment.id);
      const dialogRef = useRef(null);
      const focusDialog = () => {
        const dialog = dialogRef.current;
        if (!dialog) return;
        const focusable = [...dialog.querySelectorAll('button:not(:disabled), a[href]')];
        (focusable[0] || dialog).focus?.();
      };
      const step = (delta) => {
        if (list.length < 2 || index < 0 || typeof onNavigate !== 'function') return;
        onNavigate(list[(index + list.length + delta) % list.length]);
      };
      useEffect(() => {
        const onKeyDown = (event) => {
          if (event.key === 'Escape') onClose();
          if (event.key === 'ArrowLeft') event.preventDefault();
          if (event.key === 'ArrowRight') event.preventDefault();
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
      }, [onClose]);
      useEffect(() => {
        const previous = document.activeElement;
        const timer = window.setTimeout(focusDialog, 0);
        const onKeyDown = (event) => {
          if (event.key !== 'Tab') return;
          const dialog = dialogRef.current;
          if (!dialog) return;
          const focusable = [...dialog.querySelectorAll('button:not(:disabled), a[href]')];
          if (focusable.length === 0) {
            event.preventDefault();
            dialog.focus?.();
            return;
          }
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => {
          window.clearTimeout(timer);
          window.removeEventListener('keydown', onKeyDown);
          if (previous && typeof previous.focus === 'function') previous.focus();
        };
      }, []);
      useEffect(() => {
        if (list.length < 2 || index < 0 || typeof onNavigate !== 'function') return undefined;
        const onKeyDown = (event) => {
          if (event.key === 'ArrowLeft') {
            event.preventDefault();
            step(-1);
          }
          if (event.key === 'ArrowRight') {
            event.preventDefault();
            step(1);
          }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [list, attachment, onNavigate]);
      const isPdf = attachment.type === 'application/pdf';
      const isImage = attachment.kind === 'image';
      const isText = !isPdf && !isImage && isTextAttachment(attachment);
      return h('div', {
        ref: dialogRef,
        tabIndex: -1,
        className: 'dsh-sp__lightbox',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-label': attachment.name,
        onClick: onClose,
      },
      isPdf
        ? h('iframe', {
          className: 'dsh-sp__lightboxFrame',
          src: attachmentUrl(attachment.id),
          title: attachment.name,
          onClick: (event) => event.stopPropagation(),
        })
        : isImage
          ? h('img', {
            className: 'dsh-sp__lightboxImg',
            src: attachmentUrl(attachment.id),
            alt: attachment.name,
            onClick: (event) => event.stopPropagation(),
          })
          : h(TextPreview, { key: attachment.id, attachment, t }),
      h('div', { className: 'dsh-sp__lightboxBar', onClick: (event) => event.stopPropagation() },
        list.length > 1 ? h('button', {
          type: 'button',
          className: 'dsh-sp__textBtn',
          'aria-label': t('lightbox.previous'),
          title: '←',
          onClick: () => step(-1),
        }, '←') : null,
        h('span', { className: 'dsh-sp__lightboxName' }, attachment.name),
        list.length > 1 ? h('span', { className: 'dsh-sp__lightboxCount' }, (index + 1) + '/' + list.length) : null,
        list.length > 1 ? h('button', {
          type: 'button',
          className: 'dsh-sp__textBtn',
          'aria-label': t('lightbox.next'),
          title: '→',
          onClick: () => step(1),
        }, '→') : null,
        h('button', {
          type: 'button',
          className: 'dsh-sp__textBtn',
          title: t('note.send'),
          onClick: () => onSend(attachment),
        }, t('lightbox.send')),
        h('button', {
          type: 'button',
          className: 'dsh-sp__textBtn',
          title: t('lightbox.saveNote'),
          onClick: () => onSaveNote(attachment),
        }, t('lightbox.saveNote')),
        isPdf || isText ? h('a', {
          className: 'dsh-sp__textBtn',
          href: attachmentUrl(attachment.id, true),
          download: attachment.name,
        }, t('lightbox.download')) : null),
      h('button', {
        type: 'button',
        className: 'dsh-sp__lightboxClose',
        'aria-label': t('lightbox.close'),
        title: t('lightbox.close'),
        onClick: onClose,
      }, '×'));
    }

    // ---------------------------------------------------------------------
    // Composer handoff bridge
    // ---------------------------------------------------------------------

    /**
     * Session-scoped seat that owns `inputActions`. The panel cannot reach the
     * composer directly, so it queues text and switches to the conversation; this
     * invisible entry places the text once the composer for that Session exists.
     */
    function ComposerHandoffBridge(props) {
      if (typeof props.useInput !== 'function' || props.inputActions === undefined) return null;
      return h(ComposerHandoffEffect, props);
    }

    function ComposerHandoffEffect({ useInput, inputActions, sessions, getSessions, sessionId, t }) {
      const draft = useInput((state) => (state && typeof state.draft === 'string' ? state.draft : ''));
      useEffect(() => {
        const pending = takeComposerText();
        if (pending === null || inputActions === undefined) return undefined;
        let cancelled = false;
        let timer = 0;
        const insertWithRetry = (text, allowReplace, attempt = 0) => {
          if (cancelled || text === '') return;
          if (draft.trim() === '' && allowReplace) {
            inputActions.setDraft(text);
            return;
          }
          const span = inputActions.captureInsertion();
          if (inputActions.insertText(`\n\n${text}`, span)) return;
          if (attempt < 5) {
            timer = window.setTimeout(() => insertWithRetry(text, allowReplace, attempt + 1), 80);
            return;
          }
          if (allowReplace) inputActions.setDraft(`${draft.trimEnd()}\n\n${text}`);
        };
        insertWithRetry(pending.text, true);
        const attach = async () => {
          if (pending.attachments.length === 0) return;
          const resolvedSessions = typeof getSessions === 'function' ? getSessions() : sessions;
          const result = await attachConversationFiles({
            attachments: pending.attachments,
            sessionId,
            sessions: resolvedSessions,
            inputActions,
            readFile: fetchScratchpadBlob,
          });
          if (cancelled || result.failed.length === 0) return;
          // The composer could not take the files; leave their names in the draft
          // so the Agent still knows what the note carried.
          const label = typeof t === 'function' ? t('note.attachments') : 'Attachments';
          insertWithRetry(`${label}: ${result.failed.map((attachment) => attachment.name).join(', ')}`, false);
        };
        void attach();
        return () => {
          cancelled = true;
          window.clearTimeout(timer);
        };
      }, [draft, inputActions, sessionId, sessions, getSessions, t]);
      return null;
    }

    // ---------------------------------------------------------------------
    // Note card
    // ---------------------------------------------------------------------

    function NoteCard({ note, active, cursor, confirming, terms, t, selectMode, selected, onToggleSelect, onOpen, onOpenAttachment, onCopyText, onExportMd, onExport, onArchive, onTogglePin, onRequestDelete, onSend }) {
      const previewLines = toPlainExcerpt(previewText(note.text)).trim().split('\n');
      const firstLine = previewLines[0] ?? '';
      const bodyText = previewLines.slice(1).join('\n');
      // A short first line over a body reads as the note's title; list, quote
      // and fence lines stay plain so structure markers keep their meaning.
      const titleLine = bodyText.trim() !== '' && firstLine.trim() !== ''
        && [...firstLine].length <= 60 && !/^(\s*([-*+]|\d+[.)])\s|\s*>|```)/.test(firstLine) ? firstLine : null;
      return h('article', { className: 'dsh-sp__note' + (note.pinned ? ' dsh-sp__note--pinned' : ''), 'data-active': active ? 'true' : 'false', 'data-cursor': cursor ? 'true' : 'false', 'data-selected': selected ? 'true' : 'false' },
        h('div', { className: 'dsh-sp__noteTop' },
          selectMode ? h('input', {
            type: 'checkbox',
            className: 'dsh-sp__mdCheck',
            checked: selected,
            'aria-label': t('panel.select'),
            onChange: () => onToggleSelect(note.id),
          }) : null,
          h('time', { className: 'dsh-sp__noteTime', dateTime: isoTime(note.updatedAt) }, formatTime(note.updatedAt)),
          note.source === 'agent' ? h('span', { className: 'dsh-sp__agentFlag' }, h(SparkIcon, null), 'Agent') : null,
          note.pinned ? h('span', { className: 'dsh-sp__pinnedFlag' }, h(PinIcon, null), t('note.pinnedFlag')) : null,
          h('div', { className: 'dsh-sp__noteTools' },
            h('button', {
              type: 'button',
              className: 'dsh-sp__noteBtn',
              'aria-label': t('archive.title'),
              title: t('archive.title'),
              onClick: () => onArchive(note),
            }, h(UnarchiveIcon, null)),
            h('button', {
              type: 'button',
              className: 'dsh-sp__noteBtn',
              'aria-label': t('note.copyText'),
              title: t('note.copyText'),
              onClick: () => onCopyText(note),
            }, h(CopyIcon, null)),
            h('button', {
              type: 'button',
              className: 'dsh-sp__noteBtn',
              'aria-label': t('note.exportMd'),
              title: t('note.exportMd'),
              onClick: () => onExportMd(note),
            }, h(MarkdownIcon, null)),
            h('button', {
              type: 'button',
              className: 'dsh-sp__noteBtn',
              'aria-label': t('data.export'),
              title: t('data.export'),
              onClick: () => onExport(note),
            }, h(DownloadIcon, null)),
            h('button', {
              type: 'button',
              className: 'dsh-sp__noteBtn',
              'aria-label': t('note.send'),
              title: t('note.send'),
              onClick: () => onSend(note),
            }, h(SendIcon, null)),
            h('button', {
              type: 'button',
              className: 'dsh-sp__noteBtn',
              'data-pinned': note.pinned ? 'true' : 'false',
              'aria-pressed': note.pinned ? 'true' : 'false',
              'aria-label': note.pinned ? t('note.unpin') : t('note.pin'),
              title: note.pinned ? t('note.unpin') : t('note.pin'),
              onClick: () => onTogglePin(note),
            }, h(PinIcon, null)),
            h('button', {
              type: 'button',
              className: 'dsh-sp__noteBtn',
              'data-danger': confirming ? 'true' : 'false',
              'aria-label': t('note.delete'),
              title: t('note.delete'),
              onClick: () => onRequestDelete(note),
            }, confirming ? t('note.confirmDelete') : h(TrashIcon, null)))),
        h('span', {
          className: 'dsh-sp__noteOpen',
          role: 'button',
          tabIndex: 0,
          'aria-label': selectMode ? t('panel.select') : t('note.open'),
          onClick: () => (selectMode ? onToggleSelect(note.id) : onOpen(note)),
          onKeyDown: (event) => {
            if (event.key === 'Enter' || event.key === ' ') {
              event.preventDefault();
              if (selectMode) onToggleSelect(note.id);
              else onOpen(note);
            }
          },
        },
        h('span', {
          className: 'dsh-sp__noteText',
          'data-empty': previewLines.join('').trim() !== '' ? 'false' : 'true',
        }, previewLines.join('').trim() !== ''
          ? (titleLine
            ? [h('span', { className: 'dsh-sp__noteTitle' }, renderInline(titleLine, terms)), '\n', ...renderInline(bodyText, terms)]
            : renderInline(previewLines.join('\n'), terms))
          : t('note.untitled')),
        note.attachments.length > 0 ? h('span', { className: 'dsh-sp__noteAttach' },
          note.attachments.map((attachment) => h(NoteThumb, { key: attachment.id, attachment, onOpen: (item) => onOpenAttachment(item, note.attachments) }))) : null,
        note.tags.length > 0 ? h('span', { className: 'dsh-sp__noteTags' },
          note.tags.map((tag) => h(NoteTag, { key: tag, tag, terms, hint: t('tags.privateHint') }))) : null));
    }

    function UnarchiveIcon() {
      return h(LineIcon, { size: 13 },
        h('path', { d: 'M12 14.5V4.5' }),
        h('path', { d: 'm7.5 9 4.5-4.5L16.5 9' }),
        h('rect', { x: 4.5, y: 14.5, width: 15, height: 6, rx: 2 }));
    }

    function ArchiveCard({ note, terms, t, onRestore, onDelete }) {
      const previewLines = toPlainExcerpt(previewText(note.text)).trim().split('\n');
      const firstLine = previewLines[0] ?? '';
      const bodyText = previewLines.slice(1).join('\n');
      const titleLine = bodyText.trim() !== '' && firstLine.trim() !== ''
        && [...firstLine].length <= 60 && !/^(\s*([-*+]|\d+[.)])\s|\s*>|```)/.test(firstLine) ? firstLine : null;
      return h('article', { className: 'dsh-sp__note' },
        h('div', { className: 'dsh-sp__noteTop' },
          h('time', { className: 'dsh-sp__noteTime', dateTime: isoTime(note.archivedAt || 0) }, formatTime(note.archivedAt || note.updatedAt)),
          h('div', { className: 'dsh-sp__noteTools', style: { opacity: 1 } },
            h('button', {
              type: 'button',
              className: 'dsh-sp__noteBtn',
              'aria-label': t('archive.restore'),
              title: t('archive.restore'),
              onClick: () => onRestore(note),
            }, h(UnarchiveIcon, null)),
            h('button', {
              type: 'button',
              className: 'dsh-sp__noteBtn',
              'data-danger': 'true',
              'aria-label': t('note.delete'),
              title: t('note.delete'),
              onClick: () => onDelete(note),
            }, h(TrashIcon, null)))),
        h('span', {
          className: 'dsh-sp__noteText',
          'data-empty': previewLines.join('').trim() !== '' ? 'false' : 'true',
        }, previewLines.join('').trim() !== ''
          ? (titleLine
            ? [h('span', { className: 'dsh-sp__noteTitle' }, renderInline(titleLine, terms)), '\n', ...renderInline(bodyText, terms)]
            : renderInline(previewLines.join('\n'), terms))
          : t('note.untitled')),
        note.tags.length > 0 ? h('span', { className: 'dsh-sp__noteTags' },
          note.tags.map((tag) => h(NoteTag, { key: tag, tag, terms, hint: t('tags.privateHint') }))) : null);
    }

    function TrashCard({ note, confirming, t, onRestore, onDeleteForever, retentionDays = 7 }) {
      const preview = toPlainExcerpt(previewText(note.text)).trim();
      const daysLeft = Math.max(1, Math.ceil(((note.deletedAt || 0) + retentionDays * 86400000 - Date.now()) / 86400000));
      const meta = [formatTime(note.deletedAt), t('trash.expiresPrefix') + ' ' + daysLeft + ' ' + t('trash.expiresSuffix')].join(' · ');
      return h('article', { className: 'dsh-sp__note' },
        h('div', { className: 'dsh-sp__noteTop' },
          h('time', { className: 'dsh-sp__noteTime', dateTime: isoTime(note.deletedAt || 0) }, meta),
          h('div', { className: 'dsh-sp__noteTools' },
            h('button', {
              type: 'button',
              className: 'dsh-sp__noteBtn',
              'aria-label': t('trash.restore'),
              title: t('trash.restore'),
              onClick: () => onRestore(note),
            }, t('trash.restore')),
            h('button', {
              type: 'button',
              className: 'dsh-sp__noteBtn',
              'data-danger': 'true',
              'aria-label': confirming ? t('trash.confirmDelete') : t('trash.deleteForever'),
              title: confirming ? t('trash.confirmDelete') : t('trash.deleteForever'),
              onClick: () => onDeleteForever(note),
            }, confirming ? t('trash.confirmDelete') : t('trash.deleteForever')))),
        h('span', {
          className: 'dsh-sp__noteText',
          'data-empty': preview ? 'false' : 'true',
        }, preview ? renderInline(preview) : t('note.untitled')));
    }

    // ---------------------------------------------------------------------
    // The page
    // ---------------------------------------------------------------------

    function PanelPage({ t, sendToConversation, shortcutHint, newHint, searchHint }) {
      const hint = typeof shortcutHint === 'function' ? shortcutHint() : '';
      const newKbd = typeof newHint === 'function' ? newHint() : '';
      const searchKbd = typeof searchHint === 'function' ? searchHint() : '';
      const [notes, setNotes] = useState([]);
      const [ready, setReady] = useState(false);
      const [loadError, setLoadError] = useState(false);
      const [loadErrorMessage, setLoadErrorMessage] = useState('');
      /** Three consecutive poll failures: the Host is probably restarting. */
      const [offline, setOffline] = useState(false);
      const [editor, setEditor] = useState(emptyEditor);
      const [saveState, setSaveState] = useState('idle');
      const [notice, setNotice] = useState('');
      /** Stored version the Host handed back on a 409, awaiting a user decision. */
      const [conflict, setConflict] = useState(null);
      /** Last soft-deleted note, kept briefly so the user can undo. */
      const [trash, setTrash] = useState(null);
      /** Which list the feed shows: notes, archive, the to-do roll-up, or trash. */
      const [listView, setListView] = useState('notes');
      /** Overflow menu for the data operations (export / import), next to the view tabs. */
      const [menuOpen, setMenuOpen] = useState(false);
      const menuRef = useRef(null);
      const kebabRef = useRef(null);
      const trashView = listView === 'trash';
      const todoView = listView === 'todos';
      const archiveView = listView === 'archive';
      /** Soft-deleted notes, refreshed alongside the live list. */
      const [trashed, setTrashed] = useState([]);
      /** Archived notes (done but kept), refreshed alongside the live list. */
      const [archived, setArchived] = useState([]);
      /** Narrow panels fold the composer into a one-line entry. */
      const [narrow, setNarrow] = useState(false);
      /** Mid-width panels (721–1100px) run dual columns with a slimmer composer. */
      const [compact, setCompact] = useState(false);
      const [composerOpen, setComposerOpen] = useState(true);
      const [query, setQuery] = useState('');
      const [confirmId, setConfirmId] = useState(null);
      /** Two-click confirm for "empty the trash" in the list header. */
      const [confirmEmpty, setConfirmEmpty] = useState(false);
      /** Two-click confirm for removing an attachment tile (files go for good). */
      const [confirmRemoveId, setConfirmRemoveId] = useState(null);
      /** Two-click confirm for deleting a trash note forever. */
      const [confirmForeverId, setConfirmForeverId] = useState(null);
      const [dragging, setDragging] = useState(false);
      const [preview, setPreview] = useState(null);
      /** Siblings of the previewed attachment, for ←/→ navigation. */
      const [previewList, setPreviewList] = useState([]);
      /** Bulk-selection mode over the notes feed. */
      const [selectMode, setSelectMode] = useState(false);
      const [selectedIds, setSelectedIds] = useState(new Set());
      const [bulkTag, setBulkTag] = useState('');
      /** Inline rename of a tag from the filter chips (applies to every note). */
      const [renamingTag, setRenamingTag] = useState(null);
      const [renameValue, setRenameValue] = useState('');
      const [previewMode, setPreviewMode] = useState(false);
      const [importing, setImporting] = useState(false);
      /** Staged import awaiting the merge-impact confirmation. */
      const [importPreview, setImportPreview] = useState(null);
      /** Open "Clear all backups?" dialog: how many snapshots the purge would remove. */
      const [backupPurge, setBackupPurge] = useState(null);
      /** A purge is in flight; the dialog's buttons wait for it. */
      const [purging, setPurging] = useState(false);
      /** Snapshot list for the restore dialog; null when closed. */
      const [snapshotRestore, setSnapshotRestore] = useState(null);
      /** A restore is in flight; dialog buttons wait for it. */
      const [restoringSnapshot, setRestoringSnapshot] = useState(false);
      /** Element focused before a modal opened; restored when it closes. */
      const restoreFocusRef = useRef(null);
      /** Host tunables read at mount; defaults apply until /config answers. */
      const [runtimeConfig, setRuntimeConfig] = useState(DEFAULT_RUNTIME_CONFIG);
      /** Unfiltered tab counts, tag census and open-task total from summary responses. */
      const [viewCounts, setViewCounts] = useState(null);
      const [summaryTags, setSummaryTags] = useState(null);
      const [openTasksTotal, setOpenTasksTotal] = useState(null);
      const [notesTotal, setNotesTotal] = useState(0);
      const [loadingMore, setLoadingMore] = useState(false);
      /** Full live notes loaded only while the To-dos view is open. */
      const [todoNotes, setTodoNotes] = useState(null);
      const lastFilterKeyRef = useRef('');
      const filterRequestRef = useRef(0);
      /** Trap Tab inside an open modal and return focus to its opener on close. */
      useEffect(() => {
        const modalOpen = Boolean(importPreview || backupPurge || snapshotRestore);
        if (!modalOpen) return undefined;
        restoreFocusRef.current = document.activeElement;
        const focusables = (dialog) => [...dialog.querySelectorAll('button:not(:disabled), input:not(:disabled), a[href], [tabindex]:not([tabindex="-1"])')];
        const timer = window.setTimeout(() => {
          const dialog = document.querySelector('.dsh-sp__modal');
          if (!dialog) return;
          const items = focusables(dialog);
          const active = document.activeElement;
          if (!dialog.contains(active)) (items[0] || dialog).focus?.();
        }, 0);
        const onKeyDown = (event) => {
          if (event.key !== 'Tab') return;
          const dialog = document.querySelector('.dsh-sp__modal');
          if (!dialog) return;
          const focusable = focusables(dialog);
          if (focusable.length === 0) {
            event.preventDefault();
            dialog.focus?.();
            return;
          }
          const first = focusable[0];
          const last = focusable[focusable.length - 1];
          if (event.shiftKey && (document.activeElement === first || document.activeElement === dialog)) {
            event.preventDefault();
            last.focus();
          } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
          }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => {
          window.clearTimeout(timer);
          window.removeEventListener('keydown', onKeyDown);
          const previous = restoreFocusRef.current;
          if (previous && typeof previous.focus === 'function') previous.focus();
        };
      }, [importPreview, backupPurge, snapshotRestore]);
      const [tagDraft, setTagDraft] = useState('');
      const [selectedTag, setSelectedTag] = useState('');
      /** Whether the editor shows the note's earlier versions. */
      const [historyOpen, setHistoryOpen] = useState(false);
      /** Versions from the Host; null while loading. */
      const [historyItems, setHistoryItems] = useState(null);
      /** Expanded history entry key (updatedAt-index) for the full-text view. */
      const [expandedHistory, setExpandedHistory] = useState(null);
      /** History entry key (updatedAt-index) whose diff against the editor is open. */
      const [diffHistory, setDiffHistory] = useState(null);
      /** Keyboard cursor into the notes feed; -1 = none. */
      const [cursorIndex, setCursorIndex] = useState(-1);
      /** Feed render cap: grows on 显示更多 or when the cursor walks past it. */
      const [renderLimit, setRenderLimit] = useState(INITIAL_RENDER);

      const editorRef = useRef(editor);
      /** updatedAt of the version this editor last synced with the Host; 0 = no base. */
      const baseRef = useRef(0);
      /** Store revision this panel last applied; drives conditional polls. */
      const revisionRef = useRef(0);
      /** Consecutive poll failures, for the offline banner. */
      const pollFailRef = useRef(0);
      const pendingRef = useRef(null);
      const dirtyRef = useRef(false);
      /** Serializes saves so two in-flight requests never share one stale baseUpdatedAt. */
      const saveChainRef = useRef(Promise.resolve(true));
      const timerRef = useRef(0);
      const confirmTimerRef = useRef(0);
      const trashTimerRef = useRef(0);
      const emptyTimerRef = useRef(0);
      const removeTimerRef = useRef(0);
      const foreverTimerRef = useRef(0);
      const searchInputRef = useRef(null);
      const textareaRef = useRef(null);
      const imageInputRef = useRef(null);
      const fileInputRef = useRef(null);
      const importInputRef = useRef(null);
      /** The panel root, observed for width so breakpoints track the panel itself. */
      const panelRef = useRef(null);
      const feedIdRef = useRef('dsh-sp-feed-' + Math.random().toString(36).slice(2, 8));
      const draftTimerRef = useRef(0);
      /** Images whose missing thumbnail was tried this session, so one that cannot be made is not retried on every refresh. */
      const thumbTriedRef = useRef(new Set());
      /** Thumbnails are made one at a time: each decodes a full-size image. */
      const thumbQueueRef = useRef(Promise.resolve());

      const updateEditor = useCallback((next) => {
        editorRef.current = next;
        setEditor(next);
      }, []);

      useEffect(() => {
        editorRef.current = editor;
      }, [editor]);

      const queueDraft = useCallback((note) => {
        window.clearTimeout(draftTimerRef.current);
        draftTimerRef.current = window.setTimeout(() => writeDraft(note, baseRef.current), 250);
      }, []);

      const applyToNotes = useCallback((note) => {
        setNotes((previous) => {
          const exists = previous.some((item) => item.id === note.id);
          const merged = exists ? previous.map((item) => (item.id === note.id ? note : item)) : [...previous, note];
          return sortNotes(merged);
        });
      }, []);

      const serializeSave = useCallback((task) => {
        const next = saveChainRef.current.then(task, task);
        saveChainRef.current = next.catch(() => false);
        return next;
      }, []);

      const flushBody = useCallback(async (checkpoint) => {
        const note = pendingRef.current ?? (checkpoint === true ? editorRef.current : null);
        pendingRef.current = null;
        if (!note) return true;
        // A fully emptied note (no text, tags or attachments) holds nothing.
        const blank = note.text.trim() === '' && note.attachments.length === 0 && note.tags.length === 0;
        if (blank && note.id) {
          // One that never reached the Host is simply dropped, so the trash
          // stays clean. One that was stored goes to the trash like any other
          // delete: blanking a note is how you clear it to rewrite, and its
          // text and history must stay recoverable.
          const wasStored = baseRef.current !== 0;
          setNotes((previous) => previous.filter((item) => item.id !== note.id));
          if (editorRef.current.id === note.id) {
            dirtyRef.current = false;
            setConflict(null);
            baseRef.current = 0;
            updateEditor(emptyEditor());
          }
          window.clearTimeout(draftTimerRef.current);
          clearDraft();
          setSaveState('idle');
          if (wasStored) {
            void deleteNoteRemote(note.id)
              .then(() => fetchSnapshot())
              .then((snapshot) => {
                const deletedNow = sortByDeleted(snapshot.trashed || []);
                setTrashed(deletedNow);
                revisionRef.current = Math.max(revisionRef.current, snapshot.revision);
                const deleted = deletedNow.find((item) => item.id === note.id);
                if (deleted) {
                  // Same undo banner as a card delete, so a blank is one click from back.
                  setTrash({ note: deleted });
                  window.clearTimeout(trashTimerRef.current);
                  trashTimerRef.current = window.setTimeout(() => setTrash(null), UNDO_DELAY_MS);
                }
              })
              .catch(() => {});
          } else {
            void deleteNoteRemote(note.id, true).catch(() => {});
          }
          return true;
        }
        if (!note.id) {
          setSaveState('idle');
          return true;
        }
        setSaveState('saving');
        try {
          const body = await saveNoteRemote(note, baseRef.current || undefined, checkpoint === true);
          applyToNotes(body.note);
          if (editorRef.current.id === note.id && body.note.historyCount !== undefined) {
            // Keep the history button in sync with the saved version's count.
            updateEditor({ ...editorRef.current, historyCount: body.note.historyCount });
          }
          baseRef.current = body.note.updatedAt;
          revisionRef.current = Math.max(revisionRef.current, body.revision || 0);
          if (!pendingRef.current) {
            dirtyRef.current = false;
            window.clearTimeout(draftTimerRef.current);
            clearDraft();
          }
          setSaveState('saved');
          return true;
        } catch (error) {
          dirtyRef.current = true;
          if (error?.status === 409 && error.body?.note) {
            // Someone saved a newer version: stop retrying and surface both
            // versions instead of silently dropping either one.
            window.clearTimeout(timerRef.current);
            setConflict({ note: error.body.note });
            setSaveState('error');
            return false;
          }
          if (!pendingRef.current) pendingRef.current = note;
          setSaveState('error');
          setNotice(error instanceof Error ? error.message : String(error));
          return false;
        }
      }, [applyToNotes]);

      const flush = useCallback((checkpoint) => serializeSave(() => flushBody(checkpoint)), [flushBody, serializeSave]);

      const scheduleSave = useCallback((note) => {
        pendingRef.current = note;
        setSaveState('saving');
        window.clearTimeout(timerRef.current);
        timerRef.current = window.setTimeout(() => {
          void flush();
        }, runtimeConfig.saveDelayMs);
      }, [flush, runtimeConfig.saveDelayMs]);

      // Initial load: migrate the browser-only store once, then read the Host.
      useEffect(() => {
        let alive = true;
        const restoreDraft = () => {
          const draft = readDraft();
          if (draft === null) return false;
          const note = draft.id ? draft : withId(draft);
          updateEditor(note);
          baseRef.current = draft.id ? (draft.baseUpdatedAt || 0) : 0;
          dirtyRef.current = true;
          setNotice(t('panel.draftRestored'));
          if (note.id) scheduleSave(note);
          return true;
        };
        (async () => {
          await migrateLegacyNotes();
          try {
            let loadedConfig = DEFAULT_RUNTIME_CONFIG;
            try {
              const configBody = await apiJson(API + '/config');
              if (configBody?.config && typeof configBody.config === 'object') {
                loadedConfig = { ...DEFAULT_RUNTIME_CONFIG, ...configBody.config };
              }
            } catch {}
            if (!alive) return;
            setRuntimeConfig(loadedConfig);
            const first = await fetchViewPage({ view: 'notes', query: '', tag: '', limit: INITIAL_RENDER, offset: 0 });
            if (!alive) return;
            setNotes(sortNotes(first.notes));
            setNotesTotal(first.total);
            setViewCounts(first.counts);
            setSummaryTags(first.tags);
            setOpenTasksTotal(first.openTasks);
            revisionRef.current = first.revision;
            lastFilterKeyRef.current = 'notes\u0000\u0000';
            setLoadError(false);
            setLoadErrorMessage('');
            restoreDraft();
            setReady(true);
          } catch (error) {
            if (!alive) return;
            setLoadError(true);
            setLoadErrorMessage(error instanceof Error ? error.message : String(error));
            restoreDraft();
            setReady(true);
          }
        })();
        return () => {
          alive = false;
        };
      }, [t, updateEditor]);

      // Flush on unmount and when the page is hidden, so a switch never drops text.
      useEffect(() => {
        const onVisibility = () => {
          if (document.visibilityState === 'hidden') void flush();
        };
        document.addEventListener('visibilitychange', onVisibility);
        return () => {
          document.removeEventListener('visibilitychange', onVisibility);
          window.clearTimeout(timerRef.current);
          window.clearTimeout(confirmTimerRef.current);
          window.clearTimeout(draftTimerRef.current);
          if (dirtyRef.current) writeDraft(editorRef.current, baseRef.current);
          void flush();
        };
      }, [flush]);

      // Follow writes made elsewhere: poll a light summary (full bodies only for
      // search/todo); only the open note is refetched when it changed.
      useEffect(() => {
        if (!ready) return undefined;
        let alive = true;
        let busy = false;
        const refresh = async () => {
          if (busy || document.visibilityState !== 'visible') return;
          busy = true;
          try {
            const since = revisionRef.current;
            const parsed = parseQuery(query);
            const full = parsed.terms.length > 0;
            let body;
            if (listView === 'todos') {
              body = await fetchViewPage({ view: 'notes', query, tag: selectedTag, limit: 1000, full: true, todos: true, since });
            } else if (listView === 'archive') {
              body = await fetchViewPage({ view: 'archive', query, limit: 500, full, since });
            } else if (listView === 'trash') {
              body = await fetchViewPage({ view: 'trash', query, limit: 500, since });
            } else {
              body = await fetchViewPage({ view: 'notes', query, tag: selectedTag, limit: Math.max(INITIAL_RENDER, notes.length), full, since });
            }
            if (!alive) return;
            pollFailRef.current = 0;
            setOffline(false);
            setLoadError(false);
            setLoadErrorMessage('');
            if (body.revision === revisionRef.current) return; // nothing changed anywhere
            revisionRef.current = body.revision;
            setViewCounts(body.counts);
            setSummaryTags(body.tags);
            setOpenTasksTotal(body.openTasks);
            if (listView === 'todos') setTodoNotes(sortNotes(body.notes));
            else if (listView === 'archive') setArchived(sortByArchived(body.notes));
            else if (listView === 'trash') setTrashed(sortByDeleted(body.notes));
            else { setNotes(sortNotes(body.notes)); setNotesTotal(body.total); }
            if (pendingRef.current) {
              void flush();
              return;
            }
            const current = editorRef.current;
            if (!current.id || dirtyRef.current) return;
            let fresh = null;
            try {
              fresh = (await fetchNoteItem(current.id)).note;
            } catch (error) {
              if (error?.status === 404) {
                updateEditor(emptyEditor());
                setConflict(null);
                baseRef.current = 0;
                setSaveState('idle');
              }
              return;
            }
            if (!alive) return;
            if (fresh.updatedAt !== current.updatedAt || fresh.text !== current.text || fresh.pinned !== current.pinned
              || fresh.attachments.length !== current.attachments.length) {
              const contentChanged = fresh.text !== current.text || fresh.attachments.length !== current.attachments.length;
              updateEditor(copyOf(fresh));
              baseRef.current = fresh.updatedAt;
              setSaveState('saved');
              if (contentChanged) setNotice(t('panel.updatedElsewhere'));
            }
          } catch {
            // Consecutive poll failures mean the Host is (probably) restarting:
            // surface it instead of silently showing stale data.
            pollFailRef.current += 1;
            if (pollFailRef.current >= 3) setOffline(true);
          } finally {
            busy = false;
          }
        };
        const interval = window.setInterval(refresh, runtimeConfig.pollIntervalMs);
        window.addEventListener('focus', refresh);
        return () => {
          alive = false;
          window.clearInterval(interval);
          window.removeEventListener('focus', refresh);
        };
      }, [ready, updateEditor, flush, runtimeConfig.pollIntervalMs, listView, query, selectedTag, notes.length]);

      // Images the panel did not upload itself arrive without a thumbnail (see
      // backfillThumb). Make the missing ones once, as the upload path does,
      // one image at a time; one that cannot be made is not tried again this
      // session, or every refresh would download the full image anew.
      useEffect(() => {
        for (const note of [...notes, ...archived]) {
          for (const attachment of note.attachments) {
            if (attachment.kind !== 'image' || attachment.thumbName || thumbTriedRef.current.has(attachment.id)) continue;
            thumbTriedRef.current.add(attachment.id);
            thumbQueueRef.current = thumbQueueRef.current
              .then(() => backfillThumb(note.id, attachment))
              .catch(() => {});
          }
        }
      }, [notes, archived]);

      useEffect(() => {
        if (!notice) return undefined;
        const timer = window.setTimeout(() => setNotice(''), 5000);
        return () => window.clearTimeout(timer);
      }, [notice]);

      // Shortcut wake-up: focus the editor now when already mounted, or once the
      // freshly selected panel has rendered.
      const focusEditor = useCallback(() => {
        const element = textareaRef.current;
        if (!element) return;
        element.focus();
        const end = element.value.length;
        try {
          element.setSelectionRange(end, end);
        } catch {}
      }, []);

      useEffect(() => {
        const off = onScratchpadFocusRequest(() => {
          takeScratchpadFocus();
          setPreviewMode(false);
          window.setTimeout(focusEditor, 30);
        });
        if (takeScratchpadFocus()) {
          setPreviewMode(false);
          window.setTimeout(focusEditor, 30);
        }
        return off;
      }, [focusEditor]);

      const onTextChange = useCallback((event) => {
        const text = event.target.value;
        let next = { ...editorRef.current, text, updatedAt: Date.now() };
        if (!next.id && text.trim() !== '') next = withId(next);
        dirtyRef.current = true;
        updateEditor(next);
        queueDraft(next);
        if (next.id) scheduleSave(next);
      }, [queueDraft, scheduleSave, updateEditor]);

      // A checkbox in the preview rewrites exactly that source line, so the note
      // stays plain Markdown text for the Agent and for export.
      const toggleTask = useCallback((lineIndex) => {
        const current = editorRef.current;
        const lines = current.text.split('\n');
        if (lineIndex < 0 || lineIndex >= lines.length) return;
        const match = /^(\s*[-*]\s+\[)([ xX])(\].*)$/.exec(lines[lineIndex]);
        if (match === null) return;
        lines[lineIndex] = `${match[1]}${match[2].toLowerCase() === 'x' ? ' ' : 'x'}${match[3]}`;
        let next = { ...current, text: lines.join('\n'), updatedAt: Date.now() };
        if (!next.id && next.text.trim() !== '') next = withId(next);
        dirtyRef.current = true;
        updateEditor(next);
        queueDraft(next);
        if (next.id) scheduleSave(next);
      }, [queueDraft, scheduleSave, updateEditor]);

      /**
       * Toggle a task line from the to-do view, where the note may not be open
       * in the editor. Saves against the version the list last saw; on a race
       * the toggle is reapplied onto the stored version and retried.
       */
      const toggleTaskInNote = useCallback((note, lineIndex) => {
        const rewrite = (source) => {
          const lines = source.split('\n');
          if (lineIndex < 0 || lineIndex >= lines.length) return null;
          const match = /^(\s*[-*]\s+\[)([ xX])(\].*)$/.exec(lines[lineIndex]);
          if (match === null) return null;
          lines[lineIndex] = match[1] + (match[2].toLowerCase() === 'x' ? ' ' : 'x') + match[3];
          return lines.join('\n');
        };
        const attempt = async (target, triesLeft) => {
          const text = rewrite(target.text);
          if (text === null) return;
          try {
            const body = await saveNoteRemote(Object.assign({}, target, { text, updatedAt: Date.now() }), target.updatedAt);
            applyToNotes(body.note);
            revisionRef.current = Math.max(revisionRef.current, body.revision || 0);
            if (editorRef.current.id === target.id && !dirtyRef.current) {
              updateEditor(copyOf(body.note));
              baseRef.current = body.note.updatedAt;
            }
            setSaveState('saved');
          } catch (error) {
            const stored = error?.status === 409 ? error.body?.note : null;
            if (stored && triesLeft > 0) {
              await attempt(stored, triesLeft - 1);
              return;
            }
            setSaveState('error');
            setNotice(error instanceof Error ? error.message : String(error));
          }
        };
        void (async () => {
          try {
            await attempt(await fullNoteOf(note), 2);
          } catch (error) {
            setNotice(error instanceof Error ? error.message : String(error));
          }
        })();
      }, [applyToNotes, updateEditor]);

      const commitTag = useCallback(() => {
        const tag = tagDraft.replace(/\s+/g, ' ').trim().slice(0, 32);
        setTagDraft('');
        if (tag === '') return;
        const current = editorRef.current;
        if (current.tags.length >= MAX_TAGS) return;
        if (current.tags.some((existing) => existing.toLowerCase() === tag.toLowerCase())) return;
        // One private marker is enough, whichever spelling is already on the note.
        if (isPrivateTag(tag) && current.tags.some(isPrivateTag)) return;
        let next = { ...current, tags: [...current.tags, tag], updatedAt: Date.now() };
        if (!next.id) next = withId(next);
        dirtyRef.current = true;
        updateEditor(next);
        queueDraft(next);
        if (next.id) scheduleSave(next);
      }, [queueDraft, scheduleSave, tagDraft, updateEditor]);

      const removeTag = useCallback((tag) => {
        const current = editorRef.current;
        if (!current.tags.includes(tag)) return;
        const next = { ...current, tags: current.tags.filter((item) => item !== tag), updatedAt: Date.now() };
        dirtyRef.current = true;
        updateEditor(next);
        queueDraft(next);
        if (next.id) scheduleSave(next);
      }, [queueDraft, scheduleSave, updateEditor]);

      /** The 私密 switch: one click marks the note private, another makes it public again. */
      const markPrivate = useCallback((on) => {
        const current = editorRef.current;
        const tags = applyPrivate(current.tags, on, t('note.privateTag'));
        if (tags === null) {
          setNotice(t('note.privateFull'));
          return;
        }
        if (tags.length === current.tags.length && tags.every((tag, index) => tag === current.tags[index])) return;
        let next = { ...current, tags, updatedAt: Date.now() };
        if (!next.id) next = withId(next);
        dirtyRef.current = true;
        updateEditor(next);
        queueDraft(next);
        if (next.id) scheduleSave(next);
      }, [queueDraft, scheduleSave, t, updateEditor]);

      const addFiles = useCallback(async (fileList) => {
        const files = Array.from(fileList || []);
        if (files.length === 0) return;
        let start = editorRef.current;
        if (!start.id) {
          start = withId(start);
          updateEditor(start);
        }
        const targetId = start.id;
        const rejected = [];
        const accepted = [];
        for (const file of files) {
          if (file.size > runtimeConfig.maxAttachmentBytes) {
            rejected.push(file.name || 'attachment');
            continue;
          }
          let thumbName = null;
          let uploadFile = file;
          try {
            const bitmap = await decodeImage(file);
            if (bitmap) {
              uploadFile = await compressImage(file, bitmap);
              const thumbBlob = await makeThumb(file, bitmap);
              bitmap.close();
              if (thumbBlob) {
                const thumb = await uploadAttachment(thumbBlob);
                thumbName = thumb.storedName;
              }
            }
          } catch {
            // 压缩/缩略图失败不阻塞上传——回退到原图
          }
          try {
            let named = uploadFile;
            if (named.type.startsWith('image/') && (named.name === '' || PASTE_NAME_PATTERN.test(named.name))) {
              const extension = (named.name.split('.').pop() || 'png').toLowerCase();
              named = new File([named], screenshotName(t('file.screenshot'), extension), { type: named.type, lastModified: Date.now() });
            }
            const uploaded = await uploadAttachment(named);
            accepted.push({ ...uploaded, thumbName: thumbName || null });
          } catch {
            rejected.push(file.name || 'attachment');
          }
        }
        let notice = rejected.length > 0 ? `${t('editor.rejected')} ${rejected.join(', ')}` : '';
        if (accepted.length > 0) {
          // Re-read the editor after the awaits: the user may have typed or
          // switched notes while the upload was in flight. Merging only into
          // the same note keeps both the latest text and concurrent uploads.
          const current = editorRef.current;
          if (current.id !== targetId) {
            notice = t('editor.uploadDiscarded');
          } else {
            const next = { ...current, attachments: [...current.attachments, ...accepted], updatedAt: Date.now() };
            dirtyRef.current = true;
            updateEditor(next);
            queueDraft(next);
            scheduleSave(next);
          }
        }
        setNotice(notice);
      }, [queueDraft, runtimeConfig.maxAttachmentBytes, scheduleSave, t, updateEditor]);

      const removeAttachment = useCallback((attachment) => {
        const current = editorRef.current;
        const next = { ...current, attachments: current.attachments.filter((item) => item.id !== attachment.id), updatedAt: Date.now() };
        dirtyRef.current = true;
        updateEditor(next);
        queueDraft(next);
        if (next.id) scheduleSave(next);
        void deleteRemoteFile(attachment);
      }, [queueDraft, scheduleSave, updateEditor]);

      /** Rename an attachment's display name (the file on disk keeps its name). */
      const renameAttachment = useCallback((attachment, newName) => {
        const current = editorRef.current;
        if (!current.attachments.some((item) => item.id === attachment.id)) return;
        const next = { ...current, attachments: current.attachments.map((item) => (item.id === attachment.id ? { ...item, name: newName } : item)), updatedAt: Date.now() };
        dirtyRef.current = true;
        updateEditor(next);
        queueDraft(next);
        if (next.id) scheduleSave(next);
      }, [queueDraft, scheduleSave, updateEditor]);

      /** Attachment tiles delete files for good — two clicks, 3s timeout. */
      const handleRemoveClick = useCallback((attachment) => {
        if (confirmRemoveId === attachment.id) {
          window.clearTimeout(removeTimerRef.current);
          setConfirmRemoveId(null);
          removeAttachment(attachment);
          return;
        }
        setConfirmRemoveId(attachment.id);
        window.clearTimeout(removeTimerRef.current);
        removeTimerRef.current = window.setTimeout(() => setConfirmRemoveId(null), 3000);
      }, [confirmRemoveId, removeAttachment]);

      const startDraft = useCallback(async () => {
        const saved = await flush(true);
        if (!saved) return;
        clearDraft();
        dirtyRef.current = false;
        setConflict(null);
        baseRef.current = 0;
        // Jotting inside a tag-filtered feed: the new note joins that context.
        updateEditor({ ...emptyEditor(), tags: selectedTag !== '' ? [selectedTag] : [] });
        setSaveState('idle');
        setPreviewMode(false);
        setHistoryOpen(false);
        setTagDraft('');
        setComposerOpen(true);
        window.setTimeout(() => textareaRef.current?.focus(), 0);
      }, [flush, updateEditor, selectedTag]);

      // New-note shortcut: consumed here when mounted, or once the panel mounts.
      useEffect(() => {
        const off = onScratchpadNewRequest(() => {
          if (takeScratchpadNew()) void startDraft();
        });
        if (takeScratchpadNew()) void startDraft();
        return off;
      }, [startDraft]);

      /** Search shortcut: focus and select the search box. */
      const focusSearchInput = useCallback(() => {
        const element = searchInputRef.current;
        if (!element) return;
        element.focus();
        try {
          element.select();
        } catch {}
      }, []);

      // Search shortcut: consumed here when mounted, or once the panel mounts.
      useEffect(() => {
        const off = onScratchpadSearchRequest(() => {
          if (takeScratchpadSearch()) focusSearchInput();
        });
        if (takeScratchpadSearch()) focusSearchInput();
        return off;
      }, [focusSearchInput]);

      // Panel-adaptive layout: the DSH sidebar eats into the window, so the
      // breakpoints track the PANEL's own width (ResizeObserver), not the
      // window's — narrow ≤720px folds the composer, 721–1100px slims it.
      useEffect(() => {
        const element = panelRef.current;
        if (!element || typeof ResizeObserver !== 'function') return undefined;
        const apply = () => {
          const width = element.clientWidth;
          const isNarrow = width <= 720;
          setCompact(!isNarrow && width <= 1100);
          setNarrow((previous) => {
            if (isNarrow === previous) return previous;
            if (isNarrow) {
              const current = editorRef.current;
              if (current.text.trim() === '' && current.tags.length === 0 && current.attachments.length === 0) setComposerOpen(false);
            } else {
              setComposerOpen(true);
            }
            return isNarrow;
          });
        };
        apply();
        const observer = new ResizeObserver(apply);
        observer.observe(element);
        return () => observer.disconnect();
      }, []);

      const openNote = useCallback(async (note) => {
        if (editorRef.current.id === note.id) {
          textareaRef.current?.focus();
          return;
        }
        const saved = await flush(true);
        if (!saved) return;
        let full = note;
        if (isTruncatedNote(note)) {
          try {
            full = (await fetchNoteItem(note.id)).note;
          } catch (error) {
            setNotice(error instanceof Error ? error.message : String(error));
            return;
          }
        }
        clearDraft();
        dirtyRef.current = false;
        setConflict(null);
        setHistoryOpen(false);
        updateEditor(copyOf(full));
        baseRef.current = full.updatedAt;
        setSaveState('saved');
        setTagDraft('');
        setComposerOpen(true);
        // Keep the feed and editor in sync: bring the opened card into view.
        window.setTimeout(() => {
          const element = panelRef.current?.querySelector('.dsh-sp__listScroll [data-active="true"]');
          if (element) element.scrollIntoView({ block: 'nearest' });
        }, 60);
        textareaRef.current?.focus();
      }, [flush, updateEditor]);


      /** Overwrite the stored version with what is in the editor right now. */
      const resolveOverwrite = useCallback(() => {
        setConflict(null);
        void serializeSave(async () => {
          const current = editorRef.current;
          if (!current.id) return;
          const targetId = current.id;
          const next = { ...current, updatedAt: Date.now() };
          window.clearTimeout(timerRef.current);
          pendingRef.current = null;
          dirtyRef.current = true;
          updateEditor(next);
          setSaveState('saving');
          try {
            const body = await saveNoteRemote(next);
            applyToNotes(body.note);
            baseRef.current = body.note.updatedAt;
            revisionRef.current = Math.max(revisionRef.current, body.revision || 0);
            const latest = editorRef.current;
            const unchanged = latest.id === targetId
              && latest.text === next.text
              && latest.pinned === next.pinned
              && latest.tags.length === next.tags.length
              && latest.tags.every((tag, index) => tag === next.tags[index])
              && latest.attachments.length === next.attachments.length;
            if (unchanged) {
              dirtyRef.current = false;
              window.clearTimeout(draftTimerRef.current);
              clearDraft();
              updateEditor({ ...latest, updatedAt: body.note.updatedAt });
              setSaveState('saved');
            } else if (latest.id === targetId) {
              // The user kept typing while the overwrite was in flight: the
              // response is the new base, and the newer text still needs a save.
              scheduleSave(latest);
            } else {
              setSaveState('saved');
            }
          } catch (error) {
            setSaveState('error');
            setNotice(error instanceof Error ? error.message : String(error));
          }
        });
      }, [applyToNotes, scheduleSave, serializeSave, updateEditor]);

      /** Drop the local edits and take over the version the Host handed back. */
      const resolveAdopt = useCallback(() => {
        const stored = conflict?.note;
        setConflict(null);
        if (!stored) return;
        pendingRef.current = null;
        window.clearTimeout(timerRef.current);
        dirtyRef.current = false;
        window.clearTimeout(draftTimerRef.current);
        clearDraft();
        updateEditor(copyOf(stored));
        baseRef.current = stored.updatedAt;
        setSaveState('saved');
      }, [conflict, updateEditor]);

      const togglePin = useCallback((note) => {
        void serializeSave(async () => {
          const active = editorRef.current.id === note.id;
          if (active) {
            const saved = await flushBody(true);
            if (!saved) return;
          }
          const start = active ? { ...editorRef.current, updatedAt: baseRef.current } : await fullNoteOf(note);
          // A pin flip rewrites the whole note, so save it against the version
          // it was read from; on a race, rebase onto the stored version and
          // retry, so pinning never clobbers text changed elsewhere.
          const attempt = async (target, triesLeft) => {
            try {
              const body = await saveNoteRemote({ ...target, pinned: !target.pinned, updatedAt: Date.now() }, target.updatedAt);
              applyToNotes(body.note);
              revisionRef.current = Math.max(revisionRef.current, body.revision || 0);
              if (editorRef.current.id === target.id) {
                const merged = { ...editorRef.current, pinned: body.note.pinned };
                if (!dirtyRef.current) merged.updatedAt = body.note.updatedAt;
                updateEditor(merged);
                baseRef.current = body.note.updatedAt;
              }
              setSaveState('saved');
            } catch (error) {
              const stored = error?.status === 409 ? error.body?.note : null;
              if (stored && triesLeft > 0) {
                await attempt(stored, triesLeft - 1);
                return;
              }
              setSaveState('error');
              setNotice(error instanceof Error ? error.message : String(error));
            }
          };
          await attempt(start, 2);
        });
      }, [applyToNotes, flushBody, serializeSave, updateEditor]);

      const requestDelete = useCallback((note) => {
        if (confirmId !== note.id) {
          setConfirmId(note.id);
          window.clearTimeout(confirmTimerRef.current);
          confirmTimerRef.current = window.setTimeout(() => setConfirmId(null), 3000);
          return;
        }
        window.clearTimeout(confirmTimerRef.current);
        setConfirmId(null);
        if (pendingRef.current && pendingRef.current.id === note.id) {
          pendingRef.current = null;
          window.clearTimeout(timerRef.current);
        }
        void (async () => {
          await flush();
          try {
            await deleteNoteRemote(note.id);
          } catch (error) {
            setSaveState('error');
            setNotice(error instanceof Error ? error.message : String(error));
            return;
          }
          setNotes((previous) => previous.filter((item) => item.id !== note.id));
          if (editorRef.current.id === note.id) {
            dirtyRef.current = false;
            setConflict(null);
            baseRef.current = 0;
            updateEditor(emptyEditor());
            setSaveState('idle');
          }
          setTrash({ note });
          window.clearTimeout(trashTimerRef.current);
          trashTimerRef.current = window.setTimeout(() => setTrash(null), UNDO_DELAY_MS);
        })();
      }, [confirmId, flush, updateEditor]);

      /** Undo: re-save the stored copy; soft-deleted notes and their files remain. */
      /**
       * Bring a soft-deleted note back: re-save it (the Host keeps it until
       * purged), then resync the list from an authoritative snapshot so an
       * in-flight poll can never wipe the restored note back out.
       */
      const restoreNote = useCallback((restore) => {
        void (async () => {
          try {
            const full = await fullNoteOf(restore);
            const body = await saveNoteRemote(full);
            applyToNotes(body.note);
            const snapshot = await fetchSnapshot();
            setNotes(sortNotes(snapshot.notes));
            setTrashed(sortByDeleted(snapshot.trashed || []));
            setArchived(sortByArchived(snapshot.archived || []));
            revisionRef.current = snapshot.revision;
            setNotice(t('panel.restored'));
            setSaveState('saved');
          } catch (error) {
            setNotice(error instanceof Error ? error.message : String(error));
          }
        })();
      }, [applyToNotes]);

      const undoDelete = useCallback(() => {
        const restore = trash?.note;
        window.clearTimeout(trashTimerRef.current);
        setTrash(null);
        if (!restore) return;
        restoreNote(restore);
      }, [restoreNote, trash]);

      /** Hard-delete a trashed note and its files right away. */
      const deleteForever = useCallback((note) => {
        void (async () => {
          try {
            await deleteNoteRemote(note.id, true);
            setTrashed((previous) => previous.filter((item) => item.id !== note.id));
            // Said out loud: the snapshots taken before still hold the note.
            setNotice(t('trash.deletedForever'));
          } catch (error) {
            setNotice(error instanceof Error ? error.message : String(error));
          }
        })();
      }, [t]);

      /**
       * Archive or unarchive a note (metadata-only save, authorship kept).
       * On a race the toggle is reapplied onto the stored version; the feed
       * then resyncs from an authoritative snapshot so all three lists agree.
       */
      const toggleArchive = useCallback((note) => {
        void serializeSave(async () => {
          const active = editorRef.current.id === note.id;
          if (active) {
            const saved = await flushBody(true);
            if (!saved) return;
          }
          const start = active ? { ...editorRef.current, updatedAt: baseRef.current } : await fullNoteOf(note);
          const attempt = async (target, triesLeft) => {
            try {
              const next = target.archivedAt ? 0 : Date.now();
              const body = await saveNoteRemote(Object.assign({}, target, { archivedAt: next, updatedAt: Date.now() }), target.updatedAt);
              revisionRef.current = Math.max(revisionRef.current, body.revision || 0);
              const snapshot = await fetchSnapshot();
              setNotes(sortNotes(snapshot.notes));
              setTrashed(sortByDeleted(snapshot.trashed || []));
              setArchived(sortByArchived(snapshot.archived || []));
              revisionRef.current = Math.max(revisionRef.current, snapshot.revision || 0);
              if (editorRef.current.id === target.id) {
                window.clearTimeout(timerRef.current);
                pendingRef.current = null;
                dirtyRef.current = false;
                setConflict(null);
                baseRef.current = 0;
                updateEditor(emptyEditor());
                setSaveState('idle');
              }
              setSaveState('saved');
            } catch (error) {
              const storedNote = error?.status === 409 ? error.body?.note : null;
              if (storedNote && triesLeft > 0) {
                await attempt(storedNote, triesLeft - 1);
                return;
              }
              setSaveState('error');
              setNotice(error instanceof Error ? error.message : String(error));
            }
          };
          await attempt(start, 2);
        });
      }, [flushBody, serializeSave, updateEditor]);

      const deleteArchived = useCallback((note) => {
        void (async () => {
          try {
            await deleteNoteRemote(note.id);
            const snapshot = await fetchSnapshot();
            setNotes(sortNotes(snapshot.notes));
            setTrashed(sortByDeleted(snapshot.trashed || []));
            setArchived(sortByArchived(snapshot.archived || []));
            revisionRef.current = Math.max(revisionRef.current, snapshot.revision || 0);
          } catch (error) {
            setNotice(error instanceof Error ? error.message : String(error));
          }
        })();
      }, []);

      /** Two-click confirm for deleting a trash note forever. */
      const requestDeleteForever = useCallback((note) => {
        if (confirmForeverId !== note.id) {
          setConfirmForeverId(note.id);
          window.clearTimeout(foreverTimerRef.current);
          foreverTimerRef.current = window.setTimeout(() => setConfirmForeverId(null), 3000);
          return;
        }
        window.clearTimeout(foreverTimerRef.current);
        setConfirmForeverId(null);
        deleteForever(note);
      }, [confirmForeverId, deleteForever]);

      /** Two-click confirm, then hard-delete every trashed note and its files. */
      const emptyTrash = useCallback(() => {
        if (!confirmEmpty) {
          setConfirmEmpty(true);
          window.clearTimeout(emptyTimerRef.current);
          emptyTimerRef.current = window.setTimeout(() => setConfirmEmpty(false), 3000);
          return;
        }
        window.clearTimeout(emptyTimerRef.current);
        setConfirmEmpty(false);
        void (async () => {
          try {
            await emptyTrashRemote();
            setTrashed([]);
            // The undo banner would resurrect a note the user just emptied away.
            window.clearTimeout(trashTimerRef.current);
            setTrash(null);
            // Said out loud: emptying takes a snapshot first, and it holds the notes.
            setNotice(t('trash.emptied'));
          } catch (error) {
            setNotice(error instanceof Error ? error.message : String(error));
          }
        })();
      }, [confirmEmpty, t]);

      /** Open the purge dialog, saying how many snapshots it would remove. */
      const askClearBackups = useCallback(() => {
        setMenuOpen(false);
        void (async () => {
          try {
            const info = await snapshotCountRemote();
            setBackupPurge({ count: Math.max(0, Number(info.count) || 0) });
          } catch (error) {
            setNotice(error instanceof Error ? error.message : String(error));
          }
        })();
      }, []);

      /**
       * Confirmed in the dialog: every snapshot goes. The dialog stays up on
       * a failure, so the message is next to what can be tried again.
       */
      const confirmClearBackups = useCallback(async () => {
        setPurging(true);
        try {
          const result = await clearSnapshotsRemote();
          setBackupPurge(null);
          setNotice(t('data.backupsCleared') + ' ' + (Number(result.removed) || 0));
        } catch (error) {
          setNotice(`${t('data.clearBackupsFailed')}: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
          setPurging(false);
        }
      }, [t]);

      /** Open the restore dialog with the available snapshots. */
      const askRestoreSnapshot = useCallback(() => {
        setMenuOpen(false);
        void (async () => {
          try {
            const info = await snapshotCountRemote();
            setSnapshotRestore(Array.isArray(info.snapshots) ? info.snapshots : []);
          } catch (error) {
            setNotice(error instanceof Error ? error.message : String(error));
          }
        })();
      }, []);

      /** Restore a chosen snapshot after saving any pending editor changes. */
      const confirmRestoreSnapshot = useCallback(async (name) => {
        setRestoringSnapshot(true);
        try {
          const saved = await flushBody(true);
          if (!saved) return;
          await restoreSnapshotRemote(name);
          const snapshot = await fetchSnapshot();
          setNotes(sortNotes(snapshot.notes));
          setTrashed(sortByDeleted(snapshot.trashed || []));
          setArchived(sortByArchived(snapshot.archived || []));
          revisionRef.current = snapshot.revision;
          const current = editorRef.current;
          const fresh = current.id ? snapshot.notes.find((note) => note.id === current.id) : undefined;
          if (fresh && !dirtyRef.current) {
            updateEditor(copyOf(fresh));
            baseRef.current = fresh.updatedAt;
            setSaveState('saved');
          } else if (!fresh && current.id && !dirtyRef.current) {
            baseRef.current = 0;
            dirtyRef.current = false;
            setConflict(null);
            updateEditor(emptyEditor());
          }
          setSnapshotRestore(null);
          setNotice(t('data.restoreSnapshotRestored'));
        } catch (error) {
          setNotice(`${t('data.restoreSnapshotFailed')}: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
          setRestoringSnapshot(false);
        }
      }, [flushBody, t, updateEditor]);

      // The panel claims every drop except plain text aimed at a text field
      // (the browser inserts that itself). A dropped link must never be left
      // to the page: in a browser it navigates away from the panel.
      const onDrop = useCallback((event) => {
        if (!panelTakesDrag(event.dataTransfer, event.target)) return;
        event.preventDefault();
        setDragging(false);
        if (event.dataTransfer?.files?.length) void addFiles(event.dataTransfer.files);
      }, [addFiles]);

      const onDragOver = useCallback((event) => {
        if (!panelTakesDrag(event.dataTransfer, event.target)) return;
        event.preventDefault();
        if (Array.from(event.dataTransfer?.types ?? []).includes('Files')) setDragging(true);
      }, []);

      const onDragLeave = useCallback((event) => {
        if (event.currentTarget.contains(event.relatedTarget)) return;
        setDragging(false);
      }, []);

      /** Apply a markdown edit result and restore focus + selection. */
      const applyMarkdownEdit = useCallback((result) => {
        const element = textareaRef.current;
        const next = withId({ ...editorRef.current, text: result.text, updatedAt: Date.now() });
        dirtyRef.current = true;
        updateEditor(next);
        queueDraft(next);
        if (next.id) scheduleSave(next);
        if (element) {
          element.focus();
          try {
            element.setSelectionRange(result.start, result.end);
          } catch {}
        }
      }, [queueDraft, scheduleSave, updateEditor]);

      /** Wrap the textarea selection in a markdown marker (toolbar / ⌘B / ⌘I). */
      const wrapSelection = useCallback((marker) => {
        const element = textareaRef.current;
        if (!element) return;
        const start = typeof element.selectionStart === 'number' ? element.selectionStart : element.value.length;
        const end = typeof element.selectionEnd === 'number' ? element.selectionEnd : start;
        applyMarkdownEdit(wrapMarkdown(element.value, start, end, marker));
      }, [applyMarkdownEdit]);

      /** Toggle a line-level marker (H2 / lists) across the affected lines. */
      const toggleBlock = useCallback((kind) => {
        const element = textareaRef.current;
        if (!element) return;
        const start = typeof element.selectionStart === 'number' ? element.selectionStart : element.value.length;
        const end = typeof element.selectionEnd === 'number' ? element.selectionEnd : start;
        const result = toggleLinePrefix(element.value, start, end, kind);
        // A single-line toggle parks the caret at the end of the rewritten
        // line instead of selecting it: pressing Enter right after the button
        // then continues the list rather than replacing the selected line
        // with a bare newline. A second click still toggles the line back.
        if (!result.text.slice(result.start, result.end).includes('\n')) result.start = result.end;
        applyMarkdownEdit(result);
      }, [applyMarkdownEdit]);

      /** Insert an empty 3-column table skeleton at the caret. */
      const insertTable = useCallback(() => {
        const element = textareaRef.current;
        const value = element ? element.value : editorRef.current.text;
        const start = element && typeof element.selectionStart === 'number' ? element.selectionStart : value.length;
        const end = element && typeof element.selectionEnd === 'number' ? element.selectionEnd : start;
        const before = value.slice(0, start);
        const lead = before !== '' && !before.endsWith('\n') ? '\n' : '';
        const skeleton = '|  |  |  |\n| --- | --- | --- |\n|  |  |  |';
        const head = before + lead;
        applyMarkdownEdit({ text: head + skeleton + value.slice(end), start: head.length + skeleton.length, end: head.length + skeleton.length });
      }, [applyMarkdownEdit]);

      /** Fetch and show the earlier texts the Host kept for the open note. */
      const openHistory = useCallback(async () => {
        const id = editorRef.current.id;
        if (!id) return;
        setHistoryOpen(true);
        setHistoryItems(null);
        setExpandedHistory(null);
        setDiffHistory(null);
        try {
          const body = await apiJson(API + '/notes/history?id=' + encodeURIComponent(id));
          setHistoryItems(Array.isArray(body.history) ? body.history : []);
        } catch (error) {
          setHistoryItems([]);
          setNotice(error instanceof Error ? error.message : String(error));
        }
      }, []);

      /**
       * Put an old version back into the editor and save it as a checkpoint:
       * checkpoints record the text they replace, so the version being
       * restored-over stays in the history. A plain autosave would be merged
       * into the current burst and the overwritten version would vanish.
       */
      const restoreHistoryVersion = useCallback((entry) => {
        const current = editorRef.current;
        if (!current.id || entry === null || typeof entry !== 'object' || typeof entry.text !== 'string') return;
        const next = { ...current, text: entry.text, updatedAt: Date.now() };
        dirtyRef.current = true;
        updateEditor(next);
        queueDraft(next);
        window.clearTimeout(timerRef.current);
        pendingRef.current = next;
        void flush(true);
        setPreviewMode(false);
        setHistoryOpen(false);
      }, [flush, queueDraft, updateEditor]);

      /**
       * Paste: images upload as attachments; rich HTML converts to Markdown
       * (htmlToMarkdown declines plain-looking HTML, which then pastes as
       * usual through the browser default).
       */
      const onPaste = useCallback((event) => {
        const files = Array.from(event.clipboardData?.files || []);
        const images = files.filter((file) => file.type.startsWith('image/'));
        if (images.length > 0) {
          event.preventDefault();
          void addFiles(images);
          return;
        }
        const html = event.clipboardData ? event.clipboardData.getData('text/html') : '';
        if (html === '') return;
        const markdown = htmlToMarkdown(html);
        if (markdown === null) return;
        event.preventDefault();
        const element = textareaRef.current;
        const value = element ? element.value : editorRef.current.text;
        const start = element && typeof element.selectionStart === 'number' ? element.selectionStart : value.length;
        const end = element && typeof element.selectionEnd === 'number' ? element.selectionEnd : start;
        applyMarkdownEdit({ text: value.slice(0, start) + markdown + value.slice(end), start: start + markdown.length, end: start + markdown.length });
      }, [addFiles, applyMarkdownEdit]);

      /**
       * Auto-grow the textarea with its content (short notes keep the composer
       * compact). The flex column caps the card and compresses the textarea
       * back into an internal scroller once the content outgrows the column,
       * so long-form writing still scrolls in place.
       */
      const autoGrow = useCallback(() => {
        const element = textareaRef.current;
        if (!element) return;
        element.style.height = 'auto';
        element.style.height = `${Math.min(element.scrollHeight, MAX_EDITOR_HEIGHT)}px`;
      }, []);

      useLayoutEffect(() => {
        autoGrow();
        window.addEventListener('resize', autoGrow);
        return () => window.removeEventListener('resize', autoGrow);
      }, [autoGrow, editor.text, previewMode, composerOpen, narrow]);

      const onEditorKeyDown = useCallback((event) => {
        if ((event.metaKey || event.ctrlKey) && event.key === 'Enter') {
          event.preventDefault();
          void startDraft();
          return;
        }
        if ((event.metaKey || event.ctrlKey) && event.key === 's') {
          // Explicit save: flush now as a history checkpoint (also keeps the
          // browser/webview save dialog away).
          event.preventDefault();
          window.clearTimeout(timerRef.current);
          pendingRef.current = editorRef.current;
          void flush(true);
          return;
        }
        if (event.key === 'Enter' && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey) {
          // Markdown list continuation: Enter on a list line inserts the next
          // prefix; Enter on an EMPTY list item exits the list.
          const element = textareaRef.current;
          if (!element) return;
          const result = continueListOnEnter(element.value, element.selectionStart, element.selectionEnd);
          if (result === null) return;
          event.preventDefault();
          applyMarkdownEdit(result);
          return;
        }
        if ((event.metaKey || event.ctrlKey) && (event.key === 'b' || event.key === 'i')) {
          event.preventDefault();
          wrapSelection(event.key === 'b' ? '**' : '*');
        }
      }, [startDraft, wrapSelection, flush, applyMarkdownEdit]);

      /** ⌘/Ctrl-click opens the URL under the caret without leaving edit mode. */
      const onEditorClick = useCallback((event) => {
        if (!(event.metaKey || event.ctrlKey)) return;
        const area = event.currentTarget;
        const caret = typeof area.selectionStart === 'number' ? area.selectionStart : 0;
        const before = /(\S+)$/.exec(area.value.slice(0, caret));
        const after = /^(\S+)/.exec(area.value.slice(caret));
        const token = (before ? before[1] : '') + (after ? after[1] : '');
        if (/^https?:\/\//i.test(token)) openExternal(token.replace(/[.,;:!?]+$/, ''));
      }, []);

      const sendToChat = useCallback((note) => {
        if (!note) return;
        void (async () => {
          try {
            const full = await fullNoteOf(note);
            if (full.text.trim() === '' && full.attachments.length === 0) return;
            queueComposerText(full.text.trim() === '' ? '' : full.text, full.attachments.map((attachment) => ({
              id: attachment.id,
              name: attachment.name,
              type: attachment.type,
            })));
            sendToConversation();
          } catch (error) {
            setNotice(error instanceof Error ? error.message : String(error));
          }
        })();
      }, [sendToConversation, t]);

      /** Export the given notes; ids travel in a POST body, not the query. */
      const runExport = useCallback((ids) => {
        if (ids.length === 0) return;
        void (async () => {
          try {
            const response = await fetch(API + '/export', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              cache: 'no-store',
              body: JSON.stringify({ ids }),
            });
            await downloadResponse(response, exportFileName('json'));
            setNotice(t('data.exportedSelected') + ' ' + ids.length);
          } catch (error) {
            setNotice(t('data.exportFailed') + ': ' + (error instanceof Error ? error.message : String(error)));
          } finally {
            setSelectMode(false);
            setSelectedIds(new Set());
          }
        })();
      }, [t]);

      /** Copy one note's Markdown text to the clipboard. */
      const copyNoteText = useCallback((note) => {
        if (!note || typeof note.text !== 'string') return;
        void (async () => {
          try {
            const full = await fullNoteOf(note);
            copyText(full.text);
            setNotice(t('note.copied'));
          } catch (error) {
            setNotice(error instanceof Error ? error.message : String(error));
          }
        })();
      }, [t]);

      /** Download one note as a standalone .md file (client-side; no Host round trip). */
      const exportNoteMarkdown = useCallback((note) => {
        if (!note || typeof note.text !== 'string') return;
        void (async () => {
          try {
            const full = await fullNoteOf(note);
            downloadTextFile(full.text, noteMarkdownFileName(full));
            setNotice(t('note.exportedMd'));
          } catch (error) {
            setNotice(error instanceof Error ? error.message : String(error));
          }
        })();
      }, [t]);

      /** Text exit-ramp: every live note as one downloadable Markdown file. */
      const exportMarkdown = useCallback(() => {
        void (async () => {
          try {
            const response = await fetch(API + '/export-md', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              cache: 'no-store',
              // Section labels in the panel's own language; the Host sanitizes
              // and falls back to English when absent.
              body: JSON.stringify({ labels: { title: t('panel.title'), archive: t('archive.title'), empty: t('data.exportEmpty') } }),
            });
            await downloadResponse(response, exportFileName('md'));
            setNotice(t('data.exportedSelected') + ' ' + notes.length);
          } catch (error) {
            setNotice(t('data.exportFailed') + ': ' + (error instanceof Error ? error.message : String(error)));
          }
        })();
      }, [notes.length, t]);

      /**
       * Every note with its attachments. Sent through fetch, not a link: a
       * refusal over 100 MB then comes back as a message naming the way out,
       * where a link would have navigated the panel to the raw error body.
       */
      const exportAll = useCallback(() => {
        void (async () => {
          try {
            // An explicit `all` flag means every note; an empty id list would
            // be refused. Ids travel in a POST body like the selection export,
            // for the same reason.
            const response = await fetch(API + '/export', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              cache: 'no-store',
              body: JSON.stringify({ all: true }),
            });
            await downloadResponse(response, exportFileName('json'));
            setNotice(t('data.exportedSelected') + ' ' + notes.length);
          } catch (error) {
            const reason = error?.status === 413 ? t('data.exportTooLarge') : error instanceof Error ? error.message : String(error);
            setNotice(t('data.exportFailed') + ': ' + reason);
          }
        })();
      }, [notes.length, t]);

      /** Send a single attachment to the composer (attachment-only handoff). */
      const sendAttachmentToChat = useCallback((attachment) => {
        if (!attachment) return;
        setPreview(null);
        queueComposerText('', [{ id: attachment.id, name: attachment.name, type: attachment.type }]);
        sendToConversation();
      }, [sendToConversation]);

      /** Save an attachment into a new note and open it in the composer. */
      const saveAttachmentAsNote = useCallback((attachment) => {
        if (!attachment) return;
        void serializeSave(async () => {
          const saved = await flushBody(true);
          if (!saved) return;
          try {
            const now = Date.now();
            const note = {
              id: newId(),
              text: String(attachment.name || '').replace(/\.[^.]+$/, ''),
              tags: [],
              pinned: false,
              createdAt: now,
              updatedAt: now,
              attachments: [attachment],
            };
            const body = await saveNoteRemote(note);
            applyToNotes(body.note);
            revisionRef.current = Math.max(revisionRef.current, body.revision || 0);
            window.clearTimeout(timerRef.current);
            pendingRef.current = null;
            window.clearTimeout(draftTimerRef.current);
            clearDraft();
            dirtyRef.current = false;
            setConflict(null);
            setPreview(null);
            updateEditor(copyOf(body.note));
            baseRef.current = body.note.updatedAt;
            setSaveState('saved');
            setComposerOpen(true);
          } catch (error) {
            setNotice(error instanceof Error ? error.message : String(error));
          }
        });
      }, [applyToNotes, flushBody, serializeSave, updateEditor]);

      /** Open the preview overlay, remembering siblings for ←/→ navigation. */
      const openPreview = useCallback((attachment, list) => {
        setPreviewList(Array.isArray(list) && list.length > 1 ? list : []);
        setPreview(attachment);
      }, []);

      const toggleSelect = useCallback((id) => {
        setSelectedIds((previous) => {
          const next = new Set(previous);
          if (next.has(id)) next.delete(id);
          else next.add(id);
          return next;
        });
      }, []);

      const toggleSelectMode = useCallback(() => {
        setSelectMode((value) => !value);
        setSelectedIds(new Set());
        setBulkTag('');
      }, []);

      /** Save each selected note with the patch applied; 409s rebase and retry. */
      const patchNotes = useCallback(async (ids, patcher) => {
        await Promise.all(ids.map(async (id) => {
          let target = notes.find((note) => note.id === id);
          for (let tries = 2; tries >= 0; tries -= 1) {
            if (!target) return;
            try {
              const next = patcher(copyOf(target));
              next.updatedAt = Date.now();
              const body = await saveNoteRemote(next, target.updatedAt);
              applyToNotes(body.note);
              revisionRef.current = Math.max(revisionRef.current, body.revision || 0);
              if (editorRef.current.id === id && !dirtyRef.current) {
                updateEditor(copyOf(body.note));
                baseRef.current = body.note.updatedAt;
              }
              return;
            } catch (error) {
              const stored = error?.status === 409 ? error.body?.note : null;
              if (stored && tries > 0) {
                target = stored;
                continue;
              }
              setSaveState('error');
              setNotice(error instanceof Error ? error.message : String(error));
              return;
            }
          }
        }));
      }, [notes, applyToNotes, updateEditor]);

      const bulkAddTag = useCallback(() => {
        const tag = bulkTag.replace(/\s+/g, ' ').trim().slice(0, 32);
        if (tag === '' || selectedIds.size === 0) return;
        setBulkTag('');
        void patchNotes([...selectedIds], (note) => {
          note.tags = note.tags.some((item) => item.toLowerCase() === tag.toLowerCase()) ? note.tags : [...note.tags, tag];
          return note;
        });
        setSelectedIds(new Set());
      }, [bulkTag, selectedIds, patchNotes]);

      const bulkDelete = useCallback(() => {
        const ids = [...selectedIds];
        if (ids.length === 0) return;
        void (async () => {
          await Promise.all(ids.map((id) => deleteNoteRemote(id).catch(() => null)));
          const snapshot = await fetchSnapshot();
          setNotes(sortNotes(snapshot.notes));
          setTrashed(sortByDeleted(snapshot.trashed || []));
          setArchived(sortByArchived(snapshot.archived || []));
          revisionRef.current = snapshot.revision;
          setSelectedIds(new Set());
          setSelectMode(false);
        })();
      }, [selectedIds]);


      /** Stage an import: parse the file and preview the impact for both modes. */
      const stageImport = useCallback(async (fileList) => {
        const file = fileList && fileList[0];
        if (!file) return;
        // Refused by size before it is read: a backup past the Host's budget
        // would otherwise be parsed and uploaded only to be rejected there.
        if (file.size > IMPORT_MAX_BYTES) {
          setNotice(t('data.importTooLarge'));
          return;
        }
        setImporting(true);
        try {
          let document;
          try {
            document = JSON.parse(await file.text());
          } catch {
            setNotice(t('data.importInvalid'));
            return;
          }
          const rawNotes = document !== null && typeof document === 'object'
            && document.format === 'dsh-scratchpad' && Array.isArray(document.notes)
            ? document.notes
            : null;
          // The open view may only hold a summary page; fetch complete id
          // sets before computing the import preview counts.
          const [freshNotes, freshArchived, freshTrash] = await Promise.all([
            fetchSummary({ view: 'notes', limit: 1000 }),
            fetchSummary({ view: 'archive', limit: 1000 }),
            fetchSummary({ view: 'trash', limit: 1000 }),
          ]);
          const liveIds = new Set([...freshNotes.notes, ...freshArchived.notes].map((note) => note.id));
          const trashIds = new Set(freshTrash.notes.map((note) => note.id));
          const documentIds = new Set();
          let newCount = 0;
          let replaceCount = 0;
          let trashedCount = 0;
          if (rawNotes !== null) {
            // The Host keeps at most MAX_IMPORT_NOTES and the first of a repeated id.
            for (const raw of rawNotes.slice(0, MAX_IMPORT_NOTES)) {
              if (raw === null || typeof raw !== 'object' || typeof raw.id !== 'string' || raw.id === '') continue;
              if (documentIds.has(raw.id)) continue;
              documentIds.add(raw.id);
              if (trashIds.has(raw.id)) trashedCount += 1;
              else if (liveIds.has(raw.id)) replaceCount += 1;
              else newCount += 1;
            }
          }
          if (newCount + replaceCount + trashedCount === 0) {
            setNotice(t('data.importInvalid'));
            return;
          }
          // In replace mode the store becomes the backup, so current notes
          // missing from the file are deleted (trash included).
          let removedCount = 0;
          for (const id of new Set([...liveIds, ...trashIds])) {
            if (!documentIds.has(id)) removedCount += 1;
          }
          setSelectMode(false);
          setSelectedIds(new Set());
          setImportPreview({
            document, name: file.name, mode: 'merge',
            newCount, replaceCount, trashedCount, removedCount,
            totalCount: newCount + replaceCount + trashedCount,
            skipped: rawNotes === null ? 0 : Math.max(0, rawNotes.length - MAX_IMPORT_NOTES),
          });
        } finally {
          setImporting(false);
        }
      }, [archived, notes, t, trashed]);

      /** Run the staged import after the user confirms the preview. */
      const confirmImport = useCallback(async () => {
        const staged = importPreview;
        if (!staged) return;
        setImportPreview(null);
        setImporting(true);
        try {
          // Only the notes the Host would keep are sent; the rest stay in the file.
          const backup = staged.skipped > 0 ? { ...staged.document, notes: staged.document.notes.slice(0, MAX_IMPORT_NOTES) } : staged.document;
          const result = await apiJson(`${API}/import`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ mode: staged.mode === 'replace' ? 'replace' : 'merge', document: backup }),
          });
          const snapshot = await fetchSnapshot();
          setNotes(sortNotes(snapshot.notes));
          setTrashed(sortByDeleted(snapshot.trashed || []));
          setArchived(sortByArchived(snapshot.archived || []));
          const current = editorRef.current;
          const fresh = current.id ? snapshot.notes.find((note) => note.id === current.id) : undefined;
          if (fresh && !dirtyRef.current) {
            updateEditor(copyOf(fresh));
            baseRef.current = fresh.updatedAt;
            setSaveState('saved');
          } else if (!fresh && current.id && !dirtyRef.current) {
            // A replace import removed the open note: leave a clean composer
            // instead of an editor bound to a note that no longer exists.
            baseRef.current = 0;
            dirtyRef.current = false;
            setConflict(null);
            updateEditor(emptyEditor());
          }
          revisionRef.current = snapshot.revision;
          // The Host counts what it left out (a malformed note, or one over
          // the text limit): a restore that dropped notes in silence would be
          // worse than one that was refused.
          const leftOut = Number(result.skipped) || 0;
          const keptTrash = Number(result.skippedTrashed) || 0;
          const missing = Number(result.missingAttachments) || 0;
          setNotice(t('data.imported')
            + (leftOut > 0 ? ' · ' + t('data.importSkipped') + ' ' + leftOut : '')
            + (keptTrash > 0 ? ' · ' + t('data.importTrashedKept') + ' ' + keptTrash : '')
            + (missing > 0 ? ' · ' + t('data.importMissing') + ' ' + missing : ''));
        } catch (error) {
          setNotice(`${t('data.importFailed')}: ${error instanceof Error ? error.message : String(error)}`);
        } finally {
          setImporting(false);
        }
      }, [importPreview, t, updateEditor]);

      /**
       * Remove a tag from every note that carries it (409s rebase and retry).
       * Never the private marker: it is cleared one note at a time, by the
       * lock button on that note, so one stray click cannot expose every
       * private note.
       */
      const removeTagEverywhere = useCallback((tag) => {
        if (isPrivateTag(tag)) return;
    const targets = [...notes, ...archived].filter((item) => item.tags.includes(tag));
        if (targets.length === 0) return;
        void (async () => {
          try {
            const result = await bulkTagRemote('remove', tag);
            const snapshot = await fetchSnapshot();
            setNotes(sortNotes(snapshot.notes));
            setTrashed(sortByDeleted(snapshot.trashed || []));
            setArchived(sortByArchived(snapshot.archived || []));
            revisionRef.current = snapshot.revision;
            const current = editorRef.current;
            if (current.id && !dirtyRef.current) {
              const fresh = snapshot.notes.find((note) => note.id === current.id);
              if (fresh) {
                updateEditor(copyOf(fresh));
                baseRef.current = fresh.updatedAt;
              }
            }
            setNotice(t('tags.deletedEverywhere') + ' ' + tag);
            if (selectedTag === tag) setSelectedTag('');
          } catch (error) {
            setNotice(t('tags.deleteFailed') + ': ' + (error instanceof Error ? error.message : String(error)));
          }
        })();
      }, [notes, archived, updateEditor, t, selectedTag]);

      /** Rename a tag on every note that carries it (409s rebase and retry). */
      const renameTagEverywhere = useCallback((tag, nextName) => {
        const target = String(nextName).replace(/\s+/g, ' ').trim();
        setRenamingTag(null);
        // A rename would take the private marker off every note that carries it.
        if (isPrivateTag(tag) || target === '' || target.toLowerCase() === tag.toLowerCase()) return;
        const targets = [...notes, ...archived].filter((item) => item.tags.includes(tag));
        if (targets.length === 0) return;
        if (isPrivateTag(target)) {
          setNotice(t('note.privateFull'));
          return;
        }
        void (async () => {
          try {
            const result = await bulkTagRemote('rename', tag, target);
            const snapshot = await fetchSnapshot();
            setNotes(sortNotes(snapshot.notes));
            setTrashed(sortByDeleted(snapshot.trashed || []));
            setArchived(sortByArchived(snapshot.archived || []));
            revisionRef.current = snapshot.revision;
            const current = editorRef.current;
            if (current.id && !dirtyRef.current) {
              const fresh = snapshot.notes.find((note) => note.id === current.id);
              if (fresh) {
                updateEditor(copyOf(fresh));
                baseRef.current = fresh.updatedAt;
              }
            }
            setNotice(t('tags.renamed') + ' ' + tag + ' → ' + target + ' · ' + (Number(result.changed) || 0));
            if (selectedTag === tag) setSelectedTag(target);
          } catch (error) {
            setNotice(t('tags.renameFailed') + ': ' + (error instanceof Error ? error.message : String(error)));
          }
        })();
      }, [notes, archived, updateEditor, t, selectedTag]);

      const allTags = useMemo(() => {
        if (summaryTags !== null) return summaryTags.map((item) => [item.tag, item.count]);
        const counts = new Map();
        for (const note of notes) {
          for (const tag of note.tags) counts.set(tag, (counts.get(tag) || 0) + 1);
        }
        return [...counts.entries()].sort((left, right) => right[1] - left[1] || left[0].localeCompare(right[0]));
      }, [notes, summaryTags]);

      useEffect(() => {
        if (selectedTag !== '' && !allTags.some(([tag]) => tag === selectedTag)) setSelectedTag('');
      }, [allTags, selectedTag]);

      /** Parsed search box: match terms (quoted phrases stay atomic) + time window. */
      const parsedQuery = useMemo(() => parseQuery(query), [query]);
      // Fold a note's full text once per note object; each keystroke reuses it
      // instead of NFKC-normalizing megabytes of text per search term.
      const foldedTextCacheRef = useRef(new WeakMap());
      const foldNoteText = useCallback((note) => {
        let folded = foldedTextCacheRef.current.get(note);
        if (folded === undefined) {
          folded = foldText(note.text);
          foldedTextCacheRef.current.set(note, folded);
        }
        return folded;
      }, []);
      const termsMatch = useCallback((text, tags, names, foldedText) => {
        if (parsedQuery.terms.length === 0) return true;
        const haystack = foldedText !== undefined ? foldedText : foldText(text);
        return parsedQuery.terms.every((term) => {
          const probe = foldText(term);
          return haystack.includes(probe)
            || (tags || []).some((tag) => foldText(tag).includes(probe))
            || (names || []).some((name) => foldText(name).includes(probe));
        });
      }, [parsedQuery]);

      const visibleNotes = useMemo(() => notes
        .filter((note) => selectedTag === '' || note.tags.includes(selectedTag))
        .filter((note) => (parsedQuery.after === 0 || note.updatedAt >= parsedQuery.after)
          && (parsedQuery.before === 0 || note.updatedAt <= parsedQuery.before))
        .filter((note) => termsMatch(
          note.text,
          note.tags,
          note.attachments.map((attachment) => attachment.name),
          foldNoteText(note),
        )), [notes, parsedQuery, selectedTag, termsMatch, foldNoteText]);

      /** Archive entries matching the search box (text/tags only). */
      const archiveFiltered = useMemo(() => archived
        .filter((note) => (parsedQuery.after === 0 || note.updatedAt >= parsedQuery.after)
          && (parsedQuery.before === 0 || note.updatedAt <= parsedQuery.before))
        .filter((note) => termsMatch(note.text, note.tags, undefined, foldNoteText(note))), [archived, parsedQuery, termsMatch, foldNoteText]);

      const applySummaryMeta = useCallback((body) => {
        if (body.revision !== undefined) revisionRef.current = Math.max(revisionRef.current, body.revision || 0);
        if (body.counts) setViewCounts(body.counts);
        if (Array.isArray(body.tags)) setSummaryTags(body.tags);
        if (typeof body.openTasks === 'number') setOpenTasksTotal(body.openTasks);
      }, []);

      /** Reload the active view (summaries normally, full bodies for search/todos). */
      const reloadCurrentView = useCallback(async () => {
        const parsed = parseQuery(query);
        const full = parsed.terms.length > 0;
        let body;
        if (listView === 'todos') {
          body = await fetchViewPage({ view: 'notes', query, tag: selectedTag, limit: 1000, full: true, todos: true });
          setTodoNotes(sortNotes(body.notes));
        } else if (listView === 'archive') {
          body = await fetchViewPage({ view: 'archive', query, limit: 500, full });
          setArchived(sortByArchived(body.notes));
        } else if (listView === 'trash') {
          body = await fetchViewPage({ view: 'trash', query, limit: 500 });
          setTrashed(sortByDeleted(body.notes));
        } else {
          body = await fetchViewPage({ view: 'notes', query, tag: selectedTag, limit: Math.max(INITIAL_RENDER, notes.length), full });
          setNotes(sortNotes(body.notes));
          setNotesTotal(body.total);
        }
        applySummaryMeta(body);
        setLoadError(false);
        setLoadErrorMessage('');
        return body;
      }, [applySummaryMeta, listView, notes.length, query, selectedTag]);

      /** Fetch the next page of live summaries; falls back to growing the DOM slice. */
      const loadMoreNotes = useCallback(async () => {
        if (notes.length >= notesTotal) {
          setRenderLimit((current) => current + RENDER_STEP);
          return;
        }
        setLoadingMore(true);
        try {
          const body = await fetchViewPage({ view: 'notes', query, tag: selectedTag, limit: INITIAL_RENDER, offset: notes.length });
          setNotes((previous) => {
            const seen = new Set(previous.map((note) => note.id));
            return sortNotes([...previous, ...body.notes.filter((note) => !seen.has(note.id))]);
          });
          setNotesTotal(body.total);
          setRenderLimit((current) => current + RENDER_STEP);
          applySummaryMeta(body);
        } catch (error) {
          setNotice(error instanceof Error ? error.message : String(error));
        } finally {
          setLoadingMore(false);
        }
      }, [applySummaryMeta, notes, notesTotal, query, selectedTag]);

      // Load the active view whenever the panel opens or filters/view change.
      useEffect(() => {
        if (!ready) return undefined;
        const key = `${listView}\u0000${query}\u0000${selectedTag}`;
        if (key === lastFilterKeyRef.current) return undefined;
        lastFilterKeyRef.current = key;
        const requestId = ++filterRequestRef.current;
        const timer = window.setTimeout(() => {
          void (async () => {
            try {
              const body = await reloadCurrentView();
              if (listView === 'notes' && parseQuery(query).terms.length > 0) {
                const archiveBody = await fetchViewPage({ view: 'archive', query, limit: 200, full: true });
                if (requestId === filterRequestRef.current) setArchived(sortByArchived(archiveBody.notes));
              }
              if (requestId === filterRequestRef.current) {
                // Summary responses do not replace the editor; only fresh loads do.
                if (body?.notes && editorRef.current.id === null) setSaveState('idle');
              }
            } catch (error) {
              if (requestId === filterRequestRef.current) {
                setLoadError(true);
                setLoadErrorMessage(error instanceof Error ? error.message : String(error));
              }
            }
          })();
        }, 120);
        return () => window.clearTimeout(timer);
      }, [ready, listView, query, selectedTag, reloadCurrentView]);

      /** Total attachment bytes across all lists (rough disk-usage signal). */
      const attachmentBytes = useMemo(() => [...notes, ...archived, ...trashed].reduce(
        (total, item) => total + item.attachments.reduce((sum, attachment) => sum + (attachment.size || 0), 0),
        0,
      ), [notes, archived, trashed]);

      // The cursor indexes into the live-notes feed; reset it whenever that
      // list changes shape (search, tag filter, view switch). Selection too.
      useEffect(() => {
        setCursorIndex(-1);
        setRenderLimit(INITIAL_RENDER);
        setSelectedIds(new Set());
        setSelectMode(false);
        setBulkTag('');
      }, [query, selectedTag, listView]);

      // The overflow menu closes on outside presses; opening moves focus to its
      // first item so keyboard users land inside the menu.
      useEffect(() => {
        if (!menuOpen) return undefined;
        const onPointer = (event) => {
          if (event.target.closest && event.target.closest('.dsh-sp__menuWrap')) return;
          setMenuOpen(false);
        };
        document.addEventListener('pointerdown', onPointer);
        return () => document.removeEventListener('pointerdown', onPointer);
      }, [menuOpen]);
      useEffect(() => {
        if (menuOpen) menuRef.current?.querySelector('[role="menuitem"]')?.focus();
      }, [menuOpen]);

      // Keep the keyboard cursor visible while it walks the feed.
      useEffect(() => {
        if (cursorIndex < 0) return;
        const timer = window.setTimeout(() => {
          const element = panelRef.current?.querySelector('.dsh-sp__listScroll [data-cursor="true"]');
          if (element) element.scrollIntoView({ block: 'nearest' });
        }, 0);
        return () => window.clearTimeout(timer);
      }, [cursorIndex, ready]);

      // Esc dismisses the import and purge dialogs, leaves the history view,
      // and returns from archive/todos/trash to the main notes list.
      useEffect(() => {
        if (!importPreview && !backupPurge && !snapshotRestore && !historyOpen && listView === 'notes') return undefined;
        const onKeyDown = (event) => {
          if (event.key !== 'Escape') return;
          if (importPreview) setImportPreview(null);
          else if (backupPurge) setBackupPurge(null);
          else if (snapshotRestore) setSnapshotRestore(null);
          else if (historyOpen) setHistoryOpen(false);
          else if (listView !== 'notes') setListView('notes');
          else if (query !== '' && document.activeElement === searchInputRef.current) {
            setQuery('');
            searchInputRef.current?.blur();
          }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
      }, [backupPurge, importPreview, snapshotRestore, historyOpen, listView, query]);

      // ↑/↓ walk the feed, ↵ opens, Esc dismisses. Typing surfaces keep their
      // keys; the search box hands off with ↓/↑ without leaving the box.
      useEffect(() => {
        if (listView !== 'notes') return undefined;
        const onKeyDown = (event) => {
          // ⌘⇧H toggles the history view from anywhere in the panel.
          if ((event.metaKey || event.ctrlKey) && event.shiftKey && (event.key === 'h' || event.key === 'H')) {
            event.preventDefault();
            if (editorRef.current.id) {
              if (historyOpen) setHistoryOpen(false);
              else void openHistory();
            }
            return;
          }
          if (event.metaKey || event.ctrlKey || event.altKey) return;
          if (preview || historyOpen) return;
          const inSearch = event.target === searchInputRef.current;
          if (isEditableTarget(event.target) && !inSearch) return;
          const step = cursorStep(event.key);
          if (step !== 0) {
            if (visibleNotes.length === 0) return;
            event.preventDefault();
            const next = cursorIndex < 0
              ? (step > 0 ? 0 : visibleNotes.length - 1)
              : Math.min(visibleNotes.length - 1, Math.max(0, cursorIndex + step));
            setCursorIndex(next);
            if (next >= renderLimit) setRenderLimit(next + 24);
            return;
          }
          if (event.key === ' ' && selectMode && cursorIndex >= 0 && !isEditableTarget(event.target)) {
            const tag = event.target ? event.target.tagName : '';
            if (tag === 'BUTTON' || tag === 'A') return;
            const note = visibleNotes[cursorIndex];
            if (note) {
              event.preventDefault();
              toggleSelect(note.id);
            }
            return;
          }
          if (event.key === 'Enter' && cursorIndex >= 0 && !isEditableTarget(event.target)) {
            const tag = event.target ? event.target.tagName : '';
            if (tag === 'BUTTON' || tag === 'A') return;
            const note = visibleNotes[cursorIndex];
            if (note) {
              event.preventDefault();
              void openNote(note);
            }
            return;
          }
          if (event.key === 'Escape' && cursorIndex >= 0 && !isEditableTarget(event.target)) {
            setCursorIndex(-1);
          }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
      }, [listView, cursorIndex, renderLimit, visibleNotes, openNote, preview, historyOpen, openHistory, selectMode, toggleSelect]);

      const bulkSend = useCallback(() => {
        const picked = visibleNotes.filter((note) => selectedIds.has(note.id));
        if (picked.length === 0) return;
        void (async () => {
          try {
            const fullNotes = await Promise.all(picked.map((note) => fullNoteOf(note)));
            const attachments = [];
            const parts = [];
            for (const note of fullNotes) {
              if (note.text.trim() !== '') parts.push(note.text.trim());
              for (const attachment of note.attachments) attachments.push({ id: attachment.id, name: attachment.name, type: attachment.type });
            }
            if (parts.length === 0 && attachments.length === 0) return;
            setSelectMode(false);
            setSelectedIds(new Set());
            queueComposerText(parts.join('\n\n---\n\n'), attachments);
            sendToConversation();
          } catch (error) {
            setNotice(error instanceof Error ? error.message : String(error));
          }
        })();
      }, [selectedIds, visibleNotes, sendToConversation, t]);

      /** Open `- [ ]` count across live notes; the badge on the to-dos tab. */
      const openTaskCount = openTasksTotal !== null
        ? openTasksTotal
        : notes.reduce((total, note) => total + collectTasks(note).filter((task) => !task.done).length, 0);
      const todoSource = todoNotes ?? notes;

      /** To-do roll-up groups: one per note that has tasks, newest note first. */
      const todoGroups = useMemo(() => todoSource
        .filter((note) => selectedTag === '' || note.tags.includes(selectedTag))
        .filter((note) => (parsedQuery.after === 0 || note.updatedAt >= parsedQuery.after)
          && (parsedQuery.before === 0 || note.updatedAt <= parsedQuery.before))
        .map((note) => ({
          note,
          tasks: collectTasks(note).filter((task) => termsMatch(task.text)),
        }))
        .filter((group) => group.tasks.length > 0)
        .sort((left, right) => right.note.updatedAt - left.note.updatedAt),
      [todoSource, parsedQuery, selectedTag, termsMatch]);

      // 搜索在主列表无结果时，检查归档里是否有同样的词——防「便签丢了」恐慌。
      // (Top-level hook: conditional placement broke the hooks order → blank panel.)
      const archiveMatches = useMemo(() => {
        if (parsedQuery.terms.length === 0) return [];
        return archived
          .filter((note) => (parsedQuery.after === 0 || note.updatedAt >= parsedQuery.after)
            && (parsedQuery.before === 0 || note.updatedAt <= parsedQuery.before))
          .filter((note) => termsMatch(note.text, note.tags, undefined, foldNoteText(note)));
      }, [archived, parsedQuery, termsMatch, foldNoteText]);

      const statusLabel = (() => {
        if (saveState === 'saving') return t('editor.saving');
        if (saveState === 'saved') return t('editor.saved');
        if (saveState === 'error') return t('editor.saveFailed');
        return '';
      })();

      const toolsBar = h('div', { className: 'dsh-sp__bar' },
        h('button', {
          type: 'button',
          className: 'dsh-sp__iconBtn',
          title: previewMode ? t('editor.edit') : t('editor.preview'),
          'aria-label': previewMode ? t('editor.edit') : t('editor.preview'),
          'aria-pressed': previewMode ? 'true' : 'false',
          onClick: () => setPreviewMode((value) => !value),
        }, previewMode ? h(PencilIcon, null) : h(EyeIcon, null)),
        !previewMode ? h('span', { className: 'dsh-sp__mdGroup', role: 'group', 'aria-label': t('editor.mdGroup') },
          h('button', {
            type: 'button',
            className: 'dsh-sp__mdBtn',
            title: t('editor.bold') + ' (⌘B)',
            'aria-label': t('editor.bold'),
            onClick: () => wrapSelection('**'),
          }, h(BoldIcon, null)),
          h('button', {
            type: 'button',
            className: 'dsh-sp__mdBtn',
            title: t('editor.italic') + ' (⌘I)',
            'aria-label': t('editor.italic'),
            onClick: () => wrapSelection('*'),
          }, h(ItalicIcon, null)),
          h('button', {
            type: 'button',
            className: 'dsh-sp__mdBtn',
            title: t('editor.strike'),
            'aria-label': t('editor.strike'),
            onClick: () => wrapSelection('~~'),
          }, h(StrikethroughIcon, null)),
          h('button', {
            type: 'button',
            className: 'dsh-sp__mdBtn',
            title: t('editor.code'),
            'aria-label': t('editor.code'),
            onClick: () => wrapSelection('`'),
          }, h(CodeIcon, null)),
          h('button', {
            type: 'button',
            className: 'dsh-sp__mdBtn',
            title: t('editor.heading'),
            'aria-label': t('editor.heading'),
            onClick: () => toggleBlock('heading'),
          }, h(HeadingIcon, null)),
          h('button', {
            type: 'button',
            className: 'dsh-sp__mdBtn',
            title: t('editor.ul'),
            'aria-label': t('editor.ul'),
            onClick: () => toggleBlock('ul'),
          }, h(ListIcon, null)),
          h('button', {
            type: 'button',
            className: 'dsh-sp__mdBtn',
            title: t('editor.ol'),
            'aria-label': t('editor.ol'),
            onClick: () => toggleBlock('ol'),
          }, h(ListOrderedIcon, null)),
          h('button', {
            type: 'button',
            className: 'dsh-sp__mdBtn',
            title: t('editor.task'),
            'aria-label': t('editor.task'),
            onClick: () => toggleBlock('task'),
          }, h(TaskIcon, null)),
          h('button', {
            type: 'button',
            className: 'dsh-sp__mdBtn',
            title: t('editor.table'),
            'aria-label': t('editor.table'),
            onClick: insertTable,
          }, h(TableIcon, null))) : null,
        h('button', {
          type: 'button',
          className: 'dsh-sp__iconBtn',
          title: t('editor.image'),
          'aria-label': t('editor.image'),
          onClick: () => imageInputRef.current?.click(),
        }, h(ImageIcon, null)),
        h('button', {
          type: 'button',
          className: 'dsh-sp__iconBtn',
          title: t('editor.file'),
          'aria-label': t('editor.file'),
          onClick: () => fileInputRef.current?.click(),
        }, h(FileIcon, null)),
        h('button', {
          type: 'button',
          className: 'dsh-sp__iconBtn',
          title: t('editor.send'),
          'aria-label': t('editor.send'),
          disabled: editor.text.trim() === '' && editor.attachments.length === 0,
          onClick: () => sendToChat(editor),
        }, h(SendIcon, null)));

      const statusBar = h('div', { className: 'dsh-sp__bar' },
        // Always in the row, "字符 0" included: an invisible left half made the
        // empty editor look like a broken layout. The history button stays
        // hidden until the note has versions, so a new note carries no dead control.
        h('span', { className: 'dsh-sp__charCount' }, t('editor.chars') + ' ' + editor.text.length),
        statusLabel ? h('span', { className: 'dsh-sp__status', 'data-error': saveState === 'error' ? 'true' : 'false' }, statusLabel) : null,
        editor.id && editor.historyCount > 0 ? h('button', {
          type: 'button',
          className: 'dsh-sp__textBtn dsh-sp__chipBtn',
          title: t('history.open') + ' ' + (isMacPlatform() ? '⌘⇧H' : 'Ctrl+⇧H'),
          'aria-label': t('history.open'),
          onClick: () => { void openHistory(); },
        }, t('history.title'), h('span', { className: 'dsh-sp__jotKbd' }, isMacPlatform() ? '⌘⇧H' : 'Ctrl+⇧H')) : null,

        h('span', { className: 'dsh-sp__barSpacer' }),
        h('button', {
          type: 'button',
          className: 'dsh-sp__new',
          title: t('editor.jotHint'),
          onClick: () => { void startDraft(); },
        }, t('editor.jot'), h('span', { className: 'dsh-sp__jotKbd' }, isMacPlatform() ? '⌘↵' : 'Ctrl+↵')));

      const historyDiff = useMemo(() => {
        if (diffHistory === null || !Array.isArray(historyItems)) return null;
        const entry = historyItems.find((item, index) => (item.updatedAt + '-' + index) === diffHistory);
        if (!entry || typeof entry.text !== 'string') return null;
        return diffLines(entry.text, editor.text);
      }, [diffHistory, historyItems, editor.text]);

      const historyBody = h('div', { className: 'dsh-sp__history' },
        h('div', { className: 'dsh-sp__bar dsh-sp__historyBar' },
          h('span', { className: 'dsh-sp__historyTitle' }, t('history.title')),
          h('span', { className: 'dsh-sp__barSpacer' }),
          h('button', {
            type: 'button',
            className: 'dsh-sp__textBtn dsh-sp__chipBtn',
            title: 'Esc',
            onClick: () => setHistoryOpen(false),
          }, t('history.close') + (isMacPlatform() ? ' esc' : ' Esc'))),
        h('div', { className: 'dsh-sp__historyList' },
          historyItems === null
            ? h('span', { className: 'dsh-sp__previewEmpty' }, t('panel.loading'))
            : historyItems.length === 0
              ? h('span', { className: 'dsh-sp__previewEmpty' }, t('history.empty'))
              : historyItems.map((entry, index) => {
                const key = entry.updatedAt + '-' + index;
                // A collapsed row is clamped to four lines, so only the head
                // is worth building; the expanded row shows the whole text.
                const text = toPlainExcerpt(expandedHistory === key ? entry.text : previewText(entry.text)).trim();
                const diffOpen = diffHistory === key;
                return h('div', { key, className: 'dsh-sp__historyItem' },
                  h('div', { className: 'dsh-sp__historyMeta' },
                    h('time', { dateTime: isoTime(entry.updatedAt) }, formatTime(entry.updatedAt)),
                    h('div', { className: 'dsh-sp__historyActions' },
                      h('button', {
                        type: 'button',
                        className: 'dsh-sp__textBtn',
                        'aria-expanded': diffOpen ? 'true' : 'false',
                        onClick: () => setDiffHistory(diffOpen ? null : key),
                      }, diffOpen ? t('history.diffHide') : t('history.diff')),
                      h('button', {
                        type: 'button',
                        className: 'dsh-sp__textBtn',
                        onClick: () => restoreHistoryVersion(entry),
                      }, t('history.restore')))),
                  diffOpen && historyDiff
                    ? h('div', { className: 'dsh-sp__diff' },
                      historyDiff.truncated
                        ? h('div', { className: 'dsh-sp__diffSkip' }, t('history.diffTruncated'))
                        : historyDiff.rows.some((row) => row.kind !== 'same')
                          ? historyDiff.rows.map((row, rowIndex) => (row.kind === 'skip'
                            ? h('div', { key: rowIndex, className: 'dsh-sp__diffSkip' }, '⋯ ' + row.count + ' ' + t('history.diffSkip'))
                            : h('div', { key: rowIndex, className: 'dsh-sp__diffRow', 'data-kind': row.kind },
                              (row.kind === 'add' ? '+ ' : row.kind === 'del' ? '− ' : '  ') + row.text)))
                          : h('div', { className: 'dsh-sp__diffSkip' }, t('history.diffSame')))
                    : h('div', {
                      className: 'dsh-sp__historyText',
                      'data-expanded': expandedHistory === key ? 'true' : 'false',
                      title: t('history.toggle'),
                      onClick: () => setExpandedHistory(expandedHistory === key ? null : key),
                    }, text || t('note.untitled')));
              })));

      const editorBody = historyOpen && editor.id ? historyBody : previewMode
        ? h('div', {
          className: 'dsh-sp__preview',
          role: 'region',
          'aria-label': t('editor.preview'),
        }, editor.text.trim() === ''
          ? h('span', { className: 'dsh-sp__previewEmpty' }, t('editor.emptyPreview'))
          : editor.text.length > MAX_MARKDOWN_RENDER_CHARS
            ? [
              renderMarkdown(editor.text.slice(0, MAX_MARKDOWN_RENDER_CHARS), toggleTask, t('editor.task'), t('editor.copyCode'), parsedQuery.terms),
              h('div', { key: 'preview-truncated', className: 'dsh-sp__previewEmpty' }, t('editor.previewTruncated')),
            ]
            : renderMarkdown(editor.text, toggleTask, t('editor.task'), t('editor.copyCode'), parsedQuery.terms))
        : h('textarea', {
          ref: textareaRef,
          className: 'dsh-sp__textarea',
          value: editor.text,
          placeholder: t('editor.placeholder'),
          'aria-label': t('panel.title'),
          spellCheck: false,
          onChange: onTextChange,
          onPaste,
          onClick: onEditorClick,
          onKeyDown: onEditorKeyDown,
          onBlur: () => { void flush(); },
        });

      // History mode owns the whole card: toolbar, tags and status rows step
      // aside so the version list gets the full height.
      const composerCard = historyOpen && editor.id
        ? h('section', { className: 'dsh-sp__editor' }, historyBody)
        : h('section', {
          className: 'dsh-sp__editor',
          'data-drag': dragging ? 'true' : 'false',
          onDoubleClick: () => {
            // Narrow panels: a double-click on an empty card re-folds the composer.
            if (!narrow) return;
            const current = editorRef.current;
            if (current.text.trim() !== '' || current.attachments.length > 0 || current.tags.length > 0) return;
            setComposerOpen(false);
          },
        },
        toolsBar,
        editorBody,
        editor.attachments.length > 0 ? h('div', { className: 'dsh-sp__tiles' },
          editor.attachments.map((attachment) => h(AttachmentTile, {
            key: attachment.id,
            attachment,
            confirming: confirmRemoveId === attachment.id,
            t,
            onRemove: handleRemoveClick,
            onRename: renameAttachment,
            onOpen: (item) => openPreview(item, editor.attachments),
          }))) : null,
        h('div', { className: 'dsh-sp__tags' },
          // The private tag is not a chip here: the lock button below IS it,
          // pressed or not, so the same flag is never shown twice.
          editor.tags.filter((tag) => !isPrivateTag(tag)).map((tag) => h('span', { key: 'tag-' + tag, className: 'dsh-sp__tag' },
            tag,
            h('button', {
              type: 'button',
              className: 'dsh-sp__tagRemove',
              'aria-label': t('tags.remove') + ': ' + tag,
              title: t('tags.remove'),
              onClick: () => removeTag(tag),
            }, '×'))),
          h('button', {
            type: 'button',
            className: 'dsh-sp__textBtn dsh-sp__chipBtn dsh-sp__privateToggle',
            'aria-pressed': editor.tags.some(isPrivateTag) ? 'true' : 'false',
            title: editor.tags.some(isPrivateTag) ? t('note.privateOff') : t('note.privateOn'),
            onClick: () => markPrivate(!editor.tags.some(isPrivateTag)),
          }, h(LockIcon, null), t('note.private')),
          h('input', {
            className: 'dsh-sp__tagInput',
            value: tagDraft,
            placeholder: t('tags.add'),
            'aria-label': t('tags.add'),
            list: 'dsh-scratchpad-tag-options',
            onChange: (event) => setTagDraft(event.target.value),
            onKeyDown: (event) => {
              if (event.key === 'Enter' || event.key === ',') {
                event.preventDefault();
                commitTag();
              } else if (event.key === 'Backspace' && tagDraft === '' && editor.tags.length > 0) {
                // The private marker has no chip here, so Backspace steps over
                // it: it comes off only through the lock button, never by a
                // keystroke meant for the last ordinary tag.
                removeTag([...editor.tags].reverse().find((tag) => !isPrivateTag(tag)));
              }
            },
          }),
          h('datalist', { id: 'dsh-scratchpad-tag-options' },
            allTags.map(([tag]) => h('option', { key: tag, value: tag })))),
        statusBar,
        conflict ? h('div', { className: 'dsh-sp__conflict', role: 'alert' },
          h('span', null, t('editor.conflict')),
          h('button', {
            type: 'button',
            className: 'dsh-sp__textBtn',
            onClick: resolveOverwrite,
          }, t('editor.conflictOverwrite')),
          h('button', {
            type: 'button',
            className: 'dsh-sp__textBtn',
            onClick: resolveAdopt,
          }, t('editor.conflictAdopt'))) : null,
        h('input', {
          ref: imageInputRef,
          type: 'file',
          accept: 'image/*',
          multiple: true,
          hidden: true,
          onChange: (event) => {
            void addFiles(event.target.files);
            event.target.value = '';
          },
        }),
        h('input', {
          ref: fileInputRef,
          type: 'file',
          multiple: true,
          hidden: true,
          onChange: (event) => {
            void addFiles(event.target.files);
            event.target.value = '';
          },
        }));

      const aboutCard = h('div', { className: 'dsh-sp__about' },
        hint ? h('div', { className: 'dsh-sp__aboutRow' },
          h('kbd', { className: 'dsh-sp__kbd' }, hint), h('span', null, t('shortcut.openShort'))) : null,
        newKbd ? h('div', { className: 'dsh-sp__aboutRow' },
          h('kbd', { className: 'dsh-sp__kbd' }, newKbd), h('span', null, t('shortcut.newShort'))) : null,
        searchKbd ? h('div', { className: 'dsh-sp__aboutRow' },
          h('kbd', { className: 'dsh-sp__kbd' }, searchKbd), h('span', null, t('shortcut.searchShort'))) : null,
        h('div', { className: 'dsh-sp__aboutRow' },
          h('kbd', { className: 'dsh-sp__kbd' }, isMacPlatform() ? '⌘↵' : 'Ctrl+↵'), h('span', null, t('editor.jot'))),
        h('div', { className: 'dsh-sp__aboutRow' },
          h('kbd', { className: 'dsh-sp__kbd' }, isMacPlatform() ? 'Fn' : 'Win H'), h('span', null, t('panel.dictation'))),
        attachmentBytes > 0 ? h('div', { className: 'dsh-sp__aboutRow dsh-sp__aboutFull' },
          h('span', null, t('panel.storage') + ' ' + formatSize(attachmentBytes))) : null,
        h('div', { className: 'dsh-sp__aboutNote' }, t('panel.localData')));

      const feedChildren = [
        loadError ? h('div', { className: 'dsh-sp__notice', role: 'alert' },
          t('panel.loadError') + (loadErrorMessage ? ' (' + loadErrorMessage + ')' : '')) : null,
        offline ? h('div', { className: 'dsh-sp__notice', role: 'status' }, t('panel.offline')) : null,
      ];
      if (!ready) {
        feedChildren.push(h('div', { className: 'dsh-sp__empty' }, t('panel.loading')));
      } else {
        feedChildren.push(trash ? h('div', { className: 'dsh-sp__trash', role: 'status' },
          h('span', null, t('panel.deleted')),
          h('button', { type: 'button', className: 'dsh-sp__textBtn', onClick: undoDelete }, t('panel.undo'))) : null);
        const viewTabs = [
          { key: 'notes', label: t('panel.notesTab'), count: viewCounts ? viewCounts.notes : notes.length },
          { key: 'archive', label: t('archive.title'), count: viewCounts ? viewCounts.archived : archived.length },
          { key: 'todos', label: t('todos.title'), count: openTaskCount },
          { key: 'trash', label: t('trash.title'), count: viewCounts ? viewCounts.trashed : trashed.length },
        ];
        const onTabArrow = (event, key) => {
          if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return;
          event.preventDefault();
          const next = viewTabs[(viewTabs.findIndex((tab) => tab.key === key) + (event.key === 'ArrowRight' ? 1 : viewTabs.length - 1)) % viewTabs.length];
          setListView(next.key);
          event.currentTarget.parentElement.querySelector('[data-view="' + next.key + '"]')?.focus();
        };
        feedChildren.push(h('div', { className: 'dsh-sp__navRow' },
          h('div', { className: 'dsh-sp__segmented', role: 'tablist', 'aria-label': t('menu.views') },
            viewTabs.map((tab) => h('button', {
              type: 'button',
              className: 'dsh-sp__tab',
              role: 'tab',
              'data-view': tab.key,
              'aria-selected': listView === tab.key ? 'true' : 'false',
              tabIndex: listView === tab.key ? 0 : -1,
              'aria-controls': feedIdRef.current,
              onKeyDown: (event) => onTabArrow(event, tab.key),
              onClick: () => setListView(tab.key),
            }, tab.label, h('span', { className: 'dsh-sp__tabCount' }, String(tab.count))))),
          h('span', { className: 'dsh-sp__barSpacer' }),
          h('div', { className: 'dsh-sp__menuWrap' },
            h('button', {
              type: 'button',
              ref: kebabRef,
              className: 'dsh-sp__kebab',
              'aria-haspopup': 'menu',
              'aria-expanded': menuOpen ? 'true' : 'false',
              'aria-label': t('menu.more'),
              onClick: () => setMenuOpen(!menuOpen),
            }, h(KebabIcon, null)),
            menuOpen ? h('div', {
              className: 'dsh-sp__menu', role: 'menu', 'aria-label': t('menu.more'), ref: menuRef,
              onKeyDown: (event) => {
                if (event.key === 'Escape') { event.stopPropagation(); setMenuOpen(false); kebabRef.current?.focus(); return; }
                if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
                event.preventDefault();
                const items = [...menuRef.current.querySelectorAll('[role="menuitem"]')];
                const index = items.indexOf(document.activeElement);
                items[(index + (event.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus();
              },
            },
            h('button', { type: 'button', role: 'menuitem', className: 'dsh-sp__menuItem', title: t('data.exportHint'), onClick: () => { setMenuOpen(false); exportAll(); } }, t('data.exportAll')),
            h('button', { type: 'button', role: 'menuitem', className: 'dsh-sp__menuItem', disabled: importing, title: t('data.importHint'), onClick: () => { setMenuOpen(false); importInputRef.current?.click(); } }, importing ? t('data.importing') : t('data.import')),
            h('button', { type: 'button', role: 'menuitem', className: 'dsh-sp__menuItem', title: t('data.exportMdHint'), onClick: () => { setMenuOpen(false); exportMarkdown(); } }, t('data.exportMd')),
            h('button', { type: 'button', role: 'menuitem', className: 'dsh-sp__menuItem', disabled: importing || restoringSnapshot, title: t('data.restoreSnapshotTitle'), onClick: () => askRestoreSnapshot() }, t('data.restoreSnapshot')),
            h('button', { type: 'button', role: 'menuitem', className: 'dsh-sp__menuItem', disabled: importing, title: t('data.clearBackupsHint'), onClick: () => askClearBackups() }, t('data.clearBackups'))) : null)));
        feedChildren.push(h('div', { className: 'dsh-sp__listHeader' },
          h('span', null, trashView ? t('trash.title') : todoView ? t('todos.title') : archiveView ? t('archive.title') : t('panel.listTitle')),
          h('span', null, String(trashView ? trashed.length : todoView ? openTaskCount : archiveView ? archiveFiltered.length : visibleNotes.length)),
          h('span', { className: 'dsh-sp__headerActions' },
            listView === 'notes' ? h('button', {
              type: 'button',
              className: 'dsh-sp__textBtn dsh-sp__chipBtn',
              onClick: toggleSelectMode,
            }, selectMode ? t('panel.cancelSelect') : t('panel.select')) : null,
            listView === 'notes' && selectMode ? h('button', {
              type: 'button',
              className: 'dsh-sp__textBtn dsh-sp__chipBtn',
              disabled: selectedIds.size === 0,
              title: t('data.exportHint'),
              onClick: () => runExport([...selectedIds]),
            }, t('data.exportSelected') + (selectedIds.size > 0 ? ' ' + selectedIds.size : '')) : null,
            trashView && trashed.length > 0 ? h('button', {
              type: 'button',
              className: 'dsh-sp__textBtn dsh-sp__chipBtn',
              'data-danger': confirmEmpty ? 'true' : 'false',
              title: confirmEmpty ? t('trash.confirmEmpty') : t('trash.emptyAll'),
              'aria-label': confirmEmpty ? t('trash.confirmEmpty') : t('trash.emptyAll'),
              onClick: emptyTrash,
            }, confirmEmpty ? t('trash.confirmEmpty') : t('trash.emptyAll')) : null)));
        if (selectMode) {
          const everyVisible = visibleNotes.length > 0 && visibleNotes.every((note) => selectedIds.has(note.id));
          feedChildren.push(h('div', { className: 'dsh-sp__bulkBar' },
            h('span', { className: 'dsh-sp__status' }, t('panel.selectedCount') + ' ' + selectedIds.size),
            h('button', {
              type: 'button',
              className: 'dsh-sp__textBtn',
              onClick: () => setSelectedIds(everyVisible ? new Set() : new Set(visibleNotes.map((note) => note.id))),
            }, everyVisible ? t('panel.selectNone') : t('panel.selectAll')),
            h('input', {
              className: 'dsh-sp__bulkInput',
              value: bulkTag,
              placeholder: t('tags.add'),
              'aria-label': t('tags.add'),
              onChange: (event) => setBulkTag(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter' || event.key === ',') {
                  event.preventDefault();
                  bulkAddTag();
                }
              },
            }),
            h('button', {
              type: 'button',
              className: 'dsh-sp__textBtn',
              disabled: selectedIds.size === 0 || bulkTag.trim() === '',
              onClick: bulkAddTag,
            }, t('panel.addTag')),
            h('button', {
              type: 'button',
              className: 'dsh-sp__textBtn',
              'data-danger': 'true',
              disabled: selectedIds.size === 0,
              onClick: bulkDelete,
            }, t('note.delete')),
            h('button', {
              type: 'button',
              className: 'dsh-sp__textBtn',
              disabled: selectedIds.size === 0,
              onClick: bulkSend,
            }, t('note.send'))));
        }
        if (allTags.length > 0) {
          // Each tag chip carries its rename and delete tools at rest, faint
          // like the card tools, so they can be found without hunting.
          feedChildren.push(h('div', {
            className: 'dsh-sp__filters',
            role: 'group',
            'aria-label': t('tags.filter'),
          },
          h('button', {
            type: 'button',
            className: 'dsh-sp__filter',
            'data-active': selectedTag === '' ? 'true' : 'false',
            onClick: () => setSelectedTag(''),
          }, t('tags.all') + ' ' + notes.length),
          allTags.map(([tag, count]) => h('span', { key: tag, className: 'dsh-sp__filterTag', 'data-active': selectedTag === tag ? 'true' : 'false' },
            renamingTag === tag ? h('input', {
              type: 'text',
              className: 'dsh-sp__tagRenameInput',
              value: renameValue,
              autoFocus: true,
              'aria-label': t('tags.rename') + ' ' + tag,
              onChange: (event) => setRenameValue(event.target.value),
              onKeyDown: (event) => {
                if (event.key === 'Enter') { event.preventDefault(); renameTagEverywhere(tag, renameValue); }
                if (event.key === 'Escape') { event.preventDefault(); setRenamingTag(null); }
              },
              onBlur: () => renameTagEverywhere(tag, renameValue),
            }) : [
            h('button', {
              type: 'button',
              className: isPrivateTag(tag) ? 'dsh-sp__filter dsh-sp__privateTag' : 'dsh-sp__filter',
              'data-active': selectedTag === tag ? 'true' : 'false',
              title: isPrivateTag(tag) ? t('tags.privateHint') : undefined,
              onClick: () => setSelectedTag(selectedTag === tag ? '' : tag),
            }, ...(isPrivateTag(tag) ? [h(LockIcon, { key: 'lock' })] : []), tag + ' ' + count),
            // A private tag carries no tools: one click here would unmark
            // every private note at once. It comes off per note, with the lock
            // button on the note.
            ...(isPrivateTag(tag) ? [] : [
              h('button', {
                type: 'button',
                className: 'dsh-sp__tagRenameBtn',
                'aria-label': t('tags.rename') + ' ' + tag,
                title: t('tags.rename'),
                onClick: () => { setRenamingTag(tag); setRenameValue(tag); },
              }, h(PencilIcon, { size: 11 })),
              h('button', {
                type: 'button',
                className: 'dsh-sp__tagDel',
                'aria-label': t('tags.deleteTag') + ' ' + tag,
                title: t('tags.deleteTag') + ' ' + tag,
                onClick: () => removeTagEverywhere(tag),
              }, '×')])]))));
        }
        feedChildren.push(h('input', {
          ref: importInputRef,
          type: 'file',
          accept: 'application/json,.json',
          hidden: true,
          onChange: (event) => {
            void stageImport(event.target.files);
            event.target.value = '';
          },
        }));
        const listEmpty = trashView ? trashed.length === 0
          : todoView ? todoGroups.length === 0
          : archiveView ? archiveFiltered.length === 0
          : visibleNotes.length === 0;
        const listArea = [];
        if (listEmpty) {
          listArea.push(h('div', { className: 'dsh-sp__empty' },
            h('span', { className: 'dsh-sp__emptyIcon' },
              h(trashView ? TrashIcon : todoView ? TasksIcon : query.trim() ? SearchIcon : EmptyIcon, trashView ? { size: 34 } : null)),
            h('span', null, trashView ? t('trash.empty') : todoView ? t('todos.empty') : archiveView ? t('archive.empty') : query.trim() ? t('panel.noResults') : t('panel.empty')),
            h('div', { className: 'dsh-sp__emptyActions' },
              !trashView && !todoView && !archiveView && query.trim() !== '' ? h('button', {
                type: 'button',
                className: 'dsh-sp__textBtn dsh-sp__chipBtn',
                onClick: () => setQuery(''),
              }, t('panel.clearSearch')) : null,
              listView === 'notes' && query.trim() !== '' && archiveMatches.length > 0 ? h('button', {
                type: 'button',
                className: 'dsh-sp__textBtn dsh-sp__chipBtn dsh-sp__archiveJump',
                onClick: () => setListView('archive'),
              }, t('panel.archiveMatches') + ' ' + archiveMatches.length) : null)));
        } else if (archiveView) {
          listArea.push(h('div', { className: 'dsh-sp__list' },
            archiveFiltered.map((note) => h(ArchiveCard, {
              terms: parsedQuery.terms,
              key: note.id,
              note,
              query,
              t,
              onRestore: toggleArchive,
              onDelete: deleteArchived,
            }))));
        } else if (trashView) {
          listArea.push(h('div', { className: 'dsh-sp__list' },
            trashed.map((note) => h(TrashCard, {
              key: note.id,
              note,
              t,
              onRestore: restoreNote,
              onDeleteForever: requestDeleteForever,
              confirming: confirmForeverId === note.id,
              retentionDays: runtimeConfig.trashRetentionDays,
            }))));
        } else if (todoView) {
          const groups = todoGroups
            .map((group) => ({
              note: group.note,
              open: group.tasks.filter((task) => !task.done),
              done: group.tasks.filter((task) => task.done),
            }))
            .filter((group) => group.open.length > 0 || group.done.length > 0);
          const renderGroup = (group, part) => h('article', { key: group.note.id + ':' + part, className: 'dsh-sp__note dsh-sp__todoNote' },
            h('button', {
              type: 'button',
              className: 'dsh-sp__todoRef',
              title: t('todos.openNote'),
              onClick: () => { void openNote(group.note); },
            },
            h('span', { className: 'dsh-sp__todoRefText' }, excerptOf(group.note) || t('note.untitled')),
            h('time', { className: 'dsh-sp__noteTime', dateTime: isoTime(group.note.updatedAt) }, formatTime(group.note.updatedAt))),
            group[part].map((task) => h('div', { key: task.lineIndex, className: 'dsh-sp__mdTask' },
              h('input', {
                type: 'checkbox',
                className: 'dsh-sp__mdCheck',
                checked: task.done,
                'aria-label': task.text,
                onChange: () => toggleTaskInNote(group.note, task.lineIndex),
              }),
              h('span', { className: 'dsh-sp__mdTaskText', 'data-done': task.done ? 'true' : 'false' },
                renderInline(task.text, parsedQuery.terms)))));
          if (groups.length > 0) {
            const withOpen = groups.filter((group) => group.open.length > 0);
            const withDone = groups.filter((group) => group.done.length > 0);
            if (withOpen.length > 0) listArea.push(h('div', { className: 'dsh-sp__groupHead' }, t('todos.openGroup')));
            for (const group of withOpen) listArea.push(renderGroup(group, 'open'));
            if (withDone.length > 0) listArea.push(h('div', { className: 'dsh-sp__groupHead' }, t('todos.doneGroup')));
            for (const group of withDone) listArea.push(renderGroup(group, 'done'));
          }
        } else {
          const dayStart = new Date(); dayStart.setHours(0, 0, 0, 0);
          const groupLabel = (ts) => {
            if (ts >= dayStart) return t('group.today');
            if (ts >= dayStart - 86400000) return t('group.yesterday');
            const d = new Date(ts);
            const opts = d.getFullYear() === new Date().getFullYear() ? { month: 'short', day: 'numeric' } : { year: 'numeric', month: 'short', day: 'numeric' };
            return d.toLocaleDateString(undefined, opts);
          };
          const shownNotes = visibleNotes.slice(0, renderLimit);
          const pinnedNotes = shownNotes.filter((note) => note.pinned);
          const dayNotes = shownNotes.filter((note) => !note.pinned);
          const sections = [];
          if (pinnedNotes.length > 0) sections.push({ label: t('group.pinned'), cards: pinnedNotes });
          let currentLabel = null;
          let bucket = null;
          for (const note of dayNotes) {
            const label = groupLabel(note.updatedAt);
            if (label !== currentLabel) {
              bucket = { label, cards: [] };
              sections.push(bucket);
              currentLabel = label;
            }
            bucket.cards.push(note);
          }
          for (const section of sections) {
            listArea.push(h('div', { className: 'dsh-sp__groupHead' }, section.label));
            listArea.push(h('div', { className: 'dsh-sp__list' },
              section.cards.map((note) => h(NoteCard, {
                key: note.id,
                note,
                active: editor.id === note.id,
                cursor: cursorIndex >= 0 && visibleNotes[cursorIndex] === note,
                confirming: confirmId === note.id,
                terms: parsedQuery.terms,
                t,
                selectMode,
                selected: selectedIds.has(note.id),
                onToggleSelect: toggleSelect,
                onOpen: (target) => { void openNote(target); },
                onOpenAttachment: openPreview,
                onCopyText: copyNoteText,
                onExportMd: exportNoteMarkdown,
                onExport: (target) => runExport([target.id]),
                onArchive: toggleArchive,
                onTogglePin: togglePin,
                onRequestDelete: requestDelete,
                onSend: sendToChat,
              }))));
          }
          const remainingNotes = Math.max(visibleNotes.length - shownNotes.length, notesTotal - notes.length);
          if (remainingNotes > 0) {
            listArea.push(h('button', {
              type: 'button',
              className: 'dsh-sp__showMore',
              disabled: loadingMore,
              onClick: () => { void loadMoreNotes(); },
            }, t('panel.showMore') + ' (' + remainingNotes + ')'));
          }
        }
        feedChildren.push(h('div', { className: 'dsh-sp__listScroll', id: feedIdRef.current, role: 'tabpanel' }, listArea));
      }

      return h('div', { className: 'dsh-sp', ref: panelRef, 'data-narrow': narrow ? 'true' : 'false', 'data-compact': compact ? 'true' : 'false', onDrop, onDragOver, onDragLeave },
        h('div', { className: 'dsh-sp__inner' },
          h('header', { className: 'dsh-sp__header' },
            h('div', { className: 'dsh-sp__titles' },
              h('div', { className: 'dsh-sp__titleRow' },
                h('h1', { className: 'dsh-sp__title' }, t('panel.title')),
                hint ? h('kbd', { className: 'dsh-sp__kbd', title: t('shortcut.open') }, hint) : null,
                h('span', { className: 'dsh-sp__version', title: t('panel.version') + ' ' + VERSION }, 'v' + VERSION)),
              h('p', { className: 'dsh-sp__subtitle' }, t('panel.subtitle'))),
            h('div', { className: 'dsh-sp__searchGroup' },
              h('div', { className: 'dsh-sp__searchWrap' },
                h('span', { className: 'dsh-sp__searchIcon' }, h(SearchIcon, { size: 13 })),
                h('input', {
                  ref: searchInputRef,
                  type: 'search',
                  className: 'dsh-sp__search' + (searchKbd ? ' dsh-sp__search--kbd' : ''),
                  value: query,
                  placeholder: t('panel.search'),
                  'aria-label': t('panel.search'),
                  title: searchKbd ? t('shortcut.search') : undefined,
                  onChange: (event) => setQuery(event.target.value),
                }),
                searchKbd ? h('kbd', { className: 'dsh-sp__kbd dsh-sp__kbdIn', title: t('shortcut.search') }, searchKbd) : null)),
            h('button', {
              type: 'button',
              className: 'dsh-sp__new',
              title: t('shortcut.new'),
              onClick: () => { void startDraft(); },
            }, h(PlusIcon, null), t('panel.new'))),
          h('div', { className: 'dsh-sp__cols' },
            listView === 'notes' ? h('div', { className: 'dsh-sp__composerCol' },
              narrow && !composerOpen
                ? h('button', {
                    type: 'button',
                    className: 'dsh-sp__composerFold',
                    onClick: () => setComposerOpen(true),
                  }, h(PlusIcon, null), t('editor.foldNew'), hint ? h('kbd', { className: 'dsh-sp__kbd' }, hint) : null)
                : composerCard,
              aboutCard) : null,
            h('div', { className: 'dsh-sp__feedCol' }, feedChildren)),
          preview ? h(Lightbox, {
            attachment: preview,
            attachments: previewList,
            onNavigate: setPreview,
            t,
            onClose: () => setPreview(null),
            onSend: sendAttachmentToChat,
            onSaveNote: saveAttachmentAsNote,
          }) : null,
          importPreview ? (() => {
            const replaceMode = importPreview.mode === 'replace';
            const newCount = importPreview.newCount || 0;
            const replaceCount = importPreview.replaceCount || 0;
            const trashedCount = importPreview.trashedCount || 0;
            const removedCount = importPreview.removedCount || 0;
            const totalCount = importPreview.totalCount ?? (newCount + replaceCount + trashedCount);
            return h('div', {
              className: 'dsh-sp__modal',
              role: 'dialog',
              'aria-modal': 'true',
              'aria-label': t('data.importConfirm'),
            },
            h('div', { className: 'dsh-sp__modalTitle' }, t('data.importConfirm')),
            h('div', { className: 'dsh-sp__modalFile' }, importPreview.name),
            h('div', { className: 'dsh-sp__segmented', role: 'tablist', 'aria-label': t('data.importMode') },
              h('button', {
                type: 'button',
                role: 'tab',
                className: 'dsh-sp__tab',
                'aria-selected': !replaceMode,
                disabled: importing,
                onClick: () => setImportPreview((previous) => (previous ? { ...previous, mode: 'merge' } : previous)),
              }, t('data.importModeMerge')),
              h('button', {
                type: 'button',
                role: 'tab',
                className: 'dsh-sp__tab',
                'aria-selected': replaceMode,
                disabled: importing,
                onClick: () => setImportPreview((previous) => (previous ? { ...previous, mode: 'replace' } : previous)),
              }, t('data.importModeReplace'))),
            h('div', { className: 'dsh-sp__modalRow' },
              h('span', null, t('data.importFileCount') + ' ' + totalCount)),
            replaceMode
              ? h('div', { className: 'dsh-sp__modalRow' },
                  h('span', null, t('data.importModeReplace') + ' ' + totalCount),
                  removedCount > 0 ? h('span', { className: 'dsh-sp__modalWarn' }, t('data.importRemoved') + ' ' + removedCount) : null)
              : h('div', { className: 'dsh-sp__modalRow' },
                  h('span', null, t('data.importNew') + ' ' + newCount),
                  replaceCount > 0 ? h('span', { className: 'dsh-sp__modalWarn' }, t('data.importReplace') + ' ' + replaceCount) : null,
                  trashedCount > 0 ? h('span', null, t('data.importTrashedKept') + ' ' + trashedCount) : null),
            replaceMode
              ? h('div', { className: 'dsh-sp__modalNote' }, t('data.importReplaceModeHint'))
              : (replaceCount > 0 ? h('div', { className: 'dsh-sp__modalNote' }, t('data.importReplaceHint')) : null),
            !replaceMode && trashedCount > 0 ? h('div', { className: 'dsh-sp__modalNote' }, t('data.importTrashedHint')) : null,
            (importPreview.skipped || 0) > 0 ? h('div', { className: 'dsh-sp__modalNote' }, t('data.importTruncated') + ' ' + importPreview.skipped) : null,
            h('div', { className: 'dsh-sp__bar' },
              h('span', { className: 'dsh-sp__barSpacer' }),
              h('button', {
                type: 'button',
                className: 'dsh-sp__textBtn',
                disabled: importing,
                onClick: () => setImportPreview(null),
              }, t('data.importCancel')),
              h('button', {
                type: 'button',
                className: 'dsh-sp__new',
                disabled: importing,
                onClick: () => { void confirmImport(); },
              }, importing ? t('data.importing') : t('data.importConfirm'))));
          })() : null,
          // Asked for from the menu, never fired from there: removing every
          // snapshot cannot be undone, so the count is stated first.
          backupPurge ? h('div', {
            className: 'dsh-sp__modal',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': t('data.clearBackupsTitle'),
          },
          h('div', { className: 'dsh-sp__modalTitle' }, t('data.clearBackupsTitle')),
          h('div', { className: 'dsh-sp__modalRow' },
            h('span', null, t('data.clearBackupsCount') + ' ' + backupPurge.count)),
          h('div', { className: 'dsh-sp__modalNote' },
            t(backupPurge.count > 0 ? 'data.clearBackupsNote' : 'data.clearBackupsNone')),
          h('div', { className: 'dsh-sp__bar' },
            h('span', { className: 'dsh-sp__barSpacer' }),
            h('button', {
              type: 'button',
              className: 'dsh-sp__textBtn',
              disabled: purging,
              // The menu item that opened this is gone with the menu: land in
              // the question, on the button that does nothing.
              autoFocus: true,
              onClick: () => setBackupPurge(null),
            }, t('data.clearBackupsCancel')),
            h('button', {
              type: 'button',
              className: 'dsh-sp__new',
              disabled: purging || backupPurge.count === 0,
              onClick: () => { void confirmClearBackups(); },
            }, t('data.clearBackupsConfirm')))) : null,
          snapshotRestore ? h('div', {
            className: 'dsh-sp__modal',
            role: 'dialog',
            'aria-modal': 'true',
            'aria-label': t('data.restoreSnapshotTitle'),
          },
          h('div', { className: 'dsh-sp__modalTitle' }, t('data.restoreSnapshotTitle')),
          h('div', { className: 'dsh-sp__modalNote' }, t('data.restoreSnapshotNote')),
          snapshotRestore.length === 0
            ? h('div', { className: 'dsh-sp__modalRow' }, t('data.restoreSnapshotEmpty'))
            : snapshotRestore.map((item) => h('div', { key: item.name, className: 'dsh-sp__modalRow' },
              h('span', null, item.name + ' · ' + item.notes + ' ' + t('data.snapshotCounts')
                + (item.archived > 0 ? ' · ' + item.archived + ' ' + t('data.snapshotArchived') : '')
                + (item.trashed > 0 ? ' · ' + item.trashed + ' ' + t('data.snapshotTrashed') : '')),
              h('span', { className: 'dsh-sp__barSpacer' }),
              h('button', {
                type: 'button',
                className: 'dsh-sp__textBtn',
                disabled: restoringSnapshot,
                onClick: () => { void confirmRestoreSnapshot(item.name); },
              }, t('data.restoreSnapshotConfirm')))),
          h('div', { className: 'dsh-sp__bar' },
            h('span', { className: 'dsh-sp__barSpacer' }),
            h('button', {
              type: 'button',
              className: 'dsh-sp__textBtn',
              disabled: restoringSnapshot,
              autoFocus: true,
              onClick: () => setSnapshotRestore(null),
            }, t('data.clearBackupsCancel')))) : null,
          notice ? h('div', { className: 'dsh-sp__toast', role: 'status', title: t('panel.dismissToast'), onClick: () => setNotice('') }, notice) : null));
    }

    /** Chat selection action: save the selected text as a new note. */
    function SelectionSaveAction({ readText, clearSelection, dismiss, t }) {
      const [state, setState] = useState('idle');
      const timerRef = useRef(0);
      useEffect(() => () => window.clearTimeout(timerRef.current), []);
      const save = async () => {
        if (state === 'saving' || state === 'saved') return;
        const text = typeof readText === 'function' ? readText() : null;
        if (typeof text !== 'string' || text.trim() === '') return;
        setState('saving');
        try {
          const now = Date.now();
          await apiJson(`${API}/notes`, {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({ note: { id: newId(), text: text.trim(), tags: [], pinned: false, createdAt: now, updatedAt: now, attachments: [] } }),
          });
          setState('saved');
          clearSelection?.();
          timerRef.current = window.setTimeout(() => { dismiss?.(); }, 900);
        } catch {
          setState('failed');
          timerRef.current = window.setTimeout(() => setState('idle'), 2500);
        }
      };
      const label = state === 'saving' ? t('selection.saving')
        : state === 'saved' ? t('selection.saved')
          : state === 'failed' ? t('selection.failed') : t('selection.save');
      return h('button', {
        type: 'button',
        className: 'dsh-sp__textBtn',
        disabled: state === 'saving' || state === 'saved',
        onClick: () => { void save(); },
      }, label);
    }

    /** Sidebar panel-row trailing content: open to-do count, non-interactive. */
    function SidebarTodoBadge({ t }) {
      const [count, setCount] = useState(0);
      useEffect(() => {
        let alive = true;
        const refresh = async () => {
          try {
            const body = await apiJson(API + '/summary');
            if (alive) setCount(Number(body.openTasks) || 0);
          } catch {}
        };
        void refresh();
        const timer = window.setInterval(refresh, 30000);
        window.addEventListener('focus', refresh);
        return () => {
          alive = false;
          window.clearInterval(timer);
          window.removeEventListener('focus', refresh);
        };
      }, []);
      if (count <= 0) return null;
      return h('span', { className: 'dsh-sp__trailBadge', title: t('sidebar.openTodos') + ' ' + count }, count > 99 ? '99+' : String(count));
    }

    /** `@` composer source: pick a note to insert its full text into the draft. */
    function createScratchpadInputSource(t) {
      const texts = new Map();
      return {
        trigger: '@',
        name: t('panel.title'),
        order: 50,
        showGroupTitle: true,
        async candidates(_session, request) {
          const raw = String(request?.query || '').trim();
          try {
            const body = await fetchSummary({
              view: 'notes',
              limit: 8,
              full: true,
              ...(raw === '' ? {} : { terms: [raw] }),
            });
            texts.clear();
            return body.notes.map((note) => {
              texts.set(note.id, note.text);
              const title = previewText(note.text).replace(/\s+/g, ' ').trim().slice(0, 60) || t('note.untitled');
              return {
                name: note.id,
                label: title,
                description: note.tags.length > 0 ? note.tags.map((tag) => '#' + tag).join(' ') : undefined,
                icon: 'file',
                hint: t('input.noteHint'),
                value: note.id,
              };
            });
          } catch {
            return [];
          }
        },
        onPick(pick) {
          const text = texts.get(pick.candidate.value);
          return typeof text === 'string' ? { text } : undefined;
        },
      };
    }

    /** Conversation card for scratchpad_* tool calls. */
    function ScratchpadToolView({ toolName, phase, block, openScratchpad, t }) {
      const action = String(toolName || '').replace(/^scratchpad_/, '');
      const labels = {
        list: 'tool.list', search: 'tool.search', read: 'tool.read', create: 'tool.create',
        append: 'tool.append', update: 'tool.update', delete: 'tool.delete', archive: 'tool.archive', attach: 'tool.attach',
      };
      const text = phase === 'result' && Array.isArray(block?.content)
        ? block.content.filter((item) => item && item.type === 'text').map((item) => item.text || '').join('\n')
        : '';
      const failed = phase === 'result' && block?.isError === true;
      const firstLine = text.split('\n').map((line) => line.trim()).find(Boolean) || '';
      const noteId = block?.meta && typeof block.meta === 'object' ? block.meta.noteId : undefined;
      return h('div', { className: 'dsh-sp__toolCard', 'data-state': failed ? 'error' : phase === 'result' ? 'done' : 'running' },
        h('div', { className: 'dsh-sp__toolHead' },
          h('span', { className: 'dsh-sp__toolAction' }, t(labels[action] || 'tool.list')),
          h('span', { className: 'dsh-sp__toolStatus' }, failed ? t('tool.failed') : phase === 'result' ? t('tool.done') : t('tool.running'))),
        firstLine ? h('div', { className: 'dsh-sp__toolLine', title: firstLine }, firstLine.slice(0, 160)) : null,
        h('button', { type: 'button', className: 'dsh-sp__textBtn', onClick: () => { openScratchpad?.(noteId); } }, t('tool.open')));
    }

    return {
      inject: ['slots', 'locale', 'layout'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(NS, 'en', DICTS.en), 'scratchpad: en dictionary');
        ctx.effect(() => ctx.locale.register(NS, 'zh', DICTS.zh), 'scratchpad: zh dictionary');
        ctx.effect(() => {
          if (typeof document === 'undefined') return;
          const tag = document.createElement('style');
          tag.dataset.plugin = '@chaiyahang/dsh-scratchpad';
          tag.dataset.pluginCss = STYLE_ID;
          tag.textContent = CSS;
          document.head.appendChild(tag);
          return () => tag.remove();
        }, 'scratchpad: panel styles');

        const t = ctx.locale.bind(NS);

        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: PANEL_ID,
          order: PANEL_ORDER,
          label: () => t('panel.title'),
          locale: NS,
        }, PanelIcon));

        ctx.slots.inject('main', () => ctx.slots.register({
          name: 'main',
          key: PANEL_ID,
          locale: NS,
          inject: () => ({
            t,
            sendToConversation: () => ctx.layout.selectPanel('conversation'),
            shortcutHint: () => activeShortcutHints.open,
            newHint: () => activeShortcutHints.new,
            searchHint: () => activeShortcutHints.search,
          }),
        }, PanelPage));

        // Optional docked right-sidebar view: the same panel beside the chat.
        ctx.inject(['sidebarRightTabs', 'sidebarRight'], (scoped) => {
          try {
            const tabs = scoped.get('sidebarRightTabs');
            if (tabs && typeof tabs.register === 'function') {
              scoped.effect(() => tabs.register({
                id: RIGHT_TAB_ID,
                kind: 'scratchpad',
                title: () => t('panel.title'),
                guide: [{
                  id: 'scratchpad',
                  order: 60,
                  title: () => t('panel.title'),
                  description: () => t('panel.subtitle'),
                }],
              }), 'scratchpad: right sidebar tab type');
            }
            scoped.effect(() => ctx.slots.inject('sidebar.right.pane.tab', () => ctx.slots.register({
              name: 'sidebar.right.pane.tab',
              key: RIGHT_TAB_ID,
              locale: NS,
              inject: () => ({
                t,
                sendToConversation: () => ctx.layout.selectPanel('conversation'),
                shortcutHint: () => activeShortcutHints.open,
                newHint: () => activeShortcutHints.new,
                searchHint: () => activeShortcutHints.search,
              }),
            }, PanelPage)), 'scratchpad: right sidebar tab body');
          } catch (error) {
            scoped.logger?.warn?.('scratchpad: right sidebar tab unavailable: ' + (error instanceof Error ? error.message : String(error)));
          }
        });

        // DSH 0.4.1 integration: save selected chat text as a note, and show
        // the open to-do count at the end of the Scratchpad sidebar row.
        ctx.slots.inject('conversation.chat.selection-actions', () => ctx.slots.register({
          name: 'conversation.chat.selection-actions',
          id: 'scratchpad-save-selection',
          order: 20,
          locale: NS,
          inject: () => ({ t }),
        }, SelectionSaveAction));

        ctx.slots.inject('sidebar.panellist.trailing', () => ctx.slots.register({
          name: 'sidebar.panellist.trailing',
          id: PANEL_ID,
          order: -1,
          locale: NS,
          inject: () => ({ t }),
        }, SidebarTodoBadge));

        // Custom conversation cards for every scratchpad tool call.
        for (const toolName of SCRATCHPAD_TOOL_NAMES) {
          ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
            name: 'tool.call.toolview',
            key: toolName,
            locale: NS,
            inject: () => ({ t, openScratchpad: () => { ctx.layout.selectPanel(PANEL_ID); } }),
          }, ScratchpadToolView));
        }

        // The panel cannot reach the composer directly; this session seat places
        // the text the panel queued before switching panels.
        ctx.slots.inject('conversation.input.left', () => ctx.slots.register({
          name: 'conversation.input.left',
          id: 'scratchpad-composer-bridge',
          order: 1000,
          inject: () => ({ sessions: ctx.get('sessions'), getSessions: () => ctx.get('sessions'), t }),
        }, ComposerHandoffBridge));

        // Composer integrations: /note opens the panel, @<note> inserts
        // the selected note's full text into the draft.
        ctx.inject(['commandUi'], (scoped) => {
          try {
            const commands = scoped.get('commandUi');
            if (commands && typeof commands.register === 'function') {
              scoped.effect(() => commands.register({
                name: 'note',
                label: () => t('command.note'),
                description: () => t('command.noteDesc'),
                available: () => true,
                ui: { kind: 'action', run: () => { ctx.layout.selectPanel(PANEL_ID); } },
              }), 'scratchpad: /note command');
            }
          } catch (error) {
            scoped.logger?.warn?.('scratchpad: /note command unavailable: ' + (error instanceof Error ? error.message : String(error)));
          }
        });
        ctx.inject(['inputTriggers'], (scoped) => {
          try {
            const sources = scoped.get('inputTriggers');
            if (sources && typeof sources.registerSource === 'function') {
              scoped.effect(() => sources.registerSource(createScratchpadInputSource(t)), 'scratchpad: @note source');
            }
          } catch (error) {
            scoped.logger?.warn?.('scratchpad: @note source unavailable: ' + (error instanceof Error ? error.message : String(error)));
          }
        });

        // In-app shortcuts. Registration is optional: a host without the
        // shortcuts service simply has no bindings and the panel still works.
        ctx.inject(['shortcuts'], (scoped) => {
          try {
            const shortcuts = scoped.get('shortcuts');
            if (!shortcuts || typeof shortcuts.register !== 'function') return;
            scoped.effect(() => {
              const openPanel = () => {
                markScratchpadFocus();
                ctx.layout.selectPanel(PANEL_ID);
              };
              const startNew = () => {
                markScratchpadNew();
                ctx.layout.selectPanel(PANEL_ID);
              };
              const focusSearch = () => {
                markScratchpadSearch();
                ctx.layout.selectPanel(PANEL_ID);
              };
              const candidates = [
                ...shortcutCandidates(OPEN_SHORTCUTS, t, openPanel),
                ...shortcutCandidates(NEW_SHORTCUTS, t, startNew),
                ...shortcutCandidates(SEARCH_SHORTCUTS, t, focusSearch),
              ];
              const result = registerShortcutGroups((definition) => shortcuts.register(definition), candidates);
              for (const failure of result.failures) {
                scoped.logger?.warn?.('scratchpad: shortcut ' + failure.candidate.definition.id + ' unavailable: ' + (failure.error instanceof Error ? failure.error.message : String(failure.error)));
              }
              for (const candidate of result.registered) activeShortcutHints[candidate.slot] = candidate.hint;
              return () => {
                for (const dispose of result.disposers) {
                  try {
                    dispose();
                  } catch {}
                }
                for (const candidate of result.registered) activeShortcutHints[candidate.slot] = '';
              };
            }, 'scratchpad: shortcuts');
          } catch (error) {
            scoped.logger?.warn?.('scratchpad: shortcut registration failed: ' + (error instanceof Error ? error.message : String(error)));
          }
        });
      },
    };
  },
});
