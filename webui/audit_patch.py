"""审核决定的局部响应。快照不一致时让页面重新获取完整状态。"""
import secrets

from dataset_pipeline.core import caption_tags, is_rating_tag
from dataset_pipeline.tag_audit import addition_tags, feature_context, finding_status


def working_tags(tag):
    return {'tags': caption_tags(tag['tags']),
            'ratingTags': [t.strip().lower() for t in tag['tags'] if is_rating_tag(t)]}


def captions(run):
    # 保留页面上次看到的 TXT 内容，避免忽略外部编辑。增量批次还依赖主数据集的参考图。
    return {(base, source['id'], c['id']): tuple(c['tag']['tags'])
            for base, data in enumerate((run.data, run.base_data)) if data
            for source in data['sources'].values() if source.get('active', True)
            for c in source['candidates'] if c.get('tag') and c['status'] != 'rejected'}


def affects_rounds(audit, changes):
    # 修改基准图的标签，或影响没有关联建议的轮次样本时，还需刷新参考图、轮次状态等信息。
    for feature in audit.get('features', {}).values():
        ref = feature.get('reference')
        if ref and (ref['source'], ref['candidate']) in changes:
            return True
    rounds = [('feature', item) for item in audit.get('featureRuns', {}).values()]
    if audit.get('costumeRun'):
        rounds.append(('costume', audit['costumeRun']))
    for category, latest in rounds:
        required = addition_tags(latest, category)
        for sample in latest['samples']:
            change = changes.get((sample['source'], sample['candidate']))
            if change and not sample.get('findingId'):
                if feature_context(change['before'], required) != feature_context(change['after'], required):
                    return True
    return False


class AuditSnapshot:
    def __init__(self, run):
        self.version = secrets.token_hex(12)
        self.updated_at = run.data.get('updated_at')
        self.captions = captions(run)

    def matches(self, run, request):
        return (self.version == request.get('auditVersion') and self.updated_at == run.data.get('updated_at')
                and self.captions == captions(run))

    def patch(self, run, request):
        audit = run.data['tag_audit']
        result = {'baseUpdatedAt': self.updated_at, 'updated_at': run.data['updated_at'], 'tags': []}
        if request['action'] == 'ignore_audit':
            result['statuses'] = dict.fromkeys(request['ids'], 'ignored')
        else:
            batch = (audit['batches'][-1] if request['action'] == 'apply_audit' else
                     next(b for b in audit['batches'] if b['id'] == request['batch']))
            changes = {(c['source'], c['candidate']): c for c in batch['changes']}
            if affects_rounds(audit, changes):
                return None
            result['batch'] = {key: batch[key] for key in ('id', 'findings', 'undone')}
            versions, checked = {}, {}
            result['statuses'] = {
                f['id']: finding_status(run, f, audit, versions, checked)
                for f in audit['findings'] if (f['source'], f['candidate']) in changes}
            for sid, cid in changes:
                tag = run.locate(sid, cid)[1]['tag']
                result['tags'].append({'source': sid, 'candidate': cid, **working_tags(tag),
                                       'operations': tag['operations']})
                self.captions[0, sid, cid] = tuple(tag['tags'])
        self.updated_at = result['updated_at']
        return result
