# KohakuGBC 本地验证与 MOSS-Image 标注接入计划

已用 31 张图片完成 GBC 全流程基准和 SAM 3 单模型对照。在独立仓库 `C:\Workspace\KohakuGBC` 增加原生 Qwen3.5-4B NF4 推理，同一清单前 10 张完成两轮全流程验证。推荐紧凑 JSON 配置，含启动平均 50.80 秒/张，全部 155 条模型回复通过结构校验。8 GB 单卡可以运行，显存余量较小。下一步先复核标注质量，再决定是否接入 WebUI。现有标签检查的推理替换单独评估。

## 第一阶段 · 独立验证

### 31 张完整推理基准（2026-12-30）

独立仓库的报告及原始数据在 `runs\exusiai\results\`，包括 `README.md`、`graphs.jsonl`、`samples.csv` 和 `batches.csv`。

| 项目 | 实测配置 |
|---|---|
| 环境 | [KohakuGBC](https://github.com/KohakuBlueleaf/KohakuGBC) `3202d9b9`，独立 Python 3.12.10 环境，PyTorch 2.14.0+cu130，`cache/Togeari/src` 配合 Togeari 0.3.0 Windows 原生扩展 |
| 硬件 | Windows，RTX 5070 Laptop，8151 MiB 显存 |
| 数据 | `D:\LoraTrainingMaterial\exusiai\alter` 顶层 22 张 JPG、6 张 PNG、3 张 JFIF。按 `runs\exusiai\jobs.jsonl` 读取副本，原件和副本逐一核对 SHA-256 通过。排除所有子目录，保留显式清单以免[默认扫描器](https://github.com/KohakuBlueleaf/KohakuGBC/blob/3202d9b95c21760c338ef5278faa1eb8ecb93ae1/src/kohakugbc/io/sources.py)漏掉 JFIF |
| 视觉语言模型 | 历史基准使用 LM Studio 加载 Unsloth Qwen3.5-4B-MTP-GGUF `UD-Q4_K_XL`，关闭 MTP 和思考，VLM 并发 1，最多 3 张图在途 |
| 检测和名称匹配 | 复用本项目 `.local\sam3` 权重，BF16，每批 1 个裁切、4 个图文对。SAM 3 文本编码器及 EmbeddingGemma-300M 在 CPU 运行 |
| 推理范围 | 全图查询，`mid` 配合 `sam3`，完成实体检测、局部描述、实体合并和关系描述，输出 GBC Graph。未启用额外的 PixAI 区域打标 |

- **结构检查**通过 31/31，合计 552 个节点。转换为 MOSS Layout 草稿共 369 个框，每图 8～14 个，中位数 12。尚未逐图人工复核、导出训练 TXT 或验证 LoRA 训练效果。
- **运行稳定性**存在风险。首段完成 6 张后系统提交余量降至约 637 MiB，主动停止并卸载模型，内存增长原因未查明。后续 25 张分 9 批跑完，批间卸载 Qwen。各段累计运行约 46.1 分钟，整卡最低空闲显存采样值 58 MiB。
- **吞吐量**按后续 25 张统计，含启动和装卸平均 84.3 秒/张，仅调度阶段平均 72.7 秒/张。同批多张在途，单图从入队到完成的中位延迟为 155.3 秒。调度期间 VLM 通道繁忙率 98.18%，SAM 3 为 7.48%。优先验证 VLM 性能，检测加速幅度不能直接套用到整条流水线。

### SAM 3 单模型对照

仅在独立仓库的 `.venv` 安装 `triton-windows==3.9.0.post30`。按清单复测 31 张，每张全图使用相同的 4 个提示词，阈值 0.3。下表排除解码、首次加载和预热，显存为 PyTorch 推理期间的保留峰值。详见 `runs\exusiai\triton\README.md`。

| 模式 | 单张中位耗时 | 推理保留峰值 |
|---|---:|---:|
| BF16 | 361.48 ms | 1596 MiB |
| BF16 + Triton | 224.38 ms | 1596 MiB |
| MXFP8 | 448.95 ms | 1142 MiB |
| MXFP8 + Triton，复用缓存 | 163.69 ms | 902 MiB |

MXFP8 加载时先将 BF16 权重放入显存，量化完成后释放一次空闲缓存。复测的加载保留峰值为 1638 MiB，双模型共存需留出启动空间。与 BF16 相比，MXFP8 + Triton 有 5 张图的原始检测数不同，待人工对照框位置和漏检、误检情况。

### 原生 Qwen3.5-4B NF4 验证（前 10 张）

独立仓库在 `qwen35` 引擎增加可选 `quantization="nf4"`，默认沿用 BF16。通过 ModelScope 下载 [Qwen3.5-4B 官方权重](https://huggingface.co/Qwen/Qwen3.5-4B) 到 `cache\Qwen3.5-4B`。启动时从 CPU 逐层向 GPU 加载并压缩语言模型的大型投影，使用 bitsandbytes 0.51.0 的 NF4 双重量化。视觉塔、共享词嵌入、输出头和 DeltaNet 小型门控投影保留 BF16。该路径无需 LM Studio 或 llama.cpp。磁盘上保留原始权重，每次启动重新量化。

测试固定取 `runs\exusiai\jobs.jsonl` 前 10 条，按 SHA-256 校验副本。使用 `native_nf4.py`、`sam3_mxfp8.py`、`mid` 和 `sam3` 控制配置。每次只处理 1 张图、1 个 VLM 请求，`max_seqs=capacity=max_jobs=1`。上下文 6144，分块预填充 512，关闭前缀快照，开启 CUDA Graph 解码。SAM 3 使用 MXFP8 + Triton，复用本项目权重，文本编码器和 EmbeddingGemma-300M 在 CPU 上运行。

Qwen 加载前后 PyTorch 已分配显存的差值约 3612 MiB，包含状态池和解码图后约 3910 MiB。单独对照同一份量化权重解量化后的矩阵乘法，1 和 512 token 的投影输出最低余弦相似度均超过 0.99999。该对照只验证量化层计算，未测相对原始 BF16 模型的标注质量损失。

每轮独立启动一次，连续处理 10 张，图间不卸载模型。第二轮仅将 VLM 的 `any_whitespace` 改为 `False`。两轮均无任务失败、引擎重试或显存不足报错。

| 指标 | 首轮，允许任意空白 | 复测，紧凑 JSON |
|---|---:|---:|
| 从启动到退出 | 635.08 秒 | 508.03 秒 |
| 所有模型就绪 / 首张写出 | 47.98 / 107.25 秒 | 55.15 / 96.25 秒 |
| 含启动平均每张 / 每分钟完成数 | 63.51 秒 / 0.94 张 | 50.80 秒 / 1.18 张 |
| 调度阶段平均每张 | 58.46 秒 | 45.03 秒 |
| 单图入队到完成中位数 / P90 | 59.27 / 69.32 秒 | 45.21 / 52.84 秒 |
| 通过对应 JSON Schema 的回复 | 154 / 157 | 155 / 155 |
| 回复文本重新分词合计 | 21,195 token | 15,107 token |
| 连续 CUDA Graph 解码采样 | 52.41 token/s | 52.77 token/s |
| Graph 节点 / Layout 有效框 | 183 / 119 | 179 / 121 |
| 整卡占用峰值 / 最低空闲 | 7259 / 633 MiB | 7377 / 515 MiB |
| 推理进程专用 / 共享 GPU 内存采样峰值 | 5958 / 190 MiB | 5802 / 94 MiB |
| 系统提交余量最低值 | 4379 MiB | 4404 MiB |

- **采用紧凑 JSON**。首轮第 3、5、6 张的局部回复分别涉及天空、披风和黑白服装，末尾重复空白，达到 512 token 上限前未闭合对象。三次都返回 `Ok`，Graph 仍可生成。复测同图同框的天空请求从 11.81 秒降到 2.96 秒，另两个请求的实体或框发生变化。正式接入时逐条校验模型回复，失败时记录图片、区域和原始回复，避免只检查任务返回值。
- **速度差异**。紧凑 JSON 总耗时下降 20.0%，回复文本缩短约 29%，连续解码速度接近。两轮请求数和实体集合不同。复测的 VLM 请求累计 417.01 秒，约占调度时间 92.6%。历史 GGUF 使用不同的在途张数、检测精度及装卸方式，不能据此单独归因于量化或引擎。
- **统计口径**。整卡和提交余量约每秒采样，进程 GPU 计数器在测试中途开始、约每 5 秒采样。复测步骤日志未写出最终计数行，解码采样按已有的 14,842 个相邻单 token CUDA Graph 步骤间隔计算，不含预填充、图像编码和其他步骤。回复长度统一用本机 Qwen tokenizer 重新分词。任务、模型回复和 Graph 数量分别按调度事件、原始回复和落盘文件核对。
- **结果完整性**。复测 10 个键与输入一一对应，图像尺寸匹配，全图和所有带框实体均有描述。MOSS 草稿每张 8～14 个框，未发现越界或退化框。历史同 10 张为 184 个节点和 123 个框，6 张图的框数变化。尚未逐框人工验收或试训。
- **首图抽查**。`01ed4f22…jpg` 的两轮全图描述均将人物手中的金色物件标为香烟，首轮还写成了点燃状态，图中缺乏明确的燃烧或烟雾证据。历史结果将它描述为笔状物。应将这类小物件及其关系一并纳入复核，避免错误从全图描述传给局部训练标注。

独立仓库的 `runs\exusiai\nf4_10\` 和 `runs\exusiai\nf4_compact\` 分别保留两轮数据。打开复测目录的 `review.html` 可在同图上切换本次和历史标注，悬停区域描述可逐框复核。另有 `graphs.jsonl`、`moss-drafts.jsonl`、`replies.jsonl`、`samples.csv`、`metrics.json` 和 `extra.json`。草稿按原图长宽分别取最接近的 16 倍数生成，未写回素材或生成训练 TXT。

### 怎样判断这次验证是否有用

| 检查项 | 需要保留的证据 |
|---|---|
| 完整性 | 输入清单、成功与失败记录、逐图 Graph 和失败原因。按唯一键对账，列出遗漏、重复、空描述和无有效框的样本 |
| 速度 | 分别记录模型加载、首张完成、整批墙钟时间、每分钟完成数。用各任务的开始和完成时间计算单图延迟中位数与 P90 |
| 资源 | 记录加载前、各模型加载后、推理峰值和卸载后显存，以及系统内存、共享 GPU 内存、重试和显存不足情况 |
| 标注质量 | 在图片副本上叠加框，检查人物漏检、重复框、服装归属、局部描述与关系错误。记录需要手工修改的样本及典型问题 |
| 训练可用性 | 抽查转换后的 Layout，记录每图框数和文本长度。用目标训练端的 tokenizer 统计含聊天模板的 token 数，单列可能截断的样本 |

任务返回成功仍可能缺少局部描述。复核时保留原始 Graph 和对应图像，区分推理失败、检测空结果与转换丢失。若首轮结果难以判断，可在同一批副本上比较 `small` 和 `large`，再决定默认详细程度。

## 第二阶段 · 性能可接受后接入 WebUI

### 1. 分开管理推理后端、样本标注和导出格式

保留 WD、PixAI 和混合打标。新增 KohakuGBC 选项，在 [打标页面](app/src/Pages/TaggingPage/TaggingPage.tsx) 和 [任务入口](webui/server.py) 进行 Forge 检查前分流。继续使用 [现有打标流程](dataset_pipeline/tagging.py) 的已接受样本范围、覆盖确认、逐图保存、进度反馈和失败保留逻辑。

按任务启动独立 GBC 服务，优先利用上游 [HTTP 服务](https://github.com/KohakuBlueleaf/KohakuGBC/blob/main/src/kohakugbc/io/service.py) 的 `POST /jobs`，用样本键关联返回结果。停止时取消待发任务，处理并保存已返回的结果，释放本轮启动的资源。默认本机处理，日后接入外部服务时沿用图片外发限制。

每个样本记录自己的标注格式。重新打标部分失败时，同一批允许同时存在旧标签和新 Layout。原始 Graph、可编辑标注和训练导出文件分别保存，manifest 保留引用、图片版本和推理配置。重做增量与恢复历史时隔离可写文件，避免覆盖先前的人工修改。

### 2. 按格式提供编辑能力

| 标注形式 | 编辑与保存 |
|---|---|
| Danbooru 标签 | 沿用标签列表、阈值、去重、批量操作和标签检查 |
| 自然语言 | 保留完整段落、标点、下划线和换行，提供多行文本编辑 |
| 混合描述 | 标签与自然语言分区编辑，按目标格式组合导出 |
| MOSS Layout | 图片框选与元素列表联动，支持新增、删除、移动、缩放框，编辑全局描述、元素分类、局部描述、标签和文字原文，预览最终 JSON |
| 其他 JSON 或 XML | 预留原文保存与编辑，待明确目标格式后再扩展专用字段 |

[工作文件读写和训练导出](dataset_pipeline/core.py)、[数据集导入与回读](dataset_pipeline/datasets.py) 及 [前端保存逻辑](app/src/review/useReview.ts) 都要按格式处理。逗号拆分、下划线替换、排序、去重、角色前缀和词频统计仅应用于明确的标签字段。

### 3. 从 GBC 转为 MOSS-Image Layout

1. 以接受裁切、校正方向后的候选图片为坐标基准，保存 GBC 原始节点、描述、边和归一化框 `[left, top, right, bottom]`。裁切变化后标注应标为过期。
2. 使用 [from_gbc 与 to_moss](https://github.com/KohakuBlueleaf/KohakuGBC/blob/main/packages/kohakugbc-data/src/kohakugbc_data/prompt/moss.py) 生成编辑草稿。显式传目标宽高，草稿用左上角像素 `abs / xyxy`。转换会展平层级、跳过无有效框节点，默认分类均为 `object`，关系默认不写入。提供人物与文字分类校正，并保留可恢复的原图谱。
3. 遵照 [OpenMOSS Layout 规范](https://github.com/OpenMOSS/MOSS-Image/blob/main/skills/moss-image-prompt-enhancer/references/layout.md)，保留 `summary.caption` 和扁平的 `items`。每项包含 `label`、`caption`、`bbox`，分类为 `character`、`object` 或 `text`。文字项另填实际可见的 `text`。无有效框时提示复核。
4. 按 [官方编译器](https://github.com/OpenMOSS/MOSS-Image/blob/main/skills/moss-image-prompt-enhancer/scripts/compile_prompt.py) 校验尺寸、边界、字段和非空内容。训练画布宽高为 16 的正整数倍，框起点向下取整、终点向上取整，再减去画布中心，按 `[y_min, x_min, y_max, x_max]` 输出。最终使用 `abs_centralized / yxyx` 的紧凑单行 JSON，移除草稿宽高。

### 4. 与训练端对齐

当前 `kaggle-lora-scripts` 的 `cloud/moss_config.py` 读取同名 TXT。固定画布可先试用 `nl` 模板传递整行 JSON，关闭标签打乱、逐标签丢弃和未同步坐标的翻转。逐样本核对训练端实际裁切范围及输出尺寸，任何几何变换都要同步更新框。若导出时无法获知最终画布，应在训练端按实际裁切、缩放和翻转结果编译 Layout。

[KohakuMossTrainer 的 GBC 模板](https://github.com/KohakuBlueleaf/KohakuMossTrainer/blob/78416a26f947ea075feb1c4d48db5f069d515c02/docs/concepts/data.md) 使用专有图文本，需与 OpenMOSS Layout 分开验收。该版本[文本编码器](https://github.com/KohakuBlueleaf/KohakuMossTrainer/blob/78416a26f947ea075feb1c4d48db5f069d515c02/src/kohakumoss/encoders/text/tokens.py) 默认上限为 4096 token。超长时优先精简次要元素并重新验证完整 JSON，避免截断结构。

最后用同一批图片对照训练纯标签、自然语言和 Layout，检查角色一致性、服饰归属和空间位置。独立推理验证只回答运行与标注问题，训练效果需另行验证。

## 后续可选方向 · 复用 GBC 推理能力做标签检查

以下两项可独立评估，本轮保留现有运行环境、设置和检查流程。

1. **SAM 3 检测**。[安装脚本](install-sam3.bat) 和 [SAM 3 子进程](dataset_pipeline/sam_worker.py) 已使用项目内 `.local\KohakuGBC` 的 `Sam3Detector`，按 BF16、`fp8=None`、预测框运行。可先评估将独立仓库的 MXFP8 + Triton 配置迁入现有子进程。按真实检查目标复核人物、部位和服饰框及分数，并为不同精度和实现版本隔离 [检测缓存](dataset_pipeline/audit_evidence.py)，保留按目标补测、分批续跑和几何证据。
2. **本地 Qwen 视觉检查**。[本地模型设置](app/src/review/models.ts) 允许配置模型，[标签检查](dataset_pipeline/tag_audit.py) 向配置端点的 `/chat/completions` 提交图片与提示词。[证据收集](dataset_pipeline/audit_evidence.py) 可通过 LM Studio 管理模型装卸。若改用 GBC 原生 VLM，需单独适配图文请求、结构化回复、模型装卸及停止后的在途结果保存。GBC 的 `POST /jobs` 返回图谱，无法直接替代检查接口。用错标、漏标、构图与动作、特征、换装和外套专项验证单图、标记图、参考图及上下文容量，保留外发限制、人工审核、应用和撤销。

## 工作量估算

| 工作 | 预计人日 |
|---|---:|
| 独立环境、依赖和本机性能验证 | 1～3 |
| 多格式读写、历史和增量重做 | 2～3 |
| GBC 服务管理、任务进度、停止与恢复 | 2～3 |
| 打标模式、专属设置与结果预览 | 1～2 |
| 文本、混合描述及可视化框编辑 | 3～5 |
| Layout 编译、导出与重新导入 | 2～3 |
| 关键回归、数据保护和文档 | 1 |
| **合计，含独立验证** | **12～20** |

上表为最初的接入估算，含首轮验证。原生 Qwen 量化适配与稳定性验证、标签检查推理替换、训练端动态坐标转换（另估 2～4 人日）、GBC 原生分片导出、自动人物分类与 OCR、跨格式批量编辑和局部视觉检查均未计入。

上游参考资料包括 [推理引擎配置](https://github.com/KohakuBlueleaf/KohakuGBC/blob/main/docs/guides/engines.md)、[Windows 单卡测量](https://github.com/KohakuBlueleaf/KohakuGBC/blob/main/docs/performance/real-engines.md)、[SAM 3 显存测量](https://github.com/KohakuBlueleaf/KohakuGBC/blob/main/docs/performance/detector.md) 和 [MOSS-Image 中文指南](https://github.com/OpenMOSS/MOSS-Image/blob/main/USERGUIDE_ZH.md)。其他硬件和批量配置的公开测量仅供选择起始配置。
