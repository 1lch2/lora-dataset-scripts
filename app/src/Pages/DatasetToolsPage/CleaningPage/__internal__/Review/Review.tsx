import { useState } from 'react';
import { ConfirmDialog } from '../../../../../components/ConfirmDialog';
import formStyles from '../../../../../components/FormControls/styles.module.css';
import { NavigationIcon } from '../../../../../components/NavigationIcon';
import { Select } from '../../../../../components/Select';
import type { CleaningGroup, CleaningImage } from '../../types';
import { Comparison } from '../Comparison';
import type { ReviewProps } from './types';
import styles from './styles.module.css';

const GROUP_LABELS = {
  exact: '完全重复',
  copy: '同图副本',
  variant: '疑似差分',
  review: '待复核',
};

const BATCH_KINDS = ['exact', 'copy', 'variant'] as const;

function thumbnail(jobId: string, id: number) {
  return `/api/cleaning/image?id=${jobId}&index=${id}&thumb=1`;
}

function recommended(group: CleaningGroup) {
  return group.versions.map((version) => version.best);
}

interface MembersProps {
  jobId: string;
  group: CleaningGroup;
  imageById: Map<number, CleaningImage>;
  keep: number[];
  disabled: boolean;
  manual: boolean;
  reviewed: boolean;
  onChange: (ids: number[]) => void;
  onReset: () => void;
  onConfirm: () => void;
}

