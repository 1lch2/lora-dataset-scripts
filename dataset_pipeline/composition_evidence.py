"""构图检查专用的定位提示、辅助图和局部裁片。只读取最终训练图。"""

from PIL import Image, ImageDraw, ImageOps

from .action_audit import ACTION_PROMPT
from .composition_audit import PROMPT
from .core import normalize
from .forge import encode_image


BASE_TARGETS = ('person', 'head', 'hand')
COMPOSITION_TARGETS = ('face', 'torso', 'thigh', 'knee', 'foot')
ACTION_TARGETS = ('arm', 'hip', 'chair', 'phone', 'cup', 'book', 'weapon')
JOINTS = ('nose', 'neck', 'R shoulder', 'R elbow', 'R wrist', 'L shoulder', 'L elbow', 'L wrist',
          'R hip', 'R knee', 'R ankle', 'L hip', 'L knee', 'L ankle')
# 只选可定位的物体，避免把工作标签中的景别和视角结论直接写进观察提示。
EXTRA_TARGETS = {
    'shoe': {'shoes', 'sneakers', 'high heels', 'foot out of frame', 'feet out of frame'},
    'boot': {'boots', 'thigh boots', 'knee boots'},
    'skirt': {'skirt', 'long skirt', 'pleated skirt'},
    'dress': {'dress', 'long dress'},
    'coat': {'coat', 'long coat', 'jacket'},
    'belt': {'belt', 'upper body', 'cowboy shot'},
    'shoulder': {'from side', 'from behind', 'looking back', 'bare shoulders'},
    'eye': {'head out of frame', 'portrait', 'close-up'},
}


def targets_for(candidate, *, actions=False):
    tag = candidate['tag']
    hints = {normalize(name).lower() for name in tag['tags']}
    scores = tag.get('evidence', {}).get('scores', {})
    # 低于常用合并阈值的单模型线索也可触发检测，不改变标签或原始分数。
    for family in ('wd', 'pixai'):
        hints.update(name for name, score in scores.get(family, {}).items() if score >= 0.1)
    return [*BASE_TARGETS, *COMPOSITION_TARGETS, *(ACTION_TARGETS if actions else ()),
            *(target for target, labels in EXTRA_TARGETS.items() if labels & hints)]


def _read_image(path):
    with Image.open(path) as image:
        return ImageOps.exif_transpose(image).convert('RGB')


def _image_part(image):
    image.thumbnail((1536, 1536), Image.Resampling.LANCZOS)
    return {'type': 'image_url', 'image_url': {'url': 'data:image/png;base64,' + encode_image(image)}}


def image_part(path):
    return _image_part(_read_image(path))


def _locations(size, boxes, detection, crop):
    """工作图检测先映射到裁框，SAM 框直接来自最终训练图。只保留画内坐标。"""
    regions, joints = [], []

    def region(name, box, bounds):
        x, y, right, bottom = bounds
        x0, y0, x1, y1 = box[:4]
        rect = (max(0, (x0 - x) / (right - x)), max(0, (y0 - y) / (bottom - y)),
                min(1, (x1 - x) / (right - x)), min(1, (y1 - y) / (bottom - y)))
        if rect[0] < rect[2] and rect[1] < rect[3]:
            regions.append((name, rect))

    bounds = crop or (0, 0, *size)
    x, y, right, bottom = bounds
    for person in detection.get('persons', []):
        region('body', person['box'], bounds)
        for name, (px, py, score) in zip(JOINTS, person.get('points', [])):
            if score >= 0.5 and x <= px < right and y <= py < bottom:
                joints.append((name, ((px - x) / (right - x), (py - y) / (bottom - y))))
    for head in detection.get('heads', []):
        region('head', head['box'], bounds)
    for target, found in boxes.items():
        # 背景人群的分数可能高于主体，人物候选按面积优先。弱框保留在缓存中。
        strong = [b for b in found if b[4] >= 0.5]
        if target == 'person':
            strong.sort(key=lambda b: (b[2] - b[0]) * (b[3] - b[1]), reverse=True)
        for box in strong[:2]:
            region(target, box, (0, 0, *size))
    return regions, joints


def _detail(image, regions):
    # 优先核对贴边的小部位，其次放大小躯干以确认朝向。只截取一处并保留周边参照。
    for name, (x0, y0, x1, y1) in sorted(regions, key=lambda r: r[0] == 'torso'):
        edge = min(x0, y0, 1 - x1, 1 - y1)
        if name != 'torso' and (edge > 0.025 or name not in ('head', 'face', 'foot', 'shoe', 'boot', 'knee', 'thigh')):
            continue
        if max(x1 - x0, y1 - y0) > 0.35:
            continue
        w, h = image.size
        dx, dy = max(0.08, (x1 - x0) / 2), max(0.08, (y1 - y0) / 2)
        detail = image.crop((int(w * max(0, x0 - dx)), int(h * max(0, y0 - dy)),
                             min(w, int(w * (x1 + dx)) + 1), min(h, int(h * (y1 + dy)) + 1)))
        detail.thumbnail((320, 320), Image.Resampling.LANCZOS)
        return name, detail
    return None, None


