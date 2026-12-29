import { scoreStyle } from './tagResults';
import type { TagResultListProps } from './types';
import styles from './styles.module.css';

export function TagResultList({ tags, showCount, maxCount }: TagResultListProps) {
  return (
    <ul className={styles.chips} role='list' aria-label='预览标签' data-frequency={maxCount !== undefined}>
      {tags.map(({ name, score, count }) => {
        const ratio = maxCount ? count / maxCount : score;
        return (
          <li
            className={styles.result}
            key={name}
            data-bar={ratio !== undefined}
            style={ratio !== undefined ? scoreStyle(ratio) : undefined}
          >
            <span>
              <span className='reviewTagFont'>{name}</span>
              {showCount && <span className={styles.chipScore}> [{count}]</span>}
            </span>
            {score !== undefined && (
              <span className={styles.chipScore}>
                <span className='sr-only'>置信度 </span>
                {score.toFixed(2)}
              </span>
            )}
          </li>
        );
      })}
    </ul>
  );
}
