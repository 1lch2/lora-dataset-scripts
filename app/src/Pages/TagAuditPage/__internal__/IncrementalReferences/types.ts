import type { IncrementalReference } from '../../../../api/types';

export type ReferenceChoice = Pick<IncrementalReference, 'source' | 'candidate' | 'version'>;

export interface IncrementalReferencesProps {
  samples: IncrementalReference[];
  choices: ReferenceChoice[];
  disabled: boolean;
  visual: boolean;
  onChange: (choices: ReferenceChoice[]) => void;
}
