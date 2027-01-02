---
section_aliases:
  标签检查入口与检查设置: [左侧导航, 导航图标, 标签自动补全, 检查范围]
  检查模型和处理张数: [模型处理数量, auditModels, 模型配置快照, 观察协议版本, executionId]
  本地视觉模型和采样参数: [API 地址, 默认模型, qwen3.5, 输出 token, max_tokens, top_k, top_p, min_p, repeat_penalty, presence_penalty, 上下文超限]
  外部模型列表与 API Key: [外部视觉模型, DeepSeek, 模型端点, LLM 代理, 获取模型, 推理强度, /api/audit/models]
  卸载 Forge 生图模型: [显存, unload-checkpoint]
  外部检查范围: [按图片筛选, rating, 未分级图片, 包含任一标签, 排除任一标签, save_external_filter, externalFilter, 仅手动, 全部启用]
  确认外发和限制图片仅在本地处理: [SFW, externalConsent, prepare_external_batch, preview_external_audit, 本次仅本地处理, 始终仅本地处理, save_local_only, excludeImages]
  分模型并发与停止检查: [stop_audit, externalConcurrency, 并发滑杆, 并发请求数]
  检查进度和 SAM 3 续跑: [AuditProgress, auditStage, 断点续跑, samResume]
  SAM 3 视觉证据与检测缓存: [Sam3Detector, LM Studio, sam3BatchSize, audit_sam, count_framing_angle_v6_sam3, SAM 3 子进程异常退出, PYTHONHOME, SRE module mismatch]
  动作专项: [actionAudit, 站立, 坐姿, 跪姿, 举手, 手持物]
  错标检查与禁用标签: [异常, virtual youtuber, start_audit, 仅规则检查]
  增量数据的错标与漏标比对: [原数据集参考图, 多张参考图, 增量参考图, 参考标签, incrementalReferences]
  构图与角度: [构图范围, 身体部位可见性, 拍摄角度, cowboy shot, upper body, full body, head out of frame, feet out of frame, from above, from below, from side, from behind, shoulder_view, waist_view, pitch_basis, count_framing_angle_v6]
  姿势检测与构图复核: [OpenPose, DWPose, framing_evidence]
  人物数量与旧建议失效: [solo, 此前检查, count_framing_angle_v5, count_framing_angle_v5_sam3]
  失败和不确定样本的单项重试与批量重试: [失败原因, 重试失败项, retry_audit_samples, retry_audit_failed]
  按筛选清空检查结果: [clear_audit_results]
  漏标补充与自定义特征: [核心特征, 数据集参考图, 参考图选择弹窗, 标签组合, 多选, 多特征检查, featureRuns, 可观察描述, 目标标签, /api/tag-audit/feature]
  换装检查与基准过期: [标准服装描述, 标志性配饰, 明显换款, 服装部位可见性, alternate costume, 双图比较, start_costume_audit, describe_costume, 逐部位原始观察, save_costume_reference]
  原设外套专项: [部分脱下, 模型判断冲突, 外部复核, specialtyRuns, start_specialty_audit, save_specialty_review, save_specialty_scope]
  审核卡片和批量补标确认: [筛选全选, 空结果, 原始判断, 固定批量审核栏]
  工作标签写入与批次撤销: [apply_audit, ignore_audit, undo_audit, auditPatch, 局部刷新, 忽略卡顿]
---

# 标签检查、外部模型筛选与人工审核

[返回功能导航](../feature-map.yaml)

覆盖错标、漏标、换装和外套专项的模型调用、结果审核与撤销。打标或导入 TXT 后均可检查。运行检查只保存观察和建议，应用建议或手工编辑才改变工作标签。

## 标签检查入口与检查设置

- [TagAuditPage](../../app/src/Pages/TagAuditPage/TagAuditPage.tsx) 通过与“数据集”页共用的 [SideTabLayout](../../app/src/components/SideTabLayout/SideTabLayout.tsx)，提供错标检查、漏标补充、换装检查、外套专项和检查设置。侧栏图标与顶栏共用 [NavigationIcon](../../app/src/components/NavigationIcon/NavigationIcon.tsx)。漏标和换装共用参考图选择弹窗，补标及删除建议共用应用历史与撤销。
- [Header](../../app/src/App/__internal__/Header/Header.tsx)：顶栏“标签检查”入口，与“标签编辑”并列，工作台忙碌或未加载数据集时禁用。
- [AuditSettings](../../app/src/Pages/TagAuditPage/__internal__/AuditSettings/AuditSettings.tsx) 展示当前模型并提供直达[通用设置](launcher.md)的按钮。此页保留禁用标签、错标视觉开关、卸载 Forge 生图模型和外部检查范围。当前数据集禁用标签、包含任一标签和排除任一标签共用 [TagAutocomplete](../../app/src/components/TagAutocomplete/TagAutocomplete.tsx)，按当前数据集的词表版本补全。

