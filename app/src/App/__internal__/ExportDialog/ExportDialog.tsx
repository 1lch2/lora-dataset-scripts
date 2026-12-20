import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { selectDatasetDirectory } from '../../../api/client';
import type { QualityTier, RunInfo } from '../../../api/types';
import { NavigationIcon } from '../../../components/NavigationIcon';
import { Select } from '../../../components/Select';
import form from '../../../components/FormControls/styles.module.css';
import { useReviewContext } from '../../../review/context';
import { CROP_NAMES, handleTabKeys, imageKey, imageUrl } from '../../../review/utils';
import layout from '../Settings/styles.module.css';
import { DEFAULT_TIERS, splitOutput, tierError, tierFolder } from './exportSettings';
import type { ExportDialogProps } from './types';
import styles from './styles.module.css';

const SECTIONS = [
  { id: 'settings', title: '导出设置', icon: 'settings' },
  { id: 'quality', title: '质量分档', icon: 'layers' },
  { id: 'check', title: '导出检查', icon: 'audit' },
] as const;

interface TierEditorProps {
  tiers: QualityTier[];
  counts: Map<string, number>;
  onChange: (tiers: QualityTier[]) => void;
}

function TierEditor({ tiers, counts, onChange }: TierEditorProps) {
  const newInput = useRef<HTMLInputElement>(null);
  function handleAdd() {
    onChange([...tiers, { id: crypto.randomUUID(), name: '', repeat: 1 }]);
    requestAnimationFrame(() => newInput.current?.focus());
  }
  function handleEdit(id: string, change: Partial<QualityTier>) {
    onChange(tiers.map((tier) => (tier.id === id ? { ...tier, ...change } : tier)));
  }
  return (
    <section className={styles.section}>
      <div className={styles.row}>
        <h4 className={form.fieldTitle}>质量等级</h4>
        <button className='withIcon' onClick={handleAdd}>
          <NavigationIcon name='plus' />
          添加分档
        </button>
      </div>
      <div className={styles.tierRow}>
        <span>分档名称</span>
        <span>重复次数</span>
        <span>子目录</span>
        <span>图片数</span>
      </div>
      {tiers.map((tier, index) => {
        const count = counts.get(tier.id) ?? 0;
        const folder = tierFolder(tier);
        return (
          <div key={tier.id} className={styles.tierRow}>
            <input
              ref={index === tiers.length - 1 ? newInput : undefined}
              aria-label={`分档名称 ${index + 1}`}
              value={tier.name}
              placeholder='输入名称'
              onChange={(event) => handleEdit(tier.id, { name: event.target.value })}
            />
            <input
              type='number'
              min={1}
              step={1}
              aria-label={`重复次数 ${index + 1}`}
              value={Number.isNaN(tier.repeat) ? '' : tier.repeat}
              onChange={(event) => handleEdit(tier.id, { repeat: event.target.valueAsNumber })}
            />
            <code className={styles.ellipsis} title={folder}>
              {tierError([tier]) ? '—' : folder}
            </code>
            <span>{count} 张</span>
            <button
              className={styles.iconButton}
              aria-label={`删除分档 ${tier.name}`}
              title={count ? '请先在质量分档中移出该档图片' : '删除分档'}
              disabled={count > 0}
              onClick={() => onChange(tiers.filter((item) => item.id !== tier.id))}
            >
              <NavigationIcon name='trash' />
            </button>
          </div>
        );
      })}
      <p>在「质量分档」中选择图片。未分档的图片与 TXT 直接放在数据集根目录，空档不建目录。</p>
    </section>
  );
}

