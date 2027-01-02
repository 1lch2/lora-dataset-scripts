---
section_aliases:
  同步后筛选未识别图片: [未裁切, 单独裁切, 补裁切, 按分辨率超分, 零候选, proposal_version, undetectedSources]
  按尺寸超分与单图倍率调整: [start_upscale, 坐标映射, upscale_source, 透明背景, 透明底, 白底超分, Alpha 通道]
  批量主体识别与单图识别: [start_detect, 识别此图主体, detect_source, 重新识别]
  停止批量超分和主体识别: [停止超分, 停止识别, 停止生成裁切候选, 取消后续请求, stop_crop]
  人物检测与头部检测: [DWPose, imgutils, waifuc, 关键点]
  GPU 推理与 CPU 回退: [CUDA, 显卡加速, 推理设备, ONNX_MODE, detectionDevice, cuDNN, TF32]
  选择主体和生成裁框候选: [多人图, IoU, select_person, 与完整构图重复]
  裁片何时移除 full body: [full_body_conflict]
  Forge 客户端: [ForgeClient, upscalers, extra-single-image]
---

# 工作图超分、主体检测与几何裁框

[返回功能导航](../feature-map.yaml)

覆盖裁切页的分步处理、候选生成和 Forge 请求。审核交互及更换完整底图见[审核工作台](review-app.md#裁切主体与恢复原始图)。

## 同步后筛选未识别图片

- 原始素材[同步](review-app.md#数据集栏与同步)后，点击裁切页左侧「未识别」，可再按文件名缩小范围。[数据集栏](../../app/src/App/__internal__/DatasetToolbar/DatasetToolbar.tsx)显示范围内的图片数。先按需超分，再识别主体。超分不会让图片离开列表，识别成功后图片移出，首次识别失败可重试。切换到「待审核」查看生成的裁框。
- [datasets.detect_source](../../dataset_pipeline/datasets.py) 成功后写入 `proposal_version`，即使没有生成裁框也会记录。普通同步保留未变图的记录，源图重新初始化、裁切主体或恢复原图时清除。单纯调整倍率会清空检测结果，但保留识别过的记录。手动画框和打标均不改变识别记录。
- [server.py](../../webui/server.py) 的 `is_undetected` 标记有工作图且没有候选版本的活跃源图，随 `/api/state` 返回 `undetected`。[useReview.startCropJob](../../app/src/review/useReview.ts) 在「未识别」下用 `undetectedSources` 提交列表中的源图 ID，空列表禁用两项批量操作。服务端按当前数据集或增量批次校验，拒绝空列表、重复或已失效的选择。其他审核筛选不改变批量范围。

## 按尺寸超分与单图倍率调整

- [server.py](../../webui/server.py) 的 `process_job` 处理 [DatasetToolbar](../../app/src/App/__internal__/DatasetToolbar/DatasetToolbar.tsx) 发起的 `start_upscale`。按活跃图片逐张比较，只处理默认倍率高于当前倍率的图片。[geometry.default_scale](../../dataset_pipeline/geometry.py) 在底图总像素低于 `1024² × 80%` 时取 1.5 倍，其余取 1 倍。
- [CropEditor](../../app/src/Pages/CropPage/__internal__/CropEditor/CropEditor.tsx) 的单图 `scale` 可选 1、1.5 或 2 倍。完整打标模式下隐藏批量入口，仅更换或恢复过底图的图片允许手动调整。
- [dataset_pipeline/datasets.py](../../dataset_pipeline/datasets.py) 的 `upscale_source` 从当前完整底图生成工作图，倍率为 1 时直接使用底图。它根据实际宽高映射已有裁框，面积不足的已接受裁框退回待审，旧裁片标签失效，并清空检测记录。工作图缓存键含来源或替换底图身份、倍率和 Forge 超分配置。
- 单图和批量超分遇到带透明通道或透明色的底图时，[upscale_rgb](../../dataset_pipeline/core.py) 按每个像素的透明度合成白底 RGB 图后再交给 Forge。原始文件和 1 倍底图保留透明度。带透明信息的图片重新超分时使用独立缓存键，避免复用未合成白底的旧工作图。

## 批量主体识别与单图识别

- [useReview.startJob](../../app/src/review/useReview.ts) 先检查检测模型，用户取消时不会提交。[server.py](../../webui/server.py) 的 `/api/edit` 接收 `start_detect`，与超分、打标及导出任务互斥。裁切页工具栏默认处理原始素材的全部活跃图片，也可[只处理未识别图片](#同步后筛选未识别图片)。API 还接受 `group` 限定角色。“识别此图主体”发 `source`，优先于分组。完整打标模式仅允许单图且要求 `manual_processing`。
- [datasets.detect_source](../../dataset_pipeline/datasets.py) 在当前工作图上进行 EXIF 转向和 RGB 转换后调用 `vision.analyze`。重识别保留完整图、已审核候选、手动候选及已有裁框编辑或标签的候选，过滤与保留候选 ID 相同或高度重叠的新提案。识别可在未超分时执行，使用本地检测模型。
- 单张识别或超分失败时，`process_job` 记录源图错误并继续处理其余图片。前端轮询 `/api/job`，结束后刷新数据集列表和工作记录，失败详情见[工作台状态栏](review-app.md#状态栏任务进度与错误详情)。

## 停止批量超分和主体识别

- 在[裁切页数据集栏](../../app/src/App/__internal__/DatasetToolbar/DatasetToolbar.tsx)启动「按尺寸超分」或「识别主体并生成裁切候选」后，对应按钮变为「停止」。点击后显示「正在停止…」，等待当前请求结束。全量、未识别筛选和增量批次都可停止，单图操作沿用原流程。
- [useReview](../../app/src/review/useReview.ts) 通过 `/api/edit` 发送 `stop_crop` 和启动时返回的任务 ID。[server.py](../../webui/server.py) 校验数据集、批次、任务类型和 ID，停止分派后续图片。已经提交给 Forge 或进入本地识别的图片继续处理和保存，未开始的图片保留原记录。等待 [Forge 就绪](../../webui/launcher.py)时也可停止等待，不会关闭 Forge。
- [状态栏](review-app.md#状态栏任务进度与错误详情)依据 `/api/job` 的 `stopping` 和终态 `stopped` 显示进度与结果，已处理数包含失败项，错误详情可单独查看。停止后刷新工作记录和数据集列表。再次启动时按当前范围重新计算，识别剩余图片可用[未识别筛选](#同步后筛选未识别图片)。

## 人物检测与头部检测

[dataset_pipeline/vision.py](../../dataset_pipeline/vision.py) 按需导入 `imgutils` 和 waifuc。`detect` 使用动漫人物检测 `m/v1.1`、头部检测 `head_detect_v2.0_s`，将已检测人物框交给 DWPose，保存框、置信度和关键点。`analyze` 通过 waifuc 的单图处理动作调用检测与候选计算，与 `detect` 均在导入模型库前启用离线模式，沿用 `HF_HOME` 或默认指向项目的 `runs/.models`。单图或批量识别前按需[检查和下载模型](launcher.md#按需下载检测模型)。

## GPU 推理与 CPU 回退

- [安装 GPU 版](launcher.md#安装运行依赖与开发依赖)后，[vision.py](../../dataset_pipeline/vision.py) 在首次检测时预载 CUDA 和 cuDNN。设置 `ONNX_MODE=cpu` 可强制使用 CPU。人物、头部和姿势模型关闭 TF32，减少坐标取整偏差。裁框几何计算仍在 CPU 上完成。
- 裁切与[标签检查的几何复核](../../dataset_pipeline/audit_geometry.py)共用单个推理线程，跨任务复用模型。读取设备和设置精度依赖 imgutils 0.19.0 的内部会话缓存，升级时需核对 YOLO 与 DWPose 实际调用的会话。若 CUDA 库加载失败或运行时自动回退，可继续使用 CPU。推理抛出可识别的 CUDA 库错误时，清除会话缓存，在 CPU 上重试当前图片一次，后续图片沿用 CPU。
- [server.py](../../webui/server.py) 通过 `/api/job` 的 `detectionDevice` 返回本次启动后各模型最近一次成功推理的会话设备和回退标记。[裁切页数据集栏](../../app/src/App/__internal__/DatasetToolbar/DatasetToolbar.tsx) 显示「待检测」「GPU」「CPU」或「GPU + CPU」，部分或全部回退时附加「已回退」。悬停或聚焦可查看各模型详情，尚未运行过的模型显示「未加载」。

## 选择主体和生成裁框候选

- [dataset_pipeline/geometry.py](../../dataset_pipeline/geometry.py) 对单人图可直接生成候选，多人图由用户指定主体。`propose` 根据选定人物框、匹配头框和可靠的肩、髋、膝、踝及眼部关键点，生成头部、腰上、膝上、眼睛到小腿和下半身候选。下半身要求左右膝可靠可见且有足够膝下空间。候选先纵向后横向扩展至目标面积，限制在图内，再按最低面积和 IoU 筛掉不足或重复的范围。
- [Run.select_person](../../dataset_pipeline/core.py) 处理“生成主体裁框”的 `person` 请求，复用已保存的检测结果。旧候选整组存入历史，活动列表保留完整图并换成新候选，同 ID 继承的标签标为过期。原有手动画框只留在历史中。
- `Run.change_crop` 在接受时校验最低面积及与完整图、已接受裁片的重叠度。裁框坐标实际变化时回到待审，已有裁片标签标为过期。

## 裁片何时移除 full body

[geometry.full_body_conflict](../../dataset_pipeline/geometry.py) 需要单人且置信度足够，并找到裁掉的可靠身体关键点或头框。[打标](../../dataset_pipeline/tagging.py)据此记录自动移除项。[标签检查的几何证据](../../dataset_pipeline/audit_geometry.py)也会调用此函数，检查结论见[标签检查](tag-audit.md)。

## Forge 客户端

[dataset_pipeline/forge.py](../../dataset_pipeline/forge.py) 的 `ForgeClient` 集中处理 Forge 请求、模型清单和响应解析。

- 数据集工作图超分调用 `/sdapi/v1/extra-single-image`，使用配置中的两套模型和混合比例（`/sdapi/v1/upscalers` 提供模型清单），并校验 Forge 返回尺寸符合 8 像素对齐。显式指定模型时走同一接口的单模型分支，由调用方处理实际输出尺寸。两套降噪工具分别使用[固定 1×](scunet-denoise.md)和[模型原生倍率](image-denoise.md)。
- [独立打标](tagging.md)读取 `/tagger/v1/interrogators`，逐模型调用 `/tagger/v1/interrogate`，提供明确的模型和采集阈值。完整图文件按原字节编码传输，裁片在内存编码为 PNG。
- [检查设置](tag-audit.md)中的 checkpoint 卸载先查询 Forge 任务状态，然后调用 `/sdapi/v1/unload-checkpoint`。Forge 进程的按需启动及复用由[启动器](launcher.md)负责。

## 验证入口

现有验证入口为 [tests/test_preprocess.py](../../tests/test_preprocess.py) 的几何规则、模拟模型及审核流程，[tests/test_datasets.py](../../tests/test_datasets.py) 的数据集同步，以及 [tests/test_denoise.py](../../tests/test_denoise.py) 的模拟 Forge HTTP 流程。
