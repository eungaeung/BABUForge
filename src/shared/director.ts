import type { DirectorTool } from './nai/cost'

/** NovelAI director tools as the Editor shows them. `suffix` ends the saved file name. */
export const DIRECTOR_TOOLS: { id: DirectorTool; label: string; hint: string; suffix: string }[] = [
  { id: 'upscale', label: '업스케일 (NAI)', hint: 'V5 Curated 업스케일러로 선명하게 2배 확대. 1 Anlas', suffix: '_naiup' },
  { id: 'bg-removal', label: '배경 제거', hint: '캐릭터만 남기고 배경을 투명하게. Opus도 Anlas가 듭니다', suffix: '_bg' },
  { id: 'lineart', label: '라인아트', hint: '선화만 뽑아냄', suffix: '_lineart' },
  { id: 'sketch', label: '스케치', hint: '스케치풍으로 바꿈', suffix: '_sketch' },
  { id: 'colorize', label: '색칠', hint: '선화·흑백에 색을 입힘. 프롬프트로 색을 유도', suffix: '_color' },
  { id: 'emotion', label: '표정 변경', hint: '얼굴 표정을 바꿈', suffix: '_emotion' },
  { id: 'declutter', label: '이미지 정리', hint: '워터마크·글자·잡요소를 지움', suffix: '_clean' },
  { id: 'declutter-keep-bubbles', label: '정리 (말풍선 유지)', hint: '말풍선은 남기고 정리', suffix: '_clean' }
]

/** Emotions the "표정 변경" tool accepts, with Korean labels. */
export const EMOTIONS = [
  'neutral', 'happy', 'sad', 'angry', 'scared', 'surprised', 'tired', 'excited', 'nervous', 'thinking', 'confused', 'shy',
  'disgusted', 'smug', 'bored', 'laughing', 'irritated', 'aroused', 'embarrassed', 'worried', 'love', 'determined', 'hurt', 'playful'
] as const

export const EMOTION_LABEL: Record<(typeof EMOTIONS)[number], string> = {
  neutral: '무표정', happy: '기쁨', sad: '슬픔', angry: '화남', scared: '겁먹음', surprised: '놀람', tired: '피곤', excited: '신남',
  nervous: '긴장', thinking: '생각 중', confused: '혼란', shy: '수줍음', disgusted: '역겨움', smug: '의기양양', bored: '지루함',
  laughing: '웃음', irritated: '짜증', aroused: '흥분', embarrassed: '당황', worried: '걱정', love: '사랑', determined: '결의',
  hurt: '상처', playful: '장난기'
}

/** `defry`: 0 changes the picture the most, 5 the least. */
export const DEFRY_LABEL = ['0 (가장 크게 바꿈)', '1', '2', '3', '4', '5 (가장 적게 바꿈)']
