"""与构图共用一次观察的常见动作检查。"""

POSTURES = ('standing', 'sitting', 'kneeling', 'lying')
RAISED = ('arm up', 'arms up')
ON_HIP = ('hand on own hip', 'hands on own hips')
HELD = ('holding phone', 'holding cup', 'holding book', 'holding weapon')
_TAGS = (*POSTURES, 'crossed arms', *RAISED, *ON_HIP, 'holding', *HELD)
ACTION_TAGS = frozenset(_TAGS)

ACTION_PROMPT = """
In the SAME JSON object add a required "actions" object. Use all these exact keys:
""" + ', '.join(f'"{tag}"' for tag in _TAGS) + """
Each value must be an object like {"state":"unobservable","reason":"手被衣袖遮住"}.
Use "yes" for clear visible support, "no" for visible contradiction, "uncertain" for ambiguous evidence
and "unobservable" for cropped or hidden evidence. Give a short Chinese visual reason for each.
Check one subject. If several people could perform the action, mark it uncertain. Never use a missing
box or point as negative evidence. Inspect weight support: standing on feet, sitting on buttocks,
kneeling on knees, lying with torso supported horizontally. Upright torso alone is insufficient.
Crossed arms require both forearms folded across the torso. Arm up / arms up require one / both arms
raised overhead. Hand on own hip / hands on own hips require one / both hands resting on the person's
own waist or hips. Trace shoulders, elbows and wrists. For holding require a grasp or support of an
object by hand, not mere overlap or proximity. Include holding for any specific held object."""


def validate_actions(value):
    actions = value.get('actions')
    if not isinstance(actions, dict) or actions.keys() != ACTION_TAGS:
        raise ValueError('模型未按要求完整返回动作检查结果')
    result = {}
    for tag in _TAGS:
        item = actions[tag]
        if not isinstance(item, dict) or item.get('state') not in ('yes', 'no', 'uncertain', 'unobservable'):
            raise ValueError(f'动作判断无效：{tag}')
        reason = item.get('reason')
        if not isinstance(reason, str) or not reason.strip() or len(reason) > 1000:
            raise ValueError(f'模型未提供简短动作依据：{tag}')
        result[tag] = {'state': item['state'], 'reason': reason.strip()}

    def defer(group, reason):
        for tag in group:
            item = result[tag]
            if item['state'] in ('yes', 'no'):
                item.update(state='uncertain', reason=reason + item['reason'])

    # 只对单一人物给建议，避免把不同人物的动作互相排除。
    if value.get('people') != 1 or not value.get('count_certain'):
        defer(_TAGS, '无法确认单一人物。')
        return result
    parts = value['body_parts']
    # 观察中脚部不可见时，直立躯干不足以证明站立；同理不能靠缺失的膝盖推断跪姿。
    for tag, part in (('standing', 'foot'), ('kneeling', 'knee')):
        if (result[tag]['state'] == 'yes'
                and all(parts[f'{side}_{part}'] not in ('visible', 'tip_cut') for side in ('left', 'right'))):
            result[tag].update(state='unobservable', reason='支撑部位不可见或不完整，无法确认姿势。')
    positive = {tag for tag, item in result.items() if item['state'] == 'yes'}
    # 一手举起、另一手扶腰可以同时成立，双手动作与其他手臂姿势冲突。
    for group in (POSTURES, ('crossed arms', *RAISED, 'hands on own hips'),
                  ('crossed arms', *ON_HIP, 'arms up')):
        if len(positive.intersection(group)) > 1:
            defer(group, '动作判断相互矛盾。')
    if not positive.intersection(POSTURES):
        defer(POSTURES, '无法确认支撑姿势。')
    if result['holding']['state'] == 'no' and positive.intersection(HELD):
        defer(('holding', *HELD), '手持物判断相互矛盾。')
    elif result['holding']['state'] == 'no' and any(result[tag]['state'] != 'no' for tag in HELD):
        defer(('holding',), '部分手持物不可确认。')
    if all(result[tag]['state'] in ('uncertain', 'unobservable') for tag in ('crossed arms', *ON_HIP)):
        for tag in (*RAISED, 'holding', *HELD):
            if result[tag]['state'] == 'no':
                defer((tag,), '手臂位置不清，无法排除该动作。')
    return result


def action_suggestions(tags, actions):
    return [('action', tag, item['reason']) for tag, item in actions.items()
            if item['state'] in ('yes', 'no') and (tag in tags) != (item['state'] == 'yes')]
