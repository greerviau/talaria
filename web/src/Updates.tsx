import { Download, RefreshCw } from 'lucide-react'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, errorText, post, RequestError } from './api.ts'

const phases = {
  queued: 'Update queued',
  downloading: 'Downloading update',
  verifying: 'Verifying update',
  installing: 'Installing update',
  checking: 'Checking service health',
  'rolling-back': 'Restoring previous version',
  succeeded: 'Update installed',
  'rolled-back': 'Update rolled back',
  failed: 'Update failed',
  'recovery-failed': 'Recovery failed. Manual maintenance required.',
}

type Release = {
  review: string
  version: string
  notes: string
  compatible: boolean
  restartGateway: boolean
}
type Job = { id: string; version: string; phase: keyof typeof phases; message?: string }
type Status = {
  installed: string
  enabled: boolean
  checkedAt?: number
  stale?: boolean
  error?: string
  latest?: Release
  job?: Job
}

function active(job?: Job) {
  return job && !['succeeded', 'rolled-back', 'failed', 'recovery-failed'].includes(job.phase)
}

type Action = 'open' | 'poll' | 'check' | { review: string; version: string; password: string }

function candidate(status?: Status) {
  const release = status?.latest
  if (release && release.version.localeCompare(status.installed, 'en', { numeric: true }) > 0)
    return release
}

function installable(status: Status) {
  return (
    status.enabled &&
    candidate(status)?.compatible &&
    !status.stale &&
    !active(status.job) &&
    status.job?.phase !== 'recovery-failed'
  )
}

function useUpdates() {
  const [status, setStatus] = useState<Status>()
  const [busy, setBusy] = useState(false)
  const [reconnecting, setReconnecting] = useState(false)
  const [error, setError] = useState('')
  const [review, setReview] = useState<Release>()
  const pending = useRef<{ poll: boolean } | null>(null)
  const request = useCallback(async (action: Action) => {
    // A user action can supersede a status poll. Never overlap polls or replay an install.
    if (pending.current && (action === 'poll' || !pending.current.poll)) return
    const current = { poll: action === 'poll' }
    pending.current = current
    if (action !== 'poll') {
      setBusy(true)
      setError('')
    }
    try {
      let next: Status
      if (typeof action === 'object') next = await post<Status>('/updates/install', action)
      else if (action === 'check') next = await post<Status>('/updates/check', { force: true })
      else {
        next = await api<Status>('/updates', { signal: AbortSignal.timeout(5000) })
        if (current !== pending.current) return
        if (action === 'open' && navigator.onLine && next.enabled && !active(next.job)) {
          setStatus(next)
          next = await post<Status>('/updates/check', { force: false })
        }
      }
      if (current !== pending.current) return
      setStatus(next)
      setReconnecting(false)
      setReview((release) =>
        installable(next) &&
        release?.review === next.latest?.review &&
        release?.restartGateway === next.latest?.restartGateway
          ? release
          : undefined,
      )
    } catch (err) {
      if (current !== pending.current) return
      if (err instanceof RequestError && (!err.transient || err.status === 429)) {
        setError(errorText(err))
        if (err.status === 409) {
          setReview(undefined)
          setStatus(undefined)
          try {
            const fresh = await api<Status>('/updates')
            if (current === pending.current) setStatus(fresh)
          } catch {
            setReconnecting(true)
          }
        }
      } else {
        setReconnecting(true)
        setReview(undefined)
      }
    } finally {
      if (current === pending.current) {
        pending.current = null
        setBusy(false)
      }
    }
  }, [])

  useEffect(() => {
    function offline() {
      setReconnecting(true)
      setReview(undefined)
    }
    void request('open')
    window.addEventListener('offline', offline)
    return () => {
      pending.current = null
      window.removeEventListener('offline', offline)
    }
  }, [request])

  const { job, enabled } = status ?? {}
  const running = active(job)
  useEffect(() => {
    if (busy || enabled === false) return
    function resume() {
      if (!document.hidden && navigator.onLine) void request('poll')
    }
    const timer = window.setInterval(resume, running || reconnecting ? 2000 : 15000)
    window.addEventListener('online', resume)
    document.addEventListener('visibilitychange', resume)
    return () => {
      clearInterval(timer)
      window.removeEventListener('online', resume)
      document.removeEventListener('visibilitychange', resume)
    }
  }, [busy, enabled, running, reconnecting, request])

  useEffect(() => {
    if (job?.phase === 'succeeded' || job?.phase === 'rolled-back') {
      void navigator.serviceWorker
        ?.getRegistration()
        .then((worker) => worker?.update())
        .catch(() => {})
    }
  }, [job?.phase])

  function select(release?: Release) {
    setReview(release)
    setError('')
  }
  return { status, busy, reconnecting, error, review, select, request, running }
}

