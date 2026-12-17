import type { HTMLAttributes } from 'react';

export type TagField = HTMLInputElement | HTMLTextAreaElement;

export interface TagAutocompleteProps extends HTMLAttributes<TagField> {
  as?: 'input' | 'textarea';
  date?: string;
  enabled?: boolean;
  value: string;
  onValueChange: (value: string) => void;
  disabled?: boolean;
  autoComplete?: string;
  autoFocus?: boolean;
  placeholder?: string;
  rows?: number;
  name?: string;
}

export interface TagSearch {
  date: string;
  value: string;
  caret: number;
  start: number;
  end: number;
  query: string;
}
