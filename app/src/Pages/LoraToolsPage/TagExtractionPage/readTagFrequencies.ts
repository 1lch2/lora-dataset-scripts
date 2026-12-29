import type { TagFrequency } from './types';

const MAX_HEADER_BYTES = 100_000_000;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function parseObject(value: unknown, label: string) {
  if (typeof value === 'string') {
    try {
      value = JSON.parse(value);
    } catch {
      throw new Error(`${label} 不是有效的 JSON`);
    }
  }
  if (!isRecord(value)) throw new Error(`${label} 应为 JSON 对象`);
  return value;
}

async function readMetadata(file: File) {
  const name = file.name.toLowerCase();
  const isModel = name.endsWith('.safetensors');
  let header: Blob = file;
  if (isModel) {
    // 长度字段来自外部文件，在读取头部前限制范围，避免将权重载入内存。
    if (file.size < 8) throw new Error('LoRA 文件头不完整');
    const prefix = await file.slice(0, 8).arrayBuffer();
    const length = Number(new DataView(prefix).getBigUint64(0, true));
    if (!length || length > file.size - 8) throw new Error('LoRA 文件头长度无效');
    header = file.slice(8, 8 + length);
  } else if (!name.endsWith('.json')) {
    throw new Error('请选择 .safetensors 或 .json 文件');
  }
  if (header.size > MAX_HEADER_BYTES) throw new Error('元数据超过 100 MB，无法读取');

  const bytes = await header.arrayBuffer();
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new Error('元数据不是有效的 UTF-8 文本');
  }
  const data = parseObject(text, '元数据');
  return isModel || '__metadata__' in data ? data.__metadata__ : data;
}

/**
 * 汇总各训练分组的同名标签，保留训练时的拼写。
 */
export async function readTagFrequencies(file: File): Promise<TagFrequency[]> {
  const metadata = await readMetadata(file);
  if (!isRecord(metadata) || !('ss_tag_frequency' in metadata)) {
    throw new Error('元数据中未找到标签频次字段 ss_tag_frequency');
  }
  const groups = parseObject(metadata.ss_tag_frequency, 'ss_tag_frequency');
  const counts = new Map<string, number>();
  for (const group of Object.values(groups)) {
    if (!isRecord(group)) throw new Error('标签频次的训练分组格式无效');
    for (const [tag, count] of Object.entries(group)) {
      const name = tag.trim();
      if (!name || count === 0) continue;
      if (typeof count !== 'number' || !Number.isSafeInteger(count) || count < 0) {
        throw new Error(`标签“${name}”的频次必须为非负整数`);
      }
      const total = (counts.get(name) ?? 0) + count;
      if (!Number.isSafeInteger(total)) throw new Error(`标签“${name}”的总频次超出安全整数范围`);
      counts.set(name, total);
    }
  }
  return Array.from(counts, ([name, count]) => ({ name, count }));
}
