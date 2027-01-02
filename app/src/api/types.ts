export type Box = [number, number, number, number];
export type TaggingMode = 'wd' | 'pixai' | 'mixed';
export interface TaggingFilters {
  wd: number;
  pixai: number;
  commonWd: number;
  commonPixai: number;
}
export interface TaggingEvidence {
  mode: TaggingMode;
  models: Partial<Record<'wd' | 'pixai', string>>;
  floor: number;
  filters: TaggingFilters;
  scores: Partial<Record<'wd' | 'pixai', Record<string, number>>>;
}
export type RatingTag = 'rating:g' | 'rating:s' | 'rating:q' | 'rating:e';
export interface Tag {
  missing_caption?: boolean;
  operations?: { mode: string; origin?: string }[];
  evidence?: TaggingEvidence;
  tags: string[];
  ratingTags?: RatingTag[];
  image: string;
  imageVersion?: string;
  auto_removed: string[];
  restore_raw?: boolean;
  suggestions?: string[];
}
export interface Candidate {
  id: string;
  kind: string;
  aliases?: string[];
  status: string;
  box?: Box;
  tag?: Tag;
  tag_current: boolean;
  thumbnailVersion?: string;
}
export interface Source {
  id: string;
  active: boolean;
  group: string;
  relative: string;
  scale: number;
  original_size?: [number, number];
  working_size?: [number, number];
  originalVersion?: string;
  workingVersion?: string;
  original_backup?: { original: string; original_size: [number, number] };
  manual_processing?: boolean;
  undetected: boolean;
  error?: string;
  notes?: string[];
  working?: string;
  prepare_key?: string;
  person_index?: number;
  detection?: { persons: { score: number }[] };
  candidates: Candidate[];
}
export interface QualityTier {
  id: string;
  name: string;
  repeat: number;
}
export interface ExportSettings {
  parent: string;
  tiers: QualityTier[];
  assignments: Record<string, string>;
}
export interface ExportFile {
  key: string;
  originalName: string;
  image: string;
  caption: string;
  replaced: boolean;
  shortened: boolean;
  numbered: boolean;
}
export interface ExportPreview {
  output: string;
  unsafeFolders: string[];
  files: ExportFile[];
}
export interface RunInfo {
  incremental?: IncrementalInfo & {
    references: IncrementalReference[];
    baseSources?: Source[];
    previousFiles?: string[];
  };
  export_dir: string;
  export_locations: Record<string, { count: number; pending: boolean }>;
  export_settings?: ExportSettings;
  exports?: Record<string, string>;
  export_pending?: Record<string, string>;
  tag_edit_undo?: { id: string; mode: 'add' | 'remove' | 'replace'; count: number };
  source_delete_undo?: { id: string; source: string; relative: string };
  tag_audit?: TagAuditInfo;
  auditVersion?: string;
  tagging_options?: { mode: TaggingMode; filters: TaggingFilters };
  datasetLoaded: boolean;
  sources: Record<string, Source>;
  updated_at: string;
  drop_tags_override?: string[];
  config: {
    input_dir: string;
    copyright: string;
    danbooru_date: string;
    run_dir: string;
    output_dir: string;
    min_area: number;
    drop_tags: string[];
    crop_mode?: CropMode;
  };
}
export type CropMode = 'auto' | 'prepared' | 'manual';
export interface DatasetInfo {
  canAddIncremental: boolean;
  incrementalUnavailable?: string;
  incremental?: IncrementalInfo;
  lastIncremental?: IncrementalInfo;
  danbooru_date: string;
  thumbnail?: string | null;
  thumbnailChoice: string | null;
  copyright: string;
  outputDir: string;
  deletable: boolean;
  runDir: string;
  inputDir: string;
  recursive: boolean;
  name: string;
  cropMode: CropMode;
}
export interface IncrementalInfo {
  id: string;
  directory: string;
  count: number;
  skipped: number;
  hasExport: boolean;
  redo: boolean;
  pending: boolean;
}
export interface DatasetIncrementalRequest {
  runDir: string;
  directory: string;
  recursive: boolean;
}
export interface DatasetThumbnailOption {
  id: string;
  name: string;
  url: string;
}
export interface DatasetListInfo {
  danbooru_dates: string[];
  datasets: DatasetInfo[];
  currentRunDir: string | null;
}
export interface DatasetDirectorySelection {
  directory: string | null;
}
export interface DatasetImportRequest {
  directory: string;
  identity: string;
  copyright?: string;
  cropMode: 'prepared' | 'manual';
  recursive: boolean;
}
export interface DatasetOpenResult {
  ok: boolean;
  runDir: string;
  incremental?: IncrementalInfo;
}
export interface SessionInfo {
  settingsEnabled?: boolean;
  token: string;
  loraOutputDir: string;
}
export interface LoraRenameChange {
  from: string;
  to: string;
}
export interface LoraFilesInfo {
  directory: string;
  files: string[];
  changes: LoraRenameChange[];
  prompts: string;
}
export interface LoraRenameResult {
  ok: boolean;
  renamed: number;
}
export interface AuditModelUsage {
  provider: 'local' | 'external';
  model: string;
  count: number;
}
export interface DetectionDevice {
  providers: Partial<Record<'person' | 'head' | 'pose', 'CUDA' | 'CPU'>>;
  fallback: boolean;
}
export interface JobInfo {
  incremental?: boolean;
  singleSource?: boolean;
  detectionDevice?: DetectionDevice;
  id?: string;
  status: string;
  action?: string;
  total: number;
  done: number;
  count?: number;
  errors: string[];
  auditFeature?: Pick<TagAuditFeature, 'id' | 'name'> | null;
  auditCostume?: boolean;
  auditSpecialty?: string | null;
  auditStage?: string;
  auditProgress?: {
    batch: number;
    batches: number;
    phase: 'cache' | 'detect' | 'review';
    batchSize: number;
    detected: number;
    detectTotal: number;
    reviewed: number;
  } | null;
  stopping?: boolean;
  auditModels?: AuditModelUsage[];
  failedCount?: number;
}
export interface PreviewInfo {
  total: number;
  changed: number;
  examples: { name: string; before: string[]; after: string[] }[];
}
export interface EditResult {
  ok: boolean;
  result: { id?: string; auditPatch?: AuditPatch } & Partial<PreviewInfo>;
}
export interface AuditPatch {
  baseUpdatedAt: RunInfo['updated_at'];
  updated_at: RunInfo['updated_at'];
  tags: (TagAuditReference & Pick<Tag, 'tags' | 'operations'> & { ratingTags: RatingTag[] })[];
  statuses: Record<string, TagAuditFinding['status']>;
  batch?: TagAuditInfo['batches'][number];
}
export interface EditRequest {
  action: string;
  [key: string]: unknown;
}
export type TagImage = [Source, Candidate & { tag: Tag }];

