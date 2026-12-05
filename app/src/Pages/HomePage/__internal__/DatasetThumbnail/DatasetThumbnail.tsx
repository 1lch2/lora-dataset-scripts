import { useMemo, useState } from 'react';
import { imageUrl } from '../../../../review/utils';
import type { DatasetThumbnailProps } from './types';
import styles from '../../styles.module.css';

export function DatasetThumbnail({ sources, version }: DatasetThumbnailProps) {
  const images = useMemo(
    () =>
      sources
        .flatMap((source) =>
          source.candidates
            .filter(
              ({ status, box, kind, aliases, tag }) =>
                status === 'accepted' &&
                box &&
                kind !== 'full' &&
                (kind === 'head' || aliases?.includes('head')) &&
                tag?.image &&
                !('stale' in tag && tag.stale),
            )
            .map((candidate) => imageUrl(source, 'tag', version, candidate)),
        )
        .sort(),
    [sources, version],
  );
  const [attempt, setAttempt] = useState(0);
  const [loaded, setLoaded] = useState(false);
  const image = images[attempt];

  return (
    <div className={styles.thumbnail}>
      {!loaded ? <span>无预览</span> : null}
      {image ? (
        <img
          key={image}
          src={image}
          alt='已接受的头部裁片'
          hidden={!loaded}
          onLoad={() => setLoaded(true)}
          onError={() => {
            setLoaded(false);
            setAttempt(attempt + 1);
          }}
        />
      ) : null}
    </div>
  );
}
