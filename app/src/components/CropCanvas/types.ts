import type { Box } from '../../api/types';
export interface CropCanvasProps {
  toolsHost: HTMLDivElement | null;
  image: string;
  box: Box | null;
  disabled: boolean;
  visible: boolean;
  onPreview: () => void;
  onChange: (box: Box | null) => void;
}

export interface CropDrag {
  p: number[];
  before: Box | null;
  mode: string;
  corner: number;
}
