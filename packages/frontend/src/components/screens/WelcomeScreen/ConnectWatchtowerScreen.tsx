import React, { useRef, useState } from 'react'
import classNames from 'classnames'
import { BackendRemote } from '../../../backend-com'
import { selectedAccountId } from '../../../ScreenController'
import { runtime } from '@deltachat-desktop/runtime-interface'
import {
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  FooterActionButton,
  FooterActions,
} from '../../Dialog'
import { QrReader } from '../../QrReader'
import { DeltaInput } from '../../Login-Styles'
import ProfileImageSelector from '../../dialogs/EditProfileDialog/ProfileImageSelector'
import useTranslationFunction from '../../../hooks/useTranslationFunction'

import styles from './styles.module.scss'

type Phase = 'link' | 'code' | 'done' | 'error' | 'replace'

type ConfirmBody = {
  status: 'enrolled' | 'blocked'
  reason?: string
  chat_error?: string
}

function metadata(): string {
  return JSON.stringify({
    model: (navigator.userAgent || 'desktop').slice(0, 128),
    os: navigator.platform || 'desktop',
    os_version: '0',
    app_version: 'desktop',
    locale: navigator.language || 'en',
  })
}

function parseJson(raw: unknown): Record<string, unknown> {
  if (typeof raw === 'string') {
    return JSON.parse(raw) as Record<string, unknown>
  }
  return (raw ?? {}) as Record<string, unknown>
}

function logEnroll(step: string, detail?: unknown) {
  /* ignore-console-log */
  console.info('[watchtower-enroll]', step, detail ?? '')
}

function errorText(error: unknown): string {
  if (error instanceof Error) return error.message
  if (error && typeof error === 'object' && 'message' in error) {
    return String((error as { message: unknown }).message)
  }
  try {
    return JSON.stringify(error)
  } catch {
    return String(error)
  }
}

function rpcMethodMissing(error: unknown): boolean {
  const code =
    error && typeof error === 'object' && 'code' in error
      ? (error as { code: unknown }).code
      : undefined
  return (
    code === -32601 ||
    /method not found|unknown method|not a function/i.test(errorText(error))
  )
}

async function callCore(method: string, params: unknown[]): Promise<unknown> {
  logEnroll(`rpc ${method}`)
  try {
    return await BackendRemote.transport.request(method, params)
  } catch (error) {
    logEnroll(`rpc ${method} failed`, errorText(error))
    if (rpcMethodMissing(error)) {
      throw new Error(
        'The bundled Privitty core is too old for Watchtower. Update the app to a build with Watchtower support.',
        { cause: error }
      )
    }
    throw error
  }
}

async function requestEmailCode(
  link: string
): Promise<Record<string, unknown>> {
  return parseJson(await callCore('privitty_wt_enroll_start', [link]))
}

function describeLink(link: string): Record<string, unknown> {
  try {
    const url = new URL(link)
    const token = url.searchParams.get('t') ?? ''
    return {
      host: url.searchParams.get('wt'),
      tokenPrefix: token.slice(0, 6),
      tokenLength: token.length,
      ca: url.searchParams.get('ca'),
    }
  } catch (error) {
    return { parseError: errorText(error), length: link.length }
  }
}

