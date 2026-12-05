import { help } from '../../help/content'
import { useEffect, useRef, useState } from 'react'
import { api } from '../../api'
import { ACCENT_THEMES, type AppSettings, type ThemeMode } from '@shared/settings'
import type { AccountResponse } from '@shared/api'
import { ImportNais3 } from './ImportNais3'
import { BackupSection } from './BackupSection'
import { AccountsSection } from './AccountsSection'
import { McpSection } from './McpSection'
import { UpdateSection } from './UpdateSection'
import { ImageMenuSection } from './ImageMenuSection'
import { ShortcutSection } from './ShortcutSection'
import { SceneFolderField } from './SceneFolderField'
import { openOnboarding } from '../../components/Onboarding'

interface Props {
  settings: AppSettings
  account: AccountResponse
}

/** The sections, in page order. */
const CONTENTS = [
  { id: 'set-account', label: 'NAI 계정' },
  { id: 'set-notify', label: '알림' },
  { id: 'set-look', label: '모양' },
  { id: 'set-menu', label: '우클릭 메뉴' },
  { id: 'set-keys', label: '단축키' },
  { id: 'set-generate', label: '생성' },
  { id: 'set-pace', label: '생성 속도' },
  { id: 'set-save', label: '저장' },
  { id: 'set-mcp', label: 'AI 도구 연결' },
  { id: 'set-update', label: '업데이트' },
  { id: 'set-backup', label: '백업' },
  { id: 'set-nais3', label: 'NAIS3 가져오기' }
]

/** Contents on the left: jumps to a section and shows which one is in view. */
function Contents({ page }: { page: React.RefObject<HTMLDivElement | null> }): React.JSX.Element {
  const [current, setCurrent] = useState(CONTENTS[0]!.id)
  useEffect(() => {
    const el = page.current
    if (!el) return
    const update = (): void => {
      const top = el.getBoundingClientRect().top + 60
      const passed = CONTENTS.filter((c) => (document.getElementById(c.id)?.getBoundingClientRect().top ?? Infinity) <= top)
      // The last sections are too short to reach the top; at the end of the page the last one counts.
      const atEnd = el.scrollTop > 0 && el.scrollTop + el.clientHeight >= el.scrollHeight - 2
      setCurrent((atEnd ? CONTENTS[CONTENTS.length - 1] : (passed[passed.length - 1] ?? CONTENTS[0]))!.id)
    }
    el.addEventListener('scroll', update, { passive: true })
    return () => el.removeEventListener('scroll', update)
  }, [page])
  return (
    <nav className="settings-nav" aria-label="설정 목차">
      {CONTENTS.map((c) => (
        <button
          key={c.id}
          className={current === c.id ? 'active' : ''}
          aria-current={current === c.id ? 'true' : undefined}
          onClick={() => document.getElementById(c.id)?.scrollIntoView({ behavior: 'smooth', block: 'start' })}
        >
          {c.label}
        </button>
      ))}
      <button {...help('set.guide')} className="nav-extra" onClick={openOnboarding}>
        처음 안내 다시 보기
      </button>
    </nav>
  )
}

const TOKEN_STATUS_TEXT: Record<AccountResponse['tokenStatus'], string> = {
  none: '등록된 토큰이 없습니다.',
  ok: '토큰이 암호화되어 저장되어 있습니다.',
  locked: 'OS 암호화를 쓸 수 없어 저장된 토큰을 읽지 못했습니다. 파일은 그대로 두었습니다.',
  corrupt: '저장된 토큰을 해독하지 못했습니다. 다시 등록하세요.'
}

/** One break rule: on/off, then "every A …, rest B …". */
function PacingRow(p: {
  helpId: 'set.breakShort' | 'set.breakLong' | 'set.breakTimed'
  label: string
  on: boolean
  onToggle: (v: boolean) => void
  text: [string, string, string]
  a: number
  b: number
  onA: (v: number) => void
  onB: (v: number) => void
}): React.JSX.Element {
  return (
    <div {...help(p.helpId)} className="row wrap pacing-row">
      <label className="check">
        <input type="checkbox" checked={p.on} onChange={(e) => p.onToggle(e.target.checked)} />
        <span>{p.label}</span>
      </label>
      <span className="muted">{p.text[0]}</span>
      <input type="number" min={1} className="num-input" value={p.a} disabled={!p.on} onChange={(e) => p.onA(Number(e.target.value))} />
      <span className="muted">{p.text[1]}</span>
      <input type="number" min={1} className="num-input" value={p.b} disabled={!p.on} onChange={(e) => p.onB(Number(e.target.value))} />
      <span className="muted">{p.text[2]}</span>
    </div>
  )
}

