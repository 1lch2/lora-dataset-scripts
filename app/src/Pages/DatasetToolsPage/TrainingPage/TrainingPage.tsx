import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { getAllDatasetList, request, selectDatasetDirectory } from '../../../api/client';
import formStyles from '../../../components/FormControls/styles.module.css';
import { Select } from '../../../components/Select';
import type { TrainingPageProps, TrainingScan } from './types';
import styles from './styles.module.css';

function estimate(samples: number, batch: number, target: number, interval: number) {
  if (![batch, target, interval].every((value) => Number.isSafeInteger(value) && value > 0)) {
    return { error: 'Batch Size、目标步数和间隔都需要填写正整数。' };
  }
  if (!samples) return { error: '没有可计入的图片。请选择包含 3_character 这类子目录的上级目录。' };
  const steps = Math.ceil(samples / batch);
  const rounds = Math.max(1, Math.round(target / (steps * interval)));
  const epochs = rounds * interval;
  const total = epochs * steps;
  if (![samples, total].every(Number.isSafeInteger)) {
    return { error: '数值过大，请检查重复次数和训练参数。' };
  }
  return { steps, epochs, total, rounds };
}

export function TrainingPage({ active, token, analysisOnly }: TrainingPageProps) {
  const [directory, setDirectory] = useState('');
  const [batch, setBatch] = useState('4');
  const [target, setTarget] = useState('1000');
  const [interval, setInterval] = useState('1');
  const datasets = useQuery({ queryKey: ['datasets'], queryFn: getAllDatasetList, enabled: active });
  const scan = useMutation({
    mutationFn: (path: string) =>
      request<TrainingScan>('/api/tools/training-scan', { input_dir: path }, token),
  });
  const picker = useMutation({
    mutationFn: () => selectDatasetDirectory(token),
    onSuccess: ({ directory }) => {
      if (directory) handleDirectory(directory);
    },
  });

  function handleDirectory(value: string) {
    setDirectory(value);
    scan.reset();
    picker.reset();
  }

  const busy = scan.isPending || picker.isPending;
  const rows = scan.data?.directories ?? [];
  const images = rows.reduce((sum, row) => (row.repeat ? sum + row.count : sum), 0);
  const samples = rows.reduce((sum, row) => sum + row.count * (row.repeat ?? 0), 0);
  const result = estimate(samples, Number(batch), Number(target), Number(interval));
  const error = scan.error ?? picker.error ?? datasets.error;
  const options = (datasets.data?.datasets ?? []).flatMap((item) => [
    { value: item.inputDir, label: item.name + ' · 来源 · ' + item.inputDir },
    { value: item.outputDir, label: item.name + ' · 导出 · ' + item.outputDir },
  ]);
  return (
    <section
      id='trainingView'
      role='tabpanel'
      aria-labelledby='trainingTab'
      hidden={!active}
      className={styles.page}
    >
      <header>
        <h2>训练估算</h2>
        <p>按角色 LoRA 的目标步数估算 Max Epoch。Anima 默认按 1000 步计算。</p>
      </header>
      <div className={styles.layout}>
        <div className={formStyles.controls}>
          <form
            className={styles.panel}
            onSubmit={(event) => {
              event.preventDefault();
              if (!busy && directory.trim()) scan.mutate(directory.trim());
            }}
          >
            <h3>训练集</h3>
            <Select
              aria-label='已有数据集'
              disabled={busy}
              value={options.some((option) => option.value === directory) ? directory : ''}
              onChange={handleDirectory}
              options={[
                { value: '', label: '选择已有数据集的来源或导出目录' },
                ...new Map(options.map((option) => [option.value, option])).values(),
              ]}
            />
            <div className={styles.path}>
              <input
                aria-label='训练集路径'
                placeholder='输入训练集根目录'
                value={directory}
                disabled={busy}
                onChange={(e) => handleDirectory(e.target.value)}
              />
              {!analysisOnly && (
                <button type='button' disabled={busy} onClick={() => picker.mutate()}>
                  浏览
                </button>
              )}
              <button className='primary' type='submit' disabled={busy || !directory.trim()}>
                {scan.isPending ? '扫描中…' : '扫描目录'}
              </button>
            </div>
            <p>只统计一级子目录中的图片。例如 3_character 下的 20 张图每轮计为 60 张。</p>
            {error && <strong role='alert'>{error.message}</strong>}
          </form>
          <section className={styles.panel}>
            <h3>训练参数</h3>
            <div className={styles.fields}>
              <label>
                Batch Size
                <input type='number' min='1' value={batch} onChange={(e) => setBatch(e.target.value)} />
              </label>
              <label>
                目标步数
                <input type='number' min='1' value={target} onChange={(e) => setTarget(e.target.value)} />
              </label>
              <label>
                保存与出图间隔（轮）
                <input type='number' min='1' value={interval} onChange={(e) => setInterval(e.target.value)} />
              </label>
            </div>
            <p>推荐轮数取保存与出图间隔的正整数倍，预计总步数尽量接近目标。</p>
          </section>
          <section className={styles.panel} aria-live='polite'>
            <h3>推荐设置</h3>
            {!scan.data && <p>扫描训练集后显示推荐轮数和预计步数。</p>}
            {scan.data &&
              ('error' in result ? (
                <strong>{result.error}</strong>
              ) : (
                <>
                  <div className={styles.metrics}>
                    <div>
                      Max Epoch<strong>{result.epochs}</strong>
                    </div>
                    <div>
                      预计总步数<strong>{result.total}</strong>
                    </div>
                    <div>
                      每轮步数<strong>{result.steps}</strong>
                    </div>
                  </div>
                  <div>
                    每 {Number(interval)} 轮保存并出图，约每 {Number(interval) * result.steps} 步一次。 共{' '}
                    {result.rounds} 次，最后一次在第 {result.epochs} 轮，与末轮对齐。
                  </div>
                </>
              ))}
            <p>
              按单卡、梯度累积 1 估算。重复后张数除以 Batch Size 向上取整，启用分辨率分桶后实际步数可能更高。
            </p>
          </section>
        </div>
        <section className={styles.panel}>
          <h3>子目录明细</h3>
          {!scan.data ? (
            <p>扫描后可核对图片数和重复次数。</p>
          ) : (
            <>
              <div>
                计入 {images} 张图片 · 每轮重复后共 {samples} 张
              </div>
              {!!scan.data.root_count && <p>根目录下的 {scan.data.root_count} 张图片未计入。</p>}
              {rows.length > 0 && (
                <table>
                  <thead>
                    <tr>
                      <th>子目录</th>
                      <th>图片数</th>
                      <th>重复次数</th>
                      <th>重复后张数</th>
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.name}>
                        <td title={row.name}>{row.name}</td>
                        <td>{row.count}</td>
                        <td>{row.repeat ?? '—'}</td>
                        <td>{row.repeat ? row.count * row.repeat : '未计入'}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
              {rows.some((row) => !row.repeat) && <p>目录名开头缺少有效的正整数重复次数，相关图片未计入。</p>}
            </>
          )}
        </section>
      </div>
    </section>
  );
}
