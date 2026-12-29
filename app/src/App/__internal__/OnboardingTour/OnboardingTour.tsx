import { useLayoutEffect, useRef, useState } from 'react';
import { NavigationIcon } from '../../../components/NavigationIcon';
import type { OnboardingTourProps } from './types';
import styles from './styles.module.css';

const STORAGE_KEY = 'workspace:tourDismissed';
const STEPS = [
  {
    tab: 'homeTab',
    title: '在主页导入数据集',
    action:
      '点「导入数据集」，选择素材类型和目录，填写角色名称，再点「导入并打开」。导入后就能使用顶栏的裁切和标签工具。',
    tip: '只有图片就选「原始素材」。已有同名标签文件，选「图片 + TXT」直接编辑标签，无需配置 Forge。',
  },
  {
    tab: 'cropTab',
    title: '裁切 · 保留需要的画面',
    action:
      '完整图会保留。需要额外裁片时，点「新建裁框」，在图上拖出矩形，拖动角点调整大小，再点「保存并接受」。',
    tip: '也可以点「识别此图主体」生成候选框。打标前，逐个接受或删除待审框。',
  },
  {
    tab: 'taggingTab',
    title: '打标 · 生成图片标签',
    action:
      '先在「设置」中填写装有 WD14 Tagger 插件的 Forge Neo 目录。选择 WD、PixAI 或混合模式，点「开始打标」。',
    tip: '点缩略图查看单张结果。重新打标会覆盖所有已接受样本的工作标签，包括你在「标签编辑」中保存的修改。',
  },
  {
    tab: 'tagTab',
    title: '标签编辑 · 逐张校对',
    action: '点左侧缩略图，在右侧切到「单图编辑」。用逗号分隔标签，输入时按 Tab 接受补全建议。',
    tip: '按 Ctrl + S 保存当前图片的标签，按 Ctrl + Enter 保存并继续下一张。保存只更新工作目录中的标签，保留导入时的源文件。',
  },
  {
    tab: 'tagTab',
    title: '标签编辑 · 批量修改',
    action:
      '用「标签筛选」找出要改的图片，切到「批量编辑」，选择添加、删除或替换。点「预览修改」核对结果再应用。',
    tip: '操作范围默认是「当前筛选」。只改几张时，先勾选图片，再手动切到「已勾选」，核对目标张数。',
  },
  {
    tab: 'auditTab',
    title: '标签检查 · 复核错标和漏标',
    action:
      '需要辅助检查时，先在「设置」配置视觉模型，再到「检查设置」选择检查项。逐条核对建议，只应用确认过的修改。',
    tip: 'SAM 3 可选，用于补充本地检测框。需要时先运行 install-sam3.bat，再开启「SAM 3 视觉证据」。',
  },
  {
    tab: 'toolsTab',
    title: '导出并查看训练集',
    action:
      '有标签后，点击顶栏「导出训练集」，核对角色标签和输出目录。导出后在「数据集 → 已导出数据集」查看图片和 TXT 清单。',
    tip: '「数据集」还提供分析和训练估算。「LoRA 文件」可提取触发词，「图片爬取」可从 Danbooru 下载素材。',
  },
];

function shouldStartTour() {
  try {
    return localStorage.getItem(STORAGE_KEY) !== '1';
  } catch {
    return true;
  }
}

export function OnboardingTour({ autoStart }: OnboardingTourProps) {
  const [index, setIndex] = useState(() => (autoStart && shouldStartTour() ? 0 : -1));
  const dialog = useRef<HTMLDialogElement>(null);
  const marker = useRef<HTMLDivElement>(null);
  const nextButton = useRef<HTMLButtonElement>(null);
  const step = STEPS[index];
  const last = index === STEPS.length - 1;

  useLayoutEffect(() => {
    if (!step) return;
    const modal = dialog.current!;
    const tab = document.getElementById(step.tab)!;
    const home = document.getElementById('homeTab')!;
    const highlight = marker.current!;
    // 只标出入口，不切换工作区，以免触发草稿确认或改变当前选择。
    function positionTour() {
      const { left, top, width, height, bottom } = tab.getBoundingClientRect();
      Object.assign(highlight.style, {
        left: `${left}px`,
        top: `${top}px`,
        width: `${width}px`,
        height: `${height}px`,
      });
      modal.style.left = `${home.getBoundingClientRect().left}px`;
      modal.style.top = `calc(${bottom}px + var(--review-space-4))`;
    }
    tab.classList.add(styles.target);
    positionTour();
    if (!modal.open) {
      modal.showModal();
      nextButton.current?.focus();
    }
    window.addEventListener('resize', positionTour);
    return () => {
      window.removeEventListener('resize', positionTour);
      tab.classList.remove(styles.target);
    };
  }, [step]);

  function handleClose() {
    setIndex(-1);
    try {
      localStorage.setItem(STORAGE_KEY, '1');
    } catch {
      // 浏览器禁用站点存储时，仍允许关闭和手动重看。
    }
  }

  return (
    <>
      <button type='button' className='withIcon' aria-haspopup='dialog' onClick={() => setIndex(0)}>
        <NavigationIcon name='help' />
        新手引导
      </button>
      <dialog
        ref={dialog}
        className={styles.dialog}
        aria-label='新手引导'
        aria-describedby='tourStep'
        onClose={handleClose}
      >
        {step && (
          <>
            <div ref={marker} className={styles.marker} aria-hidden='true' />
            <div className={styles.card}>
              <div id='tourStep' aria-live='polite' aria-atomic='true'>
                <div className={styles.heading}>
                  <h2>{step.title}</h2>
                  <span>
                    新手引导　{index + 1} / {STEPS.length}
                  </span>
                </div>
                <p>{step.action}</p>
                <p className={styles.tip}>{step.tip}</p>
              </div>
              <footer>
                <button type='button' className={styles.skip} onClick={() => dialog.current?.close()}>
                  跳过引导
                </button>
                {index > 0 && (
                  <button type='button' onClick={() => setIndex(index - 1)}>
                    上一步
                  </button>
                )}
                <button
                  type='button'
                  className='primary'
                  ref={nextButton}
                  onClick={() => (last ? dialog.current?.close() : setIndex(index + 1))}
                >
                  {last ? '完成' : '下一步'}
                </button>
              </footer>
            </div>
          </>
        )}
      </dialog>
    </>
  );
}
