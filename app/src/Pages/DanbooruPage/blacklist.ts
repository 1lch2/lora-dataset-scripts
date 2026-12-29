import type { Post } from './types';

const RATINGS = {
  g: ['general', 'sfw'],
  s: ['sensitive', 'safe', 'sfw'],
  q: ['questionable', 'nsfw'],
  e: ['explicit', 'nsfw'],
};

function matchesNumber(value: number, term: string) {
  if (term.includes('..')) {
    const [left, right] = term.split(/\.{2,3}/);
    if (!left) return value <= Number(right);
    if (!right) return value >= Number(left);
    const min = Math.min(Number(left), Number(right));
    const max = Math.max(Number(left), Number(right));
    return value >= min && (term.includes('...') ? value < max : value <= max);
  }
  if (term.startsWith('>=')) return value >= Number(term.slice(2));
  if (term.startsWith('<=')) return value <= Number(term.slice(2));
  if (term.startsWith('>')) return value > Number(term.slice(1));
  if (term.startsWith('<')) return value < Number(term.slice(1));
  return value === Number(term);
}

/**
 * 在渲染和请求缩略图前应用规则。下载线程会在实际请求前再核对当前黑名单。
 */
export function createPostFilter(blacklist: string) {
  const rules = blacklist
    .toLowerCase()
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => line.split(/\s+/));
  return (post: Post) => {
    const tags = post.tag_string.toLowerCase().trim().split(/\s+/);
    const values = new Set(tags);
    values.add('uploaderid:' + post.uploader_id);
    for (const name of RATINGS[post.rating]) values.add('is:' + name);
    for (const flag of ['pending', 'flagged'] as const) {
      if (post[flag === 'pending' ? 'is_pending' : 'is_flagged']) {
        values.add('is:' + flag);
        values.add('status:' + flag);
      }
    }
    function match(term: string) {
      const [name, value] = term.split(':');
      if (value === undefined) return values.has(term);
      if (name === 'rating') return value.split(',').some((rating) => rating[0] === post.rating);
      if (name === 'score' || name === 'tagcount') {
        const number = name === 'score' ? post.score : tags.length;
        return value.split(',').some((part) => matchesNumber(number, part));
      }
      return values.has(term);
    }
    return !rules.some((rule) => {
      let any = false;
      let optional = false;
      for (const term of rule) {
        if (term.startsWith('~')) {
          optional = true;
          any ||= match(term.slice(1));
        } else if (term.startsWith('-') ? match(term.slice(1)) : !match(term)) return false;
      }
      return !optional || any;
    });
  };
}
