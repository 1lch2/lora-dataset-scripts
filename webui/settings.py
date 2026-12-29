"""网页管理的本机配置与固定标签资源。"""
import json
import re
import subprocess
from pathlib import Path
from urllib.parse import urlparse

from dataset_pipeline.core import DEFAULTS, atomic_json, validate_config
from dataset_pipeline.tag_audit import validate_costume_description_model, validate_options as validate_audit_options

ROOT = Path(__file__).resolve().parents[1]
SETTINGS_PATH = ROOT / '.local' / 'webui.json'
TAGS_CSV = ROOT / 'data' / 'tags' / 'wd-eva02-large-tagger-v3' / 'selected_tags.csv'
TAGGER_REPOSITORY = 'https://github.com/1lch2/stable-diffusion-webui-wd14-tagger'
PROCESSING_KEYS = ('forge_dir', 'forge_url', 'upscaler_1', 'upscaler_2', 'blend',
                   'tag_threshold', 'target_area', 'min_area', 'duplicate_iou', 'drop_tags')
RUNTIME_KEYS = (*PROCESSING_KEYS, 'tags_csv', 'tagger_model')
PROXY_DEFAULTS = {'llm_proxy_enabled': False, 'llm_proxy_url': 'http://127.0.0.1:7890'}
SYSTEM_DEFAULTS = {**PROXY_DEFAULTS, 'model_settings': None}
EDITABLE = (*PROCESSING_KEYS, *SYSTEM_DEFAULTS)


def validate_forge(directory):
    if not isinstance(directory, str) or not directory.strip():
        raise ValueError('请在设置中填写 SD WebUI Forge Neo 目录')
    root = Path(directory).expanduser().resolve()
    if not (root / 'webui.bat').is_file():
        raise ValueError('所选目录没有 webui.bat，请选择 Forge Neo 根目录')
    extensions = root / 'extensions'
    host_config = root / 'config.json'
    host_values = json.loads(host_config.read_text(encoding='utf-8')) if host_config.is_file() else {}
    for extension in extensions.iterdir() if extensions.is_dir() else ():
        if not (extension / '.git').exists():
            continue
        try:
            result = subprocess.run(['git', '-C', str(extension), 'remote', 'get-url', 'origin'],
                                    capture_output=True, text=True, timeout=10,
                                    creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
        except FileNotFoundError as error:
            raise ValueError('找不到 Git。请安装 Git for Windows 并加入 PATH，重启工作台后再验证打标插件。') from error
        remote = result.stdout.strip().removesuffix('.git').rstrip('/')
        if re.fullmatch(r'(?:https://github.com/|git@github.com:)1lch2/stable-diffusion-webui-wd14-tagger', remote, re.I):
            if extension.name in host_values.get('disabled_extensions', []) or host_values.get('disable_all_extensions', 'none') != 'none':
                raise ValueError('1lch2 WD14 Tagger 已被 Forge 禁用，请启用插件并重启 Forge')
            return str(root)
    raise ValueError(f'未找到 1lch2 维护的 WD14 Tagger，请安装 {TAGGER_REPOSITORY} 后保存')


def load_settings(path=SETTINGS_PATH):
    config = {**DEFAULTS, **SYSTEM_DEFAULTS, 'forge_dir': ''}
    if Path(path).is_file():
        values = json.loads(Path(path).read_text(encoding='utf-8'))
        # 旧版系统设置曾保存作品名。现在只从数据集读取，下次保存系统设置时移除此字段。
        if isinstance(values, dict):
            values.pop('copyright', None)
        config = validate_settings(values, config, check_forge=False)
    config.update(tags_csv=str(TAGS_CSV), tagger_model=DEFAULTS['tagger_model'])
    return config


def validate_model_settings(value):
    # 未设置时沿用旧数据集配置，明确关闭外部模型则保留 external=None。
    if value is None:
        return None
    if not isinstance(value, dict) or not isinstance(value.get('local'), dict):
        raise ValueError('请填写本地模型设置')
    local = validate_audit_options({**value['local'], 'visual': True, 'forbidden': []})
    del local['visual'], local['forbidden'], local['externalConcurrency']
    external = value.get('external')
    if external is not None:
        external = validate_costume_description_model(external)
    return {'local': local, 'external': external}


def validate_settings(values, current, check_forge=True):
    if not isinstance(values, dict) or set(values) - set(EDITABLE):
        raise ValueError('设置包含未知字段')
    config = {**SYSTEM_DEFAULTS, **current, **values}
    config['model_settings'] = validate_model_settings(config['model_settings'])
    if not isinstance(config['llm_proxy_enabled'], bool) or not isinstance(config['llm_proxy_url'], str):
        raise ValueError('网络代理设置格式无效')
    proxy = config['llm_proxy_url'].strip()
    if not config['llm_proxy_enabled'] and not proxy:
        proxy = PROXY_DEFAULTS['llm_proxy_url']
    try:
        address = urlparse(proxy)
        valid = (address.scheme == 'http' and address.hostname in ('127.0.0.1', 'localhost', '::1')
                 and address.port and address.username is None and address.path in ('', '/')
                 and not address.query and not address.fragment and not address.params
                 and not any(c.isspace() for c in proxy))
    except ValueError:
        valid = False
    if not valid:
        raise ValueError('请填写本机 HTTP 代理地址和端口，例如 http://127.0.0.1:7890')
    config['llm_proxy_url'] = proxy.rstrip('/')
    for key in ('forge_dir', 'forge_url', 'upscaler_1', 'upscaler_2'):
        if not isinstance(config[key], str):
            raise ValueError(f'{key} 必须是文本')
    for key in ('blend', 'tag_threshold', 'duplicate_iou', 'min_area', 'target_area'):
        if isinstance(config[key], bool) or not isinstance(config[key], (int, float)):
            raise ValueError(f'{key} 必须是数字')
    for key in ('min_area', 'target_area'):
        if not isinstance(config[key], int):
            raise ValueError(f'{key} 必须是整数')
    validate_config(config, dataset=False)
    address = urlparse(config['forge_url'])
    if not address.hostname or address.port == 0:
        raise ValueError('请填写有效的 Forge API 地址和端口')
    if not config['upscaler_1'].strip() or not config['upscaler_2'].strip():
        raise ValueError('请填写放大模型名称')
    if check_forge and (config['forge_dir'] or current.get('forge_dir')):
        config['forge_dir'] = validate_forge(config['forge_dir'])
    return config


def settings_info(config):
    return {'values': {key: config[key] for key in EDITABLE},
            'configured': bool(config.get('forge_dir')), 'taggerRepository': TAGGER_REPOSITORY,
            'taggerModel': DEFAULTS['tagger_model'], 'tagsCsv': str(TAGS_CSV)}


def save_settings(values, current, path=SETTINGS_PATH):
    config = validate_settings(values, current)
    atomic_json(path, {key: config[key] for key in EDITABLE})
    return config