export interface TagAuditModelOptions {
  endpoint: string;
  model: string;
  max_tokens?: number;
  temperature?: number | null;
  top_k?: number | null;
  repeat_penalty?: number | null;
  presence_penalty?: number | null;
  top_p?: number | null;
  min_p?: number | null;
}
export type TagAuditCostumeEndpointType = 'openai' | 'openai-official' | 'deepseek';

export interface TagAuditCostumeDescriptionModelOptions extends TagAuditModelOptions {
  endpointType?: TagAuditCostumeEndpointType;
  reasoning_effort?: 'low' | 'medium' | 'high' | 'xhigh' | 'max';
}
export interface SharedModels {
  local: TagAuditModelOptions & { concurrency: number };
  external: TagAuditCostumeDescriptionModelOptions | null;
}
export interface TagAuditOptions extends TagAuditModelOptions {
  incrementalReferences?: Pick<IncrementalReference, 'source' | 'candidate' | 'version'>[];
  visual: boolean;
  sam3Enabled?: boolean;
  actionAudit?: boolean;
  sam3BatchSize?: number;
  manageLmStudio?: boolean;
  concurrency: number;
  externalConcurrency?: number;
  forbidden: string[];
}
export interface TagAuditFinding {
  id: string;
  source: string;
  candidate: string;
  name: string;
  category: 'framing' | 'angle' | 'action' | 'count' | 'rule' | 'feature' | 'costume' | 'reference';
  action?: 'add' | 'remove';
  tag?: string;
  tags?: string[];
  reason: string;
  status: 'pending' | 'ignored' | 'applied' | 'stale';
  model: string | null;
  round?: string;
  executionId?: string;
}
export type TagAuditReference = Pick<TagAuditFinding, 'source' | 'candidate'>;
export interface IncrementalReference extends TagAuditReference {
  name: string;
  tags: string[];
  version: string;
  imageVersion?: string;
}
export interface TagAuditActionObservation {
  state: 'yes' | 'no' | 'uncertain' | 'unobservable';
  reason: string;
}
export interface TagAuditCostumeReference extends TagAuditReference {
  name: string;
  description?: string;
}
export interface TagAuditExternalConsent {
  endpoint: string;
  model: string;
  sfwConfirmed: true;
}
export interface TagAuditCredential {
  endpoint: string;
  apiKey: string;
}
export interface TagAuditFeatureFields {
  name: string;
  description: string;
  tags: string[];
  reference: TagAuditReference;
}
export interface TagAuditFeature extends Omit<TagAuditFeatureFields, 'reference'> {
  id: string;
  version: string;
  reference?: TagAuditFeatureFields['reference'];
  referenceError?: string;
}
export interface TagAuditFeatureSample {
  source: string;
  candidate: string;
  name: string;
  status: 'present' | 'consistent' | 'absent' | 'unobservable' | 'uncertain' | 'failed' | 'stale';
  findingId?: string;
  reason?: string;
  error?: string;
  executionId?: string;
}
export interface TagAuditCostumeSample extends Omit<TagAuditFeatureSample, 'status'> {
  status: TagAuditFeatureSample['status'] | 'minor';
  observationState?: 'present' | 'absent' | 'minor' | 'unobservable' | 'uncertain';
  regions?: {
    region: 'top' | 'outerwear' | 'bottom' | 'footwear' | 'headwear';
    referenceVisible: boolean;
    targetVisible: boolean;
    reference: string;
    target: string;
    comparison: 'same' | 'different_type' | 'different_construction' | 'minor' | 'uncertain' | 'wear_state';
  }[];
}
export type TagAuditSpecialtyState = 'worn' | 'partly_removed' | 'not_worn' | 'unknown';
export interface TagAuditSpecialtyObservation {
  model: string;
  endpoint: string;
  inputVersion: string;
  imageVersion?: string;
  executionId: string;
  state?: TagAuditSpecialtyState;
  observable?: boolean;
  reason?: string;
  status?: 'failed';
  error?: string;
  stale?: boolean;
}
export interface TagAuditSpecialtySample extends TagAuditReference {
  local?: TagAuditSpecialtyObservation;
  external?: TagAuditSpecialtyObservation;
  review?: { state: TagAuditSpecialtyState; inputVersion: string; imageVersion: string; stale?: boolean };
}
export interface TagAuditSpecialtyRun {
  id: string;
  key: string;
  kind: 'outerwear';
  protocolVersion: string;
  reference: TagAuditReference & { name: string; version: string };
  name: string;
  description: string;
  referenceError?: string;
  samples: TagAuditSpecialtySample[];
}
interface TagAuditImageFilter {
  all?: never;
  ratings: RatingTag[];
  include: string[];
  exclude: string[];
}
export type TagAuditExternalFilter = TagAuditImageFilter | { all: true };

