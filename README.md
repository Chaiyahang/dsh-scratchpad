# 便签 · DSH Scratchpad

[![test](https://github.com/Chaiyahang/dsh-scratchpad/actions/workflows/test.yml/badge.svg)](https://github.com/Chaiyahang/dsh-scratchpad/actions/workflows/test.yml)
[![npm](https://img.shields.io/npm/v/@chaiyahang/dsh-scratchpad)](https://www.npmjs.com/package/@chaiyahang/dsh-scratchpad)
[![npm downloads](https://img.shields.io/npm/dt/@chaiyahang/dsh-scratchpad)](https://www.npmjs.com/package/@chaiyahang/dsh-scratchpad)
[![license](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)

给 DeepSeek Harness 的左栏便签插件：随手记、边写边存，Agent 也能读写。

要求 DSH `>=0.2.1-rc.2`；版本变化见 [CHANGELOG](CHANGELOG.md)。

## 功能

- **双栏布局**：左栏输入、右栏便签流；长文在输入区内滚动，窄窗口自动单栏
- **左侧栏入口**：点击打开便签面板，`⌘⇧S` 唤起聚焦，`⌘⇧N` 直接新建，`⌘⇧F` 聚焦搜索
- **多条便签**：边写边存、置顶、搜索、删除二次确认，删错 7 天内可撤销，回收站可随时恢复或彻底删除
- **归档**：做完但想留着的便签移出主列表，可搜索、永不过期，随时恢复
- **待办聚合**：所有便签里的 `- [ ]` 任务汇总到一个「待办」视图，就地勾选写回原便签
- **版本历史**：每条便签在 Host 端保留最近 10 版正文，误改一键恢复；任一版本可与当前编辑内容逐行对比（客户端计算，长文本自动折叠/降级）
- **富文本粘贴**：从网页/文档复制的 HTML 粘贴时自动转成 Markdown（含表格）
- **附件**：图片/文件，支持选择、拖拽、粘贴；图片与 PDF 预览，文本类附件只读预览（最多前 200 KB），其他文件下载
- **单条便签出口**：卡片工具行可一键复制正文，或导出为独立 `.md` 文件
- **Markdown 预览**：标题、强调、代码、列表、引用，链接可点击；`- [ ]` 待办可勾选并写回原文
- **发送到对话**：一键送入当前输入框，图片/文件作为真实附件一并带上
- **标签**：最多 12 个/条，列表按标签筛选
- **导入导出**：单个 JSON（附件以 base64 内嵌），导入为合并语义
- **每日快照**：Host 每天自动备份全部便签与附件（硬链接，几乎零拷贝），保留最近 7 份；导入与清空回收站前额外快照。需要彻底抹除时，「⋯」菜单里的「清除所有备份」一次删光全部快照（见「数据与限制」）
- **Agent 工具**：`scratchpad_list / search / read / create / append / update / delete / archive / attach`

## 安装

从 npm（**web** / **desktop** 是常见 profile 名，按需替换）：

```bash
dsh plugin --profile web add @chaiyahang/dsh-scratchpad@latest
dsh plugin --profile desktop add @chaiyahang/dsh-scratchpad@latest
```

从 GitHub（跟随默认分支）：

```bash
dsh plugin --profile web add github:Chaiyahang/dsh-scratchpad
dsh plugin --profile desktop add github:Chaiyahang/dsh-scratchpad
```

或让插件管理器安装本地目录：`plugin_manager install_bundle /路径/到/dsh-scratchpad`。装完刷新页面。

> 从本地 `link:` 安装切换到 npm 时，`pnpm add <包名>` 会保留原来的 link；请用上面的 `@latest`，或先 `dsh plugin --profile web remove @chaiyahang/dsh-scratchpad`（或 `desktop`）再安装。

## 使用

| 操作 | 方式 |
|---|---|
| 唤起 | `⌘⇧S` / 点击左栏「便签」 |
| 新建 | 「新建便签」或 `⌘/Ctrl + Enter` |
| 标签 | 编辑器下方输入，回车/逗号确认，Backspace 删最后一个普通标签；旁边的「私密」按钮一键切换是否对 Agent 可见（私密标记只能用这个按钮、逐条取消） |
| 预览 | 工具栏「预览」，勾选待办会写回 `- [x]`；代码块一键复制 |
| 发到对话 | 卡片纸飞机，或编辑器「发到对话」 |
| 语音输入 | 编辑器聚焦时用系统听写或输入法语音（macOS：按住/连按 Fn；Windows：`Win+H`），说话即入文 |
| 归档 | 卡片工具行归档按钮，或列表头部「归档」入口；恢复到便签一键回填 |
| 按时间找 | 搜索框支持 `after:7d`、`after:2026-11-01`、`before:30d` 等时间过滤 |
| 备份 | 列表右上「导出 / 导入」；另有每日自动快照，「⋯」菜单里的「清除所有备份」可一次删光全部快照 |
| 待办 | 列表头部「待办」入口，汇总全部 `- [ ]` 任务，勾选写回原文 |
| 导出 MD | 列表头部「导出 MD」，全部便签合并为一个 Markdown 文件（文本出口，不含附件）；单条便签用卡片工具行的 Markdown 图标导出 `.md`，或用复制图标复制正文 |
| 历史对比 | 编辑器「历史版本」里点「对比」，把该版本与当前编辑内容逐行对比（`+` 新增、`−` 删除、`⋯ N 行未变化` 折叠） |

## Agent 工具

| 工具 | 用途 |
|---|---|
| `scratchpad_list` | 列出便签，按文本/标签过滤 |
| `scratchpad_search` | 关键词搜索（AND 语义），返回命中上下文片段 |
| `scratchpad_read` | 读正文、标签与附件绝对路径；长便签分段返回（每段 ≤2 万字符），段尾写明下一段的 `offset` |
| `scratchpad_create` | 新建（可带标签、置顶） |
| `scratchpad_append` | 追加一段 |
| `scratchpad_update` | 重写正文（不可为空），可选替换标签 |
| `scratchpad_delete` | 移入回收站（7 天内可在面板恢复），到期连同附件清理 |
| `scratchpad_archive` | 归档 / 取消归档（`unarchive: true`），归档便签可搜索但不在主列表 |
| `scratchpad_attach` | 把本地文件挂进便签：复制进 store、原文件不动；图片/PDF/文本可预览，≤25 MB。仅限绝对路径的常规文件；凭据与密钥存放路径（`.ssh`、`.env`、`*.pem` 等）会被拒绝 |

私密笔记：编辑器标签行里的「私密」按钮一键切换（存储上就是 `私密` / `private` 标签，手打标签同样有效）。设为私密后所有 Agent 工具都看不到这条便签：列表、搜索都没有它，按 id 读写则得到一句不引用正文的拒绝，直到取消私密。工具引用的便签正文会包在带随机后缀的标签里，并声明为数据而非指令——这是防误读，不是权限边界。

## 数据与限制

- 数据在 `~/.dsh/scratchpad/`（`notes.json` + `files/`），不经过外部网络；卸载不清除。文件权限为 `0600`、目录 `0700`，仅当前用户可读
- 每次写入前自动轮转 `notes.json.bak`；文件**解析失败**时自动留档为 `notes.json.corrupt-*` 并从备份恢复。权限不足、文件被占用这类读错误不会被当成损坏——文件原地不动，请求报错，下次再试
- 每天自动快照到 `snapshots/`（附件硬链接），保留最近 7 份；导入合并与清空回收站前也会强制快照，误操作可从快照手动找回
- 每条便签保留最近 10 版正文历史（`history.json`，仅本机、不随导出带出）；彻底删除便签会同时清除其历史。历史面板的「对比」在客户端把所选版本与当前编辑内容逐行比较，不发送额外请求
- 附件响应按内容哈希缓存一天（`private` + ETag）：重复预览只花一次本地协商，彻底删除后浏览器也不会继续用缓存里的旧副本
- 归档便签不过期、不参与自动清理；Markdown 导出为文本出口，附件完整备份仍走 JSON 导出
- 图片直接预览；PDF 内嵌预览；文本类附件（`text/*`、JSON/XML/YAML 以及 `.md` `.txt` `.csv` `.log` 常见代码扩展名）以纯文本只读预览，最多读取前 200 KB 并提示已截断；其他附件一律下载，不在浏览器内打开
- 附件是真实文件，Agent 读取时拿到绝对路径，也能用 `scratchpad_attach` 把本地文件挂进便签（复制进 `files/`，原文件不动）；凭据与密钥存放路径（`.ssh`、`.env`、`*.pem` 等）会被拒绝，需要时请自行拖入面板；Markdown 渲染不执行 HTML
- 两条便签可以共享同一个附件文件（「存为便签」）；只有最后一条引用它的便签被删除后，文件才会移除
- 单条便签正文上限 100 万字符：贴一段大日志进来不会被拦；超限的保存会被明确拒绝而不是静默截断（更长的内容请用文件附件）；已超限的旧便签可以编辑，但不能变长
- 列表卡片、待办摘要和历史行只取正文开头作预览，便签再长也不拖慢列表和编辑时的重渲染。已知限制：几十万字以上的便签在编辑器里打字会有可感知的延迟，这是浏览器排版超大文本框的固有开销；阅读、搜索、发送不受影响
- Agent 的 `scratchpad_read` 不会把一条长便签一次性塞进模型上下文：每次最多返回 2 万字符（尽量在换行处断开），段尾写明下一段的 `offset`；`scratchpad_search` 仍是长便签里找内容的更快方式
- web 与 desktop 同时打开共享同一数据目录：写入持有 `notes.json.lock` 互斥锁、写前再检测另一进程的改动，便签不会相互覆盖（进程崩溃残留的锁 15 秒自动失效，且只由创建者释放，移除陈锁另经一把锁串行化；锁等待超 5 秒自动降级为仅检测并告警）。上传与导入的文件先写入 `staging/`，在锁内才移入 `files/`，另一进程的孤儿清扫不会把还没挂到便签上的文件当成孤儿删掉（中断遗留的暂存文件一小时后回收）。版本历史与待上传列表同样按文件指纹校验后重读，双开时不再互相覆盖
- 未保存进便签的上传记录在 `pending-uploads.json`，Host 重启后草稿附件仍可预览；被便签引用、24 小时过期或文件删除时自动回收
- UI 保存会检测其他改动（另一窗口或 Agent）：冲突时面板让用户选择「保留我的版本 / 改用已保存版本」，不会静默覆盖；Agent 工具之间仍是最后写入优先
- 删除为软删除：面板立即隐藏，7 天后连同附件文件一并清理；面板内「回收站」可查看、恢复或彻底删除，Agent 的删除同样可在此期间撤销
- 清空一条已保存便签的正文等同于删除：它进入回收站并可在 8 秒内撤销，只有从未保存过的空白草稿会被直接丢弃。对仍在列表中的便签请求永久删除时，服务端一律降级为软删除——有内容的便签只能经回收站彻底删除
- 导入只有合并模式；数据仅本机，不跨设备同步
- 导入同样受上限约束：正文超过 100 万字符的便签会被跳过，并在完成提示里写明跳过了几条；一次导入最多 5000 个附件，超出则整批拒绝。把备份导回已有便签时，版本历史文件只重写一次（此前每替换一条重写一次，几百条便签要卡上数秒到数分钟）
- 「清空回收站」与「彻底删除」只把便签移出 store：操作前的快照（最多 7 份）和 `notes.json.bak` 仍留有正文与附件，面板会在提示里说明。需要彻底抹除时，用右上「⋯」菜单里的「清除所有备份」：确认后（弹窗写明将删除几份快照、无法撤销）删除全部快照，并把 `notes.json.bak` 换成当前文档的副本——恢复能力保留、旧内容消失。便签本身不受影响；`*.corrupt-*` 留档（解析失败时保存的原始字节）不动。顺序是先清空回收站再清除备份：回收站里仍有的便签会随下一次快照重新出现；清除后的下一次清扫会重新做当天的快照。带日期的快照目录一定是完整的——快照先建在临时目录里，建完才以日期命名，建到一半被打断（崩溃、另一进程清除备份）不会留下残缺的快照
- Agent 挂载或导入进来的图片原本没有缩略图，列表里每张卡片都要解码原图；面板现在会自动补一张并交回 Host 保存。缩略图按缓存处理：不改动便签的正文和更新时间，列表顺序不变
- composer 不接受附件时（子会话、类型不支持等），附件名会以文本形式保留

## 开发与发布

```bash
node --check index.js && node --check client.js
npm test
```

打 `v*` tag 推送后，`.github/workflows/publish.yml` 通过 npm Trusted Publishing（OIDC）自动发布，并以 CHANGELOG 对应版本段落为 notes 创建 GitHub Release；首次启用需在 npm 包设置登记仓库与工作流，并设置仓库变量 `NPM_TRUSTED_PUBLISHING=true`。

## 链接

- 仓库：https://github.com/Chaiyahang/dsh-scratchpad
- 发布：https://github.com/Chaiyahang/dsh-scratchpad/releases
- 问题：https://github.com/Chaiyahang/dsh-scratchpad/issues
- 市场：已收录于 [awesome-dsh-plugin](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin)（[收录 PR](https://github.com/awesome-dsh-plugin/awesome-dsh-plugin/pull/9722)）和 [dshopen](https://github.com/polang233/dsh-plugin-index/issues/73)

MIT
