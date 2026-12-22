# 工作图超分、主体检测与几何裁框

[返回功能导航](../feature-map.yaml)

2026-12-22 核对了模型离线加载，其余核对日期为 2026-12-06。覆盖 WebUI 分步处理的调用链、候选生成、裁框状态和 Forge 客户端的调用方。审核交互及更换完整底图见[审核前端](review-app.md)。

## WebUI 调用链

- [webui/server.py](../../webui/server.py) 通过 `/api/edit` 接收 `start_upscale`、`start_detect`、`scale` 和 `person`。裁切页工具栏的前两项作用于当前数据集的活跃来源，单图识别发送 `source`。批量超分只处理默认倍率高于当前倍率的来源。完整打标模式下，更换或恢复过底图的图片可重新识别及调整倍率。
- [core/dataset_pipeline/datasets.py](../../core/dataset_pipeline/datasets.py) 的 `upscale_source` 从当前完整底图生成工作图，倍率为 1 时直接使用底图。它根据实际宽高映射已有裁框，面积不足的已接受裁框退回待审，旧裁片标签失效，并清空检测记录。工作图缓存键含来源或替换底图身份、倍率和 Forge 超分配置。默认倍率由 `geometry.default_scale` 计算，总像素低于 `1024² × 80%` 时为 1.5 倍，其余为 1 倍。
- `datasets.detect_source` 在当前工作图上进行 EXIF 转向和 RGB 转换后调用 `vision.analyze`。重识别保留完整图、已审核候选、手动候选及已有裁框编辑或标签的候选，过滤与保留候选 ID 相同或高度重叠的新提案。识别可在未超分时执行，走本地检测模型。
- [core/dataset_pipeline/core.py](../../core/dataset_pipeline/core.py) 的 `Run.select_person` 复用已保存的检测结果生成所选人物的候选，把旧候选快照留在历史。`Run.change_crop` 在接受裁片时校验面积，以及与完整图和已接受裁片的重叠。`Run.prepare_source` 是历史运行的内部准备路径。

## 检测与候选生成

- [core/dataset_pipeline/vision.py](../../core/dataset_pipeline/vision.py) 按需导入 `imgutils` 和 waifuc。`detect` 使用动漫人物检测 `m/v1.1`、头部检测 `head_detect_v2.0_s`，将已检测人物框交给 DWPose，保存框、置信度和关键点。`analyze` 通过 waifuc 的单图处理动作调用检测与候选计算，与 `detect` 均在导入模型库前启用离线模式，沿用 `HF_HOME` 或默认指向项目的 `runs/.models`。单图或批量识别前按需[检查和下载模型](launcher.md)。
- [core/dataset_pipeline/geometry.py](../../core/dataset_pipeline/geometry.py) 对单人图可直接生成候选，多人图由用户指定主体。`propose` 根据选定人物框、匹配头框和可靠的肩、髋、膝、踝及眼部关键点，生成头部、腰上、膝上、眼睛到小腿和下半身候选。下半身要求左右膝可靠可见且有足够膝下空间。候选先纵向后横向扩展至目标面积，限制在图内，再按最低面积和 IoU 筛掉不足或重复的范围。`full_body_conflict` 用实际被裁掉的高置信度关键点或头框提供移除 `full body` 的正面证据。

## Forge 客户端

[core/dataset_pipeline/forge.py](../../core/dataset_pipeline/forge.py) 的 `ForgeClient` 集中处理 Forge 请求、模型清单和响应解析。

- 数据集工作图超分调用 `/sdapi/v1/extra-single-image`，使用配置中的两套模型和混合比例，并校验 Forge 返回尺寸符合 8 像素对齐。显式指定模型时走同一接口的单模型分支，由调用方处理实际输出尺寸。两套降噪工具分别使用[固定 1×](scunet-denoise.md)和[模型原生倍率](image-denoise.md)。
- [独立打标](tagging.md)读取 `/tagger/v1/interrogators`，逐模型调用 `/tagger/v1/interrogate`，提供明确的模型和采集阈值。完整图文件按原字节编码传输，裁片在内存编码为 PNG。
- [检查设置](tag-audit.md)中的 checkpoint 卸载先查询 Forge 任务状态，然后调用 `/sdapi/v1/unload-checkpoint`。Forge 进程的按需启动及复用由[启动器](launcher.md)负责。

现有验证入口为 [tests/test_preprocess.py](../../tests/test_preprocess.py) 的几何规则、模拟模型及审核流程，[tests/test_datasets.py](../../tests/test_datasets.py) 的数据集同步，以及 [tests/test_denoise.py](../../tests/test_denoise.py) 的模拟 Forge HTTP 流程。
