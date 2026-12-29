import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { previewExport, selectDatasetDirectory } from '../../../api/client';
import type { ExportPreview, QualityTier, RunInfo, Source } from '../../../api/types';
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
  incremental: boolean;
  locked: Set<string>;
  onChange: (tiers: QualityTier[]) => void;
}

function TierEditor({ tiers, counts, incremental, locked, onChange }: TierEditorProps) {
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
        const fixed = locked.has(tier.id);
        return (
          <div key={tier.id} className={styles.tierRow}>
            <input
              ref={index === tiers.length - 1 ? newInput : undefined}
              aria-label={`分档名称 ${index + 1}`}
              readOnly={fixed}
              value={tier.name}
              placeholder='输入名称'
              onChange={(event) => handleEdit(tier.id, { name: event.target.value })}
            />
            <input
              type='number'
              min={1}
              step={1}
              aria-label={`重复次数 ${index + 1}`}
              readOnly={fixed}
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
              title={
                (fixed && '更新时保留原有分档') || (count > 0 && '请先在质量分档中移出该档图片') || '删除分档'
              }
              disabled={fixed || count > 0}
              onClick={() => onChange(tiers.filter((item) => item.id !== tier.id))}
            >
              <NavigationIcon name='trash' />
            </button>
          </div>
        );
      })}
      <p>
        {incremental
          ? '请在「质量分档」中为本次写入的每张图片指定档位。'
          : '在「质量分档」中选择图片。未分档的图片与 TXT 直接放在数据集根目录，空档不建目录。'}
        {locked.size > 0 && '原有分档保持不变，可添加新档。'}
      </p>
    </section>
  );
}

interface ReplacementNoticeProps {
  previous: string[];
  files: ExportPreview['files'];
}

/**
 * 标出重做涉及的旧文件，便于核对改档或删除裁片的影响。
 */
function ReplacementNotice({ previous, files }: ReplacementNoticeProps) {
  const next = new Set(files.flatMap((file) => [file.image, file.caption]));
  const removed = previous.filter((path) => !next.has(path));
  return (
    <details>
      <summary>
        仅重做上批数据，将替换 {previous.length - removed.length} 个文件、移除 {removed.length}{' '}
        个失效文件。查看明细
      </summary>
      <p>若下列文件已被外部修改，更新将停止。其他批次的文件保持不变。</p>
      {previous.map((path) => (
        <div key={path}>
          {next.has(path) ? '替换' : '移除'}　{path}
        </div>
      ))}
    </details>
  );
}

interface ExportCheckProps extends ExportDialogProps {
  sources: Source[];
  samples: { key: string; name: string; kind: string }[];
  preview?: ExportPreview;
  output: string;
  problem: string;
}

