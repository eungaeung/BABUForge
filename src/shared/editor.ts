/** Editor mode (post-processing) shared types. */

export type UpscaleModel =
  | 'realesrgan-x4plus-anime'
  | 'realesr-animevideov3'
  | 'realesrgan-x4plus'
  | 'upscayl-standard-4x'
  | 'upscayl-lite-4x'
  | 'digital-art-4x'
  | 'high-fidelity-4x'
  | 'remacri-4x'
  | 'ultramix-balanced-4x'
  | 'ultrasharp-4x'

/**
 * Extra models in ncnn format from the Upscayl project, fetched only when the user asks.
 * They are not bundled with the app. Each model keeps its author's license; several are
 * CC BY-NC-SA 4.0 (non-commercial).
 */
export const EXTRA_MODEL_SOURCE = 'https://github.com/upscayl/upscayl/tree/e1aeaf1217b6061b4212b87c9fd421984f73e437/resources/models'
export const EXTRA_MODEL_BASE = 'https://raw.githubusercontent.com/upscayl/upscayl/e1aeaf1217b6061b4212b87c9fd421984f73e437/resources/models'

/** What kind of picture a model suits: drawings (anime, illustration), photos, or both. */
export type UpscaleFit = 'drawing' | 'photo' | 'both'

export const UPSCALE_FIT_LABEL: Record<UpscaleFit, string> = { drawing: '그림체에 맞음', photo: '실사에 맞음', both: '그림·실사 모두' }

export const UPSCALE_MODELS: { id: UpscaleModel; label: string; scales: number[]; note: string; fit: UpscaleFit; extra?: { mb: number; license: string } }[] = [
  { id: 'realesrgan-x4plus-anime', label: 'Real-ESRGAN Anime (선명)', scales: [4], fit: 'drawing', note: '애니 그림에 맞춘 고품질 모델. 선이 또렷해지고 면이 매끈해집니다. 4배만 지원' },
  { id: 'realesr-animevideov3', label: 'Real-ESRGAN Anime 빠름', scales: [2, 3, 4], fit: 'drawing', note: '가볍고 빠름. 2·3·4배. 선명함은 조금 덜합니다' },
  { id: 'realesrgan-x4plus', label: 'Real-ESRGAN 일반 (4배)', scales: [4], fit: 'photo', note: '실사·일반 이미지용. 그림에 쓰면 선이 뭉개질 수 있습니다' },
  { id: 'upscayl-standard-4x', label: 'Upscayl Standard', scales: [4], fit: 'both', note: 'Upscayl 기본 모델. 대부분의 이미지에 무난', extra: { mb: 33, license: 'Upscayl 프로젝트 배포 (AGPL-3.0 저장소)' } },
  { id: 'upscayl-lite-4x', label: 'Upscayl Lite', scales: [4], fit: 'both', note: '가볍고 빠름', extra: { mb: 2, license: 'Upscayl 프로젝트 배포 (AGPL-3.0 저장소)' } },
  { id: 'digital-art-4x', label: 'Upscayl Digital Art', scales: [4], fit: 'drawing', note: '디지털 아트·일러스트용', extra: { mb: 9, license: '모델 제작자 라이선스 (Upscayl 저장소 참고)' } },
  { id: 'high-fidelity-4x', label: 'Upscayl High Fidelity', scales: [4], fit: 'photo', note: '원본 질감을 많이 남김', extra: { mb: 33, license: '모델 제작자 라이선스 (Upscayl 저장소 참고)' } },
  { id: 'remacri-4x', label: 'Remacri', scales: [4], fit: 'photo', note: '사진·자연스러운 질감', extra: { mb: 33, license: 'CC BY-NC-SA 4.0 (비상업)' } },
  { id: 'ultramix-balanced-4x', label: 'UltraMix Balanced', scales: [4], fit: 'both', note: '선명함과 자연스러움 균형', extra: { mb: 33, license: 'CC BY-NC-SA 4.0 (비상업)' } },
  { id: 'ultrasharp-4x', label: 'UltraSharp', scales: [4], fit: 'both', note: '아주 선명하게. 노이즈도 함께 강해질 수 있습니다', extra: { mb: 33, license: 'CC BY-NC-SA 4.0 (비상업)' } }
]

/** upscale: Real-ESRGAN · rembg: background removal · convert: re-encode only. */
export type EditorTool = 'upscale' | 'rembg' | 'convert'

/** Default text added to result names, per tool. */
export const TOOL_SUFFIX: Record<EditorTool, string> = { upscale: '_x{scale}', rembg: '_nobg', convert: '' }
export type FormatChoice = 'original' | 'png' | 'webp' | 'jpeg'

export interface EditorOptions {
  tool: EditorTool
  model: UpscaleModel
  scale: number
  /** Test-time augmentation: slower, slightly cleaner. */
  tta: boolean
  /** -1 = let the engine choose. */
  gpu: number
  /** 0 = automatic. */
  tile: number
  format: FormatChoice
  /** 1–100 for WebP / JPEG; WebP 100 = lossless. */
  quality: number
  keepMeta: boolean
  /** Save next to each source, or all into one folder. */
  outputMode: 'beside' | 'folder'
  outputDir: string
  /** Added to the file name. `{scale}` becomes the factor. */
  suffix: string
}

export const DEFAULT_EDITOR_OPTIONS: EditorOptions = {
  tool: 'upscale',
  model: 'realesrgan-x4plus-anime',
  scale: 4,
  tta: false,
  gpu: -1,
  tile: 0,
  format: 'original',
  quality: 90,
  keepMeta: true,
  outputMode: 'beside',
  outputDir: '',
  suffix: '_x{scale}'
}

export interface EditorJob {
  id: number
  tool: EditorTool
  name: string
  path: string
  status: 'pending' | 'running' | 'done' | 'failed' | 'cancelled'
  progress: number
  error?: string
  outputPath?: string
}

export interface EngineStatus {
  installed: boolean
  installing: boolean
  installProgress: number | null
  installError: string | null
  /** The bundled engine is Windows only. */
  platformOk: boolean
}

/** The background removal model, fetched on request. */
export interface RembgStatus {
  installed: boolean
  installing: boolean
  progress: number | null
  error: string | null
  /** Where the model runs once loaded: the GPU (DirectML) or the CPU. */
  device: 'gpu' | 'cpu' | null
}

export interface EditorStatus {
  engine: EngineStatus
  rembg: RembgStatus
  /** Extra models present in the engine's model folder. */
  models: UpscaleModel[]
  /** Extra model being downloaded, with percent. */
  modelDownload: { id: UpscaleModel; progress: number; error?: string } | null
  /** Vulkan devices the engine sees; null until probed. */
  gpus: { id: number; name: string }[] | null
  jobs: EditorJob[]
}