def _marked_view(marked, regions, joints, name, detail):
    marked.thumbnail((448, 448), Image.Resampling.LANCZOS)
    draw = ImageDraw.Draw(marked)
    w, h = marked.size
    for target, (x0, y0, x1, y1) in regions:
        color = 'cyan' if target in ('body', 'person') else 'yellow'
        draw.rectangle((x0 * (w - 1), y0 * (h - 1), x1 * (w - 1), y1 * (h - 1)), outline=color, width=2)
    for _, (x, y) in joints:
        draw.circle((x * (w - 1), y * (h - 1)), 3, fill='magenta', outline='black')
    note = ('Image 1 is a duplicate for location only. Cyan outlines are person candidates, yellow local '
            'boxes, magenta pose points. Do not count duplicates or judge framing from this view.')
    if detail is None:
        return note, marked
    panel = Image.new('RGB', (w + 12 + detail.width, max(h, detail.height)), '#333333')
    panel.paste(marked)
    panel.paste(detail, (w + 12, 0))
    return note + f' Right inset: unmarked detail near {name}. Its edges are not evidence of cropping.', panel


def _coordinates(regions, joints):
    note = ''
    if regions:
        note += '\nBoxes: ' + ' '.join(name + str(tuple(round(v * 1000) for v in rect)) for name, rect in regions)
    if joints:
        note += '\nPose: ' + ' '.join(f'{name}({round(x * 1000)},{round(y * 1000)})' for name, (x, y) in joints)
    return note


def evidence_note(boxes, detection, crop, size):
    locations = _coordinates(*_locations(size, boxes, detection or {}, crop))
    if not locations:
        return ''
    return ('\nOptional target image locations only. Boxes (left,top,right,bottom) and points (x,y) '
            'use 0..1000 from the top left. Verify against visible pixels. Missing detections do not imply '
            'absence. Preserve uncertainty when hidden or ambiguous.' + locations)


def composition_content(path, boxes, geometry, *, detection=None, crop=None, external=False, actions=False):
    image = _read_image(path)
    regions, joints = _locations(image.size, boxes, detection or {}, crop)
    prompt = PROMPT + """
The last image is the original. Optional detections can overlap, be wrong or be incomplete.
Never infer absence, cropping, person count or viewing angle from detections alone.
Keep hidden parts occluded and unresolved evidence uncertain. Candidate boxes (left,top,right,bottom)
and points (x,y) use 0..1000 from the top left of the original."""
    prompt += _coordinates(regions, joints)
    if any(name == 'knee' and rect[3] >= 0.98 for name, rect in regions):
        prompt += ('\nA knee candidate touches the bottom edge. A knee center is not a complete knee. '
                   'If the border intersects a knee, report partial, not visible. '
                   'Check cowboy shot before feet out of frame.')
    elif geometry and geometry[1]:
        prompt += '\nPose review: ' + geometry[1]
    footwear = [rect for name, rect in regions if name in ('boot', 'shoe')]
    if footwear:
        prompt += ('\nTrace both legs to the footwear in the original. If both shoes and head are inside '
                   'the frame, check full body. Never report cowboy shot with visible feet.')
    prompt += ('\nCheck framing against body_parts before returning JSON. Use uncertain for ambiguous '
               'perspective. Evaluate from below when looking up at a figure above a low horizon.')
    if actions:
        prompt += ACTION_PROMPT
    text = {'type': 'text', 'text': prompt}
    if external or not (regions or joints):
        return [text, _image_part(image)]
    # 缩放编码原图之前取局部，原图编码后再复用内存绘制标记。
    name, detail = _detail(image, regions)
    original = _image_part(image)
    note, panel = _marked_view(image, regions, joints, name, detail)
    reminder = ('Judge the original below. Check both feet and knees before framing. '
                'Return JSON. For face_visible, thigh_visible, head_out_of_frame, close_up, '
                'from_side and from_behind use only "yes", "no" or "uncertain".')
    if any(a[2] <= b[0] for a in footwear for b in footwear):
        reminder += ('\n检测到左右分开的两处鞋靴候选。先核对它们是否属于主体。若头、双腿和两脚都在画内，'
                     '请按主体占比选择 full body、wide shot 或 very wide shot。若证据矛盾请标为不确定。')
    if actions:
        reminder += '\nInclude the complete "actions" object with state and reason for every action.'
    return [{'type': 'text', 'text': prompt + '\n' + note}, _image_part(panel),
            {'type': 'text', 'text': reminder}, original]