function Members({
  jobId,
  group,
  imageById,
  keep,
  disabled,
  manual,
  reviewed,
  onChange,
  onReset,
  onConfirm,
}: MembersProps) {
  const [left, setLeft] = useState(group.versions[0].best);
  const [right, setRight] = useState(group.versions[1]?.best ?? group.ids.find((id) => id !== left)!);

  function handleCompare(id: number, side: 'A' | 'B') {
    if (side === 'A') {
      if (id === right) setRight(left);
      setLeft(id);
      return;
    }
    if (id === left) setLeft(right);
    setRight(id);
  }

  return (
    <>
      <div className={styles.compare}>
        <Comparison jobId={jobId} left={imageById.get(left)!} right={imageById.get(right)!} />
      </div>
      <section className={styles.panel} aria-label='本组保留项'>
        <div className={styles.tools}>
          <strong>
            保留 {keep.length} / {group.ids.length}
          </strong>
          {group.kind !== 'review' && group.ids.length > group.versions.length && (
            <button
              className={`withIcon ${formStyles.control}`}
              disabled={disabled}
              onClick={() => onChange(recommended(group))}
            >
              <NavigationIcon name='dedupe' />
              按推荐保留
            </button>
          )}
          <button
            className={`withIcon ${formStyles.control}`}
            disabled={disabled}
            onClick={() => onChange(group.ids)}
          >
            <NavigationIcon name='squareCheck' />
            全组保留
          </button>
        </div>
        {group.kind === 'review' ? (
          <div className={styles.review}>
            <p>{group.conflict}</p>
            <button
              className={`withIcon ${formStyles.control} ${reviewed ? '' : 'primary'}`}
              disabled={disabled || reviewed}
              onClick={onConfirm}
            >
              <NavigationIcon name='check' />
              {reviewed ? '本组已确认' : '确认本组保留项'}
            </button>
          </div>
        ) : (
          manual && (
            <div className={styles.tools}>
              <strong>已手动调整</strong>
              <button className={`withIcon ${formStyles.control}`} disabled={disabled} onClick={onReset}>
                <NavigationIcon name='reset' />
                恢复批量规则
              </button>
            </div>
          )
        )}
        <div className={styles.scroller}>
          {group.versions.map((version, index) => (
            <section key={version.best}>
              <header className={styles.version}>
                <strong>
                  版本 {index + 1} · {version.ids.length} 张
                </strong>
                {version.reason && <p>{version.reason}</p>}
              </header>
              {version.ids.map((id) => {
                const img = imageById.get(id)!;
                const checked = keep.includes(id);
                return (
                  <div key={id} className={styles.member}>
                    <img src={thumbnail(jobId, id)} loading='lazy' alt='' />
                    <div className={styles.metadata}>
                      <span className={styles.name} title={img.path}>
                        {img.path}
                      </span>
                      <small>
                        {img.width} × {img.height} · {(img.bytes / 1048576).toFixed(2)} MiB
                        {img.caption || img.workCaptions?.length ? ' · TXT' : ''}
                        {img.workImage && ' · 含增量工作副本'}
                      </small>
                      <div className={styles.selection}>
                        <label
                          className='checkLabel'
                          title={checked && keep.length === 1 ? '每组至少保留一张' : img.path}
                        >
                          <input
                            type='checkbox'
                            checked={checked}
                            disabled={disabled || (checked && keep.length === 1)}
                            aria-label={'保留 ' + img.path}
                            onChange={() =>
                              onChange(checked ? keep.filter((value) => value !== id) : [...keep, id])
                            }
                          />
                          保留
                        </label>
                        {version.ids.length > 1 && version.best === id && <strong>推荐</strong>}
                        <div className={formStyles.segmented}>
                          {(['A', 'B'] as const).map((side) => (
                            <button
                              key={side}
                              aria-pressed={side === 'A' ? id === left : id === right}
                              aria-label={`将 ${img.path} 设为对比图 ${side}`}
                              onClick={() => handleCompare(id, side)}
                            >
                              {side}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </section>
          ))}
        </div>
      </section>
    </>
  );
}

interface SavePanelProps extends ReviewProps {
  excluded: Set<number>;
  reviewed: number[];
  pending: number;
  onReview: () => void;
}

function captionPaths(image: CleaningImage) {
  const work = image.workCaptions ?? [];
  return image.caption ? [image.caption, ...work] : work;
}

function SavePanel({ result, disabled, excluded, reviewed, pending, onReview, onSave }: SavePanelProps) {
  const [inPlace, setInPlace] = useState(false);
  const [output, setOutput] = useState('');
  const [confirming, setConfirming] = useState(false);
  const kept = result.images.filter((img) => !excluded.has(img.id));
  const removed = result.images.filter((img) => excluded.has(img.id));
  // 多种扩展名的同名图片可能使用同一份标签，保留其中任意一张就保留标签。
  const shared = new Set(kept.flatMap(captionPaths));
  const captions = new Set(removed.flatMap(captionPaths).filter((path) => !shared.has(path)));
  const protectedImages = new Set(kept.map((img) => img.workImage));
  const workImages = new Set<string>();
  for (const { workImage } of removed) {
    if (workImage && !protectedImages.has(workImage)) workImages.add(workImage);
  }
  const deleteCount = removed.length + workImages.size;
  const blocked = disabled || pending > 0 || !kept.length || (inPlace ? !removed.length : !output.trim());

  function handleConfirm() {
    setConfirming(false);
    const selection = { id: result.id, keep: kept.map((img) => img.id), reviewed };
    onSave(
      inPlace
        ? {
            ...selection,
            inPlace: true,
            deleteIds: removed.map((img) => img.id),
            deleteCaptions: [...captions],
            deleteWorkImages: [...workImages],
          }
        : { ...selection, output: output.trim() },
    );
  }

  return (
    <>
      <div className={`${styles.output} ${formStyles.controls}`}>
        <div role='group' aria-label='处理方式' className={formStyles.segmented}>
          <button
            className='withIcon'
            aria-pressed={!inPlace}
            disabled={disabled}
            onClick={() => setInPlace(false)}
          >
            <NavigationIcon name='export' />
            另存到新目录
          </button>
          <button
            className='withIcon'
            aria-pressed={inPlace}
            disabled={disabled}
            onClick={() => setInPlace(true)}
          >
            <NavigationIcon name='trash' />
            原地去重
          </button>
        </div>
        {inPlace ? (
          <strong>
            {removed.length
              ? `将永久删除 ${deleteCount} 张图片和 ${captions.size} 个 TXT，无法恢复。`
              : '没有待删除的文件。'}
          </strong>
        ) : (
          <input
            aria-label='新输出目录'
            value={output}
            onChange={(event) => setOutput(event.target.value)}
            placeholder='新输出目录，须不存在且与扫描目录不重叠'
            disabled={disabled}
          />
        )}
        {pending > 0 && (
          <button className='withIcon' onClick={onReview} disabled={disabled}>
            <NavigationIcon name='inspect' />
            去复核剩余 {pending} 组
          </button>
        )}
        <button className='primary withIcon' disabled={blocked} onClick={() => setConfirming(true)}>
          <NavigationIcon name={inPlace ? 'trash' : 'export'} />
          {inPlace ? `核对删除清单（${deleteCount} 张）` : `另存 ${kept.length} 张`}
        </button>
      </div>
      {confirming && (
        <ConfirmDialog
          className={styles.confirm}
          title={inPlace ? '确认原地去重' : '确认另存清洗结果'}
          cancelLabel={
            <>
              <NavigationIcon name='back' />
              返回调整
            </>
          }
          confirmLabel={
            <>
              <NavigationIcon name={inPlace ? 'trash' : 'check'} />
              {inPlace ? '确认永久删除' : '确认另存'}
            </>
          }
          confirmDisabled={blocked}
          onCancel={() => setConfirming(false)}
          onConfirm={handleConfirm}
        >
          {inPlace ? (
            <>
              <strong className={styles.warning}>
                将永久删除 {deleteCount} 张图片和 {captions.size} 个 TXT。文件不会进入回收站，删除后无法恢复。
              </strong>
              <p>原目录　{result.directory}</p>
              {result.runDir && <p>工作目录　{result.runDir}</p>}
              <p>保留 {kept.length} 张图片。仅删除排除项独有的 TXT，保留共用标签。</p>
              {result.runDir ? (
                <>
                  <p>
                    「增量/」开头的图片来自工作副本，外部增量目录中的原图保留。
                    {workImages.size > 0 &&
                      `另有 ${workImages.size} 张在原目录和工作目录各有一份，两份都会删除。`}
                  </p>
                  <p>
                    未打标的数据集将清除旧裁切结果，按来源重新生成候选。已有打标时，保留图片的标签和裁切结果不变。
                  </p>
                </>
              ) : (
                <p>若此目录已导入，建议切换至「已导入数据集」后重新扫描，以便同时清理增量副本和工作标签。</p>
              )}
            </>
          ) : (
            <>
              <p>
                从 {result.directory} 复制 {kept.length} 张图片与同名 TXT，保留相对路径。原文件不变。
              </p>
              <strong>另存到 {output.trim()}</strong>
              {removed.length > 0 && <p>以下 {removed.length} 张不会复制到新目录。</p>}
            </>
          )}
          {removed.length > 0 && (
            <ul aria-label={inPlace ? '永久删除清单' : '排除清单'}>
              {removed.map((img) => (
                <li key={img.id}>{img.path}</li>
              ))}
              {inPlace && Array.from(workImages, (path) => <li key={path}>{path}</li>)}
              {inPlace && Array.from(captions, (path) => <li key={path}>{path}</li>)}
            </ul>
          )}
        </ConfirmDialog>
      )}
    </>
  );
}

export function Review({ result, disabled, onSave }: ReviewProps) {
  const { id, images, groups } = result;
  const [filter, setFilter] = useState('all');
  const [current, setCurrent] = useState(0);
  const [rules, setRules] = useState({ exact: false, copy: false, variant: false });
  const [manual, setManual] = useState(new Map<number, number[]>());
  const [reviewed, setReviewed] = useState(new Set<number>());
  const byId = new Map(images.map((image) => [image.id, image]));
  const errors = images.filter((image) => image.error);
  const indexed = groups.map((group, index) => ({ group, index }));
  const pending = indexed.filter(({ group, index }) => group.kind === 'review' && !reviewed.has(index));
  const visible =
    filter === 'pending' ? pending : indexed.filter(({ group }) => filter === 'all' || filter === group.kind);
  const active = visible.find(({ index }) => index === current) ?? visible[0];
  const selected = groups.map((group, index) => {
    const chosen = manual.get(index);
    if (chosen) return chosen;
    if (group.kind !== 'review' && rules[group.kind]) return recommended(group);
    return group.ids;
  });
  const excluded = new Set<number>();
  groups.forEach((group, index) => {
    const keep = new Set(selected[index]);
    for (const id of group.ids) if (!keep.has(id)) excluded.add(id);
  });
  const batch = BATCH_KINDS.map((kind) => ({
    kind,
    count: indexed.filter(({ group, index }) => group.kind === kind && !manual.has(index)).length,
  })).filter(({ count }) => count > 0);
  const applied = batch.every(({ kind }) => rules[kind]);
  const adjusted = indexed.filter(({ group, index }) => group.kind !== 'review' && manual.has(index)).length;

  function handleFilter(value: string) {
    setFilter(value);
    setCurrent(-1);
  }

  function handleChange(index: number, ids?: number[]) {
    const next = new Map(manual);
    if (ids) next.set(index, ids);
    else next.delete(index);
    setManual(next);
    if (reviewed.has(index)) {
      const confirmed = new Set(reviewed);
      confirmed.delete(index);
      setReviewed(confirmed);
    }
  }

  function handleConfirm(index: number) {
    setReviewed(new Set(reviewed).add(index));
    const next = pending.find((item) => item.index > index) ?? pending.find((item) => item.index !== index);
    setFilter(next ? 'pending' : 'review');
    setCurrent(next?.index ?? index);
  }

  return (
    <>
      <div className={styles.summary}>
        <strong>共 {images.length} 张</strong>
        <span>
          保留 {images.length - excluded.size} 张 · 排除 {excluded.size} 张
        </span>
        <span className={styles.name} title={result.directory}>
          扫描目录　{result.directory}
        </span>
        {adjusted > 0 && <span>已手动调整 {adjusted} 组，批量操作将跳过</span>}
        {reviewed.size + pending.length > 0 && (
          <strong role='status'>
            已复核 {reviewed.size} / {reviewed.size + pending.length} 组
          </strong>
        )}
      </div>
      {batch.length > 0 && (
        <div className={styles.batch}>
          <button
            className={`withIcon ${formStyles.control}`}
            disabled={disabled || applied}
            onClick={() => setRules({ exact: true, copy: true, variant: true })}
            title='完全重复和同图副本每组留一张，差分每个版本留一张。跳过手动调整和待复核的组。'
          >
            <NavigationIcon name='dedupe' />
            {applied ? '已按推荐去重' : '一键按推荐去重'}
          </button>
          {batch.map(({ kind, count }) => (
            <div key={kind} className={styles.rule}>
              <strong>
                {GROUP_LABELS[kind]} · {count} 组
              </strong>
              <div role='group' aria-label={GROUP_LABELS[kind]} className={formStyles.segmented}>
                <button
                  className='withIcon'
                  disabled={disabled}
                  aria-pressed={rules[kind]}
                  onClick={() => setRules({ ...rules, [kind]: true })}
                >
                  <NavigationIcon name={kind === 'variant' ? 'layers' : 'dedupe'} />
                  {kind === 'variant' ? '每版保留一张' : '按推荐去重'}
                </button>
                <button
                  className='withIcon'
                  disabled={disabled}
                  aria-pressed={!rules[kind]}
                  onClick={() => setRules({ ...rules, [kind]: false })}
                >
                  <NavigationIcon name='squareCheck' />
                  全部保留
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
      {errors.length > 0 && (
        <p className={styles.errors}>
          未参与比较，按原文件保留 {errors.length} 张 ·{' '}
          {errors.map((image) => image.path + '（' + image.error + '）').join('、')}
        </p>
      )}
      {groups.length > 0 ? (
        <div className={styles.workspace}>
          <section aria-label='关联组' className={styles.panel}>
            <div className={styles.tools}>
              <Select
                aria-label='筛选关联组'
                value={filter}
                onChange={handleFilter}
                options={[
                  { value: 'all', label: `全部关联组（${groups.length}）` },
                  { value: 'pending', label: `尚未确认（${pending.length}）` },
                  ...Object.entries(GROUP_LABELS).map(([value, label]) => ({
                    value,
                    label: `${label}（${groups.filter((g) => g.kind === value).length}）`,
                  })),
                ]}
              />
            </div>
            <div className={styles.scroller} key={filter}>
              {visible.map(({ group, index }) => (
                <button
                  className={styles.group}
                  aria-pressed={index === active?.index}
                  key={index}
                  onClick={() => setCurrent(index)}
                >
                  <img src={thumbnail(id, group.versions[0].best)} loading='lazy' alt='' />
                  <span>
                    <strong>
                      {index + 1} · {reviewed.has(index) ? '已复核' : GROUP_LABELS[group.kind]}
                      {group.kind !== 'review' && manual.has(index) && ' · 手动'}
                    </strong>
                    <small>
                      {group.versions.length} 个版本 · 保留 {selected[index].length}/{group.ids.length}
                    </small>
                  </span>
                </button>
              ))}
              {!active && <p className={styles.empty}>没有符合条件的组。</p>}
            </div>
          </section>
          {active && (
            <Members
              key={active.index}
              jobId={id}
              group={active.group}
              imageById={byId}
              keep={selected[active.index]}
              disabled={disabled}
              manual={manual.has(active.index)}
              reviewed={reviewed.has(active.index)}
              onChange={(ids) => handleChange(active.index, ids)}
              onReset={() => handleChange(active.index)}
              onConfirm={() => handleConfirm(active.index)}
            />
          )}
        </div>
      ) : (
        <p>未发现需要对比的图片，全部保留。</p>
      )}
      <SavePanel
        result={result}
        disabled={disabled}
        onSave={onSave}
        reviewed={[...reviewed]}
        excluded={excluded}
        pending={pending.length}
        onReview={() => handleFilter('pending')}
      />
    </>
  );
}
