import { NAVIGATION_ICONS } from './icons';
import type { NavigationIconProps } from './types';

export function NavigationIcon({ name }: NavigationIconProps) {
  return (
    <svg
      aria-hidden='true'
      focusable='false'
      width='16'
      height='16'
      viewBox='0 0 24 24'
      fill='none'
      stroke='currentColor'
      strokeWidth='1.75'
      strokeLinecap='round'
      strokeLinejoin='round'
    >
      {NAVIGATION_ICONS[name]}
    </svg>
  );
}
