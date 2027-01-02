---
section_aliases:
  工作台入口与页签切换: [React, app/src, 导出, ReviewStage]
  首次打开与新手引导: [onboarding, tour, 跳过引导, 重看引导, 裁切打标]
  操作提示与二次确认: [ConfirmDialog, 确认框, 确认弹窗, window.confirm, 原生弹窗]
  未保存的草稿与快捷键: [useReviewKeys, guardDraft, 切图, beforeunload]
  状态栏、任务进度与错误详情: [Toast, 通知, 浮动提示, 任务失败, /api/job]
  打开或切换数据集: [已有数据集, 全部分组, 继续工作, /api/datasets/open, handleDatasetChange]
  导入图片与选择目录: [角色名称必填, 角色补全, identity, selectDatasetDirectory, select-directory, 数据集目录, 接入, /api/datasets/import]
  导入类型与包含子目录: [递归遍历, 图片 + TXT, 原始素材, 完整打标, 待处理, 已裁切, cropMode]
  管理数据集中的新增数据与重做增量: [增量集, 增量裁切, 增量打标, 继续处理增量, 放弃重做, incremental_batch, last_incremental, /api/datasets/incremental]
  数据集栏与同步: [DatasetToolbar, 单行数据集栏, sync_sources, import_sources, 原文件名, 扩展名, 打开工作目录]
  数据集缩略图与选择裁切图: [恢复自动, thumbnailChoice, thumbnail-options, 头部裁片, _head_crops]
  刷新列表与缩略图重试: [DatasetThumbnail, 白底剪影]
  数据集设置与原始导入来源: [作品名, 版权名, copyright, 管理数据集, 目录迁移, input_dir, source_path, 历史词表, danbooru_date, CopyrightDialog, update_dataset_copyright]
  删除数据集: [delete_dataset, /api/datasets/delete]
  Danbooru 词表查询与标签自动补全: [TagAutocomplete, searchDanbooruTags, 别名查询, checkDanbooruTags]
  图片列表与裁切缩略图: [序号, 审核状态, thumbnail, 缩略图重试]
  工作区缩略图与大图预览: [缩略图缓存, 图片版本, tag_thumbnail, 图片加载慢, 隐藏画布]
  预览与画布操作: [PreviewDialog, 撤销选框, 重做选框, 滚轮缩放, 空格平移]
  专注裁切与倍率设置: [focusCrop, 裁切操作说明, 放大, 批量超分, 单图识别]
  保存为待审、保存并接受与删除裁切: [前往打标, 接受本图全部待审裁框, accept_source, delete_crop]
  按源图删除数据与撤销删除: [移除图片, 删除整张图, 删除关联打标, delete_source, undo_delete_source, 结束空批次]
  裁切主体与恢复原始图: [替换完整图, crop_subject, restore_original]
  图片筛选、勾选与操作范围: [虚线, 全部复位, 筛选外, 仅看勾选, 追加选择, 缩略图大小, 筛选条件, 放大镜, 清除筛选, 正选和反选互斥, 包含标签, 排除标签]
  标签分类与输入框: [标签类别背景色, useTagCategories, 标签字体, Fira Sans, TagInput, 快捷清空]
  单图编辑与保存并继续: [saveSingleNext, 单图保存]
  批量编辑与搜索替换: [固定操作栏, 返回选标, 批量删除, 批量替换, 正则表达式, 预览修改]
  标签去重与恢复原始打标: [重复标签, restore_raw, dedupeTags]
  标签撤销: [单步撤销, undo_tag_edit, 撤销上次批量添加, 撤销上次批量删除, 撤销上次批量替换, Ctrl+Z]
  工作记录与文件写入: [manifest.json, atomic_json, 工作 TXT]
  开发与验证: [Vite]
---

# 主页与数据集管理、裁切审核和标签编辑

[返回功能导航](../feature-map.yaml)

覆盖工作台导航、数据集接入与同步、裁切审核和标签编辑。工作图、检测模型及裁框算法见[检测与裁框专题](crop-processing.md)。

## 工作台入口与页签切换

