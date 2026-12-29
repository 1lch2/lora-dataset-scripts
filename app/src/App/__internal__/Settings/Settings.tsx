import { useEffect, useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Switch } from '../../../components/Switch';
import { NavigationIcon } from '../../../components/NavigationIcon';
import formStyles from '../../../components/FormControls/styles.module.css';
import { request } from '../../../api/client';
import { useReviewContext } from '../../../review/context';
import { getDatasetModels } from '../../../review/models';
import { handleTabKeys } from '../../../review/utils';
import {
  costumeDescriptionEndpoint,
  getCostumeDescriptionApiKey,
  saveCostumeDescriptionApiKey,
} from '../../../Pages/TagAuditPage/costumeDescriptionKey';
import { ModelSettings, type KeyEdit } from './__internal__/ModelSettings';
import type { SettingsInfo, SettingsProps, SettingsSection, SettingsValues } from './types';
import styles from './styles.module.css';

const SECTIONS = [
  { id: 'forge', title: 'Forge 服务', icon: 'tools' },
  { id: 'images', title: '图片处理', icon: 'image' },
  { id: 'tags', title: '标签整理', icon: 'tag' },
  { id: 'local', title: '本地模型', icon: 'inspect' },
  { id: 'external', title: '外部模型', icon: 'layers' },
  { id: 'proxy', title: '网络代理', icon: 'arrowUpRight' },
] as const;

interface SettingsFormProps {
  info: SettingsInfo;
  onClose: () => void;
}

