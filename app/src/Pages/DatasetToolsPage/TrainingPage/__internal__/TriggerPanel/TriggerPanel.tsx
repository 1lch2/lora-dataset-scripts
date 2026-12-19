import { useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { request } from '../../../../../api/client';
import { Select } from '../../../../../components/Select';
import form from '../../../../../components/FormControls/styles.module.css';
import { useReviewContext } from '../../../../../review/context';
import { getDatasetModels } from '../../../../../review/models';
import {
  costumeDescriptionEndpoint,
  getCostumeDescriptionApiKey,
} from '../../../../TagAuditPage/costumeDescriptionKey';
import page from '../../styles.module.css';
import type { ModelRequest, TriggerGroups, TriggerPanelProps, Provider, Task, TrainingTags } from './types';
import styles from './styles.module.css';

const GROUPS = [
  ['appearance', '外貌'],
  ['clothing', '服装'],
  ['accessories', '装饰'],
] as const;
const PROVIDERS = [
  { value: 'local', label: '本地模型' },
  { value: 'external', label: '外部模型' },
] as const;

function imageUrl(scan: TrainingTags, index: number, preview = false) {
  return '/api/tools/training-image?scan=' + scan.id + '&index=' + index + (preview ? '&preview=1' : '');
}

interface ModelActionProps {
  scan: TrainingTags;
  task: Task;
  index: number;
  description: string;
  disabled: boolean;
  pending: boolean;
  onRun: (config: ModelRequest) => void;
}

function ModelAction({ scan, task, index, description, disabled, pending, onRun }: ModelActionProps) {
  const [provider, setProvider] = useState<Provider>('local');
  const { settings, openSettings, session } = useReviewContext();
  const models = settings.data?.values.model_settings ?? getDatasetModels(scan.audit);
  const dialog = useRef<HTMLDialogElement>(null);
  const model = models[provider];
  const endpoint = costumeDescriptionEndpoint(model?.endpoint ?? '');
  const external = provider === 'external';
  const apiKey = external && endpoint ? getCostumeDescriptionApiKey(endpoint) : '';
  const describe = task === 'description';
  const reference = scan.images[index];
  const block = describe && external && reference?.externalBlock;
  const action = describe ? '生成描述' : '分析触发词';

  function handleRun() {
    if (!model) return;
    const options = { ...model, endpoint, model: model.model.trim() };
    if (!external) {
      onRun({ provider, options });
      return;
    }
    onRun({
      provider,
      options,
      credential: apiKey ? { endpoint, apiKey } : undefined,
      externalConsent: {
        endpoint,
        model: options.model,
        ...(describe ? { sfwConfirmed: true } : { textConfirmed: true }),
      },
    });
  }

  return (
    <div className={styles.model}>
      <div className={styles.modelRow}>
        <Select
          aria-label={action + '模型'}
          value={provider}
          options={PROVIDERS}
          onChange={setProvider}
          disabled={disabled}
        />
        <span className={styles.modelName} title={model ? model.model + ' · ' + endpoint : undefined}>
          {model?.model || '未配置外部模型'}
        </span>
        {session.settingsEnabled && (
          <button type='button' disabled={disabled} onClick={() => openSettings(provider, models)}>
            模型设置
          </button>
        )}
        <button
          className={describe ? '' : 'primary'}
          type='button'
          disabled={
            disabled ||
            !!block ||
            !endpoint ||
            !model?.model.trim() ||
            !reference ||
            (!describe && !description.trim())
          }
          onClick={() => (external ? dialog.current?.showModal() : handleRun())}
        >
          {pending ? '处理中…' : action}
        </button>
      </div>
      {block && <strong>{block}</strong>}
      {external && model && (
        <dialog ref={dialog} className={styles.dialog} aria-label='确认发送给外部模型'>
          <h3>确认发送给外部模型</h3>
          <p>
            {model.model} · {endpoint}
          </p>
          {describe ? (
            <>
              <img src={reference ? imageUrl(scan, index, true) : undefined} alt='即将发送的标准参考图' />
              <p>只发送这张参考图和描述要求。请确认图片为 SFW 且允许上传。</p>
            </>
          ) : (
            <>
              <p>只发送以下文字和分析要求，包含 {scan.images.length} 张图的统计，不发送图片和路径。</p>
              <div className={styles.payload}>
                <b>参考描述</b>
                <p>{description}</p>
                <b>参考图标签</b>
                <p>{reference?.tags.join(', ')}</p>
                <b>标签频次</b>
                <p>{scan.frequencies.map((row) => row.tag + ' × ' + row.count).join('，')}</p>
              </div>
            </>
          )}
          <div className={styles.actions}>
            <button type='button' autoFocus onClick={() => dialog.current?.close()}>
              取消
            </button>
            <button
              type='button'
              className='primary'
              onClick={() => {
                dialog.current?.close();
                handleRun();
              }}
            >
              {describe ? '确认 SFW 并发送' : '确认发送文字'}
            </button>
          </div>
        </dialog>
      )}
    </div>
  );
}

export function TriggerPanel({ scan, token, visible }: TriggerPanelProps) {
  const { setPreviewImage, showToast } = useReviewContext();
  const [index, setIndex] = useState(-1);
  const [description, setDescription] = useState('');
  const [prompt, setPrompt] = useState('');
  const [search, setSearch] = useState('');
  const reference = scan.images[index];
  const counts = new Map(scan.frequencies.map((row) => [row.tag, row.count]));
  const analysis = useMutation({
    mutationFn: (config: ModelRequest) =>
      request<TriggerGroups>(
        '/api/tools/training-triggers',
        { scan: scan.id, index, description, ...config },
        token,
      ),
    onSuccess: (groups) => setPrompt(GROUPS.flatMap(([key]) => groups[key]).join(', ')),
  });
  const describe = useMutation({
    mutationFn: (config: ModelRequest) =>
      request<{ description: string }>(
        '/api/tools/training-description',
        { scan: scan.id, index, ...config },
        token,
      ),
    onSuccess: (result) => handleDescription(result.description),
  });
  const busy = analysis.isPending || describe.isPending;

  function handleDescription(value: string) {
    setDescription(value);
    analysis.reset();
    setPrompt('');
  }

  function handleSelect(next: number) {
    if (next === index) return;
    setIndex(next);
    describe.reset();
    handleDescription('');
  }

  async function handleCopy() {
    try {
      await navigator.clipboard.writeText(prompt.trim());
      showToast('已复制例图提示词', 'success');
    } catch {
      showToast('复制失败，请手动复制提示词', 'error');
    }
  }

  const filtered = scan.frequencies.filter((row) =>
    row.tag.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <>
      <div hidden={!visible} className={form.controls}>
        <section className={page.panel}>
          <div className={styles.heading}>
            <h3>标准参考图</h3>
            <span>
              {scan.source === 'working' ? '工作标签' : '同名 TXT'} · {scan.images.length} / {scan.total}{' '}
              张有标签
            </span>
          </div>
          {!scan.images.length ? (
            <p>没有可用标签，请检查训练图对应的 TXT 或已接受裁片的工作标签。</p>
          ) : (
            <div className={styles.grid}>
              {scan.images.map((item, i) => (
                <button
                  type='button'
                  key={i}
                  disabled={busy}
                  className={form.customButton}
                  title={item.path}
                  aria-pressed={index === i}
                  onClick={() => handleSelect(i)}
                >
                  <img src={imageUrl(scan, i)} loading='lazy' alt={item.path} />
                </button>
              ))}
            </div>
          )}
        </section>
        <section className={page.panel}>
          <div className={styles.heading}>
            <h3>标签频次 · {scan.frequencies.length}</h3>
            <input
              type='search'
              aria-label='搜索标签频次'
              placeholder='搜索标签'
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          <p>按有标签的图片统计，每图同一标签只计一次。目录重复次数和分级标签不参与统计。</p>
          <div className={styles.frequencies}>
            {filtered.map(({ tag, count }) => (
              <div key={tag}>
                <span>{tag}</span>
                <span>{reference?.tags.includes(tag) ? '参考图' : ''}</span>
                <span>{count} 张</span>
                <span>{((count * 100) / scan.images.length).toFixed(1)}%</span>
              </div>
            ))}
            {!filtered.length && <p>没有匹配的标签。</p>}
          </div>
        </section>
      </div>
      <div hidden={!visible} className={page.right + ' ' + form.controls}>
        <section className={page.panel}>
          <h3>参考图描述</h3>
          {reference ? (
            <div className={styles.reference}>
              <button
                type='button'
                className={form.customButton}
                onClick={() => setPreviewImage(imageUrl(scan, index, true))}
                title='查看大图'
              >
                <img src={imageUrl(scan, index, true)} alt={reference.path} />
              </button>
              <div>
                <b>{reference.path}</b>
                <p>{reference.tags.join(', ')}</p>
              </div>
            </div>
          ) : (
            <p>从左侧选择能看清角色外貌、服装和装饰的图片。</p>
          )}
          <ModelAction
            task='description'
            scan={scan}
            index={index}
            description={description}
            disabled={busy}
            pending={describe.isPending}
            onRun={describe.mutate}
          />
          {describe.error && <strong role='alert'>{describe.error.message}</strong>}
          <textarea
            aria-label='角色参考描述'
            rows={4}
            maxLength={2000}
            value={description}
            disabled={!reference || busy}
            placeholder='可用视觉模型生成后修订，也可手动填写角色描述。'
            onChange={(e) => handleDescription(e.target.value)}
          />
        </section>
        <section className={page.panel}>
          <h3>角色触发词</h3>
          <p>仅分析文字。结合参考描述、参考图标签和全部标签频次，排除背景、姿势、视角等内容。</p>
          <ModelAction
            task='triggers'
            scan={scan}
            index={index}
            description={description}
            disabled={busy}
            pending={analysis.isPending}
            onRun={analysis.mutate}
          />
          {analysis.error && <strong role='alert'>{analysis.error.message}</strong>}
          {analysis.data && (
            <>
              {GROUPS.map(([key, label]) => (
                <div className={styles.group} key={key}>
                  <b>{label}</b>
                  <div>
                    {analysis.data[key].map((tag) => (
                      <span key={tag}>
                        {tag} <small>{counts.get(tag)} 张</small>
                      </span>
                    ))}
                    {!analysis.data[key].length && '—'}
                  </div>
                </div>
              ))}
              <div className={styles.heading}>
                <h3>检查点例图提示词</h3>
                <button type='button' disabled={!prompt.trim()} onClick={handleCopy}>
                  复制提示词
                </button>
              </div>
              <textarea
                aria-label='检查点例图提示词'
                rows={3}
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
              />
            </>
          )}
        </section>
      </div>
    </>
  );
}