export function SettingsPage({ settings, account }: Props): React.JSX.Element {
  const [message, setMessage] = useState<string | null>(null)
  const page = useRef<HTMLDivElement>(null)

  const update = (patch: Partial<AppSettings>): void => {
    api.updateSettings(patch).catch((err: unknown) => setMessage(String(err)))
  }


  return (
    <div className="settings-layout">
      <Contents page={page} />
      <div className="settings" ref={page}>
        <div id="set-account">
          <AccountsSection account={account} settings={settings} onSettings={update} />
        </div>

        <section className="card" id="set-notify">
          <h2>알림</h2>
          <p className="muted">앱이 앞에 없을 때 Windows 알림으로 알려 줍니다.</p>
          <label {...help('set.notifyDone')} className="check">
            <input type="checkbox" checked={settings.notifyDone} onChange={(e) => update({ notifyDone: e.target.checked })} />
            <span>배치·예약 생성이 끝나면 알림</span>
          </label>
          <label {...help('set.notifyFail')} className="check">
            <input type="checkbox" checked={settings.notifyFail} onChange={(e) => update({ notifyFail: e.target.checked })} />
            <span>오류로 멈추면 알림</span>
          </label>
          <label {...help('set.notifySound')} className="check">
            <input type="checkbox" checked={settings.notifySound} onChange={(e) => update({ notifySound: e.target.checked })} />
            <span>알림 소리 내기</span>
          </label>
        </section>

        <section className="card" id="set-look">
          <h2>모양</h2>
          <label {...help('set.uiScale')} className="field">
            <span>화면 크기 {settings.uiScale}%</span>
            <input type="range" min={70} max={160} step={5} value={settings.uiScale} onChange={(e) => update({ uiScale: Number(e.target.value) })} />
          </label>
          <label {...help('set.promptFont')} className="field">
            <span>프롬프트 글자 크기 {settings.promptFontSize}px</span>
            <input type="range" min={10} max={22} value={settings.promptFontSize} onChange={(e) => update({ promptFontSize: Number(e.target.value) })} />
          </label>
          <label {...help('set.theme')} className="field">
            <span>색상 모드</span>
            <select value={settings.theme} onChange={(e) => update({ theme: e.target.value as ThemeMode })}>
              <option value="system">시스템</option>
              <option value="light">라이트</option>
              <option value="dark">다크</option>
            </select>
          </label>
          <label {...help('set.help')} className="check">
            <input type="checkbox" checked={settings.helpTips} onChange={(e) => update({ helpTips: e.target.checked })} />
            <span>마우스를 올리면 도움말 보기</span>
          </label>
          <div className="field">
            <span>색 테마</span>
            <div className="theme-swatches" role="radiogroup" aria-label="색 테마">
              {ACCENT_THEMES.map((t) => (
                <button
                  key={t.id}
                  role="radio"
                  aria-checked={settings.accentTheme === t.id}
                  data-accent={t.id}
                  className={settings.accentTheme === t.id ? 'theme-swatch on' : 'theme-swatch'}
                  onClick={() => update({ accentTheme: t.id })}
                  title={`${t.label}\n${t.note}`}
                >
                  <span className="theme-dot a1" />
                  <span className="theme-dot a2" />
                  <span>{t.label}</span>
                </button>
              ))}
            </div>
          </div>
        </section>

        <ImageMenuSection settings={settings} onSettings={update} />
        <ShortcutSection settings={settings} onSettings={update} />

        <section className="card" id="set-generate">
          <h2>생성</h2>
          <label {...help('set.freeOnly')} className="field check">
            <input
              type="checkbox"
              checked={settings.freeOnly}
              onChange={(e) => update({ freeOnly: e.target.checked })}
            />
            <span>무료가 아니면 보내지 않기 (Opus 무료 범위, V5 게이지)</span>
          </label>
          <label {...help('set.stream')} className="field check">
            <input
              type="checkbox"
              checked={settings.streamPreview}
              onChange={(e) => update({ streamPreview: e.target.checked })}
            />
            <span>생성 과정 미리보기</span>
          </label>
          <label {...help('set.notifyEach')} className="field check">
            <input type="checkbox" checked={settings.notifyEach} onChange={(e) => update({ notifyEach: e.target.checked })} />
            <span>
              생성 알림 <small className="muted">이미지가 1장 완성될 때마다 알림 (앱이 앞에 있으면 앱 안에, 아니면 Windows 알림으로)</small>
            </span>
          </label>
          <label {...help('set.duplicates')} className="field check">
            <input type="checkbox" checked={settings.blockDuplicates} onChange={(e) => update({ blockDuplicates: e.target.checked })} />
            <span>
              설정이 똑같은 이미지는 다시 만들지 않기{' '}
              <small className="muted">시드까지 모두 같을 때만 막습니다. 이 기능이 생긴 뒤에 만든 이미지와 비교하고, 지운 이미지는 빼고 봅니다.</small>
            </span>
          </label>
          <div {...help('set.delay')} className="field">
            <span>연속 생성 간격 (초)</span>
            <div className="row">
              <input
                type="number"
                min={0}
                step={0.5}
                value={settings.delayMinMs / 1000}
                onChange={(e) => update({ delayMinMs: Number(e.target.value) * 1000 })}
              />
              <span>~</span>
              <input
                type="number"
                min={0}
                step={0.5}
                value={settings.delayMaxMs / 1000}
                onChange={(e) => update({ delayMaxMs: Number(e.target.value) * 1000 })}
              />
            </div>
          </div>
        </section>

        <section className="card" id="set-pace">
          <h2>생성 속도</h2>
          <p className="muted">계속 생성할 때 사람처럼 쉬어 가게 합니다. 여러 휴식이 같은 때 겹치면 가장 긴 것 하나만 적용합니다.</p>
          <PacingRow
            helpId="set.breakShort"
            label="짧은 휴식"
            on={settings.breakShortOn}
            onToggle={(v) => update({ breakShortOn: v })}
            text={['매', '장마다', '초 쉬기']}
            a={settings.breakShortEvery}
            b={settings.breakShortSec}
            onA={(v) => update({ breakShortEvery: v })}
            onB={(v) => update({ breakShortSec: v })}
          />
          <PacingRow
            helpId="set.breakLong"
            label="긴 휴식"
            on={settings.breakLongOn}
            onToggle={(v) => update({ breakLongOn: v })}
            text={['매', '장마다', '분 쉬기']}
            a={settings.breakLongEvery}
            b={settings.breakLongMin}
            onA={(v) => update({ breakLongEvery: v })}
            onB={(v) => update({ breakLongMin: v })}
          />
          <PacingRow
            helpId="set.breakTimed"
            label="시간 휴식"
            on={settings.breakTimedOn}
            onToggle={(v) => update({ breakTimedOn: v })}
            text={['생성', '분마다', '분 쉬기']}
            a={settings.breakTimedEveryMin}
            b={settings.breakTimedMin}
            onA={(v) => update({ breakTimedEveryMin: v })}
            onB={(v) => update({ breakTimedMin: v })}
          />
          <label {...help('set.jitter')} className="field">
            <span>간격·휴식 흔들기 ±{settings.delayJitterPct}% (0이면 정해진 값 그대로)</span>
            <input type="range" min={0} max={90} value={settings.delayJitterPct} onChange={(e) => update({ delayJitterPct: Number(e.target.value) })} />
          </label>
          <div {...help('set.daily')} className="row wrap">
            <label className="check">
              <input type="checkbox" checked={settings.dailyLimitOn} onChange={(e) => update({ dailyLimitOn: e.target.checked })} />
              <span>하루 최대 생성</span>
            </label>
            <input
              type="number"
              min={1}
              className="num-input"
              value={settings.dailyLimit}
              disabled={!settings.dailyLimitOn}
              onChange={(e) => update({ dailyLimit: Number(e.target.value) })}
            />
            <span>장 (닿으면 자정까지 기다렸다가 이어서 생성)</span>
          </div>
          <small className="muted">휴식 중에는 생성 영역 아래에 남은 시간과 "건너뛰기"가 보입니다.</small>
        </section>

        <section className="card" id="set-save">
          <h2>저장</h2>
          <label {...help('set.basicDir')} className="field">
            <span>기본 저장 폴더</span>
            <input
              value={settings.basicSaveDir}
              placeholder="비우면 사진\BABUForge\basic"
              onChange={(e) => update({ basicSaveDir: e.target.value })}
            />
          </label>
          <label {...help('set.saveFormat')} className="field">
            <span>생성 이미지 저장 형식</span>
            <select value={settings.saveFormat} onChange={(e) => update({ saveFormat: e.target.value as 'png' | 'webp' })}>
              <option value="png">PNG (NovelAI 원본 그대로)</option>
              <option value="webp">WebP (용량 작음, 메타데이터는 EXIF에 보관)</option>
            </select>
          </label>
          {settings.saveFormat === 'webp' && (
            <label {...help('set.saveQuality')} className="field">
              <span>WebP 품질 {settings.saveQuality}{settings.saveQuality >= 100 ? ' (무손실)' : ''}</span>
              <input type="range" min={50} max={100} value={settings.saveQuality} onChange={(e) => update({ saveQuality: Number(e.target.value) })} />
            </label>
          )}
          {settings.saveFormat === 'webp' && settings.saveQuality < 100 && (
            <label {...help('set.webpTransparent')} className="field">
              <span>투명 배경 이미지</span>
              <select value={settings.webpTransparentLossless ? 'lossless' : 'lossy'} onChange={(e) => update({ webpTransparentLossless: e.target.value === 'lossless' })}>
                <option value="lossless">무손실로 저장 (추천)</option>
                <option value="lossy">위 품질로 손실 저장</option>
              </select>
              <small className="muted">
                {settings.webpTransparentLossless
                  ? '투명한 부분이 있는 이미지만 무손실 WebP로 저장합니다. 일반 이미지보다 크지만 PNG보다는 작고, 인페인트해도 가장자리가 깨끗합니다.'
                  : '용량은 줄지만, 이 이미지로 인페인트하면 투명한 가장자리에 색 노이즈가 생길 수 있습니다.'}
              </small>
            </label>
          )}
          <label {...help('set.stripMeta')} className="field check">
            <input type="checkbox" checked={settings.stripMetadata} onChange={(e) => update({ stripMetadata: e.target.checked })} />
            <span>생성한 이미지에서 메타데이터(프롬프트·설정·시드) 지우기</span>
          </label>
          {settings.stripMetadata && (
            <small className="muted">
              파일에는 생성 정보가 남지 않습니다(PNG 글 정보, WebP EXIF, 알파 채널에 숨긴 정보 모두). 앱의 "메타데이터 보기"는 앱이 따로
              보관한 정보로 계속 볼 수 있지만, 파일을 다른 곳에 올리거나 NovelAI에 넣으면 프롬프트를 읽을 수 없습니다. 켜기 전에 만든
              이미지는 바뀌지 않습니다.
            </small>
          )}
          <label {...help('set.exportMeta')} className="field check">
            <input type="checkbox" checked={settings.exportKeepMeta} onChange={(e) => update({ exportKeepMeta: e.target.checked })} />
            <span>내보낼 때 메타데이터(프롬프트·설정) 유지 — "다른 이름으로 저장", zip 저장에 적용</span>
          </label>
          <div {...help('set.sceneDir')}>
            <SceneFolderField value={settings.sceneSaveDir} />
          </div>
        </section>
        <div id="set-mcp">
          <McpSection settings={settings} onSettings={update} />
        </div>
        <div id="set-update">
          <UpdateSection settings={settings} onSettings={update} />
        </div>
        <div id="set-backup">
          <BackupSection />
        </div>
        <div id="set-nais3">
          <ImportNais3 />
        </div>
      </div>
    </div>
  )
}
