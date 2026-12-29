import { useId, useMemo, useState } from 'react';
import { useReviewContext } from '../../../../review/context';
import formStyles from '../../../../components/FormControls/styles.module.css';
import { RangeInput } from '../../../../components/RangeInput';
import { splitTags } from '../../../../review/utils';
import { TagAutocomplete } from '../../../../components/TagAutocomplete';
import type { RatingTag, TagAuditExternalFilter } from '../../../../api/types';
import { matchesExternalFilter } from '../../externalFilter';
import type { AuditSettingsProps } from './types';
import styles from './styles.module.css';

const CHECK_SCOPES = [
  { value: 'manual', label: '仅手动' },
  { value: 'filtered', label: '按图片筛选' },
  { value: 'all', label: '全部启用' },
] as const;

interface RangeFieldProps {
  label: string;
  value: number;
  max: number;
  disabled: boolean;
  onChange: (value: number) => void;
}

function RangeField({ label, value, max, disabled, onChange }: RangeFieldProps) {
  const id = useId();
  return (
    <div className='grid gap-1'>
      <label htmlFor={id}>{label}</label>
      <div className='flex items-center gap-2'>
        <RangeInput
          id={id}
          min={1}
          max={max}
          step={1}
          value={value}
          disabled={disabled}
          onChange={(event) => onChange(event.currentTarget.valueAsNumber)}
        />
        <output className={formStyles.valueBadge} htmlFor={id}>
          {value}
        </output>
      </div>
    </div>
  );
}

