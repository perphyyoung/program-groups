# AGENTS.md

[跨项目通用规则.md](../pbp/跨项目通用规则.md)，通读并理解后，输出："已通读并理解了跨项目通用规则，后续严格遵守。"

## 项目规则

- 当前项目的框架为 electron，跨项目通用规则中的 tauri/rust 部分可忽略
- 不要自动执行 pnpm release
- 跑 e2e 前必须先过 lint 和 type-check：`pnpm lint && pnpm type-check` 通过后才跑 `pnpm e2e`
- 临时文件写入 temp 目录，git 会忽略；评估后认为后续还会用到的脚本，移入 scripts 目录，纳入版本管理

## 教训

- Electron IPC 参数必须是可结构化克隆的纯数据：禁止把 `ref` / `reactive` 的深层代理对象或数组直接传给 `ipcRenderer.invoke`，先复制成纯值（如 `[...ids]`）或 `toRaw`；报错特征为 `An object could not be cloned.`，该问题已多次出现
- Edit 的 old_string 是「将被删除的原文」，不是定位锚：插入内容时 new_string 必须包含 old_string 原文再加新增；把接口头一行当锚点、new_string 只写新增，会清掉整个接口体（ScanProgress 被清空一次）。多文件快速连发编辑时，每条 Edit 提交前自查：old_string 是否与文件现状逐字一致、new_string 是否完整保留不该动的部分
- 删除 / 改名标识符前先 `rg` 全部引用点再动手；import 行照抄文件原文，不凭记忆重写（createShortcuts 单复数、fixtures 的 target 孤立引用都由此而来）
- Write 新文件前规划好完整结构，import 全部放顶部；不要写完再用 Edit 补 import
- 改产品默认行为（如默认栏）后，立即 `rg` 排查受影响的调用方与用例；不要等 e2e 失败才暴露
- 排障（测试失败、崩溃、数据不一致）先加日志/打点拿事实，禁止纯推理猜测下结论；一次跑不通就继续加打点，直到日志给出直接证据。用户多次强调过

## 编辑顺序

- 同一文件禁止在同一条消息里并行发起多个编辑；一次只改一处。
- 大文件用局部 Edit，禁止整文件 Write。
- 不同文件可以并行；同文件按「读取 → 单点编辑 → 读取确认」串行。
- 编辑阶段不要过长：每完成一组文件先输出状态，再继续。
- old_string 不匹配时先读文件，不猜、不重试同一串。

## 明确取舍

- 不做注册表扫描：本机实测 637 个卸载表项中可用启动 104 个，其中 99 个开始菜单已有；App Paths 169 项也没有超出 `start + store` 的真实应用。注册表只带来运行库、系统组件、安装器与辅助进程噪声，收益不抵成本；无快捷方式的应用由手动添加 exe 兜底。
- 不做网格视图：整理场景列表视图更合适，不需要在列表与网格之间切换，应用统一用列表展示。
- 不做双击启动：启动固定在行尾「启动」与行右键菜单；双击只选中，Enter / Space 切换选中。
- 右键菜单只在行上：固定「启动 / 打开目标路径 / 打开链接路径」，路径缺失置灰；备注输入框内保留系统右键菜单。
- 拖拽归组只从行首握把发起：整行不设 `draggable`，避免与行内按钮、文本选择冲突。
- 分组操作收进行尾「⋯」菜单：重命名 / 删除共用原生 `<dialog>`，点击遮罩不关闭；不做行内改名、不做输入组名二次确认。
- 分组排序：手动排序下仅行首握把可拖，插入线提示落点；名称 / 创建顺序只改变展示，不覆盖 `groups.sort`；正/倒序全局持久化，手动倒序拖拽按可见顺序反写。
- 应用分类：`status` 只表示 `active / missing`；`source` 表示 `start / store / green`。开始菜单只收录目标存在的 exe，非 exe、坏链接、重复项静默跳过；卸载器、帮助、更新器、安装器等常见非主体应用自动进入已忽略「开始菜单自动忽略应用」，允许误伤，行尾可「取消忽略」；`entry_type` 列保留但当前恒为 `app`。Store 收 `SignatureKind` 为 `Store` / `Developer` 的应用，其他打包应用进已忽略「Store 自动忽略应用」。绿色软件由用户在设置页选择目录（最多 5 个），扫描最多 3 层、单目录最多 1000 个 `.exe`，跳过符号链接，不做名称过滤；不想要的应用手动忽略，移除目录需确认并硬删该目录下应用。
- 缺失应用是用户可清理的数据库记录：支持逐个 / 批量 / 全部硬删，同时删除分组归属与备注；不删除磁盘文件，删除前必须确认。
- 开始菜单扫描根目录是 `Start Menu` 本身，不是 `Start Menu\Programs`：根级 `.lnk`（如 SumatraPDF）必须纳入，`Programs` 子目录递归覆盖。
- 图标提取与扫描分离：扫描只读 `<data>/icons` 已有缓存，不提取图标；提取只在设置页手动触发，只区分增量与全量，固定处理 start / store / green 三个来源，不再是用户可选项；图标统一用 Windows Shell `IShellItemImageFactory` 批量提取（start 用 IconLocation / 目标 exe，green 用 exe，store 用 `shell:AppsFolder\<AUMID>`），Shell 失败才回退清单 Logo / `app.getFileIcon`。
- 行组件命名：通用布局用 `RowLayout`，领域行用 `AppRow` / `IgnoredShortcutRow` / `ManualIgnoredAppRow`，不再使用 `ListRow` / `AppListRow`。

## 文档分工

- AGENTS.md：项目约束、明确取舍与文件分工；不记录实现细节。
- design.md：界面与交互规则，包括布局、状态、文案位置、键盘与备注行为。
- pg起步方案.md：MVP 范围、架构、SQLite 表、IPC、验收标准与实现状态。
- 算法设计.md：扫描、过滤、去重等算法规则；不记录 UI。
- 通用语言.md：界面、数据与提示文案术语；不记录实现。
- e2e/e2e-readme.md：e2e 文件覆盖范围与测试约定。
- 竞品调研.md：外部参考与调研记录，不作为实现依据。
- 日志使用说明.md：日志位置、级别、打点约定与排查入口。
- todo.md：仅临时进度；完成后把规则迁入上述文档，提醒用户清空。
