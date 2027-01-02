import { useEffect, useState } from 'react';
import { DisclosureSummary } from '../../../../components/DisclosureSummary';
import formStyles from '../../../../components/FormControls/styles.module.css';
import { NavigationIcon } from '../../../../components/NavigationIcon';
import { Select } from '../../../../components/Select';
import { SourceDataActions, UndoDeleteSourceButton } from '../../../../components/SourceDataActions';
import { useReviewContext } from '../../../../review/context';
import { CROP_NAMES, imageUrl } from '../../../../review/utils';
import { useReviewKeys } from '../../../../review/useReviewKeys';
import { CropCanvas } from '../../../../components/CropCanvas';

function formatScaleOption(label: string, scale: number, size?: [number, number]) {
  if (!size) return label;
  const dimensions = size.map((dimension) => {
    if (scale === 1) return dimension;
    const scaled = (dimension * scale) / 8;
    const lower = Math.floor(scaled);
    // 与后端 Python round 一致，恰好位于中点时取偶数，再对齐到 8 的倍数。
    const rounded = scaled - lower === 0.5 ? lower + (lower % 2) : Math.round(scaled);
    return rounded * 8;
  });
  return `${label}（${dimensions[0]} × ${dimensions[1]}）`;
}

export function CropEditor() {
  const v = useReviewContext();
  const [toolsHost, setToolsHost] = useState<HTMLDivElement | null>(null);
  const persons = v.source?.detection?.persons || [];
  const [subjectCropSourceId, setSubjectCropSourceId] = useState<string>();
  const { subjectBox, setSubjectBox } = v;
  const subjectCropping = !!v.source && subjectCropSourceId === v.source.id;
  const imageSize = subjectCropping ? v.source?.original_size : v.source?.working_size;
  const allowProcessing = v.state?.config.crop_mode !== 'prepared' || v.source?.manual_processing;
  useEffect(() => {
    setSubjectCropSourceId(undefined);
    setSubjectBox(null);
  }, [v.source?.id, v.stage]);
  function handleStartSubjectCrop() {
    if (!v.source) return;
    v.setCandidateId('full');
    setSubjectCropSourceId(v.source.id);
    setSubjectBox(null);
  }
  function handleCancelSubjectCrop() {
    setSubjectCropSourceId(undefined);
    setSubjectBox(null);
  }
  async function handleApplySubjectCrop() {
    if (!subjectBox) return;
    if (await v.replaceSourceImage('crop_subject', subjectBox)) handleCancelSubjectCrop();
  }
  async function handleRestoreOriginal() {
    if (await v.replaceSourceImage('restore_original')) handleCancelSubjectCrop();
  }
  function handlePreview() {
    if (v.source?.working)
      v.setPreviewImage(
        imageUrl(v.source, 'original', v.state!.updated_at),
        v.tags.filteredSources
          .filter((s) => s.working)
          .map((s) => imageUrl(s, 'original', v.state!.updated_at)),
      );
  }
  const canAccept = !v.processing && !subjectCropping && v.enough && !v.full;
  function getEmptyHint() {
    if (!v.sources.length) return '当前数据集没有图片。';
    if (v.undetectedOnly)
      return '当前范围内没有未识别的图片。可切换到「待审核」查看裁框，或选择「全部」查看识别结果。';
    return '当前条件下没有图片，请调整左侧筛选。';
  }
  /**
   * 在画布上方说明当前可执行的下一步，区分暂存与完成审核。
   */
  function getCropHint() {
    if (subjectCropping) return '裁切主体 · 在完整图上拖出主体范围';
    if (v.full) return '完整图固定保留。需要额外裁片时，点击右侧「新建裁框」。';
    if (!v.box) return '新建裁框 · 在工作图上拖出矩形，再用右下角的按钮保存。';
    if (!v.enough)
      return v.dirty ? '裁框过小。请扩大范围，或按 Ctrl + S 保存为待审。' : '裁框过小，请扩大范围后再接受。';
    if (v.dirty) return '点击右下角「保存并接受」继续审核，或选「保存为待审」（Ctrl + S）稍后再审。';
    if (v.candidate?.status === 'pending')
      return '待审 · 可拖动调整裁框，确认范围后按 Ctrl + Enter 接受并继续。';
    return '已接受 · 可调整范围后重新保存，或点击右侧「新建裁框」添加裁片。';
  }
  function handleAccept() {
    if (canAccept) v.handleAction('acceptCrop');
  }
  useReviewKeys(v.stage === 'crop' && !!v.source && !v.busy, {
    save: (advance) => {
      if (subjectCropping || v.processing) return;
      if (advance) handleAccept();
      else if (v.dirty && v.box && !v.full) v.handleAction('saveCrop');
    },
    accept: canAccept ? handleAccept : undefined,
    step: (direction) => {
      const list = v.tags.filteredSources;
      const next = list[list.findIndex((item) => item.id === v.source?.id) + direction];
      if (next)
        v.guardDraft(() => {
          v.setSourceId(next.id);
          v.restoreDraft(next);
        });
    },
    cancel: () => {
      if (subjectCropping) v.guardDraft(handleCancelSubjectCrop, false);
      else if (v.dirty || !v.candidate) v.guardDraft(() => v.restoreDraft(v.source, v.candidate?.id), false);
    },
  });
  return (
    <main id='cropView' role='tabpanel' aria-labelledby='cropTab' hidden={v.stage !== 'crop'}>
      {!v.source && (
        <div className='emptyState'>
          <p>{getEmptyHint()}</p>
          <div className='mt-3 flex justify-center gap-2'>
            <UndoDeleteSourceButton disabled={v.processing} />
            {v.focusCrop && (
              <button type='button' disabled={v.busy} onClick={() => v.handleAction('focusCrop')}>
                退出专注
              </button>
            )}
          </div>
        </div>
      )}
      <section className='editor' hidden={!v.source}>
        <div className='editorHeading'>
          <div className='sourceHeadingInfo'>
            <h2 id='sourceName' title={v.source ? `${v.source.group} / ${v.source.relative}` : ''}>
              {v.source ? `${v.source.group} / ${v.source.relative}` : '选择图片'}
            </h2>
            {v.dirty && <span>未保存</span>}
            {imageSize ? (
              <span className='sourceResolution' aria-label='当前图片分辨率'>
                {imageSize[0]} × {imageSize[1]}
              </span>
            ) : null}
          </div>
          {v.source && <SourceDataActions source={v.source} disabled={v.processing || subjectCropping} />}
          <span className={formStyles.help}>
            <button
              type='button'
              className={formStyles.helpButton}
              aria-label='裁切操作说明'
              aria-describedby='cropHelp'
            >
              ？
            </button>
            <span id='cropHelp' role='tooltip' className={formStyles.tooltip}>
              {getCropHint()}
              <br />
              滚轮缩放 · 空格预览 · 空格拖动平移
            </span>
          </span>
          <div ref={setToolsHost} />
          <button
            id='focusCrop'
            className='withIcon'
            aria-pressed={v.focusCrop}
            disabled={v.busy}
            onClick={() => v.handleAction('focusCrop')}
          >
            <NavigationIcon name={v.focusCrop ? 'collapse' : 'expand'} />
            {v.focusCrop ? '退出专注' : '专注裁切'}
          </button>
        </div>
        <div className='images'>
          <figure className='workingFigure'>
            <CropCanvas
              toolsHost={toolsHost}
              key={JSON.stringify([v.source?.id, subjectCropping, v.candidate?.id, v.candidate?.box])}
              image={
                v.source?.working
                  ? imageUrl(v.source, subjectCropping ? 'original' : 'working', v.state!.updated_at)
                  : ''
              }
              box={subjectCropping ? subjectBox : v.box}
              disabled={v.processing || (!subjectCropping && v.full)}
              visible={v.stage === 'crop'}
              onPreview={handlePreview}
              onChange={subjectCropping ? setSubjectBox : v.setBox}
            />
          </figure>
        </div>
        <aside className='cropInspector panelScroll' aria-label='裁切设置'>
          <section className='cropParts'>
            <h3>裁切部位</h3>
            <p id='cropProgress' className='hint'>
              {v.source?.candidates.some((c) => c.status === 'pending')
                ? `${v.source.candidates.filter((c) => c.box).length - v.source.candidates.filter((c) => c.status === 'pending').length} / ${v.source.candidates.filter((c) => c.box).length} 个已处理 · 剩余 ${v.source.candidates.filter((c) => c.status === 'pending').length} 个`
                : '本图无待审裁框'}
            </p>
            <div id='candidates'>
              {v.source?.candidates.map((c) => (
                <div className='candidateRow' key={c.id}>
                  <button
                    data-candidate={c.id}
                    className={c.id === v.candidate?.id ? 'active' : ''}
                    disabled={v.busy || subjectCropping}
                    onClick={() => {
                      if (c.id === v.candidate?.id) return;
                      v.guardDraft(() => {
                        v.setCandidateId(c.id);
                        v.setBox(c.box ? [...c.box] : null);
                      });
                    }}
                  >{`${[c.kind, ...(c.aliases || [])].map((k) => CROP_NAMES[k]).join(' / ')} · ${c.kind === 'full' ? '固定保留' : ({ pending: '待审', accepted: '已接受' } as Record<string, string>)[c.status]}`}</button>
                  {c.kind === 'full' ? (
                    <button
                      id='cropSubject'
                      className='withIcon'
                      disabled={v.processing || subjectCropping || !v.source?.original_size}
                      onClick={() => v.guardDraft(handleStartSubjectCrop)}
                    >
                      <NavigationIcon name='crop' />
                      裁切主体
                    </button>
                  ) : null}
                </div>
              ))}
            </div>
            {v.source?.original_backup ? (
              <button
                id='restoreOriginal'
                disabled={v.processing}
                onClick={() => v.guardDraft(() => void handleRestoreOriginal(), false)}
              >
                恢复原始图
              </button>
            ) : null}
            {subjectCropping ? (
              <p className='hint'>
                应用后以选中范围替换完整图，并清空本图已有裁框、识别结果和标签。原图可恢复。
              </p>
            ) : null}
            <button
              id='newCrop'
              disabled={v.processing || subjectCropping}
              onClick={() => v.handleAction('newCrop')}
              className={v.candidateId === null ? 'withIcon active' : 'withIcon'}
            >
              <NavigationIcon name='plus' />
              新建裁框
            </button>
            <button
              id='acceptSource'
              disabled={
                v.processing || subjectCropping || !v.source?.candidates.some((c) => c.status === 'pending')
              }
              onClick={() => v.handleAction('acceptSource')}
            >
              接受本图全部待审裁框
            </button>
          </section>
          <details className={`imageSettings ${formStyles.controls}`}>
            <DisclosureSummary>倍率与主体</DisclosureSummary>
            <label>
              工作图倍率
              <Select
                id='scale'
                value={v.fields.scale}
                onChange={(value) => v.handleField('scale', value)}
                options={[
                  { value: '1', label: formatScaleOption('不放大', 1, v.source?.original_size) },
                  { value: '1.5', label: formatScaleOption('1.5 倍', 1.5, v.source?.original_size) },
                  { value: '2', label: formatScaleOption('2 倍', 2, v.source?.original_size) },
                ]}
              />
            </label>
            <button
              id='setScale'
              disabled={v.processing || subjectCropping || !allowProcessing}
              onClick={() => v.handleAction('setScale')}
            >
              仅更新此图倍率
            </button>
            <button
              id='detectSource'
              disabled={v.processing || subjectCropping || !v.source || !allowProcessing}
              onClick={() => v.handleAction('detectSource')}
            >
              识别此图主体
            </button>
            {persons.length > 0 ? (
              <>
                <label>
                  主体
                  <Select
                    id='person'
                    value={v.fields.person}
                    onChange={(value) => v.handleField('person', value)}
                    options={persons.map((person, index) => ({
                      value: String(index),
                      label: `人物 ${index + 1} (${person.score.toFixed(2)})`,
                    }))}
                  />
                </label>
                <button
                  id='setPerson'
                  disabled={v.processing || subjectCropping}
                  onClick={() => v.handleAction('setPerson')}
                >
                  生成主体裁框
                </button>
              </>
            ) : (
              <p className='hint'>
                {v.source?.undetected ? '尚未识别此图主体。' : '当前没有可选主体，可查看检测提示或手动画框。'}
              </p>
            )}
          </details>
          <details>
            <DisclosureSummary>检测提示</DisclosureSummary>
            <p id='notes' className='hint'>
              {v.source?.error || (v.source?.notes || []).join('；')}
            </p>
          </details>
          <figure className='originalFigure'>
            <figcaption>
              {v.source?.original_backup ? '主体完整图 · 固定保留' : '完整原图 · 固定保留'}
            </figcaption>
            <button
              id='originalPreview'
              className='imageButton'
              aria-label='查看完整原图'
              disabled={v.busy}
              onClick={handlePreview}
            >
              <img
                id='original'
                alt='完整原图'
                src={
                  v.stage === 'crop' && !v.focusCrop && v.source?.working
                    ? imageUrl(v.source, 'original', v.state!.updated_at)
                    : undefined
                }
              />
            </button>
          </figure>
        </aside>
        <div className='cropActions'>
          <div className='cropSize'>
            <strong id='dimensions'>
              {subjectCropping
                ? subjectBox
                  ? `${Math.round(subjectBox[2]) - Math.round(subjectBox[0])} × ${Math.round(subjectBox[3]) - Math.round(subjectBox[1])} · 主体范围`
                  : '在完整图上拖出主体范围'
                : v.box
                  ? `${v.width} × ${v.height} · ${(v.width * v.height).toLocaleString()} 像素`
                  : v.full
                    ? '完整原图 · 固定保留'
                    : '在工作图上拖出矩形'}
            </strong>
            <span id='areaStatus' className={v.box && !v.enough ? 'bad' : ''}>
              {!subjectCropping && v.box
                ? v.enough
                  ? '✓ 达到像素下限'
                  : `不足 ${v.state?.config.min_area.toLocaleString()} 像素，请扩大裁框`
                : ''}
            </span>
          </div>
          <div className='toolbar' role='group' aria-label='当前裁框操作'>
            {subjectCropping ? (
              <>
                <button disabled={v.processing} onClick={() => v.guardDraft(handleCancelSubjectCrop, false)}>
                  取消主体裁切
                </button>
                <button
                  id='applySubjectCrop'
                  className='withIcon primary'
                  disabled={
                    v.processing ||
                    !subjectBox ||
                    Math.round(subjectBox[2]) <= Math.round(subjectBox[0]) ||
                    Math.round(subjectBox[3]) <= Math.round(subjectBox[1])
                  }
                  onClick={() => void handleApplySubjectCrop()}
                >
                  <NavigationIcon name='check' />
                  应用主体裁切
                </button>
              </>
            ) : (
              <>
                <button
                  id='deleteCrop'
                  className='destructive'
                  disabled={v.processing || v.full || (!v.candidate && !v.box)}
                  onClick={() => v.handleAction('deleteCrop')}
                >
                  删除裁切
                </button>
                <button
                  id='saveCrop'
                  title='保存为待审（Ctrl + S）'
                  disabled={v.processing || !v.dirty || !v.box || v.full}
                  onClick={() => v.handleAction('saveCrop')}
                >
                  保存为待审
                </button>
                <button
                  id='acceptCrop'
                  title='保存并接受当前裁框，继续审核（Enter 或 Ctrl + Enter）'
                  className='withIcon primary'
                  disabled={!canAccept}
                  onClick={handleAccept}
                >
                  <NavigationIcon name='check' />
                  {v.dirty ? '保存并接受' : '接受并继续'}
                </button>
              </>
            )}
          </div>
        </div>
      </section>
    </main>
  );
}
