export interface TrainingPageProps {
  active: boolean;
  token: string;
  analysisOnly: boolean;
}

export interface TrainingScan {
  directories: { name: string; repeat: number | null; count: number }[];
  root_count: number;
}
