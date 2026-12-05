import type { ShortcutId } from '@shared/shortcuts'

export interface HelpEntry {
  title: string
  /** What it is for. */
  text: string
  /** How to use it, one step or tip per line. */
  how?: readonly string[]
  /** Shortcuts shown with their current keys. */
  keys?: readonly ShortcutId[]
  /** Shown only after a longer rest of the mouse: for items people pass over all the time. */
  slow?: boolean
}

const entries = <const T extends Record<string, HelpEntry>>(list: T): T => list

/**
 * The help shown when the mouse rests on something. Elements name their entry with
 * `{...help('id')}`; elements with only a `title` show that text instead.
 */
export const HELP = entries({
  // ---------------------------------------------------------------- top bar
  'tab.main': { title: '메인', text: '프롬프트를 적고 이미지를 만듭니다.', keys: ['tab.main'] },
  'tab.scene': { title: '씬', text: '프리셋 하나에 장면을 여러 개 두고, 예약한 장 수만큼 한꺼번에 만듭니다.', keys: ['tab.scene'] },
  'tab.editor': { title: '편집기', text: '업스케일, 형식 변환, 그림, 디렉터 도구로 이미지를 고칩니다.', keys: ['tab.editor'] },
  'tab.library': { title: '라이브러리', text: '만든 이미지를 폴더로 정리하고, 태그나 캐릭터로 찾습니다.', keys: ['tab.library'] },
  'tab.settings': { title: '설정', text: '계정, 생성 속도, 저장 방식, 단축키, 백업 등을 바꿉니다.', keys: ['tab.settings'] },
  'app.shortcuts': { title: '단축키 목록', text: '지금 쓰는 단축키를 모두 보여 줍니다. 키는 설정 › 단축키에서 바꿀 수 있습니다.', keys: ['help'] },
  'app.account': {
    title: 'NovelAI 계정',
    text: '구독 등급, 남은 Anlas, V5 Opus 게이지입니다.',
    how: ['계정이 하나면: 눌러서 새로고침', '계정이 여럿이면: 눌러서 계정 바꾸기 · 새로고침']
  },
  'wing.handle': { title: '너비 조절', text: '이 영역의 너비를 바꿉니다.', how: ['끌기: 너비 바꾸기', '더블클릭: 접기'], slow: true },
  'split.handle': { title: '너비 조절', text: '끌어서 양쪽의 너비를 바꿉니다.', slow: true },

  // ---------------------------------------------------------------- prompt
  'prompt.block': {
    title: '프롬프트 칸',
    text: '칸마다 이름을 붙일 수 있습니다. 켜져 있는 칸을 위에서부터 순서대로 이어서 보냅니다.',
    how: [
      '적는 동안 태그와 조각이 자동완성으로 나옵니다 (↑ ↓ 고르기, Enter · Tab 넣기, Esc 닫기)',
      '강하게 {태그} 또는 1.2::태그::, 약하게 [태그] 또는 0.8::태그::',
      '<조각>은 여러 줄 중 하나를 무작위로, <*조각>은 순서대로, <a|b>는 둘 중 하나',
      '#으로 시작하는 줄은 메모이며 보내지 않습니다'
    ],
    keys: ['weightUp', 'weightDown', 'find']
  },
  'prompt.fold': { title: '접기 · 펼치기', text: '칸을 접어 자리를 줄입니다. 접어도 내용은 그대로 보냅니다.' },
  'prompt.on': { title: '이 칸 보내기', text: '끄면 내용은 남겨 두고 생성할 때만 뺍니다.' },
  'prompt.up': { title: '위로', text: '칸의 순서를 한 칸 위로 옮깁니다. 왼쪽 점 손잡이를 끌어도 됩니다.' },
  'prompt.down': { title: '아래로', text: '칸의 순서를 한 칸 아래로 옮깁니다. 왼쪽 점 손잡이를 끌어도 됩니다.' },
  'prompt.remove': { title: '칸 삭제', text: '이 칸과 내용을 지웁니다. 마지막 남은 칸은 지울 수 없습니다.' },
  'prompt.add': { title: '칸 추가', text: '화풍, 인물, 배경처럼 프롬프트를 나눠 적을 수 있게 빈 칸을 더합니다.' },
  'prompt.negative': { title: '네거티브', text: '그림에 나오지 않았으면 하는 것을 적습니다. UC 프리셋의 태그와 함께 보냅니다. V5 Medium에서는 보내지 않습니다.' },
  'prompt.final': {
    title: '최종 프롬프트',
    text: '조각을 바꿔 넣고 퀄리티 태그까지 더해 실제로 보낼 내용을 미리 봅니다.',
    how: ['무작위로 고른 조각을 누르면 다른 것으로 바꿔 봅니다 (미리보기만 바뀌고, 생성할 때는 다시 고릅니다)']
  },
  'prompt.finalCopy': { title: '복사', text: '최종 프롬프트, 캐릭터, 네거티브를 모두 글자로 복사합니다.' },
  'find.find': { title: '찾기', text: '프롬프트 칸과 네거티브에서 글자를 찾습니다.', how: ['Enter: 다음 찾기', 'Esc: 닫기'] },
  'find.next': { title: '다음', text: '다음으로 나오는 곳을 보여 줍니다.' },
  'find.replace': { title: '바꾸기', text: '지금 찾은 곳 하나만 바꾸고 다음으로 갑니다.' },
  'find.all': { title: '모두 바꾸기', text: '모든 프롬프트 칸과 네거티브에서 한꺼번에 바꿉니다.' },
  'find.scenes': { title: '씬도 함께 바꾸기', text: '"모두 바꾸기"를 누르면 이 프리셋의 모든 씬 프롬프트와 네거티브도 함께 바꿉니다.' },

  // ---------------------------------------------------------------- parameters
  'param.model': { title: '모델', text: '그림을 그릴 NovelAI 모델입니다. V5와 V4.5를 오가면 스텝, CFG 같은 값이 그 모델의 기본값으로 바뀝니다.' },
  'param.effort': { title: 'High / Medium', text: 'V5의 품질 단계입니다. Medium은 스텝 14, Euler Ancestral, UC Heavy로 고정되고 네거티브를 보내지 않습니다.' },
  'param.resolution': {
    title: '해상도',
    text: '만들 이미지의 크기입니다. "유료"가 붙은 크기는 Opus 무료 범위(1024×1024와 같은 픽셀 수)를 넘어 Anlas가 듭니다.'
  },
  'param.size': { title: '직접 입력', text: '가로와 세로를 직접 적습니다. 칸을 벗어나면 NovelAI가 받는 크기(64의 배수)로 맞춰집니다.' },
  'param.seed': {
    title: '시드',
    text: '그림의 출발점이 되는 숫자입니다. 시드와 다른 설정이 모두 같으면 같은 그림이 나옵니다.',
    how: ['비워 두면 장마다 무작위', '숫자를 적고 여러 장을 만들면 1씩 커집니다', '미리보기 아래의 시드를 누르면 그 시드로 고정됩니다']
  },
  'param.seedRandom': { title: '랜덤', text: '시드를 비워 장마다 다른 그림이 나오게 합니다.' },
  'param.sampling': { title: '스텝 · 옵션', text: '스텝, CFG, 샘플러와 퀄리티 태그 같은 세부 설정입니다. 접어 두면 지금 값만 보입니다.' },
  'param.steps': { title: '스텝', text: '그림을 다듬는 횟수입니다. 늘리면 오래 걸리고, 28을 넘으면 Opus도 Anlas가 듭니다.' },
  'param.cfg': { title: 'CFG', text: '프롬프트를 얼마나 강하게 따를지 정합니다. 높을수록 프롬프트에 가깝지만, 너무 높으면 색이 진해지고 뭉개질 수 있습니다.' },
  'param.rescale': { title: 'Rescale', text: 'CFG가 높을 때 색이 지나치게 진해지는 것을 줄입니다. 0이면 쓰지 않습니다.' },
  'param.sampler': { title: '샘플러', text: '노이즈에서 그림을 만들어 가는 방식입니다. 같은 시드라도 샘플러가 다르면 그림이 달라집니다.' },
  'param.noise': { title: '노이즈 스케줄', text: '스텝마다 노이즈를 얼마나 줄일지 정하는 방식입니다.' },
  'param.uc': { title: 'UC 프리셋', text: 'NovelAI가 준비한 네거티브를 덧붙입니다. Heavy는 많이, Light는 적게, None은 넣지 않습니다. Human Focus는 사람을 그릴 때 알맞습니다.' },
  'param.quality': { title: '퀄리티 태그', text: '모델에 맞는 품질 태그를 프롬프트에 자동으로 덧붙입니다. "최종 프롬프트"에서 볼 수 있습니다.' },
  'param.variety': { title: 'Variety+', text: '초반에 프롬프트를 덜 강하게 적용해 구도가 더 다양하게 나오게 합니다.' },
  'param.transparent': { title: '투명 배경', text: '배경이 투명한 그림을 만듭니다(V5). 프롬프트에 transparent background도 넣습니다.' },

  // ---------------------------------------------------------------- image source
  'source.strength': { title: '강도 (I2I)', text: '원본을 얼마나 바꿀지 정합니다. 낮으면 원본과 비슷하고, 높으면 많이 달라집니다.' },
  'source.inpaint': { title: '인페인트 강도', text: '칠한 곳을 얼마나 새로 그릴지 정합니다. 1이면 완전히 새로 그립니다.' },
  'source.noise': { title: '노이즈', text: '원본에 노이즈를 더합니다. 높이면 자잘한 부분이 더 새로 그려집니다.' },

  // ---------------------------------------------------------------- bottom bar
  'ext.character': { title: '캐릭터', text: '캐릭터 카드를 폴더로 관리하고, 생성에 쓸 캐릭터를 켭니다. 숫자는 켠 수 / 최대 수입니다.' },
  'ext.fragment': { title: '조각', text: '자주 쓰는 프롬프트를 이름으로 저장해 두고 <이름>으로 넣습니다.' },
  'ext.reference': { title: '레퍼런스', text: '참고 이미지의 캐릭터나 화풍을 따라 그립니다. 켠 이미지 1개당 장마다 5 Anlas가 듭니다.' },
  'ext.vibe': { title: '바이브', text: '참고 이미지의 분위기를 옮깁니다(V4.5 전용). 처음 쓸 때 한 번 2 Anlas가 듭니다.' },
  'ext.wide': { title: '상세편집 / 패널로 보기', text: '이 패널을 가운데 자리에 넓게 열거나, 다시 옆 패널로 되돌립니다.' },
  'main.preview': {
    title: '미리보기 조작',
    text: '고른 이미지를 크게 봅니다.',
    how: ['휠: 확대 · 축소, 끌기: 이동, 더블클릭: 화면에 맞춤', '우클릭: 인페인팅, I2I, 편집기로 보내기 등', '히스토리 이미지나 파일을 끌어다 놓으면: 메타데이터 보기'],
    keys: ['history.prev', 'history.next'],
    slow: true
  },
  'main.freeOnly': { title: '무료만', text: '켜면 Anlas가 드는 생성은 보내지 않습니다. 설정 › 생성에 있는 것과 같은 값입니다.' },
  'main.queue': { title: '작업 목록', text: '기다리는 생성의 순서를 바꾸거나 취소하고, 멈춘 작업의 남은 장을 다시 만듭니다.' },
  'main.count': { title: '배치 수', text: '한 번에 만들 장 수입니다(1~99). 숫자를 눌러 직접 적을 수 있습니다.' },
  'main.generate': {
    title: '생성',
    text: '지금 설정으로 이미지를 만듭니다. 만드는 중에 또 누르면 뒤에 줄을 섭니다.',
    how: ['버튼 안의 비용에 마우스를 올리면 무료인지, 아니면 왜 유료인지 나옵니다'],
    keys: ['generate']
  },
  'scene.generate': { title: '예약 생성', text: '이 프리셋에서 예약한 장을 모두 만듭니다. 씬 카드의 +로 예약할 수 있습니다.', keys: ['generate'] },
  'main.stop': { title: '중지', text: '기다리는 작업까지 모두 취소합니다. 이미 만든 이미지는 남습니다.' },
  'main.skip': { title: '건너뛰기', text: '남은 휴식 시간을 기다리지 않고 바로 이어서 만듭니다.' },
  'queue.clear': { title: '끝난 것 지우기', text: '끝났거나 멈춘 작업을 목록에서 뺍니다. 이미지는 지우지 않습니다.' },
  'queue.cancel': { title: '취소', text: '이 작업만 취소합니다. 이미 만든 이미지는 남습니다.' },
  'queue.retry': { title: '남은 장 다시', text: '멈추기 전에 만들지 못한 장만 다시 만듭니다.' },
  'history.title': {
    title: '히스토리',
    text: '만든 이미지를 최신순으로 보여 줍니다.',
    how: ['클릭: 크게 보기', '우클릭: 할 수 있는 일 보기', '끌어서 프롬프트에 놓기: I2I 소스로 쓰기', '끌어서 캐릭터 · 레퍼런스 · 바이브 패널에도 넣을 수 있습니다'],
    keys: ['history.prev', 'history.next']
  },
  'history.size': { title: '썸네일 크기', text: '히스토리에 보이는 이미지의 크기를 바꿉니다.' },
  'history.fold': {
    title: '접기 · 펼치기',
    text: '접으면 썸네일을 위아래로 겹쳐 윗부분만 보여 주고 더 많이 담습니다. 펼치면 한 장씩 온전히 보입니다.'
  },

  // ---------------------------------------------------------------- folders
  'tree.newFolder': { title: '새 폴더', text: '맨 위에 폴더를 만듭니다. 폴더 안에 만들려면 폴더를 우클릭하세요.' },
  'tree.newItem': { title: '새로 만들기', text: '맨 위에 새 항목을 만듭니다. 폴더 안에 만들려면 폴더를 우클릭하세요.' },
  'tree.expand': { title: '펼치기 · 접기', text: '안에 있는 폴더를 펼치거나 접습니다. 안에 폴더가 없으면 누를 수 없습니다.' },
  'tree.search': { title: '이름 검색', text: '이름이 맞는 항목과 폴더만 보여 줍니다.' },
  'tree.folder': { title: '폴더', text: '항목을 묶어 두는 폴더입니다.', how: ['클릭: 펼치기 · 접기', '끌기: 순서를 바꾸거나 다른 폴더에 넣기', '우클릭: 이름, 색, 하위 폴더, 이동, 삭제'], slow: true },
  'tree.item': { title: '항목', text: '저장해 둔 항목입니다.', how: ['클릭: 열기', '끌기: 순서를 바꾸거나 폴더에 넣기', '우클릭: 이름, 이동, 삭제'], slow: true },

  // ---------------------------------------------------------------- characters
  'char.on': { title: '캐릭터 켜기', text: '켠 캐릭터의 프롬프트를 함께 보냅니다. 모델마다 켤 수 있는 수가 정해져 있습니다(V4.5는 6명).' },
  'char.clear': { title: '전체 해제', text: '켜 둔 캐릭터를 모두 끕니다. 카드는 지우지 않습니다.' },
  'char.coords': { title: '캐릭터 위치 지정', text: '캐릭터가 그려질 위치를 직접 정합니다. 끄면 NovelAI가 알아서 배치합니다.', how: ['번호를 끌어서 옮기기', '번호를 누른 뒤 방향키로 조금씩 옮기기'] },
  'char.name': { title: '캐릭터 이름', text: '목록과 라이브러리 검색에 쓰입니다. NovelAI에는 보내지 않습니다.' },
  'char.refLink': { title: '레퍼런스 연결', text: '연결한 레퍼런스는 이 캐릭터를 켤 때마다 함께 보냅니다(1개당 장마다 5 Anlas).' },
  'char.refUnlink': { title: '연결 끊기', text: '이 캐릭터와의 연결만 끊습니다. 레퍼런스는 지우지 않습니다.' },

  // ---------------------------------------------------------------- fragments
  'frag.name': { title: '조각 이름', text: '프롬프트에 <이름>이라고 적으면 조각의 내용이 들어갑니다.', how: ['<이름>: 여러 줄이면 한 줄을 무작위로', '<*이름>: 위에서부터 한 줄씩 차례로'] },
  'frag.reset': { title: '순차 리셋', text: '<*이름>으로 차례대로 고를 때, 다시 첫 줄부터 시작합니다.' },

  // ---------------------------------------------------------------- references and vibes
  'ref.on': { title: '레퍼런스 켜기', text: '켠 레퍼런스를 생성에 함께 보냅니다. 1개당 장마다 5 Anlas가 듭니다.' },
  'ref.showLinked': { title: '엮인 레퍼런스 보기', text: '켠 캐릭터에 연결되어 함께 보내는 레퍼런스도 보여 줍니다.' },
  'ref.type': { title: '종류', text: '이미지에서 무엇을 따라 할지 고릅니다. 캐릭터는 생김새, 스타일은 화풍, 의상은 옷입니다(의상은 V5 전용).' },
  'ref.outfit': { title: '같은 의상 선호', text: '레퍼런스와 같은 옷을 입히려고 합니다(V5).' },
  'ref.strength': { title: '강도', text: '레퍼런스를 얼마나 강하게 따를지 정합니다. V4.5는 1, V5는 5까지 올릴 수 있습니다.' },
  'ref.fidelity': { title: '충실도', text: '레퍼런스와 얼마나 똑같이 그릴지 정합니다(V4.5).' },
  'vibe.on': { title: '바이브 켜기', text: '켠 바이브를 생성에 함께 보냅니다. 16개까지 켤 수 있고, 5개째부터 1개당 장마다 2 Anlas가 듭니다. 레퍼런스와 함께 쓸 수 없습니다.' },
  'vibe.strength': { title: '강도', text: '이 이미지의 분위기를 얼마나 강하게 옮길지 정합니다. 바꿔도 다시 인코딩하지 않습니다.' },
  'vibe.info': { title: '정보 추출', text: '이미지에서 정보를 얼마나 가져올지 정합니다. 처음 쓰는 값이면 다시 인코딩하므로 2 Anlas가 듭니다.' },

  // ---------------------------------------------------------------- scenes
  'scene.preset': { title: '프리셋 고르기', text: '씬을 모아 둔 프리셋을 고르거나 새로 만듭니다. 프리셋마다 베이스 프롬프트와 생성 설정이 따로 있습니다.' },
  'scene.reserveAll': { title: '전체 예약 +1', text: '이 프리셋의 모든 씬에 1장씩 더 예약합니다.' },
  'scene.clearAll': { title: '예약 모두 취소', text: '이 프리셋의 예약을 모두 0장으로 되돌립니다.' },
  'scene.export': { title: '프리셋 내보내기', text: '베이스 프롬프트, 생성 설정, 켠 캐릭터, 씬 목록을 JSON 파일로 저장합니다. 이미지는 넣지 않습니다.' },
  'scene.search': { title: '씬 찾기', text: '이름이 맞는 씬만 보여 줍니다. 찾는 동안에는 씬을 끌어 순서를 바꿀 수 없습니다.' },
  'scene.select': { title: '씬 선택', text: '여러 씬을 골라 예약, zip 저장, 이미지 정리 등을 한꺼번에 합니다. 다시 누르면 끝납니다.' },
  'scene.columns': { title: '한 줄에 보일 수', text: '한 줄에 몇 개씩 보여 줄지 정합니다. 적을수록 크게 보입니다.' },
  'scene.card': {
    title: '씬',
    text: '장면 하나입니다. 즐겨찾기한 이미지가 있으면 그 이미지가 앞에 보입니다.',
    how: ['클릭: 열기', '끌기: 순서 바꾸기', '우클릭: 이름, 복제, 다른 프리셋으로 복사 · 이동, 삭제'],
    slow: true
  },
  'scene.reserve': { title: '예약', text: '이 씬에서 만들 장 수입니다. 아래 "예약 생성"을 누르면 예약한 만큼 만듭니다.' },
  'scene.add': { title: '새 씬', text: '마지막 자리에 빈 씬을 만듭니다. 씬을 여기로 끌어다 놓으면 맨 뒤로 갑니다.' },
  'sel.all': { title: '전체 선택', text: '보이는 것을 모두 고릅니다.' },
  'sel.none': { title: '전체 해제', text: '고른 것을 모두 풉니다.' },
  'sceneSel.reserve': { title: '선택 예약 +1', text: '고른 씬에 1장씩 더 예약합니다.' },
  'sceneSel.clear': { title: '선택 예약 취소', text: '고른 씬의 예약을 0장으로 되돌립니다.' },
  'sceneSel.set': { title: '예약 장 수 맞추기', text: '고른 씬의 예약을 모두 적은 장 수로 맞춥니다. 더하는 것이 아니라 그 숫자로 바꿉니다.' },
  'sceneSel.zip': { title: '선택 zip', text: '고른 씬마다 즐겨찾기한 이미지를 모아 zip으로 저장합니다. 즐겨찾기가 없으면 가장 최근 1장을 넣습니다.' },
  'sceneSel.unfavorite': { title: '즐겨찾기 해제', text: '고른 씬에 있는 이미지의 즐겨찾기를 모두 풉니다.' },
  'sel.editor': { title: '편집기로 보내기', text: '편집기 목록에 이미지를 넣고 편집기 탭을 엽니다.' },
  'sceneSel.keepFavorites': { title: '즐겨찾기 외 삭제', text: '즐겨찾기하지 않은 이미지를 휴지통으로 보냅니다. 한 번 더 눌러야 실행되며, 바로 되돌릴 수 있습니다.' },
  'sceneSel.deleteAll': { title: '이미지 전부 삭제', text: '고른 씬의 이미지를 모두 휴지통으로 보냅니다. 즐겨찾기도 지워집니다. 한 번 더 눌러야 실행되며, 바로 되돌릴 수 있습니다.' },
  'detail.back': { title: '돌아가기', text: '씬 편집을 마칩니다. 고친 내용은 자동으로 저장됩니다.' },
  'detail.name': { title: '씬 이름', text: '이름을 바꾸면 이미지 폴더의 이름도 함께 바뀝니다.' },
  'detail.one': { title: '이 씬 1장 생성', text: '예약과 상관없이 이 씬을 바로 1장 만듭니다.' },
  'detail.folder': { title: '폴더 열기', text: '이 씬의 이미지 폴더를 탐색기에서 엽니다.' },
  'detail.prompt': { title: '씬 프롬프트', text: '이 장면에만 쓰는 프롬프트입니다. 베이스 프롬프트 바로 뒤에 붙습니다.' },
  'detail.negative': { title: '씬 네거티브', text: '이 장면에만 쓰는 네거티브입니다. 프리셋의 네거티브 뒤에 붙습니다.' },
  'detail.own': { title: '씬 전용 캐릭터', text: '켜면 프리셋에서 켠 캐릭터 대신 여기에 적은 캐릭터만 보냅니다.' },
  'detail.importChars': { title: '프리셋 캐릭터 가져오기', text: '프리셋에서 켠 캐릭터를 이 씬에 복사합니다. 복사한 뒤에는 여기서 고쳐도 원래 카드가 바뀌지 않습니다.' },
  'detail.addChar': { title: '캐릭터 추가', text: '이 씬에서만 쓸 캐릭터를 빈 칸으로 더합니다.' },
  'detail.charOn': { title: '이 캐릭터 보내기', text: '끄면 내용은 남겨 두고 생성할 때만 뺍니다.' },
  'detail.charName': { title: '캐릭터 이름', text: '알아보기 쉽게 붙이는 이름입니다. NovelAI에는 보내지 않습니다.' },
  'detail.charRemove': { title: '캐릭터 삭제', text: '이 씬에서만 지웁니다. 캐릭터 패널의 카드는 그대로입니다.' },
  'detail.addRef': { title: '레퍼런스 추가', text: '이 씬에서만 쓸 참고 이미지를 넣습니다. 1개당 장마다 5 Anlas가 듭니다.' },
  'detail.removeRef': { title: '레퍼런스 빼기', text: '이 씬의 캐릭터에서 레퍼런스를 뺍니다.' },
  'images.favorites': { title: '즐겨찾기만', text: '즐겨찾기한 이미지만 보여 줍니다.' },
  'images.trash': { title: '휴지통으로', text: '이 이미지를 휴지통으로 보냅니다. 한 번 더 눌러야 실행되며, 바로 되돌릴 수 있습니다.' },
  'images.columns': { title: '한 줄에', text: '한 줄에 몇 장씩 보여 줄지 정합니다. 적을수록 크게 보입니다.' },

  // ---------------------------------------------------------------- editor: lists and output
  'editor.process': { title: '일괄 처리', text: '목록의 이미지를 한꺼번에 업스케일하거나, 배경을 지우거나, 형식을 바꿉니다. 모두 이 PC에서 처리합니다.' },
  'editor.upscale': { title: '업스케일', text: '이 PC의 그래픽카드로 이미지를 크게 키웁니다. Anlas가 들지 않습니다.' },
  'editor.rembg': { title: '배경 제거', text: '인물만 남기고 배경을 투명하게 만듭니다. 이 PC에서 처리하고 Anlas가 들지 않습니다.' },
  'editor.convert': { title: '형식 변환', text: '크기는 그대로 두고 PNG, WebP, JPEG로 바꿉니다. 메타데이터도 지울 수 있습니다.' },
  'editor.paint': { title: '그림', text: '레이어에 그림을 그리고 문자, 필터, 변형을 넣습니다. 모자이크와 블러도 여기에 있습니다.' },
  'editor.director': { title: '디렉터', text: 'NovelAI의 AI 편집 도구입니다. 배경 제거, 선화, 색칠, 표정 변경 등을 하며 도구마다 비용이 나옵니다.' },
  'editor.addFolder': { title: '폴더 추가', text: '폴더 안의 이미지를 목록에 넣습니다. 이미지나 폴더를 화면에 끌어다 놓아도 됩니다.' },
  'editor.recursive': { title: '하위 폴더 포함', text: '폴더를 넣을 때 그 안의 폴더에 있는 이미지까지 넣습니다.' },
  'editor.clear': { title: '목록 비우기', text: '목록만 비웁니다. 이미지 파일은 그대로 있습니다.' },
  'editor.runAll': { title: '전부 실행', text: '목록의 모든 이미지를 지금 설정으로 처리합니다. 진행 상황은 오른쪽 "작업"에 나옵니다.' },
  'editor.runDirector': { title: '도구 실행', text: '크게 보고 있는 이미지에 고른 도구를 씁니다. 비용은 왼쪽 도구 목록에 있습니다.' },
  'editor.remove': { title: '목록에서 빼기', text: '목록에서만 뺍니다. 파일은 그대로 있습니다.' },
  'editor.stopAll': { title: '모두 중지', text: '진행 중이거나 기다리는 편집 작업을 모두 멈춥니다.' },
  'editor.clearJobs': { title: '끝난 것 지우기', text: '끝난 작업을 목록에서 뺍니다. 결과 파일은 그대로 있습니다.' },
  'editor.cancelJob': { title: '취소', text: '아직 시작하지 않은 이 작업을 취소합니다.' },
  'compare.off': { title: '결과만', text: '결과 이미지만 보여 줍니다.' },
  'compare.slider': { title: '슬라이더', text: '원본과 결과를 나란히 겹쳐 봅니다. 그림 위를 끌면 경계가 움직입니다.' },
  'compare.arrows': { title: '← →', text: '키를 눌러 원본과 결과를 번갈아 봅니다.', keys: ['compare.before', 'compare.after'] },
  'out.format': { title: '형식', text: '저장할 파일 형식입니다. 투명한 이미지는 PNG나 WebP를 고르세요. JPEG는 투명을 저장하지 못합니다.' },
  'out.quality': { title: '품질', text: '높을수록 깨끗하고 파일이 커집니다. WebP는 100이면 무손실입니다.' },
  'out.meta': { title: '메타데이터 유지', text: '프롬프트와 생성 설정을 결과 파일에도 남깁니다. 끄면 투명도에 숨어 있는 정보까지 지웁니다.' },
  'out.beside': { title: '원본 옆', text: '원본이 있는 폴더에 저장합니다.' },
  'out.folder': { title: '지정 폴더', text: '결과를 한 폴더에 모아 저장합니다.' },
  'out.pick': { title: '폴더 찾기', text: '결과를 저장할 폴더를 고릅니다.' },
  'out.suffix': { title: '이름 뒤에 붙일 글자', text: '원본과 구분하려고 파일 이름 끝에 붙입니다. 업스케일에서는 {scale}이 배율로 바뀝니다. 같은 이름이 있으면 덮어쓰지 않고 번호를 붙입니다.' },

  // ---------------------------------------------------------------- editor: upscale, director
  'rembg.install': { title: '배경 제거 모델 받기', text: '애니 그림용 배경 제거 모델을 한 번만 내려받습니다(약 176MB). 이미지는 밖으로 나가지 않습니다.' },
  'up.engine': { title: '업스케일 엔진 받기', text: 'Real-ESRGAN 엔진을 한 번만 내려받습니다(약 45MB). Vulkan을 지원하는 그래픽카드가 필요합니다.' },
  'up.model': { title: '알고리즘', text: '그림체에 맞는 업스케일 모델을 고릅니다. 고르면 아래에 어떤 그림에 잘 맞는지 나오고, 미리보기로 비교할 수 있습니다.' },
  'up.download': { title: '모델 받기', text: 'Upscayl 저장소에서 이 모델을 내려받습니다. 한 번만 받으면 됩니다.' },
  'up.scale': { title: '출력 크기', text: '가로와 세로를 몇 배로 키울지 고릅니다. 모델마다 고를 수 있는 배율이 다릅니다.' },
  'up.gpu': { title: 'GPU', text: '업스케일에 쓸 그래픽카드입니다. 하나뿐이면 자동으로 두세요.' },
  'up.tile': { title: '타일 크기', text: '이미지를 나눠 처리하는 크기입니다. 0이면 자동입니다. 그래픽 메모리가 모자라 실패하면 256이나 128처럼 줄여 보세요.' },
  'up.tta': { title: 'TTA 모드', text: '여러 방향으로 처리한 결과를 합쳐 조금 더 깔끔해집니다. 약 8배 오래 걸립니다.' },
  'dir.emotion': { title: '표정', text: '바꿀 표정을 고릅니다.' },
  'dir.prompt': { title: '추가 프롬프트', text: '결과를 원하는 쪽으로 이끄는 태그입니다. 비워도 됩니다. 색칠에서는 blue hair처럼 색을 적습니다.' },
  'dir.defry': { title: '변화 약하게', text: '숫자가 클수록 원본에서 적게 바뀝니다.' },
  'dir.i2i': { title: 'I2I로 보내기', text: '이 이미지를 메인의 I2I 소스로 넣고 메인 탭을 엽니다.' },
  'dir.inpaint': { title: '인페인팅', text: '다시 그릴 곳을 칠하는 창을 엽니다. 칠한 뒤에는 메인에서 생성합니다.' },

  // ---------------------------------------------------------------- editor: paint
  'paint.size': { title: '크기', text: '붓의 지름입니다.', keys: ['brush.smaller', 'brush.larger'] },
  'paint.opacity': { title: '불투명도', text: '낮을수록 연하게 칠해집니다.' },
  'paint.hardness': { title: '경도', text: '붓 가장자리의 또렷함입니다. G펜, 연필, 에어브러시가 값을 따로 기억합니다.' },
  'paint.color': { title: '색', text: '칠할 색입니다. 스포이드 도구로 그림에서 색을 가져올 수도 있습니다.', keys: ['tool.picker'] },
  'paint.block': { title: '모자이크 칸', text: '모자이크 한 칸의 크기입니다. 클수록 알아보기 어렵습니다.' },
  'paint.blur': { title: '흐림 정도', text: '클수록 많이 흐려집니다.' },
  'paint.pressure': { title: '펜 압력', text: '태블릿 펜을 세게 누를수록 굵게 그려집니다. 마우스로 그릴 때는 달라지지 않습니다.' },
  'paint.presetName': { title: '브러시 프리셋 저장', text: '지금 도구, 크기, 불투명도, 색, 경도를 이름과 함께 저장합니다(20개까지). 이름을 비우면 크기로 저장합니다.' },
  'paint.presetRemove': { title: '프리셋 삭제', text: '저장한 브러시 프리셋을 지웁니다.' },
  'paint.tolerance': { title: '허용 범위', text: '누른 곳과 얼마나 다른 색까지 채울지 정합니다. 클수록 넓게 채워집니다.' },
  'paint.adjust': { title: '색 조정', text: '밝기, 대비, 채도, 색상을 바꿉니다. 모든 레이어에 적용되고, 고칠 수 있는 글자는 그림으로 바뀝니다.', how: ['움직이면 바로 미리보기', '"적용"을 눌러야 실제로 바뀝니다'] },
  'paint.adjustApply': { title: '적용', text: '미리 본 색으로 모든 레이어를 바꿉니다. 되돌리기로 취소할 수 있습니다.', keys: ['undo'] },
  'paint.adjustCancel': { title: '취소', text: '미리보기를 없애고 원래 색으로 돌아갑니다.' },
  'paint.brightness': { title: '밝기', text: '100%가 원래 밝기입니다. 높이면 밝아지고 낮추면 어두워집니다.' },
  'paint.contrast': { title: '대비', text: '100%가 원래 대비입니다. 높이면 밝고 어두운 곳의 차이가 커집니다.' },
  'paint.saturation': { title: '채도', text: '100%가 원래 채도입니다. 0%면 흑백이 됩니다.' },
  'paint.hue': { title: '색상', text: '모든 색을 같은 만큼 다른 색으로 돌립니다.' },
  'paint.filters': { title: '필터', text: '고른 레이어에 효과를 줍니다. 선택 영역이 있으면 그 안에만 적용합니다.', how: ['필터를 고르면 바로 미리보기', '값을 정한 뒤 "적용"', 'Esc: 취소'] },
  'paint.warps': { title: '변형', text: '고른 레이어의 모양을 바꿉니다. 선택 영역이 있으면 그 안에만 적용합니다.', how: ['변형을 고른 뒤 그림 위의 점을 끌거나 값을 바꾸기', '다 정하면 "적용"', 'Esc: 취소'] },
  'paint.fxApply': { title: '적용', text: '미리 본 효과를 실제 크기로 적용합니다. 되돌리기로 취소할 수 있습니다.', keys: ['undo'] },
  'paint.fxCancel': { title: '취소', text: '미리보기를 없애고 원래대로 돌아갑니다. Esc를 눌러도 됩니다.' },
  'paint.warpReset': { title: '처음 모양으로', text: '옮긴 점과 값을 처음으로 되돌립니다. 변형은 계속 고를 수 있습니다.' },
  'paint.fxValue': { title: '효과 값', text: '움직이면 미리보기가 바로 바뀝니다.' },
  'wave.dir': { title: '물결 방향', text: '물결칠 방향을 고릅니다.' },
  'text.font': { title: '글꼴', text: '글자에 쓸 글꼴입니다. 목록에 없으면 글꼴 파일을 불러오세요.' },
  'text.bold': { title: '굵게', text: '글자를 굵게 넣습니다.' },
  'text.italic': { title: '기울임', text: '글자를 기울여 넣습니다.' },
  'text.spacing': { title: '자간', text: '글자 사이의 간격입니다.' },
  'text.rotation': { title: '회전', text: '글자를 돌리는 각도입니다.' },
  'text.size': { title: '크기', text: '글자의 크기입니다.' },
  'text.outlineColor': { title: '테두리 색', text: '"테두리 넣기"를 켜면 고를 수 있습니다.' },
  'text.outline': { title: '테두리 넣기', text: '글자 둘레에 선을 넣어 배경과 구분되게 합니다.' },
  'text.vertical': { title: '세로쓰기', text: '글자를 위에서 아래로 씁니다.' },
  'layers.title': {
    title: '레이어',
    text: '투명한 종이를 겹치듯 그림을 나눠 그립니다. 도구는 고른 레이어에만 그립니다.',
    how: ['클릭: 레이어 고르기', '눈 모양: 숨기기 · 보이기', '이름 더블클릭: 이름 바꾸기']
  },
  'layers.opacity': { title: '레이어 불투명도', text: '고른 레이어 전체를 연하게 만듭니다. 그린 내용은 바뀌지 않습니다.' },

  // ---------------------------------------------------------------- mask editor
  'mask.paint': { title: '칠하기', text: '다시 그릴 곳을 빨갛게 칠합니다.' },
  'mask.erase': { title: '지우기', text: '칠한 곳을 지웁니다. 지운 곳은 원본을 유지합니다.' },
  'mask.size': { title: '붓 크기', text: '칠하고 지우는 붓의 크기입니다.', keys: ['brush.smaller', 'brush.larger'] },
  'mask.clear': { title: '모두 지우기', text: '칠한 곳을 모두 지웁니다. 되돌릴 수 있습니다.', keys: ['undo'] },
  'mask.apply': { title: '마스크 적용', text: '칠한 곳을 인페인팅할 곳으로 정하고 창을 닫습니다. 그다음 "생성"을 누르면 그립니다.' },
  'mask.zoom': { title: '영역 크게 보기', text: '고른 영역을 크게 펼쳐 정확하게 칠합니다. 다시 누르면 전체가 보입니다.' },
  'mask.dropRegion': { title: '영역 빼기', text: '고른 영역을 없애고 이미지 전체를 쓰는 보통 인페인팅으로 돌아갑니다.' },

  // ---------------------------------------------------------------- metadata
  'meta.row': { title: '가져올 항목', text: '체크한 항목만 지금 프롬프트와 설정에 넣습니다.' },
  'meta.apply': { title: '선택한 항목 적용', text: '체크한 항목으로 지금 설정을 바꿉니다.' },
  'meta.raw': { title: '원본 텍스트', text: '파일에 저장된 생성 정보를 그대로 보여 줍니다.' },

  // ---------------------------------------------------------------- library
  'lib.folders': { title: '폴더', text: '저장 폴더를 탐색기처럼 둘러보고 정리합니다.' },
  'lib.search': { title: '전체 검색', text: '앱이 기억하는 모든 이미지에서 태그, 캐릭터, 해상도 등으로 찾습니다.' },
  'lib.addRoot': { title: '폴더 추가', text: '다른 폴더를 메인 폴더 목록에 더합니다. "저장 대상으로"를 누르면 새 이미지를 그 폴더에 저장합니다.' },
  'lib.crumb': { title: '폴더 이동', text: '누르면 이 폴더로 갑니다.' },
  'lib.newFolder': { title: '새 폴더', text: '지금 보고 있는 폴더 안에 새 폴더를 만듭니다. 이미지를 폴더로 끌어다 놓으면 옮겨집니다.' },
  'lib.explorer': { title: '탐색기에서 열기', text: '지금 보고 있는 폴더를 Windows 탐색기에서 엽니다.' },
  'lib.selectAll': { title: '전체 선택', text: '보이는 이미지를 모두 고릅니다.', how: ['Ctrl+클릭: 한 장씩 더하거나 빼기', 'Shift+클릭: 사이의 이미지까지 고르기', 'Esc: 모두 풀기'], keys: ['library.selectAll'] },
  'lib.favorite': { title: '즐겨찾기', text: '고른 이미지를 즐겨찾기하거나 풉니다.' },
  'lib.zip': { title: 'zip 저장', text: '고른 이미지를 zip 파일 하나로 저장합니다.' },
  'lib.delete': { title: '삭제', text: '고른 이미지를 휴지통으로 보냅니다. 한 번 더 눌러야 실행되며, 바로 되돌릴 수 있습니다.' },
  'lib.sort': { title: '정렬', text: '이미지를 보여 줄 순서를 정합니다.' },
  'lib.favFirst': { title: '즐겨찾기 먼저', text: '즐겨찾기한 이미지를 맨 앞에 보여 줍니다.' },
  'lib.meta': { title: '메타데이터', text: '프롬프트와 생성 설정을 보고, 원하는 항목만 메인으로 가져옵니다.' },
  'lib.reveal': { title: '탐색기', text: '이 파일이 있는 폴더를 Windows 탐색기에서 엽니다.' },
  'lib.copyPrompt': { title: '프롬프트 복사', text: '이 이미지를 만든 프롬프트를 글자로 복사합니다.' },
  'find.text': { title: '태그 · 파일 이름', text: '프롬프트의 태그나 파일 이름으로 찾습니다.', how: ['쉼표로 나눠 적으면 모두 들어 있는 이미지만', '-태그는 그 태그가 없는 이미지만'] },
  'find.character': { title: '캐릭터', text: '체크한 캐릭터가 나온 이미지를 찾습니다. 폴더를 체크하면 그 안의 캐릭터가 모두 켜집니다.', slow: true },
  'find.clearCharacters': { title: '모두 해제', text: '고른 캐릭터를 모두 뺍니다.' },
  'find.shape': { title: '해상도', text: '세로로 긴, 가로로 긴, 정사각 이미지 중에서 골라 봅니다.' },
  'find.source': { title: '출처', text: '어디에서 만들었거나 넣었는지로 찾습니다. 아무것도 고르지 않으면 모두 보여 줍니다.' },
  'find.period': { title: '기간', text: '이 기간에 만든 이미지만 보여 줍니다.' },
  'find.model': { title: '모델', text: '이 모델로 만든 이미지만 보여 줍니다.' },
  'find.order': { title: '정렬', text: '찾은 이미지를 최신순이나 오래된 순으로 보여 줍니다.' },
  'find.reset': { title: '필터 초기화', text: '찾는 조건을 모두 처음으로 되돌립니다.' },

  // ---------------------------------------------------------------- settings
  'set.accountUse': { title: '이 계정 쓰기', text: '앞으로 이 계정으로 생성합니다.' },
  'set.accountRemove': { title: '삭제', text: '이 PC에 저장된 이 계정의 토큰을 지웁니다. 한 번 더 눌러야 실행되며, NovelAI 계정은 그대로입니다.' },
  'set.accountLabel': { title: '계정 이름', text: '여러 계정을 구분하려고 붙이는 이름입니다. 앱에서만 쓰입니다.' },
  'set.accountToken': { title: '영구 API 토큰', text: 'NovelAI 웹의 설정 › 계정에서 "Get Persistent API Token"으로 만듭니다. 이 PC에 암호화해 저장합니다.' },
  'set.accountAdd': { title: '계정 추가', text: '토큰을 저장하고 바로 이 계정으로 바꿉니다.' },
  'set.autoSwitch': { title: '자동 전환', text: 'V5 무료 게이지를 다 쓰면, 게이지가 남은 다른 Opus 계정으로 알아서 바꿉니다.' },
  'set.rotate': { title: '교대 생성', text: '여러 계정이 1장씩 돌아가며 만듭니다. 적은 초 간격을 ± %만큼 바꿔 가며 보냅니다. 계정이 둘 이상 있어야 합니다.' },
  'set.notifyDone': { title: '끝나면 알림', text: '배치나 예약 생성이 모두 끝나면 Windows 알림을 띄웁니다. 앱이 앞에 있을 때는 띄우지 않습니다.' },
  'set.notifyFail': { title: '오류 알림', text: '생성이 오류로 멈추면 Windows 알림을 띄웁니다. 앱이 앞에 있을 때는 띄우지 않습니다.' },
  'set.notifySound': { title: '알림 소리', text: 'Windows 알림이 뜰 때 소리도 냅니다.' },
  'set.uiScale': { title: '화면 크기', text: '글자와 버튼을 포함한 앱 전체의 크기를 바꿉니다.' },
  'set.promptFont': { title: '프롬프트 글자 크기', text: '프롬프트를 적는 칸의 글자 크기입니다.' },
  'set.theme': { title: '색상 모드', text: '밝은 화면과 어두운 화면 중에서 고릅니다. "시스템"은 Windows 설정을 따릅니다.' },
  'set.help': { title: '도움말 보기', text: '지금 보이는 이런 설명을 켜고 끕니다. 꺼도 버튼 이름 같은 짧은 말풍선은 그대로 나옵니다.' },
  'set.menuReset': { title: '처음 순서로', text: '우클릭 메뉴의 순서와 보일 항목을 처음으로 되돌립니다.' },
  'set.menuItem': { title: '메뉴 항목', text: '우클릭 메뉴에 보일지 정합니다.', how: ['체크: 메뉴에 보이기', '끌거나 화살표 누르기: 순서 바꾸기'], slow: true },
  'set.keysReset': { title: '모두 기본값으로', text: '바꾼 단축키를 모두 처음으로 되돌립니다.' },
  'set.freeOnly': { title: '무료가 아니면 보내지 않기', text: 'Anlas가 드는 생성을 막습니다. 생성 버튼 위의 "무료만"과 같은 값입니다.' },
  'set.stream': { title: '생성 과정 미리보기', text: '그림이 완성되어 가는 모습을 보여 줍니다. I2I와 인페인팅은 다 만든 뒤에 보입니다.' },
  'set.notifyEach': { title: '생성 알림', text: '1장을 만들 때마다 알립니다. 앱이 앞에 있으면 앱 아래쪽에, 아니면 Windows 알림으로 나옵니다.' },
  'set.duplicates': { title: '같은 이미지 막기', text: '시드까지 모든 설정이 같은 이미지가 있으면 다시 만들지 않습니다. 같은 요청에 Anlas를 두 번 쓰는 일을 막습니다.' },
  'set.delay': { title: '연속 생성 간격', text: '한 장을 만든 뒤 다음 장을 보내기까지 기다리는 시간입니다. 두 값 사이에서 매번 무작위로 정합니다.' },
  'set.breakShort': { title: '짧은 휴식', text: '정한 장 수를 만들 때마다 몇 초 쉽니다.' },
  'set.breakLong': { title: '긴 휴식', text: '정한 장 수를 만들 때마다 몇 분 쉽니다.' },
  'set.breakTimed': { title: '시간 휴식', text: '정한 시간 동안 생성할 때마다 몇 분 쉽니다.' },
  'set.jitter': { title: '간격 · 휴식 흔들기', text: '기다리는 시간을 매번 이 비율 안에서 늘리거나 줄여 일정하지 않게 합니다. 0이면 정한 값 그대로입니다.' },
  'set.daily': { title: '하루 최대 생성', text: '하루에 만들 장 수를 정합니다. 다 채우면 자정까지 기다렸다가 이어서 만듭니다.' },
  'set.basicDir': { title: '기본 저장 폴더', text: '메인에서 만든 이미지를 저장할 폴더입니다. 그 안에 날짜별 폴더를 만듭니다. 비우면 사진 폴더에 저장합니다.' },
  'set.saveFormat': { title: '저장 형식', text: 'PNG는 NovelAI가 준 원본 그대로이고, WebP는 용량이 작습니다. 둘 다 프롬프트 정보가 남습니다.' },
  'set.saveQuality': { title: 'WebP 품질', text: '높을수록 깨끗하고 파일이 커집니다. 100이면 무손실입니다.' },
  'set.stripMeta': {
    title: '메타데이터 지우기',
    text: '켜면 새로 만든 이미지 파일에 프롬프트·설정·시드를 남기지 않습니다. 앱 안의 메타데이터 보기는 계속 됩니다.'
  },
  'set.webpTransparent': {
    title: '투명 배경 이미지',
    text: '투명한 곳이 있는 이미지의 WebP 저장 방식입니다. 손실은 용량이 작지만 인페인트할 때 가장자리에 노이즈가 생길 수 있습니다. 무손실도 PNG보다는 작습니다.'
  },
  'set.exportMeta': { title: '내보낼 때 메타데이터 유지', text: '끄면 "다른 이름으로 저장"과 zip 저장을 할 때 프롬프트 정보를 지웁니다. 앱에 저장된 원본은 그대로입니다.' },
  'set.sceneDir': {
    title: '씬 저장 폴더',
    text: '씬 이미지 폴더입니다. 안에 프리셋·씬 이름으로 폴더를 만듭니다. 바꿀 때 기존 씬도 옮길지 고르고, 같은 구조의 기존 폴더를 고르면 그 안의 이미지도 씬에 들어옵니다.'
  },
  'set.mcpOn': { title: 'MCP 켜기', text: 'Claude 같은 AI 도구가 이 앱으로 이미지를 만들 수 있게 합니다. 이 PC 안에서만 연결됩니다.' },
  'set.mcpPort': { title: '포트', text: 'AI 도구가 연결할 번호입니다. 다른 프로그램과 겹칠 때만 바꾸세요. 바꾸면 AI 도구의 설정도 바꿔야 합니다.' },
  'set.mcpPaid': { title: '유료 생성 허용', text: '켜면 AI 도구가 Anlas를 쓰는 생성도 할 수 있습니다. 끄면 무료 생성만 됩니다.' },
  'set.mcpCopy': { title: '복사', text: 'AI 도구에 붙여 넣을 수 있게 복사합니다. 키가 들어 있으면 다른 사람에게 보여 주지 마세요.' },
  'set.mcpShow': { title: '키 보기 · 숨기기', text: '접속 키를 보이거나 가립니다. 키는 비밀번호처럼 다루세요.' },
  'set.mcpNewKey': { title: '새 키 만들기', text: '접속 키를 바꿉니다. 예전 키로 연결한 AI 도구는 새 키를 넣어야 다시 연결됩니다.' },
  'set.autoUpdate': { title: '자동 업데이트', text: '새 버전을 찾으면 미리 받아 두었다가 앱을 끌 때 설치합니다.' },
  'set.checkUpdate': { title: '지금 확인', text: '새 버전이 있는지 바로 확인합니다. 설치한 앱에서만 됩니다.' },
  'set.installUpdate': { title: '다시 시작해 설치', text: '앱을 바로 끄고 새 버전을 설치합니다. 진행 중인 생성이 있으면 먼저 끝내세요.' },
  'set.releaseNotes': { title: '바뀐 내용 보기', text: '새 버전에서 무엇이 바뀌었는지 보여 줍니다.' },
  'set.backup': { title: '백업 만들기', text: '캐릭터, 조각, 프리셋, 설정 등을 ZIP 파일 하나로 저장합니다. 만든 이미지 파일과 토큰은 넣지 않습니다.' },
  'set.restore': { title: '백업에서 복원', text: '백업 ZIP으로 되돌립니다. 앱을 다시 시작할 때 바뀌고, 지금 데이터는 backups 폴더에 남겨 둡니다.' },
  'set.restoreNow': { title: '지금 다시 시작', text: '앱을 다시 시작하고 백업을 적용합니다.' },
  'set.restoreCancel': { title: '복원 취소', text: '백업을 적용하지 않고 지금 데이터를 그대로 씁니다.' },
  'set.diagnostics': { title: '진단 정보 내보내기', text: '문제가 생겼을 때 전달할 최근 오류와 환경 정보를 파일로 저장합니다. 토큰, 프롬프트, 이미지 경로는 넣지 않습니다.' },
  'set.nais3': { title: 'NAIS3 백업 고르기', text: 'NAIS3에서 내보낸 백업 파일을 고릅니다. 가져올 항목은 그다음에 고르고, 지금 데이터는 지우지 않습니다.' },
  'set.guide': { title: '처음 안내 다시 보기', text: '앱을 처음 켰을 때 나온 안내를 다시 엽니다.' }
})

export type HelpId = keyof typeof HELP

/** Attributes that give an element its help: `<button {...help('main.generate')}>`. */
export const help = (id: HelpId): { 'data-help': HelpId } => ({ 'data-help': id })