function ExportCheck({ state }: ExportDialogProps) {
  const v = useReviewContext();
  const { config } = state;
  const roles = new Set(v.sources.map((source) => source.group));
  const missing = v.samples.filter((candidate) => !candidate.tag).length;
  const extra = state.drop_tags_override ?? config.drop_tags;
  return (
    <div className={styles.section}>
      <dl className={styles.checks}>
        <dt>来源目录</dt>
        <dd>{config.input_dir}</dd>
        <dt>源图片</dt>
        <dd>
          {v.sources.length} 张 · {v.sources.filter((s) => s.error).length} 张异常
        </dd>
        <dt>训练样本</dt>
        <dd>
          {v.samples.length} 份 · 有效标签 {v.samples.length - v.untagged} 份
        </dd>
        <dt>待处理</dt>
        <dd>
          待审裁框 {v.pending} · 未打标 {missing} · 标签过期 {v.untagged - missing}
        </dd>
        <dt>首个标签</dt>
        <dd>
          {roles.size === 1 ? v.sources[0].group : '各自的角色名'} ({config.copyright})
        </dd>
        <dt>标签清理</dt>
        <dd>移除内容分级和词表中的角色标签，保留人工补充的触发词。额外清理：{extra.join('、') || '无'}</dd>
      </dl>
      <h4 className={form.fieldTitle}>导出清单</h4>
      <p>包含全部已接受样本，标签页的筛选和勾选不影响导出。导出时会核对源文件指纹。</p>
      {v.sources.map((s) => (
        <div className={styles.row} key={s.id}>
          <span className={styles.ellipsis} title={s.relative}>
            {s.relative}
          </span>
          <span>{s.candidates.filter((c) => c.status === 'accepted').length} 份</span>
        </div>
      ))}
    </div>
  );
}

function registeredFiles(state: RunInfo, path: string) {
  const normalize = (value: string) => value.replaceAll('/', '\\').toLowerCase();
  return Object.entries(state.export_locations ?? {}).find(
    ([dir]) => normalize(dir) === normalize(path),
  )?.[1];
}

