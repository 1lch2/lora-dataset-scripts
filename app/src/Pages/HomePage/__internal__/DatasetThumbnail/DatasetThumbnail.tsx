import { useState } from 'react';
import type { DatasetThumbnailProps } from './types';
import styles from './styles.module.css';

export function DatasetThumbnail({ url, refreshedAt }: DatasetThumbnailProps) {
  const [loaded, setLoaded] = useState<string>();
  const [failed, setFailed] = useState<string>();
  // 刷新列表或返回主页时，只重试之前加载失败的图片。
  const request = `${url}:${refreshedAt}`;

  return (
    <span className={styles.thumbnail} aria-hidden='true'>
      {url && failed !== request && (
        <img
          key={url}
          src={url}
          alt=''
          loading='lazy'
          decoding='async'
          className={loaded === url ? styles.loaded : undefined}
          onLoad={() => setLoaded(url)}
          onError={() => {
            setLoaded(undefined);
            setFailed(request);
          }}
        />
      )}
    </span>
  );
}