- [app/src/App/App.tsx](../../app/src/App/App.tsx) 从 `/api/session` 获取会话，由 `Workspace` 组合页头、各一级页面与底部状态。顶栏页签由 `ReviewStage` 控制，主页隐藏审核工作区与底部状态。`?cleaning` 直接打开“数据集”的清洗子页。
- [Header](../../app/src/App/__internal__/Header/Header.tsx) 在加载数据集前禁用裁切、打标、标签编辑和标签检查。普通会话从主页进入，顶栏“标签编辑”对应 `tag`。顶栏按样本标签记录显示[导出入口](dataset-utilities.md#训练集导出入口和草稿确认)，是否可导出仍由服务端校验。
- [app/src/main.tsx](../../app/src/main.tsx) 挂载 React StrictMode 与 TanStack Query Provider。
- `app/src/Pages/` 按顶栏一级页签组织，工具的二级页面位于 [DatasetToolsPage](../../app/src/Pages/DatasetToolsPage/DatasetToolsPage.tsx) 下。页面专属组件随页面放在 `__internal__/` 中，可复用组件在平级的 `app/src/components/` 中按组件名分目录，通过各自的 `index.ts` 导出。
- 顶栏“设置”打开 [Settings](../../app/src/App/__internal__/Settings/Settings.tsx)，可管理 Forge 目录、网络代理和处理参数。持久化、共享设置与代理范围见[启动链的配置说明](launcher.md#通用设置与数据集配置)。
- 打标与标签检查使用各自带数据集标识的 React key。打标、标签编辑与检查页通过 `Activity` 保留筛选和选择，隐藏时以较低优先级更新。
- [图片爬取](danbooru.md)在普通会话下独立于数据集使用，隐藏审核工作区和底部状态，切换页面不停止已启动的下载任务。
- 已导入数据集后可进入独立[打标页](tagging.md)，在右侧工作区设置模型和重新打标。支持 WD / PixAI 单模型与混合打标，完成后可按阈值合并与过滤，从左侧缩略图查看单图标签色阶。完整数据集重新导入源 TXT 的恢复行为见该专题。打标完成时，主页、LoRA 文件、数据集、图片爬取和标签检查页保持原页，其余页面进入打标页。

## 首次打开与新手引导

- 首次从主页进入时，[OnboardingTour](../../app/src/App/__internal__/OnboardingTour/OnboardingTour.tsx) 依次标出导入、裁切、打标、单图与批量编辑、标签检查、导出结果的顶栏入口。引导只展示操作说明，不切换工作区、提交编辑或启动任务。直接进入 `?cleaning` 时不自动播放。
- 点击“跳过引导”、按 Esc 或完成最后一步后，当前站点的 `localStorage` 记录 `workspace:tourDismissed`。之后可从顶栏“新手引导”重看。浏览器禁止存储时仍可关闭，刷新后可能再次出现。

## 操作提示与二次确认

- [ConfirmDialog](../../app/src/components/ConfirmDialog/ConfirmDialog.tsx) 统一工作台内的二次确认。打开时优先聚焦取消或返回按钮，Esc 执行相同操作。正文过长时在框内滚动，底部保留操作按钮。下载模型等暂时禁止取消的操作同时禁用 Esc。
- [App](../../app/src/App/App.tsx) 用它处理未保存的草稿和裁切完成后的跳转。[主页](../../app/src/Pages/HomePage/HomePage.tsx)的删除数据集与放弃批次、[删除源图](#按源图删除数据与撤销删除)、[打标覆盖](tagging.md)、[标签检查](tag-audit.md)、[清洗清单](dataset-cleaning.md)及[外部模型设置](../../app/src/App/__internal__/Settings/__internal__/ModelSettings/ModelSettings.tsx)共用该组件。各入口负责展示影响范围、检查操作条件和执行确认后的动作。

## 未保存的草稿与快捷键

- 切换图片或页签、修改文件名过滤或审核状态导致当前图不可见时，[useReview.guardDraft](../../app/src/review/useReview.ts) 与 `handleDraftDecision` 配合 [App](../../app/src/App/App.tsx) 的未保存确认框，保护普通裁框、主体裁切和[单图标签](../../app/src/Pages/TagEditorPage/__internal__/SingleEditor/SingleEditor.tsx)。保存失败不继续切换，普通裁框保存为待审，主体裁切仅能在原界面应用。关闭或重载网页使用 `beforeunload`。
- [useReviewKeys](../../app/src/review/useReviewKeys.ts) 按活动工作区、控件焦点和弹窗状态分发按键。详见[审核与编辑快捷键](../../PREPROCESS.md#审核与编辑快捷键)。输入框保留文本按键，单图标签框仍接收 Ctrl + S 和 Ctrl + Enter。已打开的对话框会阻止工作区响应。

## 状态栏、任务进度与错误详情

- [useReview](../../app/src/review/useReview.ts) 管理审核状态、裁框草稿、阶段切换、编辑 mutation 和任务轮询，并通过 `showToast` 发布短提示。服务端数据由 TanStack Query 管理，客户端状态使用 Hooks。审核工作区通过 [API 客户端](../../app/src/api/client.ts) 轮询 `/api/job`，任务结束后重新读取 `/api/state`。打标、同步、超分或识别结束还会使数据集列表缓存失效。
- [StatusBar](../../app/src/App/__internal__/StatusBar/StatusBar.tsx) 在底部显示任务进度和结果，进度条可见时显示转环，遵循减少动态效果偏好。审核任务失败由 `useReview.showFailure` 交给 [App 弹窗](../../app/src/App/App.tsx) 显示可滚动的错误明细，关闭后可从状态栏重新查看。开始下一个任务时清除上一次的错误。
- [Toast](../../app/src/components/Toast/Toast.tsx) 由工作台挂载，在视口右上角显示蓝色信息、红色错误和绿色成功通知。普通通知在 6 秒后关闭，悬停或聚焦时暂停。错误通知默认常驻，调用 `showToast` 时可用第三个参数覆盖。处理中的通知显式设为常驻。

## 打开或切换数据集

- [HomePage](../../app/src/Pages/HomePage/HomePage.tsx) 按名称或输入路径搜索已有数据集。打开时提交运行目录到 `/api/datasets/open`，导入或打开成功后调用 [useReview.handleDatasetChange](../../app/src/review/useReview.ts)，清空原有筛选、勾选、图片过滤篮、预览及裁框选择，刷新工作记录和任务。
- [server.py](../../webui/server.py) 在任务运行中拒绝切换。打开已知数据集时检查工作标签文件，再启动同步。完整打标模式且无活跃图片待审时进入标签编辑，其余进入裁切。同步成功时若仍在裁切页，完整打标模式且无待审框会自动进入标签编辑。
- 返回主页保留本次会话的工作状态，“继续”通过 `handleResumeDataset` 恢复上次审核页。[useTags](../../app/src/review/useTags.ts) 对所有分组计算列表，源图 `group` 用于角色显示和导出。

## 导入图片与选择目录

- [HomePage](../../app/src/Pages/HomePage/HomePage.tsx) 导入时要求填写角色名。`handleAcceptCharacter` 从默认词表的角色类候选拆出名称和末尾括号中的作品名，保留手填作品名。[词表查询](../../app/src/danbooru/dictionary.ts) 在限制候选数量前按类别过滤。`import_config` 校验并去除角色名首尾空白。已有未指定角色名的数据集仍可打开和同步。
- 两种导入类型均可手填路径或选择目录。[client.ts](../../app/src/api/client.ts) 的 `selectDatasetDirectory` 通过 `POST /api/datasets/select-directory` 提交会话令牌。[server.py](../../webui/server.py) 校验后启动独立的 [select_directory.py](../../webui/select_directory.py) 进程，打开 Windows 系统目录选择器。选中后仅回填路径，取消或失败保留原值，点击“导入并打开”才提交导入。
- 进入导入表单时，表单替换已有数据集列表，顶部导入按钮改为“返回已有数据集”，焦点移到表单标题。两个返回按钮均恢复列表并将焦点还给导入入口。返回保留未提交的表单内容。

## 导入类型与包含子目录

- [HomePage](../../app/src/Pages/HomePage/HomePage.tsx) 的“图片 + TXT”使用 `prepared`，保留原格式和尺寸，缺少同名 TXT 时以空标签接入并提示。“原始素材”使用 `manual`，只接入图片。两种模式都不在导入时运行模型。
- [datasets.import_config](../../dataset_pipeline/datasets.py) 按目录、角色和模式生成独立运行路径。旧请求省略 `cropMode` 或传 `auto` 时，由扫描范围内是否有 TXT 决定模式。
- 导入表单提供“包含子目录”，选择完整打标类型时默认开启，选择待处理类型时默认关闭，可手动调整。`DatasetImportRequest.recursive` 经 `/api/datasets/import` 保存到运行配置。`import_config` 的图片校验、旧请求的自动类型判断与 `import_sources` 的实际同步使用相同扫描范围，关闭时仅扫描所选目录的直接文件。重新导入会更新该范围，打开与数据集栏同步沿用已保存的值，主页“刷新列表”只更新运行列表。历史记录缺少此字段时继续递归扫描。

## 管理数据集中的新增数据与重做增量

- [主页](../../app/src/Pages/HomePage/HomePage.tsx)的“管理数据集 → 新增数据”打开[目录弹窗](../../app/src/Pages/HomePage/__internal__/IncrementalDialog/IncrementalDialog.tsx)。目标需有已打标的有效样本、可确定的角色且没有中断的导出。[datasets.py](../../dataset_pipeline/datasets.py) 的 `add_incremental` 只复制图片，按文件内容跳过与现有活跃源图或本批相同的文件。默认只扫描目录本层。整批为空、重复或复制失败时保留原重做入口。
- [server.py](../../webui/server.py) 通过 `/api/datasets/incremental` 添加、`/api/datasets/incremental/open` 续做或重做、`/api/datasets/incremental/discard` 放弃重做。选中批次的 `/api/state` 提供 `incremental` 和本批源图。每次编辑和任务启动核对运行目录与 `incrementalId`。[Run.open_incremental](../../dataset_pipeline/core.py) 让裁切、超分、识别、打标、编辑与标签检查只处理批次，主记录保留在 `base_data`。状态栏标明“增量数据”或“增量数据 · 重做”，不提供原目录同步。
- 一个数据集仅保留一个待处理批次 `incremental_batch`。点普通列表条目仍可打开完整数据集，切回管理页继续本批。可选择[原图辅助检查](tag-audit.md#增量数据的错标与漏标比对)。[更新数据集](dataset-utilities.md#增量更新数据集与重做上批)成功后合并源图，并用 `last_incremental` 保留最近一批的源图 ID 和工作设置。后续原目录同步和迁移跳过 `managed_copy` 工作副本，重新导入源 TXT 也不改动它们。
- `resume_incremental` 从最近一批的当前样本复制审核记录，隔离可写 TXT，复用只读底图。重做更新成功才替换原样本。放弃重做保留上次成功结果。已开始写入的中断批次需先恢复更新。下一批新增成功后，旧样本仍属于完整数据集，旧批次不再单独保留。
- [数据集回归测试](../../tests/test_datasets.py)覆盖目录范围、切换与续做、首次合并、追加、重做及文件保护。[审核测试](../../tests/test_tag_audit.py)覆盖参考图比对、人工应用与撤销。

## 数据集栏与同步

- [DatasetToolbar](../../app/src/App/__internal__/DatasetToolbar/DatasetToolbar.tsx) 在裁切、打标、标签编辑和标签检查页显示单行数据集栏，含目录名、导入类型、样本和标签进度、打开工作目录及同步。悬停目录名查看输入路径。主页与数据集栏统一使用「原始素材」和「图片 + TXT」。待处理模式的裁切页提供超分和主体识别按钮，范围见[按尺寸超分与识别](crop-processing.md)。
- [server.py](../../webui/server.py) 对导入、打开和数据集栏同步启动 `sync_sources`，任务运行期间再次请求同步不会另开任务。主页刷新列表只重读运行列表。
- [datasets.import_sources](../../dataset_pipeline/datasets.py) 按相对路径识别原目录源图，移出扫描范围的原目录记录标为非活跃。普通同步时若仍能匹配原图，会移除扫描范围内确已消失的图片记录，按[清洗后的同步规则](dataset-cleaning.md#已导入数据集去重后同步)处理裁切和标签。增量工作副本不因外部新增目录移动而失活。仅新增图片时保留未变图的审核和编辑。已有工作标签不会仅因源 TXT 改动而重置，主动替换见[重新导入源 TXT](tagging.md#重新导入源-txt)。
- `import_sources` 用 `preserve_filename` 标记导入素材，并在版本父目录中保留 `relative` 记录的名称、扩展名大小写与层级。`caption_name` 和标签的 `caption` 路径记录原 TXT 名称。旧记录同步时更新存储路径并保留当前编辑。`Run.tag_file` 统一读写已登记的标签路径。完整图和裁片的输出路径及覆盖规则见[训练集导出](dataset-utilities.md)。

## 数据集缩略图与选择裁切图

- [datasets.py](../../dataset_pipeline/datasets.py) 的 `_head_crops` 按固定顺序选出活跃源图中已接受且打标有效的头部裁片，含 `head` 别名。[server.py](../../webui/server.py) 通过 `/api/datasets` 登记候选并返回缩略图标识。`/api/datasets/thumbnail` 只读取已登记的裁片或按已登记裁框从工作图生成缩略图，遇到缺失或损坏文件时顺延，复用 `thumbnail_bytes` 缓存。无需切换或同步数据集。
- 主页[数据集设置](../../app/src/Pages/HomePage/__internal__/CopyrightDialog/CopyrightDialog.tsx)中的“选择裁切图”通过 [getDatasetThumbnailList](../../app/src/api/client.ts) 请求 `/api/datasets/thumbnail-options`。[datasets.py](../../dataset_pipeline/datasets.py) 的 `_thumbnail_crops` 枚举已接受的非完整裁框，无需先打标，由 [server.py](../../webui/server.py) 从工作图生成预览。保存时 `thumbnailChoice` 写入运行记录的 `thumbnail_choice`，空串恢复自动。手选裁片优先，失效回退自动规则。

## 刷新列表与缩略图重试

- [HomePage](../../app/src/Pages/HomePage/HomePage.tsx) 的当前卡片和已有数据集列表共用 [DatasetThumbnail](../../app/src/Pages/HomePage/__internal__/DatasetThumbnail/DatasetThumbnail.tsx)，缺少有效缩略图时显示[白底剪影](../../app/src/Pages/HomePage/__internal__/DatasetThumbnail/placeholder.svg)。
- 返回主页或点击“刷新列表”时，`DatasetThumbnail` 根据列表查询的 `dataUpdatedAt` 重试上次加载失败的图片。已有缩略图标识不变时继续显示已加载的图片。若 Vite 已更新而 Python 仍返回缺少 `thumbnail` 字段的旧列表，`HomePage` 仅为当前数据集从有效头部裁片回退到 `/image`，并提示重启 WebUI。新版列表中的 `null` 表示没有符合条件的裁片。

## 数据集设置与原始导入来源

- 作品名（版权名）由 `HomePage` 通过 `DatasetImportRequest.copyright` 传入。[datasets.py](../../dataset_pipeline/datasets.py) 的 `import_config` 为新数据集设置默认值 `arknights`。重复导入仅在显式传值时更新。主页“管理数据集”中的 [CopyrightDialog](../../app/src/Pages/HomePage/__internal__/CopyrightDialog/CopyrightDialog.tsx) 从列表预填作品名和 Danbooru 词表版本，通过 `/api/datasets/copyright` 提交选中条目的运行目录和新值。[server.py](../../webui/server.py) 检查任务互斥，`update_dataset_copyright` 核对数据集列表并在运行锁内更新 `manifest.json` 的 `config.copyright`，供[导出](dataset-utilities.md)使用。保存不会切换数据集或同步素材。保存后刷新列表，若改的是当前数据集则一并刷新工作记录。
- 数据集设置通过 [updateDatasetSettings](../../app/src/api/client.ts) 同时提交 `config.danbooru_date` 对应的日期。[core.py](../../dataset_pipeline/core.py) 定义 `DANBOORU_DATES` 和默认版本。列表返回可选日期和每条记录的当前版本，`/api/state` 返回当前数据集配置。`/api/danbooru/<日期>.csv` 只提供登记的[内置词表](../../data/tags/danbooru/README.md)。
- 数据集设置还允许修改“原始导入来源”，复用 `selectDatasetDirectory` 回填目录，通过原设置接口的可选 `input_dir` 提交。`update_dataset_copyright` 校验新目录存在、目录不与工作或输出路径重叠，以及当前递归范围内有支持的图片，再更新 `config.input_dir` 和原目录源图按 `relative` 映射的 `source_path`。保存不触发同步，保留工作和输出目录、审核及标签记录。`import_sources` 同步时也刷新原目录源图的 `source_path`。两者均保留增量工作副本的路径。路径未变化时不因旧目录缺失阻止修改其他设置。迁移后同步和失败不写入由 [test_datasets.py](../../tests/test_datasets.py) 覆盖。

## 删除数据集

[主页](../../app/src/Pages/HomePage/HomePage.tsx)“管理数据集”显示逐项删除操作，确认框列出工作目录和导出目录。[server.py](../../webui/server.py) 的 `/api/datasets/delete` 校验会话 token、任务互斥和运行锁，通过 [datasets.delete_dataset](../../dataset_pipeline/datasets.py) 清理项目 `runs/<名称>` 与同名 `dataset-ready/<名称>`，保留输入素材及共享模型。项目外、非独立目录、链接或与其他运行/输入目录重叠的目标拒绝删除。清理成功后刷新首页列表。删除当前运行时清空后端会话及前端审核选择，停留首页。删除过程中出错会报告错误，不承诺已删除文件可回滚。

## Danbooru 词表查询与标签自动补全

[图片爬取的搜索框](danbooru.md#搜索框自动补全)使用最新一版内置词表和官方补全。`TagAutocomplete` 的 `danbooruQuery` 模式按空白分隔，保留下划线和 `-`、`~` 前缀。其他输入框只使用本地词表，继续按逗号和换行分隔。

- 数据集设置弹窗通过 [getDanbooruInfo](../../app/src/danbooru/client.ts) 显示标准标签数量。[Worker](../../app/src/danbooru/dictionary.worker.ts) 按日期加载并保留当前版本，[词表解析和查询](../../app/src/danbooru/dictionary.ts) 优先精确匹配正式名，别名可对应多个正式名。`checkDanbooruTags` 提供批量查询，`searchDanbooruTags` 按完整命中优先、再按帖子数返回最多七个候选。
- [TagAutocomplete](../../app/src/components/TagAutocomplete/TagAutocomplete.tsx) 在单图编辑、批量添加、完整标签模式的替换目标、[标签检查](tag-audit.md)的单图编辑、禁用标签和外部检查包含与排除标签输入框中读取当前数据集的词表版本。逗号和换行界定替换范围。选中别名候选只写入正式名，保留原来的草稿与保存流程。[候选样式](../../app/src/components/TagAutocomplete/styles.module.css) 按分类着色。候选打开时 Tab 接受默认首项或当前选项，Enter 仅接受已选项。Ctrl + S 和 Ctrl + Enter 关闭候选并保留单图保存快捷键。

## 图片列表与裁切缩略图

- [CropPage](../../app/src/Pages/CropPage/CropPage.tsx) 组合图片列表与裁切编辑器。[Library](../../app/src/Pages/CropPage/__internal__/Library/Library.tsx) 按筛选后的顺序从 1 编号，在文件名前显示序号。提供工作图缩略图、文件名悬停与复制。
- [server.py](../../webui/server.py) 的 `/image?kind=thumbnail` 从工作图按需生成长边至多 128 px 的 PNG，限制并发解码并按路径和文件版本缓存。列表请求失败会自动重试一次，仍失败可手动重试。画布继续读取完整工作图。
- [useTags](../../app/src/review/useTags.ts) 的 `matchesCropFilter` 按异常、待审核、无待审筛选列表与连续审核范围。原始素材另有[未识别筛选](crop-processing.md#同步后筛选未识别图片)，独立于审核状态。选中时，列表和批量超分、识别范围都受 [DatasetFilters](../../app/src/components/DatasetFilters/DatasetFilters.tsx) 的文件名筛选限制。

## 工作区缩略图与大图预览

- [ReviewImages](../../webui/review_images.py) 在读取工作记录时登记当前数据集和增量批次可看的图片。单张图片请求按登记路径读取，无需重读工作 TXT。直接打开图片链接时可按需建立索引。
- [imageUrl](../../app/src/review/utils.ts) 按文件路径、大小、修改时间和裁框对应的版本生成地址。只改标签或忽略建议时，已加载的图片可以继续使用。版本匹配且文件未变时，[图片接口](../../webui/server.py) 允许浏览器私有缓存一小时。已登记版本与请求不一致时需要刷新工作记录。
- 打标和分档列表使用当前底图与裁框的 `thumbnail`。标签编辑、标签检查和参考图列表使用上次打标保存的 `tag_thumbnail`，长边最多 192 px。点开大图读取对应的完整图片。改框后尚未重打时，两种缩略图可能不同，详见[未打标筛选与局部重打](tagging.md#未打标筛选与局部重打)。
- 切出裁切页时，[CropEditor](../../app/src/Pages/CropPage/__internal__/CropEditor/CropEditor.tsx) 暂停加载完整原图，[CropCanvas](../../app/src/components/CropCanvas/CropCanvas.tsx) 暂停加载和绘制工作图。回到同一张图时可以复用已加载的画布图片。

## 预览与画布操作

- 各审核页面通过工作台打开 [PreviewDialog](../../app/src/components/PreviewDialog/PreviewDialog.tsx)。`useReview.setPreviewImage` 接收图片及当前可见列表快照，左右键切换，双击切换原始比例和适应窗口，拖动平移。与裁框共用 [useImageViewport](../../app/src/components/useImageViewport.ts) 处理滚轮缩放、平移范围和复位。
- [图片爬取](danbooru.md#原图左侧的标签和帖子信息)在搜索结果中复用同一弹窗，按需加载单张原图并提供下载按钮，左侧显示分类标签和帖子信息。
- [CropCanvas](../../app/src/components/CropCanvas/CropCanvas.tsx) 在图片四周增加长边 4% 的背景留白，让贴边手柄完整显示并可从留白区域起拖。绘制与鼠标坐标扣除留白偏移，选框新建、移动和缩放均限制在图片内，保存坐标仍相对图片。普通裁切与主体裁切共用该逻辑。按空格拖动画布，指针区分移动与角点缩放。按完整拖拽记录临时撤销和重做，切换选框、图片或离开页面后清空。通过 ref 管理 Canvas 与图片加载，卸载时释放 ResizeObserver。

## 专注裁切与倍率设置

- [CropEditor](../../app/src/Pages/CropPage/__internal__/CropEditor/CropEditor.tsx) 管理裁切审核与倍率、主体设置，提供“识别此图主体”的单图后台任务。仅在当前图检测到人物时显示主体下拉框及生成主体裁框按钮。倍率选项根据 `original_size` 在括号内显示输出分辨率，不放大保留原尺寸，1.5/2 倍按后端 Python `round` 的中点取偶规则对齐到 8 的倍数。[数据集栏](../../app/src/App/__internal__/DatasetToolbar/DatasetToolbar.tsx)提供批量处理入口，调用与候选保留规则见[工作图超分与主体识别](crop-processing.md)。
- “专注裁切”由 CropEditor 切换，[useReview](../../app/src/review/useReview.ts) 管理 `focusCrop`。[工作台样式](../../app/src/App/styles.module.css) 和[数据集栏样式](../../app/src/App/__internal__/DatasetToolbar/styles.module.css) 隐藏页头、数据集栏、底部状态栏以及原有侧栏和原图区域。编辑器保留“退出专注”，离开裁切页或筛选后无图时自动退出。
- 工作区文件名后显示灰底分辨率标记，与左侧序号共用基础样式。普通裁切显示 `working_size`，主体裁切模式显示 `original_size`，对应当前画布的图片尺寸，不包含画布留白。
- CropEditor 标题行的圆圈问号在悬停或键盘聚焦时显示裁框状态对应的操作说明和画布快捷键，与数据集栏共用[提示样式](../../app/src/components/FormControls/styles.module.css)。CropCanvas 将适应窗口、撤销选框和重做选框放在同一行。

## 保存为待审、保存并接受与删除裁切

- [CropEditor](../../app/src/Pages/CropPage/__internal__/CropEditor/CropEditor.tsx) 仅允许对修改过的普通裁框“保存为待审”。达到最低面积后可“保存并接受”，[Run.change_crop](../../dataset_pipeline/core.py) 还会校验重复范围。“接受本图全部待审裁框”由 [server.py](../../webui/server.py) 的 `accept_source` 逐框校验和保存，后续候选失败时之前接受的裁框已写入。
- “删除裁切”对未保存画框丢弃草稿，对已保存候选调用 `delete_crop`。`Run.delete_crop` 保留删除历史并从活动候选数组移除对应项，同时清除该候选的导出分档。完整图禁止删除。`advanceReview` 从删除项原位置继续定位待审候选。`/api/state` 隐藏旧版 `rejected` 记录，前端只展示待审/已接受状态。源图和工作文件未变化时，同步保留删除后的候选清单。
- [useReview.advanceReview](../../app/src/review/useReview.ts) 先找本图的待审框，再查筛选范围内的下一张。筛选内已审完但全局还有待审或错误时提示用户。全部活跃图片无待审裁框且无处理错误时，App 弹窗询问是否前往打标页，确认仅切换页面。

## 按源图删除数据与撤销删除

- [裁切页](../../app/src/Pages/CropPage/__internal__/CropEditor/CropEditor.tsx)在文件名右侧、[打标页](../../app/src/Pages/TaggingPage/TaggingPage.tsx)在“当前图片”旁提供[删除数据](../../app/src/components/SourceDataActions/SourceDataActions.tsx)。打标页需点开具体样本，勾选范围不参与删除。确认后移除这张源图的完整图、全部裁切（含待审）和关联打标。“删除裁切”仍只处理单个裁框。
- [useReview](../../app/src/review/useReview.ts) 清理已删样本的选择和筛选记录。两页共享“撤销删除”，空列表也可操作。每个数据集或独立增量批次仅保留最近一次删除，连续删除 A、B 后只能恢复 B，撤销后不能继续回退。未保存的草稿无法恢复。
- [server.py](../../webui/server.py) 在 `/api/edit` 校验工作范围和版本。[datasets.py](../../dataset_pipeline/datasets.py) 的 `delete_source` 与 `undo_delete_source` 将单步记录保存在 `source_delete_undo`，恢复时按原位置插入。[core.py](../../dataset_pipeline/core.py) 清理关联分档、批量编辑撤销和检查结果，撤销时保留后续新检查和编辑。输入素材、工作文件和既有导出文件保留。同步或重新打开时跳过已删除的原图，同路径换成不同内容后可作为新图导入。
- 增量重做的删除在更新成功后才合入原数据集。新增批次删空后可撤销，或从主页管理数据集选择“结束空批次”放弃撤销，再新增下一批。

## 裁切主体与恢复原始图

- [CropEditor](../../app/src/Pages/CropPage/__internal__/CropEditor/CropEditor.tsx) 的完整图按钮右侧提供“裁切主体”，画布切换为当前完整底图，在原图坐标内手动画框后应用。恢复入口在存在 `original_backup` 时显示。取消只放弃草稿，应用及恢复调用 [useReview.replaceSourceImage](../../app/src/review/useReview.ts) 并清理本图的编辑选择。
- [datasets.replace_source_image](../../dataset_pipeline/datasets.py) 负责 `crop_subject` / `restore_original`，新底图保存于工作目录，首轮主体裁切保存可恢复的 `original_backup`。每次替换重置倍率、全部裁框、检测结果和活动标签，完整图重新登记为已接受。输入目录不被覆盖，多次主体裁切仍可恢复首轮裁切前原图。`manual_processing` 阻止同步重新导入旧 TXT，并允许成品数据集中重置后的单图重新识别和超分。源文件内容变化后同步会丢弃旧底图替换状态。
- 主体裁切后的 `original` 指向新底图，`original_size` 与倍率选项同步更新。完整图打标和导出改为读取该底图，保留原相对文件名与扩展名，恢复后重新使用原始输入。`tag_key` 与超分缓存键包含主体底图身份，避免复用未裁切时的结果。刷新/重新打开保留未变化图片的主体底图及备份，历史标签不会自动回填为当前结果。

## 图片筛选、勾选与操作范围

- 标签筛选与批量编辑共用包含和排除条件。点击标签或「−」可切换对应条件，再点同一侧取消。点击和手动输入都通过 [useReview.setField](../../app/src/review/useReview.ts) 从另一侧移除相同的完整筛选词，忽略大小写并把下划线视为空格。[TagChoices](../../app/src/Pages/TagEditorPage/__internal__/TagChoices/TagChoices.tsx) 直接按两侧条件显示选中状态，批量删除模式仍只切换待删标签。
- [useTags](../../app/src/review/useTags.ts) 管理筛选、选择、图片过滤篮、标签统计与操作范围。`filteredKeys` 和 `checkedImages` 只计算标签有效的样本，`outside` 列出筛选外勾选项，`editedCount` 统计目标中具有手动编辑记录的样本（不计去重和检查应用、撤销）。`targets` 由用户选择的“当前筛选”或“已勾选”决定，勾选不会自动切换范围。标签频次按图片过滤后的集合统计，共同标签按实际操作目标统计。
- [ImageFilter](../../app/src/Pages/TagEditorPage/__internal__/ImageFilter/ImageFilter.tsx) 管理待过滤列表，点击“应用图片过滤”后与标签条件共同生效。标签编辑左栏提供仅选、追加、清空选择、缩略图大小和勾选预览。预览只读，可单看筛选外勾选项。
- [TagCards](../../app/src/Pages/TagEditorPage/__internal__/TagCards/TagCards.tsx) 以虚线和“当前”标记表示聚焦，以实心复选框和浅底表示批量勾选。过期标签显示状态并禁用编辑与勾选。右上角放大镜可在原列表内切换大图，不改变编辑对象和勾选。单图编辑时可显式切换到预览图。
- 标签栏展示可移除的包含、排除和图片过滤条件。[TagFilters](../../app/src/Pages/TagEditorPage/__internal__/TagFilters/TagFilters.tsx) 不按裁切类型筛图。[useReview](../../app/src/review/useReview.ts) 的 `resetTagView` 动作通过草稿保护后清除聚焦、勾选、待过滤图片和全部筛选（含两处标签搜索），保留排序、批量操作输入和范围。

## 标签分类与输入框

- 标签编辑页的 [useTagCategories](../../app/src/Pages/TagEditorPage/useTagCategories.ts) 按当前数据集版本用 `checkDanbooruTags` 批量查询分类，筛选词和预览新增项单独补查。[页面样式](../../app/src/Pages/TagEditorPage/styles.module.css) 通过 `data-tag-category` 为标签列表、筛选条件、待删除项、共同标签和修改预览设置浅色背景。未收录或别名匹配多个类别时保留原样，不改写标签。
- 标签选择、筛选条件、批量预览、输入框、自动补全候选名与单图标签提示使用[打标页共用的 Fira Sans 字体](tagging.md)。[TagInput](../../app/src/Pages/TagEditorPage/__internal__/TagInput/TagInput.tsx) 通过 `labelClassName` 指定弹出候选名的样式，其他页面复用自动补全时保留默认字体。
- [TagInput](../../app/src/Pages/TagEditorPage/__internal__/TagInput/TagInput.tsx) 与[图片爬取](danbooru.md#联合搜索和预览)共用 [ClearableField](../../app/src/components/ClearableField/ClearableField.tsx)。标签筛选、批量编辑和单图编辑的可编辑字段有内容时显示清空按钮，点击后通过 `useReview.handleField` 清空当前字段并回到输入框。清空、移除条件、复位、勾选和清除筛选按钮共用 [NavigationIcon 图标](../../app/src/components/NavigationIcon/icons.tsx)。

## 单图编辑与保存并继续

[TagCards](../../app/src/Pages/TagEditorPage/__internal__/TagCards/TagCards.tsx) 在单图模式分发保存快捷键。[useReview](../../app/src/review/useReview.ts) 的 `saveSingle` 用 `set` 写入当前样本，成功后从最新工作记录回填输入框。`saveSingleNext` 在当前可见列表中向后查找标签有效的样本，未修改时直接前进，保存失败时停留，到末尾时提示。

## 批量编辑与搜索替换

- [TagEditorPage](../../app/src/Pages/TagEditorPage/TagEditorPage.tsx) 组合标签工具页。[BatchEditor](../../app/src/Pages/TagEditorPage/__internal__/BatchEditor/BatchEditor.tsx) 提供批量添加、搜索替换、删除和标签列表，由 [TagChoices](../../app/src/Pages/TagEditorPage/__internal__/TagChoices/TagChoices.tsx) 渲染标签筛选与次级操作按钮。[批量编辑样式](../../app/src/Pages/TagEditorPage/__internal__/BatchEditor/styles.module.css) 将范围、输入与底部操作固定在标签库两端，`#frequencies` 独立滚动。预览和恢复清理面板替换中间区域，可返回选标。
- 删除模式点击标签切换待删除项，收起时可逐个移除，展开可粘贴多行，不更改图片筛选、焦点或勾选。应用删除成功后，从待删除输入框清除本次提交的标签。失败时保留选择，保存期间新增的待删除项继续保留。
- [useReview](../../app/src/review/useReview.ts) 将添加、删除和搜索替换的输入分开管理。操作或目标变化后隐藏旧预览，忽略迟到的旧结果。[Run.edit_tags](../../dataset_pipeline/core.py) 在 `preview_tags` 时只计算差异，提交 `tags` 时再写工作标签。搜索替换支持完整标签、包含、前缀、后缀及正则匹配，替换内容留空会删除命中的标签，逗号可拆出多个标签。

## 标签去重与恢复原始打标

- [BatchEditor](../../app/src/Pages/TagEditorPage/__internal__/BatchEditor/BatchEditor.tsx) 的去重按钮使用 [useTags.allTargets](../../app/src/review/useTags.ts)，覆盖全部已接受且标签有效的样本，不受筛选、勾选和操作范围影响。
- [Run.edit_tags](../../dataset_pipeline/core.py) 按当前操作范围恢复原始打标，清空当前编辑操作并设置 `restore_raw`，恢复构图规则自动移除的标签。[重新导入源 TXT](tagging.md#重新导入源-txt)使用输入目录中的文件。

## 标签撤销

- [Run.edit_tags](../../dataset_pipeline/core.py) 为批量添加、替换和删除共用一份 `tag_edit_undo`，记录实际变化的样本、操作索引与签名。替换内容留空计为删除。新批次覆盖旧记录，预览和无变化的操作不覆盖，撤销成功后记录清空。[标签检查的批次撤销](tag-audit.md#工作标签写入与批次撤销)使用独立的应用历史。
- [BatchEditor](../../app/src/Pages/TagEditorPage/__internal__/BatchEditor/BatchEditor.tsx) 根据 `/api/state` 返回的摘要显示操作类型和图片数。[TagCards](../../app/src/Pages/TagEditorPage/__internal__/TagCards/TagCards.tsx) 在批量编辑面板启用 Ctrl + Z，与撤销按钮共用 [useReview 中的 undoTagEdit](../../app/src/review/useReview.ts)。撤销范围由原批次决定，不受当前筛选和勾选影响。
- [server.py](../../webui/server.py) 的 `/api/edit` 先校验运行目录，`Run.undo_tag_edit` 再核对批次 ID、全部样本、操作签名和工作 TXT。保留后续去重及旧记录中的后续添加，其余修改或外部 TXT 冲突会整批拒绝。写入中断时尝试恢复本次已写入的工作标签。

## 工作记录与文件写入

- [dataset_pipeline/core.py](../../dataset_pipeline/core.py) 的 `Run.load` 加载工作记录并通过 `read_tag_files` 读取已登记的工作 TXT。
- `atomic_json` 对 `manifest.json` 采用无缩进的紧凑 JSON，保留完整历史。先写入并刷盘临时文件，再原子替换记录。Windows 访问/共享冲突（5/32/33）最多重试两秒，兼容页面轮询短暂读取 manifest。不会先删除旧记录。持续占用、权限不足及其他写入错误仍报告失败。
- [app/src/api/client.ts](../../app/src/api/client.ts) 封装同源请求，写入操作携带会话令牌。
- [webui/server.py](../../webui/server.py) 处理会话、图片、编辑请求和后台任务，普通模式还提供 `app/dist` 静态资源。

## 工作台布局与共用控件

- [styles.module.css](../../app/src/App/styles.module.css) 定义桌面审核布局，局部 `.page` 不生成布局盒。[主页样式](../../app/src/Pages/HomePage/styles.module.css) 将操作栏、当前数据集和已有数据集列表按内容高度排列在居中的单栏内，溢出时由主页内容区滚动。
- [app/src/theme.css](../../app/src/theme.css) 定义黑白灰语义色板与共享间距。页头、主页及普通工具页使用 `--review-page-gutter`，裁切和标签主体不增加外层留白，其数据集栏沿用 `--review-editor-gutter`。
- 工作台的筛选、模型、目录和预览下拉框使用受控 [Select](../../app/src/components/Select/Select.tsx)。标签工具、打标、标签检查和“数据集”页共用[控件样式](../../app/src/components/FormControls/styles.module.css)，并复用 [RangeInput](../../app/src/components/RangeInput/RangeInput.tsx)、[Switch](../../app/src/components/Switch/Switch.tsx) 和 [DisclosureSummary](../../app/src/components/DisclosureSummary/DisclosureSummary.tsx)。业务状态仍由各页面及 review 上下文管理。

## 开发与验证

从根目录执行 `npm run dev --prefix app` 或 `npm run build --prefix app`。[Vite 配置](../../app/vite.config.ts)默认代理 `http://127.0.0.1:8765` 的 `/api` 与 `/image`。启动器通过 `REVIEW_API_URL` 传递所选 API 端口。生产构建输出 `app/dist/`。Python API 可在构建后直接提供该产物。

现有验证入口包括 [test_preprocess.py](../../tests/test_preprocess.py)、[test_tag_editing.py](../../tests/test_tag_editing.py)、[test_datasets.py](../../tests/test_datasets.py)。数据集接入检查使用合成图片，通过本地 HTTP API 核对导入类型、递归范围及重新打开、目录同步、切换、TXT 与审核记录保留。打标传输与导出检查保留原图片字节和文件名。真实模型结果需另行验证。

相关专题包括 [启动链](launcher.md)、[数据集清洗](dataset-cleaning.md)、[LoRA 文件工具](lora-files.md)。