export default function ConnectWatchtowerScreen({
  initialLink,
  onBack,
  onDone,
}: {
  initialLink?: string
  onBack: () => void
  onDone: () => void
}) {
  const tx = useTranslationFunction()
  const [link, setLink] = useState(initialLink ?? '')
  const [code, setCode] = useState('')
  const [displayname, setDisplayname] = useState('')
  const [profilePicture, setProfilePicture] = useState<string | null>(null)
  const [challengeId, setChallengeId] = useState('')
  const [hint, setHint] = useState(
    'Paste a privitty://enroll link, or scan its QR code.'
  )
  const [phase, setPhase] = useState<Phase>('link')
  const scanning = useRef(false)

  async function start(enrollLink?: string) {
    const value = (enrollLink ?? link).trim()
    logEnroll('start', describeLink(value))
    if (!value.toLowerCase().startsWith('privitty://enroll')) {
      setHint('Paste a privitty://enroll link, or scan its QR code.')
      setPhase('error')
      return
    }
    setLink(value)
    setPhase('link')
    setHint('Contacting Watchtower…')
    try {
      const started = await requestEmailCode(value)
      setChallengeId(String(started.challengeId ?? ''))
      const email = String(started.emailHint ?? '')
      logEnroll('email code requested', {
        challengeId: started.challengeId,
        emailHint: email,
      })
      setHint(
        email
          ? `Enter the code sent to ${email}`
          : 'Enter the code from your email.'
      )
      setPhase('code')
    } catch (error) {
      const text = errorText(error)
      /* ignore-console-log */
      console.error('[watchtower-enroll] start failed', text, error)
      logEnroll('start failed', text)
      setHint(text)
      setPhase('error')
    }
  }

  async function onScan(data: string) {
    const value = data.trim()
    logEnroll('qr', describeLink(value))
    if (!value || scanning.current || phase === 'code' || phase === 'done') {
      logEnroll('qr ignored', { empty: !value, phase })
      return
    }
    if (!value.toLowerCase().startsWith('privitty://enroll')) {
      setHint('That QR code is not a Watchtower invite.')
      setPhase('error')
      return
    }
    scanning.current = true
    try {
      await start(value)
    } finally {
      scanning.current = false
    }
  }

  async function requestConfirm(wrapping: string): Promise<ConfirmBody> {
    const raw = await callCore('privitty_wt_enroll_confirm', [
      selectedAccountId(),
      link.trim(),
      challengeId,
      code.trim(),
      metadata(),
      wrapping,
    ])
    return parseJson(raw) as ConfirmBody
  }

  async function confirm(replace = false) {
    const name = displayname.trim()
    if (!name) {
      setHint(tx('please_enter_name'))
      return
    }
    logEnroll('confirm', {
      challengeId,
      codeLength: code.trim().length,
      host: describeLink(link).host,
    })
    setHint('Confirming…')
    try {
      // The core publishes an invite link carrying the display name during
      // confirm, so the profile has to be saved first.
      await BackendRemote.rpc.setConfig(
        selectedAccountId(),
        'displayname',
        name
      )
      await BackendRemote.rpc.setConfig(
        selectedAccountId(),
        'selfavatar',
        profilePicture
      )
      const wrapping = replace
        ? await runtime.replaceWatchtowerWrappingKey()
        : await runtime.getWatchtowerWrappingKey()
      const body = await requestConfirm(wrapping)
      logEnroll('confirm done', body)
      // Cores before the display-name fix overwrite it with the chat
      // address prefix while configuring the relay account.
      await BackendRemote.rpc.setConfig(
        selectedAccountId(),
        'displayname',
        name
      )
      if (body.status === 'blocked') {
        window.dispatchEvent(
          new CustomEvent('watchtower-access-ended', {
            detail: { reason: String(body.reason ?? 'invalid') },
          })
        )
        setHint(`Access blocked: ${body.reason ?? 'device not permitted'}`)
        setPhase('error')
        return
      }
      if (body.chat_error) {
        setHint(
          `Enrolled. Chat setup needs the Watchtower chat relay: ${body.chat_error}`
        )
        setPhase('error')
        return
      }
      setPhase('done')
      setHint('Connected to Watchtower.')
      onDone()
    } catch (error) {
      const text = errorText(error)
      /* ignore-console-log */
      console.error('[watchtower-enroll] confirm failed', text, error)
      logEnroll('confirm failed', text)
      if (!replace && text.includes('unavailable')) {
        setHint(
          "This device's saved Watchtower key can't be opened. Try again after restarting the device. Reconnecting replaces the key, and other accounts connected on this device will have to reconnect too."
        )
        setPhase('replace')
        return
      }
      setHint(text)
      setPhase('error')
    }
  }

  return (
    <>
      <DialogHeader title='Connect to Watchtower' />
      <DialogBody>
        <DialogContent paddingTop>
          <p
            className={classNames(
              phase === 'error' ? styles.hintError : styles.hint
            )}
          >
            {hint}
          </p>
        </DialogContent>
        {phase !== 'code' && phase !== 'done' && phase !== 'replace' && (
          <div className={styles.qrReaderWrap}>
            <QrReader
              onScanSuccess={data => void onScan(data)}
              onError={message => setHint(message)}
            />
          </div>
        )}
        <DialogContent>
          {phase !== 'done' && phase !== 'replace' && (
            <DeltaInput
              id='watchtower-enroll-link'
              label='Invite link'
              placeholder='privitty://enroll?wt=…'
              value={link}
              onChange={(
                event: React.FormEvent<HTMLElement> &
                  React.ChangeEvent<HTMLInputElement>
              ) => setLink(event.target.value)}
            />
          )}
          {phase === 'code' && (
            <>
              <DeltaInput
                id='watchtower-email-code'
                label='Email code'
                placeholder='Enter the code from your email'
                value={code}
                onChange={(
                  event: React.FormEvent<HTMLElement> &
                    React.ChangeEvent<HTMLInputElement>
                ) => setCode(event.target.value)}
              />
              <p className={styles.explain}>
                {tx('set_name_and_avatar_explain')}
              </p>
              <div className={styles.profileSelector}>
                <ProfileImageSelector
                  displayName={displayname}
                  profilePicture={profilePicture}
                  setProfilePicture={setProfilePicture}
                />
              </div>
              <DeltaInput
                id='displayname'
                dataTestId='displayname-input'
                placeholder={tx('pref_your_name')}
                value={displayname}
                onChange={(
                  event: React.FormEvent<HTMLElement> &
                    React.ChangeEvent<HTMLInputElement>
                ) => setDisplayname(event.target.value)}
              />
            </>
          )}
        </DialogContent>
      </DialogBody>
      <DialogFooter>
        <FooterActions>
          <FooterActionButton onClick={onBack}>Back</FooterActionButton>
          {phase !== 'done' && phase !== 'code' && phase !== 'replace' && (
            <FooterActionButton styling='primary' onClick={() => void start()}>
              Send email code
            </FooterActionButton>
          )}
          {phase === 'code' && (
            <FooterActionButton
              styling='primary'
              onClick={() => void confirm()}
            >
              Confirm
            </FooterActionButton>
          )}
          {phase === 'replace' && (
            <>
              <FooterActionButton
                onClick={() => {
                  setHint('Enter the code from your email.')
                  setPhase('code')
                }}
              >
                Cancel
              </FooterActionButton>
              <FooterActionButton
                styling='primary'
                onClick={() => void confirm(true)}
              >
                Replace and reconnect
              </FooterActionButton>
            </>
          )}
          {phase === 'done' && (
            <FooterActionButton styling='primary' onClick={onDone}>
              Done
            </FooterActionButton>
          )}
        </FooterActions>
      </DialogFooter>
    </>
  )
}