function SettingsForm({ info, onClose }: SettingsFormProps) {
  const v = useReviewContext();
  const [section, setSection] = useState<SettingsSection>(v.settingsPanel?.section ?? 'forge');
  const [values, setValues] = useState(info.values);
  const [dropTags, setDropTags] = useState(info.values.drop_tags.join(', '));
  const [keyEdit, setKeyEdit] = useState<KeyEdit>();
  const models = values.model_settings ?? v.settingsPanel?.seed ?? getDatasetModels(v.state?.tag_audit);
  const isModel = section === 'local' || section === 'external';
  const queryClient = useQueryClient();
  const content = useRef<HTMLDivElement>(null);
  const mutation = useMutation({
    mutationFn: async () => {
      const modelSettings = isModel || keyEdit ? models : values.model_settings;
      const external = modelSettings?.external;
      if (modelSettings && (!modelSettings.local.endpoint.trim() || !modelSettings.local.model.trim())) {
        setSection('local');
        throw Error('请填写本地模型的 API 基础地址和模型 ID。');
      }
      if (
        external &&
        (external !== info.values.model_settings?.external || keyEdit || section === 'external')
      ) {
        const endpoint = costumeDescriptionEndpoint(external.endpoint);
        const stored = getCostumeDescriptionApiKey(endpoint);
        const key = keyEdit?.endpoint === endpoint ? keyEdit.value.trim() : stored;
        let error = '';
        if (!endpoint || !external.model.trim()) error = '请填写外部模型的 API 基础地址和模型 ID。';
        else if (!key && stored) error = '要删除已保存的密钥，请点击“删除已保存的 API Key”。';
        else if (!key && external.endpointType && external.endpointType !== 'openai')
          error = '请填写该端点的 API Key。';
        else if (key && !/^[!-~]+$/.test(key)) error = 'API Key 格式无效，请检查是否包含空格或其他字符。';
        if (error) {
          setSection('external');
          throw Error(error);
        }
      }
      return request<SettingsInfo>(
        '/api/settings',
        {
          ...values,
          model_settings: modelSettings,
          drop_tags: dropTags
            .split(/[,，\n]/)
            .map((tag) => tag.trim())
            .filter(Boolean),
        },
        v.session.token,
      );
    },
    onSuccess: async (result) => {
      queryClient.setQueryData(['settings'], result);
      const saved = result.values.model_settings?.external;
      if (keyEdit && (saved?.endpoint === keyEdit.endpoint || (!saved && keyEdit.remove))) {
        try {
          saveCostumeDescriptionApiKey(keyEdit.endpoint, keyEdit.value.trim());
        } catch {
          v.showToast('设置已保存，当前浏览器无法更新 API Key。', 'error');
        }
      }
      await queryClient.invalidateQueries({ queryKey: ['run'] });
      onClose();
    },
  });
  const disabled = v.processing || mutation.isPending;
  function handleValue<K extends keyof SettingsValues>(key: K, value: SettingsValues[K]) {
    setValues((previous) => ({ ...previous, [key]: value }));
  }
  const current = SECTIONS.find((item) => item.id === section)!;
  useEffect(() => {
    content.current?.scrollTo(0, 0);
  }, [section]);
  return (
    <form
      className={styles.form}
      onSubmit={(event) => {
        event.preventDefault();
        if (!disabled) mutation.mutate();
      }}
    >
      <div className={styles.sidebar}>
        <h2 id='settingsTitle'>通用设置</h2>
        <nav role='tablist' aria-label='设置分类' aria-orientation='vertical' onKeyDown={handleTabKeys}>
          {SECTIONS.map((item) => (
            <button
              type='button'
              key={item.id}
              id={'settings-' + item.id}
              role='tab'
              aria-controls='settingsPanel'
              aria-selected={section === item.id}
              tabIndex={section === item.id ? 0 : -1}
              onClick={() => setSection(item.id)}
            >
              <NavigationIcon name={item.icon} />
              {item.title}
            </button>
          ))}
        </nav>
      </div>
      <div className={styles.main + ' ' + formStyles.controls}>
        <div className={styles.title}>
          <h3>{current.title}</h3>
          <button
            type='button'
            className={styles.close}
            aria-label='关闭设置'
            disabled={mutation.isPending}
            onClick={onClose}
          >
            <svg
              width='16'
              height='16'
              viewBox='0 0 16 16'
              fill='none'
              stroke='currentColor'
              strokeWidth='1.5'
              aria-hidden='true'
            >
              <path d='M3 3l10 10M3 13L13 3' />
            </svg>
          </button>
        </div>
        <div
          ref={content}
          className={styles.content}
          role='tabpanel'
          id='settingsPanel'
          aria-labelledby={'settings-' + section}
        >
          {section === 'forge' && (
            <fieldset className={styles.fields} disabled={disabled}>
              <p>超分和打标时按需启动 SD WebUI Forge Neo。</p>
              <label>
                Forge Neo 目录
                <input
                  value={values.forge_dir}
                  onChange={(event) => handleValue('forge_dir', event.target.value)}
                  placeholder='例如 E:\Forge Neo'
                />
              </label>
              <label>
                Forge API 地址
                <input
                  required
                  value={values.forge_url}
                  onChange={(event) => handleValue('forge_url', event.target.value)}
                />
              </label>
              <div className={styles.info}>
                <strong>打标插件</strong>
                <p>
                  保存 Forge 目录时检查{' '}
                  <a href={info.taggerRepository} target='_blank' rel='noreferrer'>
                    1lch2 / WD14 Tagger
                  </a>{' '}
                  是否已安装并启用。
                </p>
                <p>打标模型和置信度范围在「打标」页选择。</p>
              </div>
            </fieldset>
          )}
          {section === 'images' && (
            <fieldset className={styles.fields} disabled={disabled}>
              <p>用于当前及之后打开的数据集。保存后不会自动重新处理已有图片。</p>
              <h4>超分</h4>
              <div className={styles.pair}>
                <label>
                  主放大模型
                  <input
                    required
                    value={values.upscaler_1}
                    onChange={(e) => handleValue('upscaler_1', e.target.value)}
                  />
                </label>
                <label>
                  辅助放大模型
                  <input
                    required
                    value={values.upscaler_2}
                    onChange={(e) => handleValue('upscaler_2', e.target.value)}
                  />
                </label>
              </div>
              <label>
                辅助模型混合比例
                <input
                  type='number'
                  min={0}
                  max={1}
                  step={0.01}
                  required
                  value={values.blend}
                  onChange={(e) => handleValue('blend', e.target.valueAsNumber)}
                />
              </label>
              <h4>裁切</h4>
              <div className={styles.pair}>
                {(
                  [
                    ['target_area', '裁切目标像素数'],
                    ['min_area', '裁切最小像素数'],
                  ] as const
                ).map(([key, label]) => (
                  <label key={key}>
                    {label}
                    <input
                      type='number'
                      min={1}
                      required
                      value={values[key]}
                      onChange={(e) => handleValue(key, e.target.valueAsNumber)}
                    />
                  </label>
                ))}
              </div>
              <label>
                重复裁框 IoU 阈值
                <input
                  type='number'
                  required
                  min={0.01}
                  max={1}
                  step={0.01}
                  value={values.duplicate_iou}
                  onChange={(e) => handleValue('duplicate_iou', e.target.valueAsNumber)}
                />
              </label>
            </fieldset>
          )}
          {section === 'tags' && (
            <fieldset className={styles.fields} disabled={disabled}>
              <p>已单独设置移除标签的数据集继续使用自己的列表。</p>
              <label>
                默认移除标签（逗号或换行分隔）
                <textarea rows={9} value={dropTags} onChange={(event) => setDropTags(event.target.value)} />
              </label>
              <p>标签整理 CSV 已内置，无需指定路径。</p>
            </fieldset>
          )}
          <div hidden={!isModel}>
            {isModel && !info.values.model_settings && (
              <p className={styles.hint}>
                尚未保存共享配置。保存后，标签检查和角色触发词将跨数据集使用这里的本地和外部模型。
              </p>
            )}
            <ModelSettings
              section={section === 'external' ? 'external' : 'local'}
              value={models}
              onChange={(next) => handleValue('model_settings', next)}
              keyEdit={keyEdit}
              onKeyEdit={setKeyEdit}
              disabled={disabled || !isModel}
            />
          </div>
          {section === 'proxy' && (
            <fieldset className={styles.fields} disabled={disabled}>
              <Switch
                checked={values.llm_proxy_enabled}
                onChange={(checked) => handleValue('llm_proxy_enabled', checked)}
              >
                使用本机网络代理
              </Switch>
              <label>
                HTTP 代理地址
                <input
                  required
                  disabled={!values.llm_proxy_enabled}
                  value={values.llm_proxy_url}
                  onChange={(event) => handleValue('llm_proxy_url', event.target.value)}
                />
              </label>
              <p>
                代理用于外部模型请求、获取模型列表、下载检测模型及所有 Danbooru 网络请求。本地模型服务和 Forge
                直连。
              </p>
            </fieldset>
          )}
        </div>
        <footer>
          {mutation.error ? (
            <p role='alert'>{mutation.error.message}</p>
          ) : v.processing ? (
            <p role='status'>任务运行中，完成后可保存设置。</p>
          ) : null}
          <button type='button' disabled={mutation.isPending} onClick={onClose}>
            取消
          </button>
          <button className='primary' disabled={disabled}>
            {mutation.isPending ? '保存中…' : '保存设置'}
          </button>
        </footer>
      </div>
    </form>
  );
}

