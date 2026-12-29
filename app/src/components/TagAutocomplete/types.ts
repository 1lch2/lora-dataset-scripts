import type { HTMLAttributes } from 'react';
import type { AutocompleteOption } from '../../danbooru/types';

export type TagField = HTMLInputElement | HTMLTextAreaElement;

export interface TagAutocompleteProps extends HTMLAttributes<TagField> {
  as?: 'input' | 'textarea';
  danbooruQuery?: boolean;
  onRemoteSearch?: (query: string, signal: AbortSignal) => Promise<AutocompleteOption[]>;
  date?: string;
  enabled?: boolean;
  required?: boolean;
  category?: number;
  onAccept?: (text: string) => string;
  value: string;
  onValueChange: (value: string) => void;
  labelClassName?: string;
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
