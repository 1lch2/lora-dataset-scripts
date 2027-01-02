import { useMemo, useState } from 'react';
import type { FieldName, ReviewFields } from './types';
import type { Source, TagImage } from '../api/types';
import { imageKey, sortedCounts, splitTags, tagContains, tagFilterKey, tagMatcher } from './utils';

/**
 * 识别记录与人工审核状态独立，未识别的图片也可能有手动画的待审框。
 */
export function matchesCropFilter(source: Source, filter: string) {
  if (filter === 'all') return true;
  if (filter === 'undetected') return source.undetected;
  if (source.error) return filter === 'error';
  return filter === (source.candidates.some((c) => c.status === 'pending') ? 'pending' : 'complete');
}

function countTags(images: TagImage[]) {
  const counts = new Map<string, number>();
  for (const [, candidate] of images) {
    for (const tag of new Set(candidate.tag.tags)) counts.set(tag, (counts.get(tag) ?? 0) + 1);
  }
  return counts;
}

export function useTags(
  sources: Source[],
  fields: ReviewFields,
  setField: (name: FieldName, value: string) => void,
  activeTool?: string,
) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [singleKey, setSingleKey] = useState<string>();
  const [imageFilter, setImageFilter] = useState<Set<string> | null>(null);
  const [imageBasket, setImageBasket] = useState<Set<string>>(new Set());
  const { allImages, allTargets } = useMemo(() => {
    const allImages = sources.flatMap((s) =>
      s.candidates.filter((c) => c.status === 'accepted' && c.tag).map((c) => [s, c] as TagImage),
    );
    const allTargets = allImages.filter(([, c]) => c.tag_current).map(([s, c]) => [s.id, c.id]);
    return { allImages, allTargets };
  }, [sources]);
  const baseImages = useMemo(
    () => (imageFilter === null ? allImages : allImages.filter(([s, c]) => imageFilter.has(imageKey(s, c)))),
    [allImages, imageFilter],
  );
  const showCounts = activeTool === 'filter' || activeTool === 'batch';
  const counts = useMemo(
    () => (showCounts ? countTags(baseImages) : new Map<string, number>()),
    [baseImages, showCounts],
  );
  const {
    searched,
    filteredSources,
    visibleTags,
    focused,
    targets,
    commonTags,
    vocabularyMatch,
    frequencyMatch,
    focusedTags,
    vocabulary,
    frequencies,
    basket,
    filterCount,
    checkedImages,
    filteredKeys,
    editedCount,
    outside,
  } = useMemo(() => {
    const searched = sources.filter((s) => s.relative.toLowerCase().includes(fields.search.toLowerCase()));
    const filteredSources = searched.filter((s) => matchesCropFilter(s, fields.cropStatus));
    const positive = splitTags(fields.hasTag),
      negative = splitTags(fields.notTag);
    const visibleTags = baseImages.filter(([, c]) => {
      const matches = (term: string) => c.tag.tags.some((tag) => tagContains(tag, term));
      if (positive.length && !(fields.hasLogic === 'all' ? positive.every(matches) : positive.some(matches)))
        return false;
      if (negative.length && (fields.notLogic === 'all' ? negative.every(matches) : negative.some(matches)))
        return false;
      return true;
    });
    const focused = visibleTags.find(([s, c]) => imageKey(s, c) === singleKey);
    const checkedImages = allImages.filter(([s, c]) => c.tag_current && selected.has(imageKey(s, c)));
    const filteredImages = visibleTags.filter(([, c]) => c.tag_current);
    const filteredKeys = new Set(filteredImages.map((pair) => imageKey(...pair)));
    const outside = checkedImages.filter((pair) => !filteredKeys.has(imageKey(...pair)));
    const targetImages = fields.editScope === 'filtered' ? filteredImages : checkedImages;
    const targets = targetImages.map(([s, c]) => [s.id, c.id]);
    const editedCount = targetImages.filter(([, c]) =>
      c.tag.operations?.some((op) => op.mode !== 'dedupe' && !op.origin?.startsWith('audit')),
    ).length;
    const commonTags =
      activeTool === 'batch'
        ? [...countTags(targetImages)].filter(([, n]) => n === targets.length).map(([t]) => t)
        : [];
    const vocabularyMatch = tagMatcher(fields.tagSearch.trim(), fields.tagSearchMode);
    const frequencyMatch = tagMatcher(fields.frequencySearch.trim(), fields.frequencySearchMode);
    const focusedTags = focused ? new Set(focused[1].tag.tags) : null;
    const vocabulary =
      activeTool === 'filter'
        ? sortedCounts(counts, fields.tagSort, fields.tagOrder).filter(
            ([t]) =>
              (!focusedTags || focusedTags.has(t)) &&
              vocabularyMatch.match(t) &&
              (!positive.length || positive.some((term) => tagContains(t, term))),
          )
        : [];
    const frequencies =
      activeTool === 'batch'
        ? sortedCounts(counts, fields.frequencySort, fields.frequencyOrder).filter(
            ([t]) =>
              frequencyMatch.match(t) && (!positive.length || positive.some((term) => tagContains(t, term))),
          )
        : [];
    const basket = allImages.filter(([s, c]) => imageBasket.has(imageKey(s, c)));
    const filterCount = allImages.filter(([s, c]) => imageFilter?.has(imageKey(s, c))).length;
    return {
      searched,
      filteredSources,
      visibleTags,
      focused,
      targets,
      commonTags,
      vocabularyMatch,
      frequencyMatch,
      focusedTags,
      vocabulary,
      frequencies,
      basket,
      filterCount,
      checkedImages,
      filteredKeys,
      editedCount,
      outside,
    };
  }, [
    sources,
    allImages,
    baseImages,
    counts,
    activeTool,
    fields,
    selected,
    singleKey,
    imageFilter,
    imageBasket,
  ]);
  function handleToggleFilter(name: 'hasTag' | 'notTag', tag: string) {
    const tags = splitTags(fields[name]);
    const key = tagFilterKey(tag);
    const remaining = tags.filter((term) => tagFilterKey(term) !== key);
    if (remaining.length === tags.length) remaining.push(tag);
    setField(name, remaining.join(', '));
  }
  function handleFocus(pair?: TagImage) {
    setSingleKey(pair ? imageKey(...pair) : undefined);
    setField('singleCaption', pair ? pair[1].tag.tags.join(', ') : '');
  }
  return {
    selected,
    setSelected,
    singleKey,
    focused,
    handleFocus,
    setSingleKey,
    imageFilter,
    setImageFilter,
    imageBasket,
    setImageBasket,
    allImages,
    allTargets,
    searched,
    filteredSources,
    visibleTags,
    targets,
    counts,
    commonTags,
    vocabulary,
    frequencies,
    vocabularyError: vocabularyMatch.error,
    frequencyError: frequencyMatch.error,
    vocabularyTotal: focusedTags ? focusedTags.size : counts.size,
    basket,
    filterCount,
    checkedImages,
    filteredKeys,
    editedCount,
    outside,
    handleToggleFilter,
  };
}