[tag_audit.py](../../dataset_pipeline/tag_audit.py) 的 `eligible_samples` 仅选择活跃源图中已接受且标签有效的样本，不受标签编辑页筛选和勾选影响。读取 `tag.image` 对应训练图，由 [image_part](../../dataset_pipeline/composition_evidence.py) 校正 EXIF 并转为 RGB，长边最多 1536 像素。标签检查的工作标签、特征选标和规则输入使用普通训练标签视图。四种 `rating:` 标签可用于打标筛选及外部检查范围控制，不进入检查建议。分级来源见[图片内容分级](tagging.md#图片内容分级)。

## 检查模型和处理张数

[DatasetToolbar](../../app/src/App/__internal__/DatasetToolbar/DatasetToolbar.tsx) 在已打标数量后显示当前检查子页的模型，检查设置页不显示。[auditModels.ts](../../app/src/Pages/TagAuditPage/auditModels.ts) 区分当前配置与已有结果，标注外部模型的全部启用、按图片筛选或仅手动模式，运行中读取 [server.py](../../webui/server.py) 的 `/api/job` 返回的 `auditModels` 分配量。已有结果按样本 `executionId` 关联执行记录，漏标按当前特征汇总，换装排除参考图，外套专项分别统计本地和外部观察。多模型按来源和模型 ID 显示张数，包含失败记录，不受列表筛选影响。

[tag_audit.py](../../dataset_pipeline/tag_audit.py) 的 `audit_run` 为每轮错标、特征和换装检查及重试记录执行配置和观察协议版本。混合分流按本地、外部模型分别记录。`tag_audit.executions` 通过 `executionId` 关联样本和建议，外套专项另存独立观察。

## 本地视觉模型和采样参数

[server.py](../../webui/server.py) 的 `audit_options` 优先使用[通用设置](launcher.md#共享模型与网络代理)的本地模型，保留当前检查的禁用规则、视觉开关、并发和 SAM 3 选项。首次保存共享配置前，[getDatasetModels](../../app/src/review/models.ts) 从数据集的旧参数和项目默认值生成配置。模型需提供本机 HTTP 兼容接口，地址保留服务要求的 `/v1` 前缀。检查本身不启动 Forge。

[tag_audit.py](../../dataset_pipeline/tag_audit.py) 的 `request_observation` 向 `/chat/completions` 发送图像和提示词，禁止重定向，不读取环境代理。本地输出上限留空时使用 8192，采样参数留空时不发送相应字段。模型思考和最终答复共用输出预算。本机接口返回 HTTP 400 且含 `context size has been exceeded` 时提示关闭思考或增大上下文。

## 外部模型列表与 API Key

[ModelSettings](../../app/src/App/__internal__/Settings/__internal__/ModelSettings/ModelSettings.tsx) 管理外部模型、端点和推理参数。“获取模型”和“刷新模型”通过 [client.ts](../../app/src/api/client.ts) 的 `getAllAuditModelList` 请求 `POST /api/audit/models`。[tag_audit.py](../../dataset_pipeline/tag_audit.py) 的 `list_audit_models` 使用当前端点、密钥及[通用设置的代理](launcher.md)请求 `GET /models`，读取 `data[].id`。列表不判断图像能力，支持筛选、选择和手填。切换端点或修改密钥后清空候选。

[costumeDescriptionKey.ts](../../app/src/Pages/TagAuditPage/costumeDescriptionKey.ts) 按接口地址将 API Key 保存在浏览器本地存储中。OpenAI 官方与 DeepSeek 预设需要密钥，自填兼容接口可留空。停用外部模型保留密钥，显式删除需要确认并保存设置。外部批量检查、生成描述、专项复核和[角色触发词](dataset-tools.md)共用该端点的密钥。发送前校验所确认的模型、接口地址与 SFW 声明。

[server.py](../../webui/server.py) 的 `external_model` 仅在未保存共享模型时读取 `tag_audit.costumeDescriptionModel`。当前页面通过[通用设置](launcher.md#共享模型与网络代理)保存模型。共享模型已配置时，服务端拒绝旧的 `save_costume_description_model` 请求。OpenAI 官方端点请求将 `max_tokens` 转为 `max_completion_tokens` 并省略 `top_k`、`min_p` 和 `repeat_penalty`。

## 卸载 Forge 生图模型

[AuditSettings](../../app/src/Pages/TagAuditPage/__internal__/AuditSettings/AuditSettings.tsx) 中独立的“Forge 模型”分组提供“卸载 Forge 生图模型”按钮，通过 [server.py](../../webui/server.py) 的 `POST /api/forge/unload-checkpoint` 连接全局设置中的 Forge。项目有后台任务或 Forge 正在处理任务时拒绝卸载。空闲时由 [ForgeClient](../../dataset_pipeline/forge.py) 调用 Forge 的 `/sdapi/v1/unload-checkpoint`，为视觉检查腾出显存和内存。按钮只连接已经运行的 Forge，不启动服务。

## 外部检查范围

[externalFilter.ts](../../app/src/Pages/TagAuditPage/externalFilter.ts) 的 `matchesExternalFilter` 估算匹配数量和单图可用性，[tag_audit.py](../../dataset_pipeline/tag_audit.py) 的 `matches_external_filter` 按工作标签执行实际筛选。`save_external_filter` 单独保存当前数据集的 `tag_audit.externalFilter`。停用共享外部模型会保留各数据集的筛选条件。“仅手动”不保存筛选对象，保留外部描述与单张复核，批量检查默认本地。“全部启用”只保存 `{all: true}`，跳过分级和标签判断，仍遵守逐图本地限制与发送确认。“按图片筛选”至少选择一种允许的分级。没有分级的图片只按普通标签的包含与排除条件筛选。有分级的图片还须命中所选 rating，分级冲突或未知时仅本地检查。排除优先，双图请求的参考图也必须符合条件。

## 确认外发和限制图片仅在本地处理

[TagAuditPage](../../app/src/Pages/TagAuditPage/TagAuditPage.tsx) 通过 `preview_external_audit` 预览错标、漏标、换装及重试范围，外套专项通过“按筛选条件检查”或“全部外部检查”进入相同流程。[tag_audit.py](../../dataset_pipeline/tag_audit.py) 的 `prepare_external_batch` 计算外部图片、预计请求次数、本地数量及范围摘要。用户可取消、全用本地模型或确认 SFW 后发送。服务端再次校验范围、模型、接口和图片版本，按目标分别使用本地或外部参数并关联各自的执行记录。凭据和[本机代理](launcher.md)只随请求传递，外部失败不切换服务重发。

[server.py](../../webui/server.py) 的 `start_job` 复用实际任务校验，在清除旧结果和启动线程前返回预览。[AuditUploadDialog](../../app/src/Pages/TagAuditPage/__internal__/AuditUploadDialog/AuditUploadDialog.tsx) 共用于批量预览、参考描述和专项请求，保留规则允许的候选图，逐图标明实际外发或本地处理。批量预览用 `excludeImages` 排除本次图片，`save_local_only` 按来源和裁切候选将长期限制立即保存到数据集的 `tag_audit.localOnly`，取消弹窗也会保留，取消勾选可解除。两类限制与原筛选取交集，不改训练标签。调整后重新预览，范围摘要绑定实际外发图，发起检查时重新校验。参考图被排除时整组双图检查转为本地。单张专项和生成服装描述也检查长期限制和已保存的外部筛选条件，弹窗可直接改用本地模型。

## 分模型并发与停止检查

[tag_audit.py](../../dataset_pipeline/tag_audit.py) 的 `observe_samples` 按目标分本地、外部两条队列。在检查设置中分别调整本地 `concurrency` 和外部 `externalConcurrency`，范围各为 1–16，随检查保存到数据集。原并发值沿用到本地，外部默认 1。视觉请求通过线程池限制同时执行数量。后台任务线程逐份合并、保存并更新完成数，单份视觉请求失败不终止其他样本。

错标、漏标、换装和外套专项（含重试）运行时可点击“停止检查”。[server.py](../../webui/server.py) 的 `stop_audit` 按任务 ID 通知后台，`observe_samples` 停止从两条队列取样，发送前再次检查停止信号，已发出的请求正常返回并保存，后续特征不再启动。任务从 `running`（`stopping`）进入 `stopped` 后，[useReview.ts](../../app/src/review/useReview.ts) 刷新结果并提示已完成、未完成数量。已返回的失败项计入已完成并单独标明，换装参考图不计入请求进度。

## 检查进度和 SAM 3 续跑

[server.py](../../webui/server.py) 通过 `auditStage` 和 `auditProgress` 报告当前阶段、批次及本批完成量。[AuditProgress](../../app/src/Pages/TagAuditPage/__internal__/AuditProgress/AuditProgress.tsx) 在工作区右侧显示总进度、当前批次和缓存、检测、复核三步，外套专项复用同一张卡片。检测计数只含本批需要补测的图片，复核按已保存的样本计数，底部状态栏保留单行总进度。

开启 SAM 3 后，[resume_key](../../dataset_pipeline/audit_evidence.py) 比对本地观察配置、SAM 版本、样本图片和标签，以及特征或服装基准等检查范围。并发、批大小和 LM Studio 自动管理开关不影响续跑。再次启动时 `unfinished` 跳过已保存的样本，已记录的失败项通过重试入口处理。多特征任务还按 `samFeatureBatch` 跳过已完成的特征。外套专项在 `prepare_specialty_check` 中按 `samDone` 筛选。关闭 SAM 3 后再次启动全量检查会重新检查样本。

## SAM 3 视觉证据与检测缓存

[检查设置](../../app/src/Pages/TagAuditPage/__internal__/AuditSettings/AuditSettings.tsx)中的 SAM 3 开关默认关闭，旁边提示先运行 `install-sam3.bat`。安装与显卡要求见 [PREPROCESS.md](../../PREPROCESS.md)。错标及共用这一轮的构图、角度与动作检查使用 `count_framing_angle_v6_sam3`，沿用原有 Danbooru 规则、人工应用和撤销。特征、换装与外套专项共用检测缓存。

- [audit_evidence.py](../../dataset_pipeline/audit_evidence.py) 的 `evidence_batches` 默认每批 50 张，按图像版本、模型权重与推理参数查询 `audit_sam`。按目标保留成功结果（含空列表），缺项和失败项再次检测。人物和 DWPose 复用 [audit_geometry.py](../../dataset_pipeline/audit_geometry.py) 的裁切记录或独立训练图缓存。
- [sam_worker.py](../../dataset_pipeline/sam_worker.py) 的 `worker_command` 使用 `-E -X utf8` 启动独立的 Python 3.12，忽略 WebUI 传入的 `PYTHONHOME` 等变量，避免加载错误版本的标准库。子进程收到首条检测请求时才加载 KohakuGBC 的 Sam3Detector。[安装脚本](../../install-sam3.bat) 复用同一条启动命令。
- LM Studio 自动管理只操作键名和实例 ID 均匹配的本地模型。需要检测时先卸载，子进程退出后恢复。缓存完整时直接复用已加载实例。关闭自动管理后由用户安排显存。
- [composition_evidence.py](../../dataset_pipeline/composition_evidence.py) 的 `targets_for` 合并固定目标、构图部位、工作标签和 WD、PixAI 分数线索。`composition_content` 将关键点与局部框映射到训练图，保留遮挡与不确定判断。本地可附加一张内存标记图和图内局部放大区域，外部按原发送确认范围只附原有单图及文字证据。
- 自定义特征加入目标标签，换装、外套加入服饰目标。`auxiliary_options` 和 `evidence_note` 只给待查图附定位文字，保持原参考图和请求图片数量。自动管理开启且 LM Studio 报告模型支持关闭思考时，本地增强请求使用 `reasoning_effort=none`，避免思考输出占满上下文。

### 动作专项

[action_audit.py](../../dataset_pipeline/action_audit.py) 中的动作判断仅在开启 SAM 3 和 `actionAudit` 时随错标视觉检查执行，与构图共用一次请求。按站、坐、跪、躺、交叉手臂、举手、扶腰、持物及常见物品返回逐项依据。多人归属不清、支撑不明或互相矛盾时保留不确定或不可观察。动作删除建议在错标页，补标建议在“漏标补充 → 构图、角度与动作”。重试后新动作判断不再支持的待处理建议会撤回。

## 错标检查与禁用标签

[TagAuditPage](../../app/src/Pages/TagAuditPage/TagAuditPage.tsx) 的 `handleStartAudit` 用不带特征 ID 的 `start_audit` 启动错标检查。[tag_audit.py](../../dataset_pipeline/tag_audit.py) 的 `inspect_sample` 先执行禁用规则。身份和来源类使用用户明确填写的当前数据集禁用标签，按规范化后的完整标签匹配。禁用列表默认空，填写后可关闭错标视觉检查，仅顺序执行禁用规则。自定义特征、换装、专项和样本重试仍需视觉模型。视觉服务失败时仍保存本图规则结果。若已标 `full body` 且几何证据明确冲突，视觉请求失败时仍可生成该项删除建议。

## 增量数据的错标与漏标比对

从[管理数据集](review-app.md)进入增量批次后，“错标检查”和“漏标补充 → 构图、角度、动作与参考图”共用[原数据集参考图选择器](../../app/src/Pages/TagAuditPage/__internal__/IncrementalReferences/IncrementalReferences.tsx)。开启视觉检查后，可按文件名或工作标签搜索，选一张或多张供整批使用。候选限于原数据集中活跃、已接受且工作标签有效的样本，过滤分级标签后没有标签的图片不列出。重做已合并批次时排除本批样本。

[incremental_audit.py](../../dataset_pipeline/incremental_audit.py) 的 `validate_incremental_references` 校验来源、图像版本和工作标签。选图后整轮仅使用本地模型，不参与外部分流。[inspect_sample](../../dataset_pipeline/tag_audit.py) 完成常规视觉观察后，另发一次请求，将所选图片及各自的工作标签与当前增量图和标签比对。模型须依据目标图可见细节说明增删理由，遮挡或不确定的细节应跳过。补标只接受指定参考图含有且目标图缺少的标签，删除只接受已有的目标标签。人数、构图、角度、动作及禁用标签沿用原有检查规则。未选择参考图时沿用常规检查。

删除建议在“错标检查”按“原数据集参考图”筛选，补标建议在“漏标补充”审核。仅在人工确认后修改增量样本工作 TXT，可按应用批次撤销。参考图或其工作标签变动会使旧建议过期。比对失败时可从“错标检查”重试，参考图不会被写入或列入目标进度。

## 构图与角度

启用视觉检查后，“错标检查”和“漏标补充 → 构图、角度与动作”从任一入口运行一次即可。两者都使用不带特征 ID 的 `start_audit`，无需参考图。每张训练图的构图观察使用一次视觉模型请求。`count_framing_angle_v6` 要求模型分别报告人数、身体部位可见性、构图、大腿是否明显入镜、躯干朝向、俯仰及侧背方向。构图字段只接受下列主景别标签或空值，特写和头部出框另行判断。依据用中文描述可见部位和画面边缘。旧记录保留当时的原始判断。`migrate_audit` 用同一次执行、同一张图的已有观察复核旧版待处理建议，将仅依据性别少计或缺少腰胯证据的侧背冲突标为已过期。重新运行可补取新的观察字段。

[composition_audit.py](../../dataset_pipeline/composition_audit.py) 按 [Danbooru 构图分组](https://danbooru.donmai.us/wiki_pages/tag_group%3Aimage_composition) 中的景别与视角释义组织提示词。按标签核对 `assess_composition` 的结果，不要求每图都有景别或角度标签。

- [cowboy shot](https://danbooru.donmai.us/wiki_pages/cowboy_shot) 要求露脸，髋部以下能辨认出一段明显的大腿，画面下沿在大腿至膝盖处截断。只见衣摆、腰胯或大腿根一小部分时按上半身判断。双膝完整、其余符合全身构图时，按一只脚或两只脚出框区分 `foot out of frame` 与 [feet out of frame](https://danbooru.donmai.us/wiki_pages/feet_out_of_frame)。遮挡不算出框。单人检测置信度在 0.7 至 0.8 之间且双膝关键点明确在画内时，也可拦截与膝位矛盾的景别互换，不据此判定脚部出框。
- [upper body](https://danbooru.donmai.us/wiki_pages/upper_body) 约从腰部往上，可以同时有 [head out of frame](https://danbooru.donmai.us/wiki_pages/head_out_of_frame)。后者要求强调单个主体的躯干，头部被画面裁至双眼出框或完全出框。完整躯干可见时，不依赖人像判断删除上半身或补特写。另核对 `portrait`、`lower body` 和 `close-up`。
- [full body](https://danbooru.donmai.us/wiki_pages/full_body) 要求人物占画面大部分。项目审核允许发梢、附属物、脚尖、鞋边或手的一小部分轻微出框。脚部截断程度不清时转人工复核。远处完整的小人物按占比和缩略图可辨性区分 `wide shot` 与 `very wide shot`。
- [from above](https://danbooru.donmai.us/wiki_pages/from_above) 和 [from below](https://danbooru.donmai.us/wiki_pages/from_below) 依据观察者的俯仰视角判断。[from side](https://danbooru.donmai.us/wiki_pages/from_side) 和 [from behind](https://danbooru.donmai.us/wiki_pages/from_behind) 看主体相对镜头的朝向。两轴独立。通过 `shoulder_view` 对照肩部重叠、成对双肩与躯干朝向。衣物背片或回头动作不能单独确定背面，侧后方须同时确认侧腰和背面才能同时补两项。v6 的 `horizontal_conflict` 在已有侧背标签与新方向不一致时，要求髋部完整可见且 `waist_view` 独立支持新方向。否则侧背删标和补标一起暂缓，俯仰仍单独检查。`pitch_basis` 核对俯仰与多个可见顶面、底面或平视透视是否一致。抬眼、低头、单只抬起的脚或背景天空不能单独证明俯仰。

### 姿势检测与构图复核

[审核几何检测](../../dataset_pipeline/audit_geometry.py) 的 `framing_evidence` 对共用视觉检查中的每张训练图复核构图，无需已有 `full body`。优先复用工作图裁切前的检测和裁框，否则读取按图片版本保存的 `audit_geometry/v1/`。缺缓存时先[检查模型并提示下载](launcher.md#按需下载检测模型)，再由单个后台线程调用 [vision.detect](../../dataset_pipeline/vision.py) 在训练图上本地运行人物、头部和 DWPose 检测。检测失败后继续视觉检查。

DWPose 使用 OpenPose 身体点位顺序。对单个人物，`_waist_edge` 按肩髋距离判断画面下沿是否靠近髋部。肩髋、膝部证据与模型的大腿取景冲突，或人物贴边且下肢定位不可靠时，暂缓给出这两种景别的互换建议。双踝、脚趾和脚跟均可靠入镜时，模型报告脚出框会转复核。仅脚尖在裁框外不触发几何删标。头部、脚踝或手腕等关键点明确在裁框外仍可作为全身错标证据。二维姿势点不单独判定背面和侧面。

### 人物数量与旧建议失效

[tag_audit.py](../../dataset_pipeline/tag_audit.py) 的 `count_conflict` 和 `superseded_visual_findings` 判断人数冲突和旧建议是否应撤回。人数、`solo` 和 `no humans` 仅生成删除建议。`count_conflict` 在总人数低于标签要求或明确检出的同类人数超过标签数量时才建议删除数字人数标签。总人数足够、仅性别分类导致少计时转为不确定。构图和角度分别使用 `framing` 和 `angle`，按工作标签生成单项删除或添加建议。禁用标签不补。重跑或重试按标签撤回已有明确新结论的待处理建议，仍成立的更新依据及执行记录。新协议成功复核的样本也会撤回未获支持的 v3、v4 构图和角度待处理建议。失败与未执行的样本保留原建议。卡片执行 ID 与本轮同图记录不同时显示此前检查的模型，并标明本轮是否失败。失败和不确定样本在错标页复核或重试，已应用批次仍可撤销。[TagAuditPage](../../app/src/Pages/TagAuditPage/TagAuditPage.tsx) 的 `compositionSamples` 也识别 v5 和带 SAM 3 的旧观察协议。

## 失败和不确定样本的单项重试与批量重试

[server.py](../../webui/server.py) 接受 `retry_audit_samples` 和旧 `retry_audit_failed` 请求。[tag_audit.py](../../dataset_pipeline/tag_audit.py) 的 `retry_sample_indices` 选择指定样本或当前状态下的全部目标。启动全量新检查会先清除对应轮次的失败记录，重试和续跑跳过这一步。

错标检查的“不确定”和“失败”样本都在主清单，支持通过状态下拉框或计数按钮筛选。每条记录显示训练图、模型依据或失败原因以及当前工作标签。[AuditSampleActions](../../app/src/Pages/TagAuditPage/__internal__/AuditSampleActions/AuditSampleActions.tsx) 提供单张编辑与重试，与[单图编辑](review-app.md)共用 [TagAutocomplete](../../app/src/components/TagAutocomplete/TagAutocomplete.tsx)。人工编辑更新工作 TXT，模型观察记录会保留。

漏标和换装也支持重试单个失败样本或当前轮次的全部失败样本。重试使用当前填写的模型、地址和并发数，沿用已保存的禁用规则和原轮次的特征定义或标准服装参考。重试只替换目标样本的观察记录，按新状态移动条目，其他样本的结果继续保留。重试过程保留工作 TXT。进度区显示任务进度和完成状态，整轮任务中断时报告任务级错误。

### 按筛选清空检查结果

[TagAuditPage](../../app/src/Pages/TagAuditPage/TagAuditPage.tsx) 的 `handleClearResults` 打开确认弹窗，由 [tag_audit.py](../../dataset_pipeline/tag_audit.py) 执行 `clear_audit_results`。错标检查、漏标补充和换装检查可从操作行右侧清空“不确定”“失败”及“待处理”或“待补标”筛选。错标检查和漏标补充还可按“已过期”筛选清空。确认后，`clear_audit_results` 校验当前数据集并清除当前检查符合筛选条件的所有分页记录。错标检查的建议还受类型筛选约束。内置构图、角度、动作及增量参考图使用 `category=composition` 仅清空相应状态的补标建议。自定义特征和换装校验当前轮次 ID，按主清单显示的有效状态移除对应观察及其关联的补标建议。清空只写入检查记录，已应用批次的撤销依据保留在批次历史中。

## 漏标补充与自定义特征

[feature_audit.py](../../dataset_pipeline/feature_audit.py) 管理特征定义、参考图版本、禁用标签冲突及特征观察协议。[TagAuditPage](../../app/src/Pages/TagAuditPage/TagAuditPage.tsx) 的 `ReferencePicker` 和 `FeatureForm` 通过 [server.py](../../webui/server.py) 的 `/api/tag-audit/feature` 保存定义与参考图。“查看特征”可选择内置“构图、角度与动作”，或切换到自定义特征。自定义特征的目标标签包含上述构图或角度时，[observe_feature](../../dataset_pipeline/tag_audit.py) 在特征描述后附上对应类别的 Wiki 判据，仍按组合判断。

数据集可保存多条特征。新增或编辑时，在双栏弹窗左侧选择一张已接受且标签有效的训练图。在右侧查看图片，并从工作标签中勾选一个或多个目标标签。换图会清空已选标签。确认后填写名称和可观察描述，说明标签组合指向的视觉特征。现有单标签定义可照常打开和使用。

一次可勾选多个特征，后台按顺序执行单特征任务并累计进度。每个请求发送一个特征的名称、可观察描述和一张目标训练图。模型判断描述中各项是否共同出现，并返回 `present`、`absent`、`unobservable` 或 `uncertain` 和简短依据。参考图及其版本用于选取和校验目标标签，保存在应用内。模型服务拒答、截断或返回无效结果时，该样本进入失败状态。

“查看特征”切换当前显示的结果。`tag_audit.featureRuns[featureId]` 保存各特征最近一轮，旧的单个 `featureRun` 按其中的特征 ID 迁移。重跑只更新所选特征的轮次及其待处理队列。

确认整个特征存在且缺少目标标签时才生成补标建议，每张图只建议添加缺失的标签。已一致、未发现、不可观察、不确定和失败可在状态筛选中查看。组合中任一目标标签命中禁用列表时，需要调整规则或目标标签再检查。

## 换装检查与基准过期

[costume_audit.py](../../dataset_pipeline/costume_audit.py) 管理基准服装版本、包括头部配饰的双图比较协议，以及原设外套的专项提示词和状态校验。[TagAuditPage](../../app/src/Pages/TagAuditPage/TagAuditPage.tsx) 通过 `save_costume_reference` 保存基准，`start_costume_audit` 启动检查。在右侧“标准服装参考”区域从当前数据集选图并查看预览。可直接填写标准服装描述，也可通过 `describe_costume` 生成上衣、外套、下装、鞋袜和头部配饰的描述草稿。核对、编辑后可点击“保存参考图和描述”供专项使用，或直接运行换装检查。换装检查将每张待查图与参考图、已确认的服装描述发给本次选择的视觉模型。生成草稿默认使用本地模型。选择外部描述时需确认参考图和 SFW 声明。

模型逐部位给出两图的可见性、可见衣物和差异类型。`headwear` 比较帽子、发带、发饰的形状和结构。头部配饰明显换款可作为主衣物变化的辅助依据，只有头部配饰换款时显示为不确定。颜色、普通小饰物、褶皱、布料摆动和原设外套穿着变化归入局部差异。缺少共同可见部位时归入不可观察。旧换装结果仍可读取，更新后的双图请求记录 `described_regions_v2` 执行协议。

确认描述、参考图版本、样本结果和通过校验的逐部位 `regions` 保存在 `tag_audit.costumeRun`。读取旧结果时，[audit_view](../../dataset_pipeline/tag_audit.py) 可依据有效的 `regions` 将旧的不确定样本显示为局部差异。缺少有效依据的旧记录沿用原状态，应用和撤销历史仍保存在批次记录中。旧双图协议生成的待补标和已忽略建议仍会过期。

左侧默认筛选“识别为换装”，同时呈现待补标和已标注的换装图。缺少 `alternate costume` 时生成补标建议，可单张或勾选后批量确认，应用后归入“已标注换装”。“可见部分一致”、局部差异、不可观察、不确定和失败均可单独筛选。检查摘要统计局部差异的样本数，列表显示逐部位判断依据。已忽略和过期的换装结果可在“全部状态”中查看。`costume_baseline_changed` 比较已确认的参考图版本和描述与检查快照。相同基准重复保存仍有效，任一变化后上一轮标为过期，需要重新检查。读取、重试和应用建议共用 `addition_current` 校验，旧数据没有独立确认记录时沿用轮次基准。保留原观察、已应用记录及批次撤销。

## 原设外套专项

[SpecialtyAudit](../../app/src/Pages/TagAuditPage/__internal__/SpecialtyAudit/SpecialtyAudit.tsx) 的 `filterSample` 统一判断冲突计数、筛选和卡片提示。仅当本地与外部观察均有效、穿着状态明确且不同时计入。失败、过期、无法判断的观察不计入。有效人工结论解除冲突，保留两份模型观察。按穿着状态筛选时，依次使用未过期的人工、外部和本地判断。

[tag_audit.py](../../dataset_pipeline/tag_audit.py) 的 `save_specialty_scope` 复用换装检查已保存的基准服装参考图和描述版本，另行确认原设有外套及其识别细节。外套页可直接进入共用参考图的选择弹窗。`start_specialty_audit` 双图请求只判断原设外套的可观察性与穿着状态。区域不可观察时，服务端归为无法判断。旧配饰专项记录保存在历史数据中，当前配饰对照直接写入换装的 `regions`。

`tag_audit.specialtyRuns` 按专项协议、参考图和定义版本保存，读取时按对象显示最近确认的输入版本。每张图分别记录本地观察、外部观察与 `save_specialty_review` 保存的人工结论。观察记录关联执行配置、模型与目标图版本。参考定义或训练图变化时标记旧结果过期，人工结论优先用于状态筛选。模型检查或重试只更新对应来源的观察。专项状态从独立字段读取，应用批次与工作 TXT 仅由原有标签操作更新。

本地检查可重试单个失败样本或当前对象的全部本地失败项。可从单张目标图发起外部检查和外部重试，服务端校验确认的模型和 SFW 声明，发送所选目标图与该对象的参考图。每次外部执行都要确认，“全部本地检查”与本地失败重试走本地模型。

## 审核卡片和批量补标确认

[TagAuditPage](../../app/src/Pages/TagAuditPage/TagAuditPage.tsx) 使用 `emptyMessage` 区分空结果，`handleDecision` 处理应用和忽略。错标、漏标和换装的结果区区分未运行、无待处理项、筛选无匹配和需复核，提供查看全部、清除筛选及可用的重试入口。[结果区样式](../../app/src/Pages/TagAuditPage/styles.module.css) 将滚动限定在列表内，选择后在下方显示批量审核栏。卡片优先显示建议、状态与理由，勾选框和单项决策分开。「原始判断」提供模型、工作标签、完整依据与来源，换装记录有部位信息时同时展示。专项卡片也可展开查看模型与标签。大图按当前筛选跨页浏览，参考图独立预览。

运行检查不修改工作 TXT。操作行可选择本页待处理项，或跨分页选择当前状态和类型筛选范围内的全部待处理项。单项和批量删除错标、补标都通过[共享确认框](review-app.md#操作提示与二次确认)显示所选建议数量、目标标签及撤销方式。确认补标后将缺少的目标标签追加在现有标签后，作为人工标签进入导出。历史建议缺少动作字段时按删除处理。单项应用也作为一个批次。

## 工作标签写入与批次撤销

[tag_audit.py](../../dataset_pipeline/tag_audit.py) 的 `edit_audit` 通过 [server.py](../../webui/server.py) 接收 `apply_audit`、`ignore_audit` 和 `undo_audit`，与后台任务互斥。忽略仅写入检查记录，应用时将同一图片的变动合并并记录到工作标签操作中。特征定义、参考图、图像版本（标签键、路径、裁框、文件尺寸和修改时间）或相关类别标签变化时，待处理和已忽略结果会过期。参考样本失效、图片变化或所选标签被移除时，需要重新确认参考图和标签。手动补上目标标签后，旧建议无法再应用。图片、相关标签和特征版本一致时，重跑保留忽略决定。此前使用参考图参与推理的待处理结果会过期，原定义可直接重新检查。应用批次仍可从历史撤销。

每个应用批次保存样本前后标签及图像版本。撤销要求图片和当前标签仍与该批次应用后快照一致。有后续编辑时拒绝覆盖，可以先撤销后续批次。写入异常会尝试恢复受影响 TXT 与记录。导入来源图片和 TXT 不写入。[标签编辑的单步撤销](review-app.md#标签撤销)由另一份记录控制。

工作台读取 `/api/state?compact=1` 时省略源图、裁框、打标历史及撤销批次的标签快照，完整记录仍保存在磁盘。审核卡片使用[工作区缩略图](review-app.md#工作区缩略图与大图预览)。提交决定时，后端重新读取工作 TXT，校验结果是否有效，只备份本次操作可能改动的记录及文件。

[AuditSnapshot](../../webui/audit_patch.py) 核对页面版本、工作标签和图片状态。状态一致时返回本次决定影响的建议状态、工作标签和批次，[mergeAuditPatch](../../app/src/Pages/TagAuditPage/auditPatch.ts) 更新对应的前端记录。外部修改 TXT、图片变动、参考标签影响其他轮次或页面有并发读取时，工作台重新获取完整状态。

## 验证入口

[test_audit_geometry.py](../../tests/test_audit_geometry.py) 覆盖肩髋和膝部位置、脚尖轻微出框、双足关键点、裁框外关键点、无关头部、训练图更换和裁切记录保护。

[test_tag_audit.py](../../tests/test_tag_audit.py) 使用合成图片与本机可控接口覆盖景别边界、回头看与躯干朝向、旧构图建议复核、复合视角、构图增删与撤销、混合分流下的独立并发与停止、多特征剩余队列取消、失败隔离、按状态及单项重试、旧失败重试请求、按筛选清空与数据保护、旧删除建议、数据集参考图和选标校验、漏标单图、多特征结果隔离和旧记录迁移、换装描述生成与双图请求、可见性和差异门槛、逐部位观察与轮次配置保存、检查保留 TXT、补标写入、版本过期、忽略与批次撤销。

专项回归覆盖四种状态、不可观察门槛、单项失败重试、外部双图范围与凭据、人工结论保护，以及保存重开后的专项和原有换装记录。