export function WatchtowerStatusBody({
  status,
}: {
  status: Record<string, unknown> | null
}) {
  if (!status) return <p className={styles.hint}>Loading status…</p>
  const host = String(status.wt_url ?? '—')
  const expires = Number(status.expires_at ?? 0)
  const days = Number(status.days_left ?? 0)
  const end =
    expires > 0
      ? `${new Date(expires * 1000).toLocaleString()} (${days} days left)`
      : '—'
  const renewedAt = Number(status.last_renewal ?? 0)
  const renewed =
    renewedAt > 0 ? new Date(renewedAt * 1000).toLocaleString() : 'Not reported'
  const storage = String(status.key_storage ?? 'software')
  return (
    <div>
      <div className={styles.statusField}>
        <div className={styles.statusLabel}>Watchtower host</div>
        <div className={styles.statusValue}>{host}</div>
      </div>
      <div className={styles.statusField}>
        <div className={styles.statusLabel}>Licence end</div>
        <div className={styles.statusValue}>{end}</div>
      </div>
      <div className={styles.statusField}>
        <div className={styles.statusLabel}>Last renewal</div>
        <div className={styles.statusValue}>{renewed}</div>
      </div>
      <div className={styles.statusField}>
        <div className={styles.statusLabel}>Device key</div>
        <div className={styles.statusValue}>{deviceKeyText(storage)}</div>
      </div>
    </div>
  )
}

function deviceKeyText(storage: string): string {
  switch (storage) {
    case 'android-strongbox':
    case 'android-tee':
    case 'secure-enclave':
    case 'windows-tpm':
      return "Protected by this device's hardware"
    case 'android-software':
      return 'Protected by Android'
    default:
      return 'Encrypted file'
  }
}