export function AuditSettings({
  options,
  costumeDescriptionModel,
  externalFilter,
  samples,
  forbidden,
  disabled,
  unloadingForge,
  onOptionsChange,
  onSaveFilter,
  onForbiddenChange,
  onUnloadForge,
}: AuditSettingsProps) {
  const sectionId = useId();
  const unloadHintId = useId();
  const v = useReviewContext();
  const tagDate = v.state?.config.danbooru_date;
  const savedRules = externalFilter?.all ? undefined : externalFilter;
  const [scope, setScope] = useState<(typeof CHECK_SCOPES)[number]['value']>(
    externalFilter?.all ? 'all' : savedRules ? 'filtered' : 'manual',
  );
  const [ratings, setRatings] = useState<RatingTag[]>(savedRules?.ratings ?? ['rating:g']);
  const [include, setInclude] = useState(savedRules?.include.join(', ') ?? '');
  const [exclude, setExclude] = useState(
    savedRules?.exclude.join(', ') ?? 'nude, nipples, pussy, sex, breasts out, completely nude',
  );
  const rules = useMemo<TagAuditExternalFilter | undefined>(() => {
    if (scope === 'manual') return undefined;
    if (scope === 'all') return { all: true };
    return {
      ratings,
      include: splitTags(include.replaceAll('，', ',').toLowerCase()),
      exclude: splitTags(exclude.replaceAll('，', ',').toLowerCase()),
    };
  }, [scope, ratings, include, exclude]);
  const matchCount = useMemo(() => {
    if (!rules) return 0;
    return samples.filter(([, { tag }]) => matchesExternalFilter(tag, rules)).length;
  }, [samples, rules]);

  return (
    <div className={`${styles.settings} ${formStyles.controls}`}>
      <div className={styles.cardHeading}>
        <h2>检查设置</h2>
        <p>检查规则随检查保存，外部检查范围单独保存到当前数据集。</p>
      </div>
      <div className={styles.columns}>
        <div className={styles.column}>
          <section className={`${formStyles.fieldCard} ${styles.card}`}>
            <div className={styles.cardHeading}>
              <h3>本地视觉模型</h3>
              {v.session.settingsEnabled && (
                <button type='button' className='ml-auto' onClick={() => v.openSettings('local')}>
                  设置本地模型
                </button>
              )}
            </div>
            <p>{options.model}</p>
            <RangeField
              label='本地模型并发请求数'
              max={16}
              value={options.concurrency}
              disabled={disabled}
              onChange={(concurrency) => onOptionsChange({ concurrency })}
            />
          </section>
          <fieldset
            className={`${formStyles.fieldCard} ${styles.card}`}
            aria-labelledby={`${sectionId}-rules`}
            disabled={disabled}
          >
            <h3 id={`${sectionId}-rules`}>检查规则</h3>
            <label className={styles.check}>
              <input
                type='checkbox'
                checked={options.visual}
                onChange={(event) => onOptionsChange({ visual: event.target.checked })}
              />
              使用视觉模型检查人数、构图和角度，同时查找构图和角度漏标
            </label>
            <label>
              当前数据集禁用标签
              <TagAutocomplete
                date={tagDate}
                rows={3}
                value={forbidden}
                placeholder='例如 virtual youtuber，逗号或换行分隔'
                onValueChange={onForbiddenChange}
              />
            </label>
          </fieldset>
          <fieldset
            className={`${formStyles.fieldCard} ${styles.card}`}
            aria-labelledby={`${sectionId}-sam3`}
            disabled={disabled}
          >
            <h3 id={`${sectionId}-sam3`}>SAM 3 视觉证据</h3>
            <p>
              可选。安装 Git 和 uv 后，在项目根目录运行 <code>install-sam3.bat</code>，单独准备 Python 3.12
              环境。需要支持原生 BF16 的 NVIDIA 显卡和兼容 CUDA 13 的驱动。
            </p>
            <label className={styles.check}>
              <input
                type='checkbox'
                checked={options.sam3Enabled}
                onChange={(event) => onOptionsChange({ sam3Enabled: event.target.checked })}
              />
              使用本地检测框辅助构图、角度、特征、换装和外套检查
            </label>
            {options.sam3Enabled && (
              <>
                <label className={styles.check}>
                  <input
                    type='checkbox'
                    checked={options.actionAudit}
                    disabled={!options.visual}
                    onChange={(event) => onOptionsChange({ actionAudit: event.target.checked })}
                  />
                  动作专项 · 在错标视觉检查中同时检查姿势、手臂动作和手持物
                </label>
                <RangeField
                  label='每批图片数'
                  max={500}
                  value={options.sam3BatchSize}
                  disabled={disabled}
                  onChange={(sam3BatchSize) => onOptionsChange({ sam3BatchSize })}
                />
                <label className={styles.check}>
                  <input
                    type='checkbox'
                    checked={options.manageLmStudio}
                    onChange={(event) => onOptionsChange({ manageLmStudio: event.target.checked })}
                  />
                  通过 LM Studio 自动卸载和加载本次指定的本地视觉模型
                </label>
                <p>整批命中缓存时跳过检测。错标检查停止后，用相同设置再次运行可继续未完成的检查。</p>
              </>
            )}
          </fieldset>
          <fieldset
            className={`${formStyles.fieldCard} ${styles.card}`}
            aria-labelledby={`${sectionId}-forge`}
            disabled={disabled}
          >
            <h3 id={`${sectionId}-forge`}>Forge 模型</h3>
            <p id={unloadHintId}>建议在 WebUI Forge 空闲时卸载生图模型，为 LLM 检查腾出显存和内存空间。</p>
            <button
              type='button'
              className='self-start'
              aria-describedby={unloadHintId}
              onClick={onUnloadForge}
            >
              {unloadingForge ? '正在卸载 Forge 生图模型…' : '卸载 Forge 生图模型'}
            </button>
          </fieldset>
        </div>
        <div className={styles.column}>
          <section className={`${formStyles.fieldCard} ${styles.card}`}>
            <div className={styles.cardHeading}>
              <h3>外部视觉模型</h3>
              {v.session.settingsEnabled && (
                <button type='button' className='ml-auto' onClick={() => v.openSettings('external')}>
                  设置外部模型
                </button>
              )}
            </div>
            <p>{costumeDescriptionModel?.model || '未启用外部模型，当前检查使用本地模型。'}</p>
            <RangeField
              label='外部模型并发请求数'
              max={16}
              value={options.externalConcurrency}
              disabled={disabled || !costumeDescriptionModel}
              onChange={(externalConcurrency) => onOptionsChange({ externalConcurrency })}
            />
          </section>
          <fieldset
            className={`${formStyles.fieldCard} ${styles.card}`}
            aria-labelledby={`${sectionId}-scope`}
            disabled={disabled}
          >
            <div className={styles.cardHeading}>
              <h3 id={`${sectionId}-scope`}>外部检查范围</h3>
              <div
                className={`${formStyles.segmented} ${styles.scopes} ml-auto`}
                role='group'
                aria-label='外部检查范围'
              >
                {CHECK_SCOPES.map(({ value, label }) => (
                  <button
                    type='button'
                    key={value}
                    aria-pressed={scope === value}
                    onClick={() => setScope(value)}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>
            {scope === 'filtered' && (
              <>
                <div className={styles.ratings} role='group' aria-label='允许的 rating'>
                  {(['rating:g', 'rating:s', 'rating:q', 'rating:e'] as const).map((level) => (
                    <label key={level} className={styles.check}>
                      <input
                        type='checkbox'
                        checked={ratings.includes(level)}
                        onChange={(event) =>
                          setRatings(
                            event.target.checked
                              ? [...ratings, level]
                              : ratings.filter((item) => item !== level),
                          )
                        }
                      />
                      {level}
                    </label>
                  ))}
                </div>
                {!ratings.length && <p role='alert'>请至少选择一种 rating。</p>}
                <div className='grid grid-cols-2 gap-3'>
                  <label>
                    包含任一标签
                    <TagAutocomplete
                      date={tagDate}
                      rows={2}
                      placeholder='留空不限'
                      value={include}
                      onValueChange={setInclude}
                    />
                  </label>
                  <label>
                    排除任一标签
                    <TagAutocomplete
                      date={tagDate}
                      rows={2}
                      placeholder='例如 swimsuit'
                      value={exclude}
                      onValueChange={setExclude}
                    />
                  </label>
                </div>
                <p>标签用逗号或换行分隔，完整匹配，排除优先。未分级图片只按标签筛选。</p>
                <p>有分级时还须符合所选 rating，分级冲突时仅用本地模型。参考图和单张复核同样适用。</p>
              </>
            )}
            {scope === 'manual' && <p>批量检查使用本地模型。可手动发送服装参考图或单张外套复核。</p>}
            {scope === 'all' && (
              <p>允许所有图片参与外部检查，包括未分级图片。始终仅本地处理的图片仍会排除。</p>
            )}
            <p>外部模型会收到选中的训练图和检查所需文字。每次发送前请核对范围，确认图片均为 SFW。</p>
            <div className={styles.cardHeading}>
              {rules && (
                <strong role='status'>
                  当前匹配 {matchCount} / {samples.length} 张
                </strong>
              )}
              <button
                type='button'
                className='ml-auto'
                disabled={scope === 'filtered' && !ratings.length}
                onClick={() => onSaveFilter(rules)}
              >
                保存外部检查范围
              </button>
            </div>
          </fieldset>
        </div>
      </div>
    </div>
  );
}