function ExportCheck({ state, sources, samples, preview, output, problem }: ExportCheckProps) {
  const [filter, setFilter] = useState('all');
  const { config, incremental } = state;
  const roles = new Set(sources.map((source) => source.group));
  const candidates = sources.flatMap((source) => source.candidates);
  const pending = candidates.filter((candidate) => candidate.status === 'pending').length;
  const invalid = candidates.filter((candidate) => candidate.status === 'accepted' && !candidate.tag_current);
  const missing = invalid.filter((candidate) => !candidate.tag).length;
  const errors = sources.filter((s) => s.error).length;
  const extra = state.drop_tags_override ?? config.drop_tags;
  const byKey = new Map(samples.map((sample) => [sample.key, sample]));
  const rows = (preview?.files ?? []).map((file) => {
    const boundary = file.image.lastIndexOf('/');
    const image = file.image.slice(boundary + 1);
    const folder = boundary < 0 ? '' : file.image.slice(0, boundary);
    const changes = [file.replaced && '替换', file.shortened && '缩短', file.numbered && '加序号']
      .filter(Boolean)
      .join(' · ');
    return { ...file, sample: byKey.get(file.key)!, image, folder, changes };
  });
  const replaced = rows.filter((row) => row.replaced).length;
  const shortened = rows.filter((row) => row.shortened).length;
  const numbered = rows.filter((row) => row.numbered).length;
  const unassigned = rows.filter((row) => !row.folder);
  const filters = [
    { id: 'all', label: '全部', rows },
    { id: 'adjusted', label: '文件名调整', rows: rows.filter((row) => row.changes) },
    { id: 'root', label: '未分档', rows: unassigned },
  ];
  const visible = filters.find((item) => item.id === filter)!.rows;
  const previous = registeredFiles(state, output);
  let scope = '';
  if (incremental) scope = incremental.hasExport ? '仅追加本批 · ' : '首次导出新旧样本 · ';
  if (incremental?.redo) scope = '重做上批 · ';
  return (
    <div className={styles.checkPage}>
      <div className={styles.summary}>
        <dl className={styles.checks}>
          <dt>{incremental ? '增量目录' : '来源目录'}</dt>
          <dd className={styles.ellipsis} title={incremental?.directory ?? config.input_dir}>
            {incremental?.directory ?? config.input_dir}
          </dd>
          <dt>导出目录</dt>
          <dd className={styles.ellipsis} title={output}>
            {output || '未填写'}
          </dd>
          <dt>导出范围</dt>
          <dd>
            {scope}
            {sources.length} 张源图 · {samples.length} 份已接受样本 · {samples.length - invalid.length}{' '}
            份有效标签，不受标签页筛选影响
          </dd>
          {(errors > 0 || pending > 0 || invalid.length > 0) && (
            <>
              <dt>待处理</dt>
              <dd className='bad'>
                源图异常 {errors} · 待审裁框 {pending} · 未打标 {missing} · 标签过期{' '}
                {invalid.length - missing}
              </dd>
            </>
          )}
          <dt>首个标签</dt>
          <dd>
            {roles.size === 1 ? sources[0].group : '各自的角色名'} ({config.copyright})
          </dd>
          <dt>标签清理</dt>
          <dd>
            移除内容分级和词表中的角色标签，保留人工补充的触发词。
            {extra.length > 0 && `额外移除 ${extra.join('、')}。`}
          </dd>
        </dl>
        {preview && (
          <div className={styles.notices}>
            {unassigned.length > 0 && (
              <p>
                <strong>{unassigned.length} 组未分档</strong>，图片和 TXT 将直接写入数据集根目录。
              </p>
            )}
            {preview.unsafeFolders.length > 0 && (
              <p className='bad'>
                以下分档目录名可能影响 Kaggle 上传，导出时将保留原名。请在完整数据集的导出设置中修改 「
                {preview.unsafeFolders.join('」、「')}」。
              </p>
            )}
            {(replaced > 0 || shortened > 0 || numbered > 0) && (
              <p>
                {replaced > 0 && (
                  <>
                    <strong>{replaced} 组文件名</strong>将替换特殊字符或避开保留名称。
                  </>
                )}
                {shortened > 0 && (
                  <>
                    为满足 Kaggle 的 248 字节路径限制，<strong>{shortened} 组文件名</strong>将缩短。
                  </>
                )}
                {numbered > 0 && (
                  <>
                    为避免重名，<strong>{numbered} 组图片和 TXT</strong> 将同步追加序号。
                  </>
                )}
              </p>
            )}
            {previous?.pending && <p className='bad'>检测到未完成的导出，将重新写入。</p>}
            {incremental?.redo && (
              <ReplacementNotice previous={incremental.previousFiles ?? []} files={preview.files} />
            )}
            {incremental && !incremental.redo && (
              <p>更新成功后，本批数据将并入原数据集，已有导出文件保持不变。</p>
            )}
            {!incremental && !!previous?.count && (
              <p>此目录已登记 {previous.count} 个文件，重新导出会更新或移除这些文件，包括外部修改。</p>
            )}
          </div>
        )}
      </div>
      <div className={styles.row}>
        <h4 className={form.fieldTitle}>导出清单</h4>
        {preview && (
          <div className={form.segmented} role='group' aria-label='筛选导出清单'>
            {filters.map((item) => (
              <button key={item.id} aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>
                {item.label} {item.rows.length}
              </button>
            ))}
          </div>
        )}
      </div>
      {!preview ? (
        <p className={styles.note} role='status'>
          {problem || '正在生成文件清单…'}
        </p>
      ) : (
        <div key={filter} className={styles.fileList} tabIndex={0} aria-label='导出文件明细'>
          <table>
            <thead>
              <tr>
                <th>源文件</th>
                <th className={incremental?.baseSources ? styles.combinedKind : undefined}>类型</th>
                <th>导出图片（配同名 TXT）</th>
                <th>存放目录</th>
                <th>文件名调整</th>
              </tr>
            </thead>
            <tbody>
              {visible.map((row) => (
                <tr key={row.key}>
                  <td title={row.sample.name}>{row.sample.name}</td>
                  <td title={row.sample.kind}>{row.sample.kind}</td>
                  <td title={`${row.image}\n${row.caption.split('/').pop()}`}>{row.image}</td>
                  <td title={row.folder || '未分档，保存在根目录'}>{row.folder || '根目录'}</td>
                  <td title={row.changes}>{row.changes || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!visible.length && <p>没有符合条件的文件。</p>}
        </div>
      )}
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
  const { incremental } = state;
  const lockedParent = !!(incremental?.hasExport || incremental?.pending);
  const lockedTiers = new Set(incremental?.hasExport ? saved?.tiers.map((tier) => tier.id) : []);
  const [parent, setParent] = useState(
    lockedParent ? splitOutput(state.export_dir).parent : saved?.parent || defaults.parent,
  );
  const [tiers, setTiers] = useState(saved?.tiers ?? DEFAULT_TIERS);
  const sources = useMemo(
    () => (incremental?.baseSources ? [...v.sources, ...incremental.baseSources] : v.sources),
    [v.sources, incremental?.baseSources],
  );
  const samples = useMemo(
    () =>
      sources.flatMap((source) => {
        let origin = '';
        if (incremental?.baseSources) origin = state.sources[source.id] ? '新增 · ' : '原有 · ';
        return source.candidates
          .filter((candidate) => candidate.status === 'accepted')
          .map((candidate) => ({
            key: imageKey(source, candidate),
            name: source.relative,
            kind: origin + (CROP_NAMES[candidate.kind] ?? candidate.kind),
            url: imageUrl(source, 'thumbnail', state.updated_at, candidate),
          }));
      }),
    [sources, state.updated_at, state.sources, incremental?.baseSources],
  );
  const [assignments, setAssignments] = useState<Record<string, string>>(() => {
    const active = new Set(samples.map((sample) => sample.key));
    return Object.fromEntries(Object.entries(saved?.assignments ?? {}).filter(([key]) => active.has(key)));
  });
  const [selected, setSelected] = useState(new Set<string>());
  const [filter, setFilter] = useState(incremental?.redo ? 'all' : 'root');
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
  const needsAssignment = !!incremental && rootCount > 0;
  const tierNames = new Map(tiers.map((tier) => [tier.id, tier.name.trim()]));
  const invalidTier = tierError(tiers);
  const baseInvalid = incremental?.baseSources?.some(
    (source) =>
      source.error ||
      source.candidates.some(
        (candidate) =>
          candidate.status === 'pending' || (candidate.status === 'accepted' && !candidate.tag_current),
      ),
  );
  const ready = v.ready && samples.length > 0 && !v.untagged;
  const settingsProblem = !state.export_locations
    ? '请重启 WebUI 服务以使用新版导出。'
    : !parent.trim()
      ? '请输入导出位置。'
      : invalidTier;
  const checking = section.id === 'check';
  // 更新成功后服务端已切回完整数据集，等新状态到达再关闭弹窗，避免对旧批次重复预览。
  const merged =
    !!incremental && v.job.action === 'export' && v.job.status === 'complete' && v.job.incremental;
  const problem =
    settingsProblem ||
    (baseInvalid ? '原数据集还有异常、待审或未打标的样本，请先返回原数据集处理。' : '') ||
    (selected.size ? `还有 ${selected.size} 张已选图片，请在「质量分档」中设置分档或清空选择。` : '') ||
    (needsAssignment ? `还有 ${rootCount} 张图片未分档，请在「质量分档」中指定档位。` : '') ||
    (!ready ? '请在「导出检查」中核对源图、裁框和标签。' : '');
  const exportSettings = {
    parent: parent.trim() === defaults.parent ? '' : parent.trim(),
    tiers: tiers.map((tier) => ({ ...tier, name: tier.name.trim() })),
    assignments,
  };
  const preview = useQuery({
    queryKey: [
      'exportPreview',
      state.config.run_dir,
      incremental?.id,
      state.updated_at,
      checking ? exportSettings : null,
    ],
    enabled: checking && !problem && !v.processing && !merged,
    queryFn: async () => {
      const result = await previewExport(state, exportSettings, v.session.token);
      const keys = new Set(samples.map((sample) => sample.key));
      if (keys.size !== result.files.length || result.files.some((file) => !keys.has(file.key)))
        throw Error('数据集样本已变化，请刷新后重新导出。');
      return result;
    },
    retry: false,
    gcTime: 0,
  });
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
    const message = await v.confirmExport(exportSettings);
    setError(message);
  }
  const disabled = v.processing || picker.isPending || merged;
  const submitLabel = incremental ? '更新数据集' : '导出';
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
          <h2 id='exportTitle'>{incremental ? '更新数据集' : '导出训练集'}</h2>
          <nav role='tablist' aria-label='导出分类' aria-orientation='vertical' onKeyDown={handleTabKeys}>
            {SECTIONS.map((item) => (
              <button
                key={item.id}
                id={'export-' + item.id}
                role='tab'
                aria-controls='exportPanel'
                aria-selected={section === item}
                disabled={disabled}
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
                      readOnly={lockedParent}
                      placeholder='输入导出父目录的完整路径'
                      value={parent}
                      title={parent}
                      onChange={(event) => {
                        picker.reset();
                        setParent(event.target.value);
                      }}
                    />
                    <button className='withIcon' disabled={lockedParent} onClick={() => picker.mutate()}>
                      <NavigationIcon name='folderOpen' />
                      选择目录
                    </button>
                    <button
                      disabled={lockedParent || parent === defaults.parent}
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
                  {incremental?.redo && (
                    <p>仅替换最近一批的导出结果，移除失效的图片和 TXT。检查页可核对涉及的旧文件。</p>
                  )}
                  {incremental && !incremental.redo && (
                    <p>
                      {incremental.hasExport
                        ? '仅向最近一次导出目录追加本批数据。已有图片和 TXT 保持不变，重名时自动加序号。'
                        : '该数据集尚未导出，请将原有样本和本批新增样本一起分档并首次导出。'}
                    </p>
                  )}
                  <p>
                    导出时将文件名中的 {"[ ] { } # & ; '"} 等字符替换为下划线（_），并缩短过长的文件名。图片和
                    TXT 同步改名，原文件不变。
                  </p>
                  {picker.error && (
                    <p role='alert' className='bad'>
                      {picker.error.message}
                    </p>
                  )}
                </section>
                <TierEditor
                  tiers={tiers}
                  counts={counts}
                  incremental={!!incremental}
                  locked={lockedTiers}
                  onChange={handleTiers}
                />
                <p className={styles.note}>
                  {previous?.pending && '检测到未完成的导出，将重新写入。'}
                  {!!previous?.count && `此目录已登记 ${previous.count} 个文件。`}
                  {!incremental && '重新导出会更新或移除该目录中已登记的文件（含外部修改）。'}
                  {incremental && !incremental.redo && '更新成功后，本批数据将并入原数据集。'}
                  {incremental?.redo && '若上批导出文件被外部修改，更新会停止。'}
                  发现未登记文件时停止导出。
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
            {checking && (
              <ExportCheck
                state={state}
                sources={sources}
                samples={samples}
                preview={preview.data}
                output={preview.data?.output ?? (parent.trim() ? output : '')}
                problem={problem || preview.error?.message || ''}
              />
            )}
          </div>
          <footer>
            <p role='status'>
              {error ||
                problem ||
                `共 ${samples.length} 组图片与 TXT · 根目录 ${rootCount} 组 · 已分档 ${samples.length - rootCount} 组`}
            </p>
            <button disabled={disabled} onClick={v.closeExport}>
              取消
            </button>
            {checking ? (
              <button
                className='primary withIcon'
                disabled={disabled || !!problem || !preview.isSuccess || preview.isFetching}
                onClick={handleExport}
              >
                <NavigationIcon name='export' />
                {v.processing ? '正在写入…' : submitLabel}
              </button>
            ) : (
              <button
                className='primary'
                disabled={
                  disabled ||
                  !!settingsProblem ||
                  (section.id === 'quality' && (!!selected.size || needsAssignment))
                }
                onClick={() => setSection(section.id === 'settings' ? SECTIONS[1] : SECTIONS[2])}
              >
                下一步
              </button>
            )}
          </footer>
        </div>
      </div>
    </dialog>
  );
}
