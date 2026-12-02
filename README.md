# BABUForge

NovelAI 이미지 생성을 위한 Windows 데스크톱 작업대입니다. 프롬프트 작성, 씬별 예약 생성, 인페인팅과 편집, 결과 정리까지 한 프로그램에서 합니다.

> BABUForge는 NovelAI와 관계없는 비공식 프로그램입니다. 사용하려면 NovelAI 계정과 구독이 필요하고, 이미지 생성은 NovelAI의 약관을 따릅니다.

## 주요 기능

- **메인**: 프롬프트와 파라미터, 캐릭터 카드와 위치 지정, 바이브 트랜스퍼와 참조 이미지, 1장 또는 여러 장 생성, 히스토리
- **씬**: 프리셋 하나에 씬 카드 여러 장을 두고 씬마다 정해진 장수를 예약 생성
- **편집기**: 인페인팅, 세부 인페인트, 디렉터 도구, 레이어가 있는 그리기, 업스케일
- **라이브러리**: 만든 이미지를 출처, 날짜, 캐릭터, 즐겨찾기로 찾고 메타데이터 보기
- **그 밖에**: 여러 계정 교대 생성, 생성 간격 조절, 태그 자동 완성과 토큰 수 표시, 단축키 설정, 마우스를 올리면 뜨는 도움말, NAIS3 백업 가져오기, MCP로 AI 도구 연결, 자동 업데이트

## 설치

[Releases](https://github.com/eungaeung/BABUForge/releases)에서 `BABUForge-Setup-<버전>.exe`를 받아 실행합니다. 관리자 권한 없이 사용자 계정에 설치됩니다.

- 설치 파일에 코드 서명이 없어서 Windows SmartScreen 경고가 뜰 수 있습니다. "추가 정보 › 실행"을 누르면 설치됩니다.
- 설치한 앱은 켤 때와 6시간마다 새 버전을 확인하고, 찾으면 받아 두었다가 끌 때 설치합니다. 설정 › 업데이트에서 끌 수 있습니다.

## 데이터와 개인 정보

- 설정, 이미지 기록, NovelAI 토큰은 이 PC의 `%APPDATA%\BABUForge`에만 저장됩니다. 지우거나 업데이트해도 남습니다.
- 앱이 연결하는 곳은 NovelAI(이미지 생성과 구독 확인), GitHub Releases(업데이트 확인), 그리고 업스케일 엔진이나 추가 모델을 받겠다고 했을 때의 GitHub뿐입니다.
- 프롬프트의 토큰 수는 앱에 들어 있는 토크나이저로 PC에서 셉니다.

## 직접 빌드하기

Windows와 Node.js 24 이상이 필요합니다.

```powershell
npm ci
npm run dev        # 개발 실행. 데이터는 프로젝트의 .devdata 폴더에 저장됩니다.
npm run typecheck  # 타입 검사
npm test           # 단위 테스트
npm run test:ui    # 앱을 빌드해서 화면을 실제로 조작하는 테스트
npm run dist       # 설치 파일 만들기 (dist\BABUForge-Setup-<버전>.exe)
```

- 화면 테스트는 NovelAI와 바깥 주소를 모두 막고 가짜 응답을 씁니다(`tests/ui/fake-outside.cjs`). 실제 계정이나 토큰은 쓰지 않습니다.
- 앱에 들어가는 토크나이저와 태그 목록은 `resources/`에 있습니다. 출처와 라이선스는 `resources/NOTICE.md`에 있고, `scripts/fetch-resources.mjs`와 `scripts/fetch-danbooru-tags.mjs`로 다시 만들 수 있습니다.

### 구조

| 폴더 | 내용 |
|---|---|
| `src/main` | Electron 메인 프로세스: 창, 업데이트, 앱 안 서버 시작 |
| `src/core` | 앱 안 서버(Hono, 127.0.0.1): DB(node:sqlite), NovelAI 요청, 생성 큐, 이미지 처리(sharp) |
| `src/renderer` | 화면(React) |
| `src/shared` | 양쪽이 같이 쓰는 타입과 규칙: NovelAI 요청 형식, 설정, 단축키 |
| `tests` | 단위 테스트(vitest)와 `tests/ui`의 화면 테스트(Playwright로 Electron 조작) |

## 기여

버그 제보와 제안은 [Issues](https://github.com/eungaeung/BABUForge/issues)에 남겨 주세요. Pull Request를 보내면 그 코드는 이 저장소와 같은 GPL-3.0-or-later로 배포하는 데 동의한 것으로 봅니다. 보내기 전에 `npm run typecheck`와 `npm test`가 통과하는지 확인해 주세요.

## 라이선스

Copyright © 2026 eungaeung

이 프로그램은 자유 소프트웨어입니다. 자유 소프트웨어 재단이 발표한 GNU General Public License 3판 또는 (원하는 경우) 그 이후 판에 따라 다시 배포하거나 고칠 수 있습니다. 이 프로그램은 유용하기를 바라며 배포되지만, 상품성이나 특정 목적 적합성에 대한 묵시적 보증을 포함해 **어떤 보증도 하지 않습니다.** 자세한 내용은 [LICENSE](LICENSE)를 보세요.

함께 배포하는 글꼴, 아이콘, 토크나이저, 태그 목록, 이미지 라이브러리의 라이선스는 [resources/NOTICE.md](resources/NOTICE.md)에 있습니다.
