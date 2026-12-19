"""训练估算中的标签快照和参考图校验。"""
from dataclasses import dataclass
from pathlib import Path

from core.dataset_pipeline.core import caption_tags, digest
from core.dataset_pipeline.datasets import list_datasets
from tools.dataset import ordinary_path
from tools.training_tags import collect_tags
from tools.training_prompts import analyze_triggers, describe_reference, external_image_block


@dataclass
class TrainingSnapshot:
    input_dir: str
    run_dir: str | None
    version: str
    files: list[tuple[Path, int, int]]

    def image(self, index):
        if type(index) is not int or not 0 <= index < len(self.files):
            raise ValueError('请选择标准参考图')
        path, modified, size = self.files[index]
        ordinary_path(path)
        stat = path.stat()
        if (stat.st_mtime_ns, stat.st_size) != (modified, size):
            raise ValueError('参考图已变化，请重新读取标签')
        return path


def training_snapshot(input_dir, run_dir, current, *, model_settings=None):
    if not isinstance(input_dir, str) or not input_dir.strip():
        raise ValueError('请选择训练集目录')
    # 手填同一来源目录也要沿用已有工作标签和图片的外发限制。
    folder = Path(input_dir).expanduser().absolute()
    matches = [item for item in list_datasets(current)['datasets']
               if Path(item['inputDir']).absolute() == folder]
    if run_dir is not None:
        matches = [item for item in matches if item['runDir'] == run_dir]
        if not matches:
            raise ValueError('数据集来源已变化，请重新选择')
    if len(matches) > 1:
        raise ValueError('该目录对应多个数据集，请从已有数据集列表中选择')
    if matches:
        input_dir, run_dir = matches[0]['inputDir'], matches[0]['runDir']
    result = collect_tags(input_dir, run_dir)
    files = []
    rules = result['audit'].get('externalFilter')
    for image in result['images']:
        path = image.pop('file')
        stat = path.stat()
        files.append((path, stat.st_mtime_ns, stat.st_size))
        image['externalBlock'] = ('参考图已设为仅本地处理' if image['localOnly']
                                  else external_image_block(image['tags'], rules))
    # 模型设置可在选图后修改，不影响用户已核对的样本和频次。
    version = digest([result['images'], rules, [(str(path), modified, size) for path, modified, size in files]])
    if model_settings is not None:
        result['audit'].update(options=model_settings['local'], costumeDescriptionModel=model_settings['external'])
    return result, TrainingSnapshot(input_dir, run_dir, version, files)


def training_request(snapshot, data, current, proxy, *, describe, model_settings=None):
    # 发送前重新检查标签、参考图和仅本地设置，不沿用前端缓存的授权范围。
    result, latest = training_snapshot(snapshot.input_dir, snapshot.run_dir, current, model_settings=model_settings)
    if latest.version != snapshot.version:
        raise ValueError('训练集或检查设置已变化，请重新读取标签')
    index = data.get('index')
    path = snapshot.image(index)
    image = result['images'][index]
    if model_settings is not None:
        provider = data.get('provider')
        if provider not in ('local', 'external') or not model_settings[provider]:
            raise ValueError('请先在通用设置中启用所选模型')
        data = {**data, 'options': model_settings[provider]}
    if describe:
        if data.get('provider') == 'external' and image['localOnly']:
            raise ValueError('参考图已设为仅本地处理')
        request = {**data, 'externalFilter': result['audit'].get('externalFilter')}
        return {'description': describe_reference(path, image['tags'], request, proxy)}
    return analyze_triggers(result['frequencies'], len(result['images']), caption_tags(image['tags']),
                            data.get('description'), data, proxy)
