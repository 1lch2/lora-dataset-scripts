"""把已登记的增量工作副本和工作标签关联到清洗清单。"""
from pathlib import Path

from dataset_pipeline.core import EXTENSIONS, Run, digest, file_digest
from tools.dataset import ordinary_path


def load_dataset(directory, source, *, deleting=False):
    run = Run.load(directory)
    if Path(run.config['input_dir']).resolve() != source:
        raise ValueError('数据集来源已更改，请重新扫描')
    batch = run.data.get('incremental_batch', {})
    if deleting:
        if 'export_pending' in run.data or 'export_pending' in batch:
            raise ValueError('请先完成中断的导出，再原地去重')
        if batch.get('redo') and batch['redo_baseline'] != digest(
                {sid: run.data['sources'].get(sid) for sid in batch['sources']}):
            raise ValueError('增量重做期间原批次已变更，请先核对重做批次')
    return run


def _import_path(run, source):
    if source.get('import_path'):
        return Path(source['import_path'])
    # 旧批次只在待处理或最近一次合并的记录中保存了来源目录。
    for key in ('incremental_batch', 'last_incremental'):
        batch = run.data.get(key)
        if batch and source['id'] in batch.get('sources', batch.get('source_ids', [])):
            return Path(batch['directory']) / source['relative']
    return None


def _work_tags(run, source):
    seen = set()
    for item in (source, *source.get('history', [])):
        for candidate in item.get('candidates', [item.get('candidate', {})]):
            current = candidate.get('tag')
            for tag in (current, *candidate.get('tag_history', [])):
                if not tag or not tag.get('image'):
                    continue
                relative = Path(tag.get('caption', Path(tag['image']).with_suffix('.txt')))
                if (relative.is_absolute() or '..' in relative.parts or relative.suffix.lower() != '.txt'
                        or relative.parts[0] not in ('original', 'subject', 'images', 'captions')):
                    raise ValueError('工作标签路径无效，请检查数据集')
                path = run.directory / relative
                if path in seen:
                    continue
                seen.add(path)
                ordinary_path(path)
                if path.is_file():
                    yield path, item is source and tag is current and candidate['kind'] == 'full'


def attach_dataset(run, records, check_cancel):
    by_file = {r['file']: r for r in records}
    used = {Path(r['path']) for r in records}
    sources = list(run.data['sources'].values())
    sources.extend(run.data.get('incremental_batch', {}).get('sources', {}).values())
    protected = set()
    for source in sources:
        check_cancel()
        path = Path(source['source_path'])
        record = by_file.get(path)
        if source.get('managed_copy') and source.get('active', True) and record is None:
            # 只接受运行目录内由新增批次创建的副本。外部新增目录可能已移动。
            relative = path.relative_to(run.directory / 'original')
            if (len(relative.parts) != 3 or not relative.parts[0].startswith('incremental-')
                    or relative.parent.name != source['id'] or path.suffix.lower() not in EXTENSIONS):
                raise ValueError('增量工作副本路径无效')
            ordinary_path(path)
            if file_digest(path) != source['fingerprint']:
                raise ValueError(f'增量工作副本已变化：{source["relative"]}')
            original = by_file.get(_import_path(run, source))
            if original and original['fingerprint'] == source['fingerprint']:
                # 同一张图可能既在原目录扫描范围内，又是已接入的增量副本。
                record = original
                record['workImage'] = '工作目录/' + path.relative_to(run.directory).as_posix()
                record['workFile'] = path
            else:
                name = Path('增量') / source['id'] / path.name
                if name in used:
                    raise ValueError(f'来源图片与增量工作副本路径重复：{name}')
                used.add(name)
                record = dict(id=len(records), path=name.as_posix(), file=path, fingerprint=source['fingerprint'],
                              bytes=path.stat().st_size, caption=None, captionFingerprint=None,
                              width=0, height=0, score=0, managed=True)
                records.append(record)
            by_file[path] = record
        for caption, full in _work_tags(run, source):
            if not record or record['fingerprint'] != source.get('fingerprint'):
                protected.add(caption)
                continue
            key = '工作目录/' + caption.relative_to(run.directory).as_posix()
            record.setdefault('workTags', {})[key] = (caption, file_digest(caption))
            if record.get('managed') and full and not record['caption']:
                record['caption'] = Path(record['path']).with_suffix(caption.suffix).as_posix()
                record['captionFile'] = caption
                record['captionFingerprint'] = record['workTags'][key][1]
    for record in records:
        if 'workTags' in record:
            record['workTags'] = {key: value for key, value in record['workTags'].items()
                                  if value[0] not in protected and value[0] != record.get('captionFile')}
