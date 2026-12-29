import type { AccountChange, DanbooruState } from '../../types';

export interface AccountDialogProps {
  section: 'blacklist' | 'account';
  state: DanbooruState;
  running: boolean;
  onClose: () => void;
  onChange: (change: AccountChange) => Promise<DanbooruState>;
  onTimeout: () => void;
}
