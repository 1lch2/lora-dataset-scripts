export interface TrainingPageProps {
  active: boolean;
  token: string;
}

export interface TrainingScan {
  directories: { name: string; repeat: number | null; count: number }[];
  root_count: number;
}