export interface TagAuditExternalPreview {
  images: (TagAuditReference & { name: string; reference?: boolean })[];
  choices: TagAuditExternalPreview['images'];
  requestCount: number;
  localCount: number;
  referenceBlocked: boolean;
  scope: string;
}

export interface TagAuditInfo {
  localOnly?: TagAuditReference[];
  externalFilter?: TagAuditExternalFilter;
  options?: TagAuditOptions;
  costumeDescriptionModel?: TagAuditCostumeDescriptionModelOptions | null;
  costumeReference?: TagAuditCostumeReference;
  costumeReferenceError?: string;
  specialtyRuns?: Record<string, TagAuditSpecialtyRun>;
  findings: TagAuditFinding[];
  features?: Record<string, TagAuditFeature>;
  featureRuns?: Record<
    string,
    { id: string; feature: TagAuditFeature; total: number; samples: TagAuditFeatureSample[] }
  >;
  costumeRun?: {
    id: string;
    reference: TagAuditCostumeReference;
    baselineChanged?: boolean;
    referenceError?: string;
    total: number;
    samples: TagAuditCostumeSample[];
  };
  samples?: {
    source: string;
    candidate: string;
    name: string;
    status: 'complete' | 'uncertain' | 'failed';
    error?: string;
    observation?: {
      count_reason: string;
      framing_reason: string;
      angle_reason?: string;
      actions?: Record<string, TagAuditActionObservation>;
    };
    executionId?: string;
  }[];
  anomalyRunId?: string;
  executions?: Record<
    string,
    {
      roundId: string | null;
      category: 'anomaly' | 'feature' | 'costume' | 'specialty';
      featureId?: string;
      options: TagAuditOptions | TagAuditCostumeDescriptionModelOptions;
      provider?: 'local' | 'external';
      protocolVersion: string | null;
    }
  >;
  batches: { id: string; findings: string[]; undone: boolean }[];
}
