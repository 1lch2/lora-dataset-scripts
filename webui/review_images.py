"""为当前工作区登记图片，图片请求只读取已登记的文件。"""
from urllib.parse import parse_qs

from dataset_pipeline.core import asset, digest


def file_stamp(path):
    try:
        stat = path.stat()
    except OSError:
        return None
    return stat.st_size, stat.st_mtime_ns


class ReviewImages:
    def __init__(self, folder, incremental_id):
        self.scope = (folder, incremental_id)
        self.files = {}
        self.entries = {}

    def register(self, source, kind, relative, candidate=None, box=None):
        if relative not in self.files:
            path = asset(self.scope[0], relative)
            self.files[relative] = (path, file_stamp(path))
        path, stamp = self.files[relative]
        version = 'img-' + digest([str(path), self.scope[1], stamp, box])[:32]
        self.entries[source, kind, candidate] = relative, box, version
        return version

    def add_source(self, source):
        if not source.get('active', True):
            return
        sid = source['id']
        for kind in ('original', 'working'):
            if source.get(kind):
                source[kind + 'Version'] = self.register(sid, kind, source[kind])
        for candidate in source.get('candidates', []):
            if candidate['status'] == 'rejected':
                continue
            cid = candidate['id']
            if candidate['status'] == 'accepted':
                box = tuple(candidate['box']) if candidate.get('box') else None
                relative = source.get('working' if box else 'original')
                if relative:
                    candidate['thumbnailVersion'] = self.register(sid, 'thumbnail', relative, cid, box)
            # 已打标图可能仍指向上一次裁框，不能与当前裁切预览共用路径。
            tag = candidate.get('tag')
            if tag and tag.get('image'):
                tag['imageVersion'] = self.register(sid, 'tag', tag['image'], cid)

    def add_reference(self, item, relative):
        sid, cid = item['source'], item['candidate']
        item['imageVersion'] = self.register(sid, 'tag', relative, cid)
        # 兼容旧参考图选择器的 thumbnail 请求，保留首次分档已经登记的当前裁框。
        self.entries.setdefault((sid, 'thumbnail', cid), self.entries[sid, 'tag', cid])

    def unchanged(self):
        return all(file_stamp(path) == stamp for path, stamp in self.files.values())

    def lookup(self, query):
        params = parse_qs(query)
        kind = params.get('kind', ['working'])[0]
        candidate = params.get('candidate', [None])[0]
        key = kind
        if kind in ('working', 'original'):
            candidate = None
        elif kind == 'thumbnail' and candidate is None:
            key = 'working'
        elif kind == 'tag_thumbnail':
            key = 'tag'
        elif kind == 'crop':
            key = 'thumbnail'
        relative, box, version = self.entries[params['source'][0], key, candidate]
        if kind == 'crop' and not box:
            raise ValueError('请选择已接受的裁片')
        path = asset(self.scope[0], relative)
        stat = path.stat()
        requested = params.get('v', [''])[0]
        if requested.startswith('img-') and requested != version:
            raise ValueError('图片版本已变化，请刷新后重试')
        # 只允许匹配本次索引、文件未被外部替换的版本化 URL 进入浏览器缓存。
        cacheable = requested == version and self.files[relative] == (path, (stat.st_size, stat.st_mtime_ns))
        return kind, path, stat, box, cacheable
