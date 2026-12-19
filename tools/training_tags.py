"""从已导入的工作样本或训练目录只读统计角色标签。"""
from collections import Counter

from core.dataset_pipeline.core import EXTENSIONS, Run, asset, caption_tags, normalize, parse_caption_tags
from core.dataset_pipeline.tag_audit import local_only_pairs
from tools.dataset import TRAINING_EXTENSIONS, input_directory, ordinary_path, scan_training


def _directory_samples(root):
    scan = scan_training({'input_dir': str(root)})
    folders = [root / row['name'] for row in scan['directories'] if row['repeat'] and row['count']]
    # 支持直接选中某个重复目录，根目录图片与重复子目录不混算。
    for folder in folders or [root]:
        entries = sorted(folder.iterdir(), key=lambda path: path.name.casefold())
        captions = {}
        for path in entries:
            if path.suffix.lower() == '.txt' and path.is_file():
                captions.setdefault(path.stem.casefold(), []).append(path)
        for path in entries:
            if path.name.startswith('.') or path.suffix.lower() not in TRAINING_EXTENSIONS or not path.is_file():
                continue
            ordinary_path(path)
            matches = captions.get(path.stem.casefold(), [])
            if len(matches) > 1:
                raise ValueError(f'图片存在多个同名标签：{path.name}')
            tags = []
            if matches:
                ordinary_path(matches[0])
                tags = parse_caption_tags(matches[0].read_text(encoding='utf-8-sig'))
            yield path, tags, False


def _working_samples(run, local_only):
    candidates = ((s, c) for s in run.data['sources'].values() if s.get('active', True)
                  for c in s['candidates'] if c['status'] == 'accepted')
    for source, candidate in candidates:
        if not run.current_tag(source, candidate):
            yield None, [], False
            continue
        tag = candidate['tag']
        ordinary_path(run.directory / tag['image'])
        path = asset(run.directory, tag['image'])
        if path.suffix.lower() not in EXTENSIONS or not path.is_file():
            yield None, [], False
            continue
        yield path, tag['tags'], (source['id'], candidate['id']) in local_only


def _summarize(root, samples, source_type, audit):
    total = 0
    images = []
    counts = Counter()
    for path, tags, local_only in samples:
        total += 1
        tags = list(dict.fromkeys(filter(None, map(normalize, tags))))
        visible = caption_tags(tags)
        if not visible:
            continue
        counts.update(visible)
        images.append({'path': path.relative_to(root).as_posix(), 'file': path, 'tags': tags, 'localOnly': local_only})
    frequencies = [{'tag': tag, 'count': count} for tag, count in sorted(counts.items(), key=lambda p: (-p[1], p[0]))]
    return {'images': images, 'frequencies': frequencies, 'total': total, 'source': source_type, 'audit': audit}


def collect_tags(input_dir, run_dir=None):
    """工作标签优先。每张图片的每个标签只统计一次，分级仅供选择参考图时校验。"""
    audit = {}
    if run_dir is not None:
        folder = input_directory(run_dir)
        ordinary_path(folder / 'manifest.json')
        run = Run.load(folder)
        if run.config['input_dir'] != input_dir:
            raise ValueError('训练集来源目录已变化，请重新选择数据集')
        settings = run.data.get('tag_audit', {})
        audit = {k: settings[k] for k in ('options', 'costumeDescriptionModel', 'externalFilter') if k in settings}
        local_only = local_only_pairs(settings.get('localOnly', []))
        # 有工作记录时不回退到原图，防止重新计入已拒绝、过期或仅限本地的样本。
        if local_only or any(c.get('tag') for s in run.data['sources'].values() for c in s['candidates']):
            return _summarize(folder, _working_samples(run, local_only), 'working', audit)
    folder = input_directory(input_dir)
    return _summarize(folder, _directory_samples(folder), 'directory', audit)
