# LoRA 数据工作台 · 检测模型来源

下表列出工作台用到的四个 ONNX 模型。点击权重文件名可查看本版采用的固定版本，点击发布账号可查看对应的上传记录。工作台使用上游原始权重，未重新训练、转换或量化。

| 用途 | 上游仓库 | 权重文件 | 发布账号 |
| --- | --- | --- | --- |
| 动漫人物检测 | [DeepGHS / anime_person_detection](https://huggingface.co/deepghs/anime_person_detection) | [person_detect_v1.1_m/model.onnx](https://huggingface.co/deepghs/anime_person_detection/blob/e39c744c22432ad01f91dd254fe2b02c8d878b8c/person_detect_v1.1_m/model.onnx) | [narugo1992](https://huggingface.co/deepghs/anime_person_detection/commit/bc09e0eb4e9f942f25caf123a245603045b61e6c) |
| 动漫头部检测 | [DeepGHS / anime_head_detection](https://huggingface.co/deepghs/anime_head_detection) | [head_detect_v2.0_s/model.onnx](https://huggingface.co/deepghs/anime_head_detection/blob/06604feee81983792a57c21081e539c0ae229833/head_detect_v2.0_s/model.onnx) | [narugo1992](https://huggingface.co/deepghs/anime_head_detection/commit/1b784b384f81b5018bc0516536af1adba7e95b68) |
| 全身姿势估计 | [yzd-v / DWPose](https://huggingface.co/yzd-v/DWPose) | [dw-ll_ucoco_384.onnx](https://huggingface.co/yzd-v/DWPose/blob/1a7144101628d69ee7a3768d1ee3a094070dc388/dw-ll_ucoco_384.onnx) | [yzd-v](https://huggingface.co/yzd-v/DWPose/commit/f7c16a3d45ad3783db41471848c80fbc281cabac) |
| 图片副本检索 | [SSCD ONNX](https://huggingface.co/chadloder/sscd-onnx) | [sscd_disc_mixup_fp32.onnx](https://huggingface.co/chadloder/sscd-onnx/blob/9dbf06ea45677a87eec0222520fefa6c146872df/sscd_disc_mixup_fp32.onnx) | [chadloder](https://huggingface.co/chadloder/sscd-onnx/commit/9dbf06ea45677a87eec0222520fefa6c146872df) |

## SSCD 数据集清洗

[Meta SSCD](https://github.com/facebookresearch/sscd-copy-detection) 的 `sscd_disc_mixup` 权重由 chadloder 转换为动态批次 FP32 ONNX。[作者确认模型权重采用 MIT](https://github.com/facebookresearch/sscd-copy-detection/issues/12)，许可与署名见[转换仓库的 NOTICE](https://huggingface.co/chadloder/sscd-onnx/blob/9dbf06ea45677a87eec0222520fefa6c146872df/NOTICE)。本机加载路径为 `.local/sscd/sscd_disc_mixup_fp32.onnx`。

## 动漫人物和头部检测

[DeepGHS](https://huggingface.co/deepghs) 发布了两款检测模型。两份权重的提交记录均署名 narugo1992，模型卡未单独列出训练人员。DeepGHS 在 [imgutils 人物检测](https://github.com/deepghs/imgutils/blob/46df848dc4d20ac93f4919a40e2636d5f7c19766/imgutils/detect/person.py)和[头部检测](https://github.com/deepghs/imgutils/blob/46df848dc4d20ac93f4919a40e2636d5f7c19766/imgutils/detect/head.py)中使用 YOLOv8。头部检测另用同版本的 [model_type.json](https://huggingface.co/deepghs/anime_head_detection/blob/06604feee81983792a57c21081e539c0ae229833/head_detect_v2.0_s/model_type.json)。

两份 Hugging Face 模型卡均标注 MIT。模型仓库未另附独立的版权文件，版权声明可查阅 [DeepGHS 的 imgutils 项目](https://github.com/deepghs/imgutils/blob/46df848dc4d20ac93f4919a40e2636d5f7c19766/LICENSE)。

头部检测模型还有一处不同的许可标注。该 ONNX 文件的元数据中，作者为 Ultralytics，许可为 AGPL-3.0。这两个值由 [Ultralytics 8.0.196 导出器](https://github.com/ultralytics/ultralytics/blob/v8.0.196/ultralytics/engine/exporter.py#L232-L233)固定写入。相关资料包括 [Ultralytics 许可说明](https://www.ultralytics.com/license)和 [DeepGHS 关于权重再分发的讨论](https://github.com/deepghs/imgutils/issues/179)。头部权重的再分发条款尚待上游澄清。

## DWPose 全身姿势估计

[IDEA-Research / DWPose](https://github.com/IDEA-Research/DWPose) 是论文 [Effective Whole-body Pose Estimation with Two-stages Distillation](https://arxiv.org/abs/2307.15880) 的官方实现。作者为 Zhendong Yang、Ailing Zeng、Chun Yuan 和 Yu Li。模型由 yzd-v 发布到 Hugging Face。

模型卡标注 Apache-2.0。详见 [DWPose 官方仓库](https://github.com/IDEA-Research/DWPose/blob/3dca5db79d9f9ffdd378753ddf6ec66535aace88/LICENSE)，保留了上游对 MMPose 和 Open-MMLab 的署名。

## 权重文件校验

以下 SHA-256 已与对应版本的 Hugging Face 文件记录核对。

| 模型 | SHA-256 |
| --- | --- |
| sscd_disc_mixup_fp32 | `c3c0732a3113bf29858902431e3fdbf054687e3c6ad621954775797dfc9d656a` |
| person_detect_v1.1_m | `c80365a98ca8388fd2f01fd5abea0439e92265bceceb048bef38b0849303467c` |
| head_detect_v2.0_s | `6679f9b71192298bbf174d82e9e5581c3237b0c3dc67deace7cdbf686b070a00` |
| dw-ll_ucoco_384 | `724f4ff2439ed61afb86fb8a1951ec39c6220682803b4a8bd4f598cd913b1843` |
