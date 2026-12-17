# 内置标签词表

[Danbooru 历史词表](danbooru/README.md) 按数据集选择版本，用于查询标准名称、别名、分类和帖子数。

`wd-eva02-large-tagger-v3/selected_tags.csv` 是 EVA02-Large v3 的固定配套词表，用于导出时识别和清理角色标签。它是普通文件，不是指向 Forge 缓存的链接；模型权重仍由 Forge 插件管理。

- 来源：SmilingWolf/wd-eva02-large-tagger-v3，`selected_tags.csv`
- 上游地址：https://huggingface.co/SmilingWolf/wd-eva02-large-tagger-v3/blob/b25b82a03f7282e41aa2f257a52c7583b710bd1c/selected_tags.csv
- 固定 revision：`b25b82a03f7282e41aa2f257a52c7583b710bd1c`
- SHA-256：`298633d94d0031d2081c0893f29c82eab7f0df00b08483ba8f29d1e979441217`
- 本次从已有 Hugging Face 本地缓存逐字节复制，未修改数据。更新时应同时核对模型、revision 和校验值，不能替换为其他模型的词表。