export function Updates() {
  const { status, busy, reconnecting, error, review, select, request, running } = useUpdates()
  const { installed, latest, checkedAt, job, enabled, stale } = status ?? {}
  const available = candidate(status)
  const retry = job?.phase === 'failed' || job?.phase === 'rolled-back'
  return (
    <section className="updates" aria-labelledby="updates">
      <div className="flex">
        <h3 id="updates">Updates</h3>
        {enabled && !running && !review && (
          <button type="button" disabled={busy || reconnecting} onClick={() => request('check')}>
            <RefreshCw size={16} />
            {busy ? 'Checking...' : 'Check for updates'}
          </button>
        )}
      </div>
      {status && (
        <div className="versions flex">
          <div>
            Installed
            <strong>{installed === 'development' ? 'Development build' : installed}</strong>
          </div>
          {enabled && (
            <div>
              Latest stable<strong>{latest?.version ?? 'Unknown'}</strong>
            </div>
          )}
        </div>
      )}
      {enabled && (
        <small>
          {checkedAt
            ? `Last checked ${new Date(checkedAt).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' })}`
            : 'Never checked'}
        </small>
      )}
      {enabled && latest?.notes && (
        <div className="notes">
          <strong>Release notes</strong>
          <p>{latest.notes}</p>
        </div>
      )}
      <div role="status">
        {reconnecting
          ? 'Reconnecting...'
          : job && (
              <div className={retry || job.phase === 'recovery-failed' ? 'problem' : 'reason'}>
                {phases[job.phase]} ({job.version})
              </div>
            )}
        {job?.message && !reconnecting && <p>{job.message}</p>}
        {(stale || (reconnecting && latest)) && <p>Update information is stale.</p>}
        {available && !available.compatible && <p>Manual maintenance required for this release.</p>}
      </div>
      {(error || status?.error) && <p role="alert">{error || status?.error}</p>}
      {status &&
        latest &&
        installable(status) &&
        !reconnecting &&
        (review ? (
          <form
            onSubmit={(event) => {
              event.preventDefault()
              if (busy) return
              const form = event.currentTarget
              const password = String(new FormData(form).get('password'))
              form.reset()
              void request({ version: review.version, review: review.review, password })
            }}
          >
            <strong>Install Talaria {review.version}?</strong>
            <p>
              {review.restartGateway
                ? 'Talaria and the Hermes gateway will restart.'
                : 'Talaria will restart. The Hermes gateway will keep running.'}
            </p>
            <label>
              Talaria password
              <input
                type="password"
                name="password"
                autoComplete="current-password"
                required
                disabled={busy}
              />
            </label>
            <div className="choice">
              <button type="button" className="outline" disabled={busy} onClick={() => select()}>
                Cancel
              </button>
              <button type="submit" className="primary" disabled={busy}>
                {busy ? 'Starting...' : error ? 'Retry' : 'Confirm install'}
              </button>
            </div>
          </form>
        ) : (
          <button className="primary" type="button" disabled={busy} onClick={() => select(latest)}>
            <Download size={19} />
            {retry && job.version === latest.version ? 'Retry' : 'Install update'}
          </button>
        ))}
    </section>
  )
}
