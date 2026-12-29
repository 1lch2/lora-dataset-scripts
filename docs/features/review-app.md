# 审核前端与 Python 目录

[返回功能导航](../feature-map.yaml)

裁切引导、状态栏、数据集设置、词表查询与标签自动补全核对日期为 2026-12-17，其余入口核对日期为 2026-12-12。覆盖 React 入口、启动主页、数据集接入、切换、同步、裁切审核和标签编辑。工作图、检测模型及裁框算法见[检测与裁框专题](crop-processing.md)。

## 入口与职责

- [app/src/main.tsx](../../app/src/main.tsx)：React StrictMode 与 TanStack Query Provider。
- [app/src/App/App.tsx](../../app/src/App/App.tsx) 从 `/api/session` 获取会话，由 `Workspace` 组合页头、各一级页面与底部状态。顶栏页签由 `ReviewStage` 控制，主页隐藏审核工作区与底部状态。`?analysis` 从“数据集”的分析子页进入。
- `app/src/Pages/` 按顶栏一级页签组织，工具的二级页面位于 [DatasetToolsPage](../../app/src/Pages/DatasetToolsPage/DatasetToolsPage.tsx) 下。页面专属组件随页面放在 `__internal__/` 中，可复用组件在平级的 `app/src/components/` 中按组件名分目录，通过各自的 `index.ts` 导出。
- 页头“设置”由 [Settings](../../app/src/App/__internal__/Settings/Settings.tsx) 管理 Forge 目录、网络代理和处理参数，首次未配置时自动打开；持久化、固定插件来源和内置 CSV 见[启动链的网页配置](launcher.md)。
- [useReview](../../app/src/review/useReview.ts) 管理审核状态、裁框草稿、阶段切换、编辑 mutation 和任务轮询，并通过 `showToast` 发布短提示。服务端数据由 TanStack Query 管理，客户端状态使用 Hooks。
- 切换图片、阶段或筛掉正在编辑的图片时，`useReview.guardDraft` 与 `handleDraftDecision` 配合 [App](../../app/src/App/App.tsx) 的未保存确认框，保护普通裁框、主体裁切和[单图标签](../../app/src/Pages/TagEditorPage/__internal__/SingleEditor/SingleEditor.tsx)。保存失败不继续切换，普通裁框保存为待审，主体裁切仅能在原界面应用。关闭或重载网页使用 `beforeunload`。
- [Toast](../../app/src/components/Toast/Toast.tsx) 由工作台挂载，在视口右上角显示蓝色信息、红色错误和绿色成功通知。普通通知在 6 秒后关闭，悬停或聚焦时暂停。错误通知默认常驻，调用 `showToast` 时可用第三个参数覆盖。处理中的通知显式设为常驻。
- [StatusBar](../../app/src/App/__internal__/StatusBar/StatusBar.tsx) 在底部显示任务进度和结果，进度条可见时显示转环，遵循减少动态效果偏好。审核任务失败由 `useReview.showFailure` 交给 App 弹窗显示可滚动的错误明细，关闭后可从状态栏重新查看。
- 打标与标签检查使用各自带数据集标识的 React key。打标、标签编辑与检查页通过 `Activity` 保留筛选和选择，隐藏时以较低优先级更新。
- [HomePage](../../app/src/Pages/HomePage/HomePage.tsx) 提供已有数据集的名称和路径搜索、打开、刷新，以及完整打标和待处理数据集的导入表单。当前数据集卡片读取 review 状态中的工作记录，继续按钮恢复原工作阶段。当前卡片和已有数据集列表共用 [DatasetThumbnail](../../app/src/Pages/HomePage/__internal__/DatasetThumbnail/DatasetThumbnail.tsx)，保留固定尺寸，缺少有效头部裁片时显示[白底剪影](../../app/src/Pages/HomePage/__internal__/DatasetThumbnail/placeholder.svg)。
- [datasets.py](../../core/dataset_pipeline/datasets.py) 的 `_head_crops` 按固定顺序选出活跃源图中已接受且打标有效的头部裁片，含 `head` 别名。[server.py](../../webui/server.py) 通过 `/api/datasets` 登记候选并返回缩略图标识。`/api/datasets/thumbnail` 只读取已登记的裁片或按已登记裁框从工作图生成缩略图，遇到缺失或损坏文件时顺延，复用 `thumbnail_bytes` 缓存。无需切换或同步数据集。
- 主页数据集设置中的“选择裁切图”通过 [getDatasetThumbnailList](../../app/src/api/client.ts) 请求 `/api/datasets/thumbnail-options`。 [datasets.py](../../core/dataset_pipeline/datasets.py) 的 `_thumbnail_crops` 枚举已接受的非完整裁框，由 [server.py](../../webui/server.py) 从工作图生成预览。保存时 `thumbnailChoice` 写入运行记录的 `thumbnail_choice`，空串恢复自动。手选裁片优先，失效回退自动规则。
- 返回主页或点击“刷新列表”时，`DatasetThumbnail` 根据列表查询的 `dataUpdatedAt` 重试上次加载失败的图片。已有缩略图标识不变时继续显示已加载的图片。若 Vite 已更新而 Python 仍返回缺少 `thumbnail` 字段的旧列表，`HomePage` 仅为当前数据集从有效头部裁片回退到 `/image`，并提示重启 WebUI。新版列表中的 `null` 表示没有符合条件的裁片。
- [DatasetToolbar](../../app/src/App/__internal__/DatasetToolbar/DatasetToolbar.tsx) 在裁切、打标、标签编辑和标签检查页显示单行数据集栏，含目录名、导入类型、样本和标签进度、打开工作目录及同步。悬停目录名查看输入路径。主页与数据集栏统一使用「原始素材」和「图片 + TXT」。待处理模式的裁切页提供超分和主体识别按钮，作用于数据集全部图片。
- 作品名（版权名）由 `HomePage` 通过 `DatasetImportRequest.copyright` 传入。[datasets.py](../../core/dataset_pipeline/datasets.py) 的 `import_config` 为新数据集设置默认值 `arknights`。重复导入仅在显式传值时更新。主页“管理数据集”中的 [CopyrightDialog](../../app/src/Pages/HomePage/__internal__/CopyrightDialog/CopyrightDialog.tsx) 从列表预填作品名和 Danbooru 词表版本，通过 `/api/datasets/copyright` 提交选中条目的运行目录和新值。[server.py](../../webui/server.py) 检查任务互斥，`update_dataset_copyright` 核对数据集列表并在运行锁内更新 `manifest.json` 的 `config.copyright`，供[导出](dataset-utilities.md)使用。保存不会切换数据集或同步素材。
- 数据集设置通过 [updateDatasetSettings](../../app/src/api/client.ts) 同时提交 `config.danbooru_date` 对应的日期。[core.py](../../core/dataset_pipeline/core.py) 定义 `DANBOORU_DATES` 和默认版本。列表返回可选日期和每条记录的当前版本，`/api/state` 返回当前数据集配置。`/api/danbooru/<日期>.csv` 只提供登记的[内置词表](../../data/tags/danbooru/README.md)。
- 数据集设置还允许修改“原始导入来源”，复用 `selectDatasetDirectory` 回填目录，通过原设置接口的可选 `input_dir` 提交。`update_dataset_copyright` 校验新目录存在、目录不与工作或输出路径重叠，以及当前递归范围内有支持的图片，再更新 `config.input_dir` 和各源图按 `relative` 映射的 `source_path`。保存不触发同步，保留工作和输出目录、审核及标签记录；`import_sources` 同步时也刷新已有源图的 `source_path`。路径未变化时不因旧目录缺失阻止修改其他设置。迁移后同步和失败不写入由 [test_datasets.py](../../tests/test_datasets.py) 覆盖。
- 弹窗通过 [getDanbooruInfo](../../app/src/danbooru/client.ts) 显示标准标签数量。[Worker](../../app/src/danbooru/dictionary.worker.ts) 按日期加载并保留当前版本，[词表解析和查询](../../app/src/danbooru/dictionary.ts) 优先精确匹配正式名，别名可对应多个正式名。`checkDanbooruTags` 提供批量查询，`searchDanbooruTags` 按完整命中优先、再按帖子数返回最多七个候选。
- [TagAutocomplete](../../app/src/components/TagAutocomplete/TagAutocomplete.tsx) 在单图编辑、批量添加、完整标签模式的替换目标、[标签检查](tag-audit.md)的单图编辑、禁用标签和外部检查包含与排除标签输入框中读取当前数据集的词表版本。逗号和换行界定替换范围。选中别名候选只写入正式名，保留原来的草稿与保存流程。[候选样式](../../app/src/components/TagAutocomplete/styles.module.css) 按分类着色。`useReviewKeys` 保留候选打开时的单图保存快捷键。
- [HomePage](../../app/src/Pages/HomePage/HomePage.tsx) 导入时要求填写角色名。`handleAcceptCharacter` 从默认词表的角色类候选拆出名称和末尾括号中的作品名，保留手填作品名。[词表查询](../../app/src/danbooru/dictionary.ts) 在限制候选数量前按类别过滤。`import_config` 校验并去除角色名首尾空白。已有未指定角色名的数据集仍可打开和同步。
- [useReview](../../app/src/review/useReview.ts) 切换数据集时重置筛选。[useTags](../../app/src/review/useTags.ts) 的裁切列表和标签列表默认覆盖全部分组，保留文件名、审核状态和图片、标签筛选。源图的 `group` 仍用于角色显示和导出。
- 进入导入表单时，表单替换已有数据集列表，顶部导入按钮改为“返回已有数据集”，焦点移到表单标题。两个返回按钮均恢复列表并将焦点还给导入入口；返回保留未提交的表单内容。
- 2026-12-17 核对了两种导入类型的“选择目录”。[client.ts](../../app/src/api/client.ts) 的 `selectDatasetDirectory` 通过 `POST /api/datasets/select-directory` 提交会话令牌。[server.py](../../webui/server.py) 校验后启动独立的 [select_directory.py](../../webui/select_directory.py) 进程，打开 Windows 系统目录选择器。选中后仅回填路径，取消或失败保留原值，点击“导入并打开”才提交导入。
- 导入表单提供“包含子目录”：选择完整打标类型时默认开启，选择待处理类型时默认关闭，可手动调整；`DatasetImportRequest.recursive` 经 `/api/datasets/import` 保存到运行配置。`import_config` 的图片校验、旧请求的自动类型判断与 `import_sources` 的实际同步使用相同扫描范围，关闭时仅扫描所选目录的直接文件。重新导入会更新该范围，打开与数据集栏同步沿用已保存的值，主页“刷新列表”只更新运行列表；历史记录缺少此字段时继续递归扫描。
- [useTags](../../app/src/review/useTags.ts)：筛选、选择、图片过滤篮、标签统计与操作范围。`filteredKeys` 和 `checkedImages` 只计算标签有效的样本，`outside` 列出筛选外勾选项，`editedCount` 统计目标中具有手动编辑记录的样本（不计去重和检查应用、撤销）。
- [ImageFilter](../../app/src/Pages/TagEditorPage/__internal__/ImageFilter/ImageFilter.tsx) 管理待过滤列表，点击“应用图片过滤”后与标签条件共同生效。标签编辑左栏提供仅选、追加、清空选择、缩略图大小和勾选预览。预览只读，可单看筛选外勾选项。[TagCards](../../app/src/Pages/TagEditorPage/__internal__/TagCards/TagCards.tsx) 以虚线和“当前”标记表示聚焦，以实心复选框和浅底表示批量勾选。过期标签显示状态并禁用编辑与勾选。右上角放大镜可在原列表内切换大图，不改变编辑对象和勾选。单图编辑时可显式切换到预览图。原文件名搜索位置展示可移除的包含、排除和图片过滤条件。[TagFilters](../../app/src/Pages/TagEditorPage/__internal__/TagFilters/TagFilters.tsx) 不按裁切类型筛图。`useReview` 的 `resetTagView` 动作通过草稿保护后清除聚焦、勾选、待过滤图片和全部筛选（含两处标签搜索），保留排序、批量操作输入和范围。批量编辑分段选择筛选或勾选范围，勾选不会自动切换范围。
- 标签编辑页的 [useTagCategories](../../app/src/Pages/TagEditorPage/useTagCategories.ts) 按当前数据集版本用 `checkDanbooruTags` 批量查询分类，筛选词和预览新增项单独补查。[页面样式](../../app/src/Pages/TagEditorPage/styles.module.css) 通过 `data-tag-category` 为标签列表、筛选条件、待删除项、共同标签和修改预览设置浅色背景。未收录或别名匹配多个类别时保留原样，不改写标签。
- 标签选择、筛选条件、批量预览、输入框、自动补全候选名与单图标签提示使用[打标页共用的 Fira Sans 字体](tagging.md)。[TagInput](../../app/src/Pages/TagEditorPage/__internal__/TagInput/TagInput.tsx) 通过 `labelClassName` 指定弹出候选名的样式，其他页面复用自动补全时保留默认字体。字体范围核对于 2026-12-29。
- [TagInput](../../app/src/Pages/TagEditorPage/__internal__/TagInput/TagInput.tsx) 负责标签筛选、批量编辑和单图编辑的快捷清空。可编辑字段有内容时显示清空按钮，点击后通过 `useReview.handleField` 清空当前字段并回到输入框。清空、移除条件、复位、勾选和清除筛选按钮共用 [NavigationIcon 图标](../../app/src/components/NavigationIcon/icons.tsx)。该交互核对于 2026-12-29。
- [TagEditorPage](../../app/src/Pages/TagEditorPage/TagEditorPage.tsx) 组合标签工具页；[BatchEditor](../../app/src/Pages/TagEditorPage/__internal__/BatchEditor/BatchEditor.tsx) 提供批量添加、搜索替换、删除和标签列表，由 [TagChoices](../../app/src/Pages/TagEditorPage/__internal__/TagChoices/TagChoices.tsx) 渲染标签筛选与次级操作按钮。[批量编辑样式](../../app/src/Pages/TagEditorPage/__internal__/BatchEditor/styles.module.css) 将范围、输入与底部操作固定在标签库两端，`#frequencies` 独立滚动。预览和恢复清理面板替换中间区域，可返回选标。删除模式点击标签切换待删除项，收起时可逐个移除，展开可粘贴多行，不更改图片筛选、焦点或勾选。应用删除成功后，从待删除输入框清除本次提交的标签；失败时保留选择，保存期间新增的待删除项继续保留。`useTags.allTargets` 收集当前数据集全部已接受且标签有效的样本，供独立去重按钮使用，不受操作范围、筛选或勾选影响；其余批量操作仍使用 `targets`。
- 批量添加与删除分别使用 `editTags` 和 `removalTags`，搜索替换使用独立字段。批量编辑支持全数据集去重。恢复原始打标按目标范围清空当前操作并设置 `restore_raw`，恢复自动移除的标签。[重新导入源 TXT](tagging.md)使用输入目录中的文件。[core.py](../../core/dataset_pipeline/core.py) 的 `Run.edit_tags` 只为实际改变标签的删除或替换保存一份 `tag_edit_undo`，记录原批次样本、操作索引与签名。[server.py](../../webui/server.py) 在 `/api/state` 返回批次摘要，`/api/edit` 的 `undo_tag_edit` 校验数据集与批次后调用 `Run.undo_tag_edit`。先核对全部样本和 TXT，再移除对应操作，保留后续添加、去重。存在冲突时整批拒绝。与[标签检查](tag-audit.md)的应用历史独立。
- [CropPage](../../app/src/Pages/CropPage/CropPage.tsx) 组合图片列表与裁切编辑器。[Library](../../app/src/Pages/CropPage/__internal__/Library/Library.tsx) 按筛选后的顺序从 1 编号，在文件名前显示序号。提供工作图缩略图、文件名悬停与复制。[server.py](../../webui/server.py) 的 `/image?kind=thumbnail` 从工作图按需生成长边至多 128 px 的 PNG，限制并发解码并按路径和文件版本缓存。列表请求失败会自动重试一次，仍失败可手动重试。画布继续读取完整工作图。[useTags](../../app/src/review/useTags.ts) 的 `cropStatus` 按异常、待审核、已完成分类。状态与文件名只限制裁切页的列表和连续前进。裁切页使用 [DatasetFilters](../../app/src/components/DatasetFilters/DatasetFilters.tsx)，各审核页面通过工作台打开 [PreviewDialog](../../app/src/components/PreviewDialog/PreviewDialog.tsx)。`useReview.setPreviewImage` 接收图片及当前可见列表快照，左右键切换，双击切换原始比例和适应窗口，拖动平移。与裁框共用 [useImageViewport](../../app/src/components/useImageViewport.ts) 处理滚轮缩放、平移范围和复位。
- [useReviewKeys](../../app/src/review/useReviewKeys.ts) 按活动工作区、控件焦点和弹窗状态分发按键。详见[审核与编辑快捷键](../../PREPROCESS.md#审核与编辑快捷键)。
- [CropCanvas](../../app/src/components/CropCanvas/CropCanvas.tsx)：图片四周增加长边 4% 的背景留白，让贴边手柄完整显示并可从留白区域起拖；绘制与鼠标坐标扣除留白偏移，选框新建、移动和缩放均限制在图片内，保存坐标仍相对图片。普通裁切与主体裁切共用该逻辑。按空格拖动画布，指针区分移动与角点缩放。按完整拖拽记录临时撤销和重做，切换选框、图片或离开页面后清空。通过 ref 管理 Canvas 与图片加载，卸载时释放 ResizeObserver。
- [CropEditor](../../app/src/Pages/CropPage/__internal__/CropEditor/CropEditor.tsx)：裁切审核与倍率/主体设置，提供“识别此图主体”的单图后台任务；仅在当前图检测到人物时显示主体下拉框及生成主体裁框按钮。倍率选项根据 `original_size` 在括号内显示输出分辨率，不放大保留原尺寸，1.5/2 倍按后端 Python `round` 的中点取偶规则对齐到 8 的倍数。
- CropEditor 的完整图按钮右侧提供“裁切主体”：画布切换为当前完整底图，在原图坐标内手动画框后应用；恢复入口在存在 `original_backup` 时显示。取消只放弃草稿，应用及恢复调用 `useReview.replaceSourceImage` 并清理本图的编辑选择。
- “专注裁切”由 CropEditor 切换，[useReview](../../app/src/review/useReview.ts) 管理 `focusCrop`。[工作台样式](../../app/src/App/styles.module.css) 和[数据集栏样式](../../app/src/App/__internal__/DatasetToolbar/styles.module.css) 隐藏页头、数据集栏、底部状态栏以及原有侧栏和原图区域。编辑器保留“退出专注”，离开裁切页或筛选后无图时自动退出。
- 工作区文件名后显示灰底分辨率标记，与左侧序号共用基础样式；普通裁切显示 `working_size`，主体裁切模式显示 `original_size`，对应当前画布的图片尺寸，不包含画布留白。
- CropEditor 标题行的圆圈问号在悬停或键盘聚焦时显示裁框状态对应的操作说明和画布快捷键，与数据集栏共用[提示样式](../../app/src/components/FormControls/styles.module.css)。CropCanvas 将适应窗口、撤销选框和重做选框放在同一行。选择“保存并接受”后，`advanceReview` 继续审核。全部活跃图片无待审裁框且无处理错误时，App 弹窗询问是否前往打标页，确认仅切换页面。
- “保存为待审”仅对修改后的普通裁框可用。“删除裁切”对未保存画框丢弃草稿，对已保存候选调用 `delete_crop`；`Run.delete_crop` 保留删除历史并从活动候选数组移除对应项，完整图禁止删除。`advanceReview` 从删除项原位置继续定位待审候选。`/api/state` 隐藏旧版 `rejected` 记录，前端只展示待审/已接受状态；文件同步保留已删除后的候选清单。
- [styles.module.css](../../app/src/App/styles.module.css)：统一使用桌面审核布局，全局选择器用于保持已有 DOM 样式契约，局部 `.page` 不生成布局盒。[主页样式](../../app/src/Pages/HomePage/styles.module.css) 将操作栏、当前数据集和已有数据集列表按内容高度排列在居中的单栏内，溢出时由主页内容区滚动。
- [app/src/theme.css](../../app/src/theme.css)：黑白灰语义色板与共享间距；页头、主页及普通工具页使用 `--review-page-gutter`，裁切和标签主体不增加外层留白，其数据集栏沿用 `--review-editor-gutter`。
- 工作台的筛选、模型、目录和预览下拉框使用受控 [Select](../../app/src/components/Select/Select.tsx)。标签工具、打标、标签检查和“数据集”页共用[控件样式](../../app/src/components/FormControls/styles.module.css)，并复用 [RangeInput](../../app/src/components/RangeInput/RangeInput.tsx)、[Switch](../../app/src/components/Switch/Switch.tsx) 和 [DisclosureSummary](../../app/src/components/DisclosureSummary/DisclosureSummary.tsx)。业务状态仍由各页面及 review 上下文管理。
- 从顶栏“主页”切换数据集。裁切页将目录、全部图片处理范围、超分及主体识别按钮合为一行，说明由各按钮旁的问号提供悬停与键盘聚焦提示。打标和标签编辑页的数据集栏显示类型及目录。页头 `#tagTab` 的页面名称为“标签编辑”，内部阶段标识为 `tag`。各页签顶栏根据当前数据集的标签记录显示[导出入口](dataset-utilities.md)。
- [app/src/api/client.ts](../../app/src/api/client.ts)：同源请求与会话 token；请求 URL、操作载荷沿用 Python 协议。
- [webui/server.py](../../webui/server.py)：API、图片、编辑/后台任务、会话，以及可选的 `app/dist` 静态资源。
- [core/dataset_pipeline/datasets.py](../../core/dataset_pipeline/datasets.py)：发现运行、验证目录并生成独立路径；`import_config` 使用请求的 `cropMode=prepared/manual`，未传或为 `auto` 的旧请求仍按 TXT 存在与否判断；`import_sources` 只复制原始图片和按模式接入同名标签，保留未变化的审核记录；`upscale_source` 只更新工作图并映射已有裁框，`detect_source` 在当前工作图生成候选并保留已审核/编辑的裁框。
- `datasets.replace_source_image` 负责 `crop_subject` / `restore_original`：新底图保存于工作目录，首轮主体裁切保存可恢复的 `original_backup`；每次替换重置倍率、全部裁框、检测结果和活动标签，完整图重新登记为已接受。输入目录不被覆盖，多次主体裁切仍可恢复首轮裁切前原图。`manual_processing` 阻止同步重新导入旧 TXT，并允许成品数据集中重置后的单图重新识别和超分；源文件内容变化后同步会丢弃旧底图替换状态。
- [core/dataset_pipeline/core.py](../../core/dataset_pipeline/core.py) 的 `Run.load` 加载工作记录并通过 `read_tag_files` 读取已登记的工作 TXT。
- `atomic_json` 先写入并刷盘临时文件，再原子替换记录；Windows 访问/共享冲突（5/32/33）最多重试两秒，兼容页面轮询短暂读取 manifest。不会先删除旧记录；持续占用、权限不足及其他写入错误仍报告失败。

普通审核启动进入 `home`，读取空白会话状态和已有运行列表。裁切、打标、标签编辑和标签检查在加载数据集前禁用。独立分析会话及普通会话的 `?analysis` 页面参数都可直达“数据集 → 数据集分析”。`/api/datasets/import`、`/api/datasets/open` 以及数据集栏同步在后端启动 `sync_sources`，由 `import_sources` 同步目录。切换数据集会重置筛选和选择。完整打标数据集在没有待审裁框时进入标签编辑，待处理数据集进入裁切。返回主页保留当前工作，继续按钮恢复本次会话的审核阶段。打标完成时，若当前在主页、LoRA 文件、数据集或标签检查页则保留所在页，其他情况进入打标页。

已导入数据集后可进入独立[打标页](tagging.md)，在右侧工作区设置模型和重新打标。支持 WD / PixAI 单模型与混合打标，完成后可按阈值合并与过滤，从左侧缩略图查看单图标签色阶。完整数据集重新导入源 TXT 的恢复行为见该专题。

主页“管理数据集”显示逐项删除操作，确认框列出工作目录和导出目录。`/api/datasets/delete` 校验会话 token、任务互斥和运行锁，通过 `datasets.delete_dataset` 清理项目 `runs/<名称>` 与同名 `dataset-ready/<名称>`，保留输入素材及共享模型；项目外、非独立目录、链接或与其他运行/输入目录重叠的目标拒绝删除。清理成功后刷新首页列表；删除当前运行时清空后端会话及前端审核选择，停留首页。删除过程中出错会报告错误，不承诺已删除文件可回滚。

`start_upscale`、`start_detect`、`start_tag` 与导出共用任务互斥。待处理模式的顶部超分和识别作用于全部活跃图片。API 仍兼容 `group` 角色范围，单图 `source` 优先。完整打标模式保留原格式和尺寸，缺少 TXT 时以空标签导入并提示。待处理模式只导入图片。同一目录和角色以不同模式导入会建立独立运行。

`import_sources` 用 `preserve_filename` 标记导入素材，并在版本父目录中保留 `relative` 记录的名称、扩展名大小写与层级。`caption_name` 和标签的 `caption` 路径记录原 TXT 名称。旧记录同步时更新存储路径并保留当前编辑。`Run.tag_file` 统一读写已登记的标签路径。完整图和裁片的输出路径及覆盖规则见[训练集导出](dataset-utilities.md)。

主体裁切后的 `original` 指向新底图，`original_size` 与倍率选项同步更新；完整图打标和导出改为读取该底图，保留原相对文件名与扩展名，恢复后重新使用原始输入。`tag_key` 与超分缓存键包含主体底图身份，避免复用未裁切时的结果。刷新/重新打开保留未变化图片的主体底图及备份，历史标签不会自动回填为当前结果。

Python 后端按职责拆分：`core/dataset_pipeline/` 保留数据集导入、处理、裁切、打标、审核记录与导出；`webui/` 负责启动、HTTP 服务、设置和 Vite；`tools/` 放独立分析、图像降噪、批量图片处理与 LoRA 文件工具。WebUI 调用流水线和工具，流水线不反向导入这两层。所有包从仓库根目录导入，测试不再设置 `PYTHONPATH=core`；数据、配置、虚拟环境和 BAT 保持原位置，已有 JSON 工作记录不需要迁移。

## 开发与验证

从根目录执行 `npm run dev --prefix app` 或 `npm run build --prefix app`。Vite 默认代理 `http://127.0.0.1:8765` 的 `/api` 与 `/image`；启动器通过 `REVIEW_API_URL` 传递所选 API 端口。生产构建输出 `app/dist/`；Python API 可在构建后直接提供该产物。

Python 验证从根目录执行：

```powershell
.venv-preprocess/Scripts/python.exe -m unittest discover -s tests
```

现有验证入口：[test_preprocess.py](../../tests/test_preprocess.py)、[test_tag_editing.py](../../tests/test_tag_editing.py)、[test_datasets.py](../../tests/test_datasets.py)。数据集接入检查使用合成图片，通过本地 HTTP API 核对导入类型、递归范围及重新打开、目录同步、切换、TXT 与审核记录保留；打标传输与导出检查保留原图片字节和文件名。不代表真实模型运行验证。

相关专题：[启动链](launcher.md)、[数据集分析](dataset-analysis.md)、[LoRA 文件工具](lora-files.md)。