export function Settings({ icon }: SettingsProps) {
  const v = useReviewContext();
  const { settings } = v;
  const [dismissed, setDismissed] = useState(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const visible = !!v.settingsPanel || (!!settings.data && !settings.data.configured && !dismissed);
  useEffect(() => {
    if (visible) dialog.current?.showModal();
    else dialog.current?.close();
  }, [visible]);
  function handleClose() {
    v.closeSettings();
    setDismissed(true);
  }
  return (
    <>
      <button type='button' className={styles.trigger} onClick={() => v.openSettings('forge')}>
        {icon}设置
      </button>
      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-labelledby='settingsTitle'
        onCancel={(event) => {
          if (event.target === event.currentTarget) handleClose();
        }}
      >
        {visible &&
          (settings.data &&
          (settings.data.values.model_settings || v.settingsPanel?.seed || !v.loadingDataset) ? (
            <SettingsForm info={settings.data} onClose={handleClose} />
          ) : (
            <div className={styles.loading}>
              <h2 id='settingsTitle'>通用设置</h2>
              <p role='status'>{settings.error?.message || '读取设置…'}</p>
              {settings.error && <button onClick={() => void settings.refetch()}>重试</button>}
              <button onClick={handleClose}>关闭</button>
            </div>
          ))}
      </dialog>
    </>
  );
}