export function ExportDialog({ state }: ExportDialogProps) {
  const v = useReviewContext();
  const dialog = useRef<HTMLDialogElement>(null);
  const [section, setSection] = useState<(typeof SECTIONS)[number]>(SECTIONS[0]);
  const defaults = splitOutput(state.config.output_dir);
  const saved = state.export_settings;
  const [parent, setParent] = useState(saved?.parent || defaults.parent);
  const [tiers, setTiers] = useState(saved?.tiers ?? DEFAULT_TIERS);
  const samples = useMemo(
    () =>
      v.sources.flatMap((source) =>
        source.candidates
          .filter((candidate) => candidate.status === 'accepted')
          .map((candidate) => ({
            key: imageKey(source, candidate),
            name: source.relative,
            kind: CROP_NAMES[candidate.kind] ?? candidate.kind,
            url: imageUrl(source, 'thumbnail', state.updated_at, candidate),
          })),
      ),
    [v.sources, state.updated_at],
  );
  const [assignments, setAssignments] = useState<Record<string, string>>(() => {
    const active = new Set(samples.map((sample) => sample.key));
    return Object.fromEntries(Object.entries(saved?.assignments ?? {}).filter(([key]) => active.has(key)));
  });
  const [selected, setSelected] = useState(new Set<string>());
  const [filter, setFilter] = useState('root');
  const [query, setQuery] = useState('');
  const [error, setError] = useState<string>();
  const picker = useMutation({
    mutationFn: () => selectDatasetDirectory(v.session.token),
    onSuccess: ({ directory }) => {
      if (directory) setParent(directory);
    },
  });
  useEffect(() => {
    dialog.current!.showModal();
  }, []);

  const output = parent.trim().replace(/[\\/]+$/, '') + defaults.separator + defaults.dataset;
  const previous = registeredFiles(state, output);
  const counts = new Map<string, number>();
  for (const id of Object.values(assignments)) counts.set(id, (counts.get(id) ?? 0) + 1);
  const rootCount = samples.length - Object.keys(assignments).length;
  const tierNames = new Map(tiers.map((tier) => [tier.id, tier.name.trim()]));
  const invalidTier = tierError(tiers);
  const ready = v.ready && samples.length > 0 && !v.untagged;
  const problem = !state.export_locations
    ? '请重启 WebUI 服务以使用新版导出。'
    : !parent.trim()
      ? '请输入导出位置。'
      : invalidTier || (!ready ? '请在「导出检查」中核对源图、裁框和标签。' : '');
  const options = [
    { value: 'all', label: `全部图片 · ${samples.length}` },
    { value: 'selected', label: `已选图片 · ${selected.size}` },
    { value: 'root', label: `未分档 · ${rootCount}` },
    ...tiers.map(({ id, name }) => ({ value: id, label: `${name.trim()} · ${counts.get(id) ?? 0}` })),
  ];
  const visible = samples.filter(({ key, name }) => {
    if (!name.toLowerCase().includes(query.trim().toLowerCase())) return false;
    if (filter === 'selected') return selected.has(key);
    return filter === 'all' || (assignments[key] ?? 'root') === filter;
  });
  const hiddenCount = selected.size - visible.filter(({ key }) => selected.has(key)).length;
  function handleToggle(key: string) {
    const next = new Set(selected);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    setSelected(next);
  }
  function handleAssign(id?: string) {
    const next = { ...assignments };
    for (const key of selected) {
      if (id) next[key] = id;
      else delete next[key];
    }
    setAssignments(next);
    setSelected(new Set());
    if (filter === 'selected') setFilter('root');
    setError(undefined);
  }
  function handleTiers(next: QualityTier[]) {
    if (tiers.some((tier) => tier.id === filter) && !next.some((tier) => tier.id === filter))
      setFilter('root');
    setTiers(next);
  }
  async function handleExport() {
    setError(undefined);
    const message = await v.confirmExport({
      parent: parent.trim() === defaults.parent ? '' : parent.trim(),
      tiers: tiers.map((tier) => ({ ...tier, name: tier.name.trim() })),
      assignments,
    });
    setError(message);
  }
  const disabled = v.processing || picker.isPending;
  return (
    <dialog
      ref={dialog}
      className={layout.dialog}
      aria-labelledby='exportTitle'
      onCancel={(event) => {
        if (disabled) event.preventDefault();
        else v.closeExport();
      }}
    >
      <div className={layout.form}>
        <div className={layout.sidebar}>
          <h2 id='exportTitle'>导出训练集</h2>
          <nav role='tablist' aria-label='导出分类' aria-orientation='vertical' onKeyDown={handleTabKeys}>
            {SECTIONS.map((item) => (
              <button
                key={item.id}
                id={'export-' + item.id}
                role='tab'
                aria-controls='exportPanel'
                aria-selected={section === item}
                tabIndex={section === item ? 0 : -1}
                onClick={() => setSection(item)}
              >
                <NavigationIcon name={item.icon} />
                {item.title}
              </button>
            ))}
          </nav>
        </div>
        <div className={layout.main + ' ' + form.controls}>
          <div className={layout.title}>
            <h3>{section.title}</h3>
            <button
              className={layout.close}
              aria-label='关闭导出'
              disabled={disabled}
              onClick={v.closeExport}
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
            role='tabpanel'
            id='exportPanel'
            aria-labelledby={'export-' + section.id}
            inert={disabled}
            className={layout.content + ' ' + styles.panel}
            onChange={() => setError(undefined)}
          >
            {section.id === 'settings' && (
              <div className={styles.settings}>
                <section className={styles.section}>
                  <label className={form.fieldTitle} htmlFor='exportParent'>
                    导出位置
                  </label>
                  <div className={styles.pathRow}>
                    <input
                      id='exportParent'
                      placeholder='输入导出父目录的完整路径'
                      value={parent}
                      title={parent}
                      onChange={(event) => {
                        picker.reset();
                        setParent(event.target.value);
                      }}
                    />
                    <button className='withIcon' onClick={() => picker.mutate()}>
                      <NavigationIcon name='folderOpen' />
                      选择目录
                    </button>
                    <button
                      disabled={parent === defaults.parent}
                      onClick={() => {
                        picker.reset();
                        setParent(defaults.parent);
                        setError(undefined);
                      }}
                    >
                      恢复默认
                    </button>
                  </div>
                  <p>数据集目录　{parent.trim() ? output : '—'}</p>
                  {picker.error && (
                    <p role='alert' className='bad'>
                      {picker.error.message}
                    </p>
                  )}
                </section>
                <TierEditor tiers={tiers} counts={counts} onChange={handleTiers} />
                <p className={styles.note}>
                  {previous?.pending && '检测到未完成的导出，将重新写入。'}
                  {!!previous?.count && `此目录已登记 ${previous.count} 个文件。`}
                  重新导出会更新或移除该目录中已登记的文件（含外部修改）。发现未登记文件时停止导出。
                </p>
              </div>
            )}
            {section.id === 'quality' && (
              <div className={styles.quality}>
                <div className={styles.filters}>
                  <Select aria-label='按分档筛选' value={filter} options={options} onChange={setFilter} />
                  <input
                    type='search'
                    aria-label='搜索文件名'
                    value={query}
                    placeholder='搜索文件名'
                    onChange={(event) => setQuery(event.target.value)}
                  />
                  <button
                    disabled={!visible.length}
                    onClick={() =>
                      setSelected(new Set([...selected, ...visible.map((sample) => sample.key)]))
                    }
                  >
                    全选当前
                  </button>
                  <button disabled={!selected.size} onClick={() => setSelected(new Set())}>
                    清空选择
                  </button>
                </div>
                <div className={styles.gallery}>
                  {visible.map(({ key, name, kind, url }) => {
                    const tier = tierNames.get(assignments[key]) ?? '未分档';
                    const label = `${name} · ${kind} · ${tier}`;
                    return (
                      <button
                        key={key}
                        className={form.customButton + ' ' + styles.sample}
                        title={label}
                        aria-label={label}
                        aria-pressed={selected.has(key)}
                        onClick={() => handleToggle(key)}
                      >
                        <img loading='lazy' src={url} alt={name} width={128} height={128} />
                        <span className={styles.mark}>
                          {selected.has(key) && <NavigationIcon name='check' />}
                        </span>
                        <span className={styles.ellipsis}>{name.split(/[\\/]/).pop()}</span>
                        <span className={styles.ellipsis}>
                          {kind} · {tier}
                        </span>
                      </button>
                    );
                  })}
                  {!visible.length && <p>没有匹配的图片。</p>}
                </div>
                <div className={styles.actions}>
                  <span>
                    已选 {selected.size} 张{hiddenCount > 0 && `（含筛选外 ${hiddenCount} 张）`}，设为
                  </span>
                  {tiers.map((tier) => (
                    <button
                      key={tier.id}
                      disabled={!selected.size || !!invalidTier}
                      title={tierFolder(tier)}
                      onClick={() => handleAssign(tier.id)}
                    >
                      {tier.name.trim() || '未命名'} ×{tier.repeat || '—'}
                    </button>
                  ))}
                  <button disabled={!selected.size} onClick={() => handleAssign()}>
                    取消分档
                  </button>
                </div>
              </div>
            )}
            {section.id === 'check' && <ExportCheck state={state} />}
          </div>
          <footer>
            <p role='status'>
              {error ||
                problem ||
                (selected.size
                  ? `还有 ${selected.size} 张已选图片，请先设置分档或清空选择。`
                  : `共 ${samples.length} 组图片与 TXT · 根目录 ${rootCount} 组 · 已分档 ${samples.length - rootCount} 组`)}
            </p>
            <button disabled={disabled} onClick={v.closeExport}>
              取消
            </button>
            <button
              className='primary'
              disabled={disabled || !!problem || !!selected.size}
              onClick={handleExport}
            >
              {v.processing ? '正在导出…' : '开始导出'}
            </button>
          </footer>
        </div>
      </div>
    </dialog>
  );
}
