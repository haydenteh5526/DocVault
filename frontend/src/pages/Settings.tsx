import { parseTimestamp } from '@/lib/dates'
import { useId, useState, type FormEvent, type KeyboardEvent } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useQueryClient } from '@tanstack/react-query'
import { Settings as SettingsIcon, ShieldCheck, Trash2, Smartphone, Download, Home } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useAuth } from '@/lib/auth'
import {
  ApiError,
  addHousemate,
  confirm2FA,
  deleteAccount,
  disable2FA,
  exportDocuments,
  removeHousemate,
  saveHouseholdPreferences,
  setup2FA,
  type HouseholdPreferences,
} from '@/lib/api'
import { ASSISTANT_NAME } from '@/lib/assistant'
import { MAX_NAME_LENGTH, NAME_ERROR, useAccountProfile, useNameField } from '@/lib/useAccountProfile'
import { storeHousemates } from '@/lib/billSplit'
import { useHousemates } from '@/lib/housemates'
import { householdPreferencesKey, useHouseholdPreferences } from '@/lib/householdPreferences'
import { usePageSession } from '@/lib/session'
import { useToast } from '@/components/Toast'
import { useTheme } from '@/lib/theme'
import { usePhone } from '@/lib/useMediaQuery'

type Tab = 'general' | 'household' | 'account'

export default function Settings({ initialTab }: { initialTab?: Tab }) {
  const [searchParams] = useSearchParams()
  const [tab, setTab] = useState<Tab>(() => {
    if (initialTab) return initialTab
    const t = searchParams.get('tab')
    if (t === 'account' || t === 'household') return t
    return 'general'
  })

  const phone = usePhone()
  const sections: [Tab, string][] = [['general', 'General'], ['household', 'Household'], ['account', 'Account']]
  const content = <>
    {tab === 'general' && <GeneralSettings />}
    {tab === 'household' && <HouseholdSettings />}
    {tab === 'account' && <AccountSettings />}
  </>

  // Arrow keys, Home and End move between the tabs, and only the selected tab is in the Tab order (ARIA tab pattern).
  function onTabKey(e: KeyboardEvent<HTMLDivElement>) {
    const i = sections.findIndex(([id]) => id === tab)
    const next = { ArrowRight: i + 1, ArrowLeft: i - 1, Home: 0, End: sections.length - 1 }[e.key]
    if (next === undefined) return
    e.preventDefault()
    const id = sections[(next + sections.length) % sections.length][0]
    setTab(id)
    document.getElementById('settings-tab-' + id)?.focus()
  }

  // Below 1024 px the sidebar becomes a row of three tabs over one column, under the sheet's title, shown as Notifications shows its own.
  if (phone) return (
    <div className="flex h-full w-full flex-col">
      <p className="mb-4 px-4 narrow:px-[16px] font-semibold tracking-tight">Settings</p>
      <div role="tablist" aria-label="Settings sections" onKeyDown={onTabKey} className="mx-4 narrow:mx-[16px] grid shrink-0 grid-cols-3 gap-1 rounded-lg bg-muted/50 p-1">
        {sections.map(([id, label]) => (
          <button key={id} type="button" role="tab" id={'settings-tab-' + id} aria-selected={tab === id} aria-controls="settings-panel"
            tabIndex={tab === id ? 0 : -1} onClick={() => setTab(id)}
            className={`min-h-11 min-w-0 wrap-anywhere rounded-md text-sm narrow:text-[min(.625rem,5vw)] font-medium transition-colors ${tab === id ? 'bg-background text-foreground shadow-sm ring-1 ring-border' : 'text-muted-foreground'}`}>
            {label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="settings-panel" aria-labelledby={'settings-tab-' + tab} className="flex-1 overflow-auto p-4 narrow:px-[16px]">
        {content}
      </div>
    </div>
  )

  return (
    <div className="flex h-full w-full">
      {/* Settings sidebar */}
      <div className="w-56 shrink-0 border-r border-border/30 p-4">
        <p className="text-xs font-semibold text-muted-foreground uppercase tracking-wider px-3 mb-2">Settings</p>
        <nav className="space-y-0.5">
          <SettingsNavItem active={tab === 'general'} onClick={() => setTab('general')} icon={<SettingsIcon size={15} />} label="General" />
          <SettingsNavItem active={tab === 'household'} onClick={() => setTab('household')} icon={<Home size={15} />} label="Household" />
          <SettingsNavItem active={tab === 'account'} onClick={() => setTab('account')} icon={<ShieldCheck size={15} />} label="Account" />
        </nav>
      </div>

      {/* Settings content */}
      <div className="flex-1 overflow-auto p-8">
        <div className="max-w-2xl">
          {content}
        </div>
      </div>
    </div>
  )
}

function SettingsNavItem({ active, onClick, icon, label }: { active: boolean; onClick: () => void; icon: React.ReactNode; label: string }) {
  return (
    <button
      onClick={onClick}
      className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg text-sm font-medium transition-all duration-200 ${
        active ? 'bg-accent/80 text-foreground' : 'text-muted-foreground hover:text-foreground hover:bg-accent/40'
      }`}
    >
      {icon}
      {label}
    </button>
  )
}

function GeneralSettings() {
  const { toast } = useToast()
  const { mode, setPreference } = useTheme()
  const name = useNameField()
  const profile = name.profile
  const session = usePageSession()
  const [exporting, setExporting] = useState<'json' | 'csv' | null>(null)

  async function handleExport(format: 'json' | 'csv') {
    setExporting(format)
    try {
      await exportDocuments(format)
      if (!session.isCurrent()) return
      toast(`Exported your documents as ${format.toUpperCase()}`, 'success')
    } catch {
      if (!session.isCurrent()) return
      toast('Export failed. Please try again.', 'error')
    } finally {
      setExporting(null)
    }
  }

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-xl font-semibold tracking-tight max-lg:sr-only">General</h2>
        <p className="text-sm text-muted-foreground mt-1 max-lg:mt-0">Manage your profile and preferences</p>
      </div>

      {/* Profile section */}
      <section>
        <h3 className="text-sm font-semibold mb-4">Profile</h3>
        <div className="space-y-4">
          <div className="flex items-center justify-between max-lg:flex-col max-lg:items-start max-lg:gap-1.5">
            <span className="text-sm text-muted-foreground">Avatar</span>
            <div className="w-10 h-10 rounded-full bg-primary flex items-center justify-center text-primary-foreground text-sm font-bold shadow-sm">
              {(profile?.display_name || profile?.email || 'U')[0].toUpperCase()}
            </div>
          </div>

          <div className="flex items-center justify-between max-lg:flex-col max-lg:items-start max-lg:gap-1.5">
            <span className="text-sm text-muted-foreground">Full name</span>
            <div className="flex items-center gap-2 max-lg:w-full">
              <Input
                aria-label="Full name"
                maxLength={MAX_NAME_LENGTH}
                disabled={name.saving || !profile}
                value={name.value}
                onChange={e => name.setValue(e.target.value)}
                onKeyDown={e => { if (e.key === 'Enter') void name.save() }}
                placeholder="Your name"
                className="h-8 w-48 text-sm text-right max-lg:h-11 max-lg:w-full max-lg:flex-1 max-lg:text-left"
              />
              {name.changed && (
                <Button size="sm" className="h-8 text-xs max-lg:h-11" onClick={() => void name.save()} disabled={name.saving || !name.value.trim()}>
                  {name.saving ? '...' : 'Save'}
                </Button>
              )}
            </div>
          </div>

          {name.failed && <p role="alert" className="text-sm text-destructive lg:text-right">{NAME_ERROR}</p>}
          <div className="flex items-center justify-between max-lg:flex-col max-lg:items-start max-lg:gap-1.5">
            <span className="text-sm text-muted-foreground">Email</span>
            <span className="text-sm break-all">{profile?.email || '—'}</span>
          </div>

          <div className="flex items-center justify-between max-lg:flex-col max-lg:items-start max-lg:gap-1.5">
            <span className="text-sm text-muted-foreground">Joined</span>
            <span className="text-sm">{profile ? parseTimestamp(profile.created_at).toLocaleDateString('en-IE', { month: 'long', year: 'numeric' }) : '—'}</span>
          </div>
        </div>
      </section>

      <hr className="border-border/30 dark:border-border" />

      {/* Preferences section */}
      <section>
        <h3 className="text-sm font-semibold mb-4">Preferences</h3>
        <div className="space-y-4">
          <div className="flex items-center justify-between max-lg:flex-col max-lg:items-start max-lg:gap-1.5">
            <span className="text-sm text-muted-foreground">Appearance</span>
            <select aria-label="Appearance" value={mode} onChange={e => setPreference(e.target.value as typeof mode)} className="h-10 rounded-md border border-input bg-background px-2 max-lg:w-full">
              <option value="system">System</option><option value="light">Light</option><option value="dark">Dark</option>
            </select>
          </div>
        </div>
      </section>

      <hr className="border-border/30 dark:border-border" />

      {/* Data export section */}
      <section>
        <h3 className="text-sm font-semibold mb-1">Your data</h3>
        <p className="text-sm text-muted-foreground mb-4">Download a copy of all your documents — metadata and extracted text. Your data is never locked in.</p>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="sm" onClick={() => handleExport('json')} disabled={exporting !== null} aria-label="Export all documents as JSON">
            <Download size={14} className="mr-1.5" /> {exporting === 'json' ? 'Exporting…' : 'Export JSON'}
          </Button>
          <Button variant="outline" size="sm" onClick={() => handleExport('csv')} disabled={exporting !== null} aria-label="Export document list as CSV">
            <Download size={14} className="mr-1.5" /> {exporting === 'csv' ? 'Exporting…' : 'Export CSV'}
          </Button>
        </div>
      </section>
    </div>
  )
}

const MAX_LABEL_LENGTH = 40
const DAYS_MESSAGE = 'Enter a number of days from 0 to 60.'

function HouseholdSettings() {
  const preferences = useHouseholdPreferences()

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-xl font-semibold tracking-tight max-lg:sr-only">Household</h2>
        <p className="text-sm text-muted-foreground mt-1 max-lg:mt-0">Who you share bills with, and how {ASSISTANT_NAME} helps</p>
      </div>

      <HousemateList />

      <hr className="border-border/30 dark:border-border" />

      <section aria-labelledby="household-preferences-heading">
        <h3 id="household-preferences-heading" className="text-sm font-semibold mb-4">Reminders and splits</h3>
        {preferences.isError ? (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">Could not load your household settings.</p>
            <Button variant="outline" size="sm" onClick={() => void preferences.refetch()}>Try again</Button>
          </div>
        ) : preferences.data ? (
          <PreferencesForm initial={preferences.data} />
        ) : (
          <p className="text-sm text-muted-foreground">Loading your household settings…</p>
        )}
      </section>
    </div>
  )
}

function HousemateList() {
  const { accountId } = useAuth()
  const queryClient = useQueryClient()
  const housemates = useHousemates(true)
  const nameId = useId()
  const [newName, setNewName] = useState('')
  const [message, setMessage] = useState<string | null>(null)
  const [adding, setAdding] = useState(false)
  const [removing, setRemoving] = useState<string[]>([])

  async function add(event: FormEvent) {
    event.preventDefault()
    const label = newName.trim()
    if (!label) return setMessage('Enter a name.')
    if ([...label].length > MAX_LABEL_LENGTH) return setMessage('Use 40 characters or fewer.')
    setAdding(true)
    setMessage(null)
    try {
      const created = await addHousemate(label)
      storeHousemates(queryClient, accountId, list => [...list, created])
      setNewName('')
    } catch (error) {
      const code = error instanceof ApiError ? error.code : undefined
      setMessage(
        code === 'duplicate_label' ? 'That name is already in your list.'
          : code === 'too_many_housemates' ? 'You can save up to 12 housemates.'
            : 'Could not add that name. Try again.',
      )
    } finally {
      setAdding(false)
    }
  }

  async function remove(id: string) {
    if (removing.includes(id)) return
    setRemoving(ids => [...ids, id])
    setMessage(null)
    try {
      try {
        await removeHousemate(id)
      } catch (error) {
        // Already removed (in another tab, say): the list only needs to catch up.
        if (!(error instanceof ApiError && error.status === 404)) throw error
      }
      storeHousemates(queryClient, accountId, list => list.filter(h => h.id !== id))
    } catch {
      setMessage('Could not remove that name. Try again.')
    } finally {
      setRemoving(ids => ids.filter(other => other !== id))
    }
  }

  return (
    <section aria-labelledby="housemates-heading">
      <h3 id="housemates-heading" className="text-sm font-semibold mb-4">People you live with</h3>
      <div className="space-y-2">
        {housemates.isError && <p className="text-sm text-muted-foreground">Your housemates could not be loaded.</p>}
        {housemates.isPending && !housemates.isError && <p className="text-sm text-muted-foreground">Loading your housemates…</p>}
        {housemates.data?.length === 0 && <p className="text-sm text-muted-foreground">Add the people who share your bills.</p>}
        {housemates.data && housemates.data.length > 0 && (
          <ul className="divide-y">
            {housemates.data.map(h => (
              <li key={h.id} className="flex items-center justify-between py-2 text-sm">
                <span>{h.label}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  aria-label={`Remove ${h.label}`}
                  disabled={removing.includes(h.id)}
                  onClick={() => void remove(h.id)}
                >
                  Remove
                </Button>
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="mt-4 space-y-2">
        <label htmlFor={nameId} className="text-sm text-muted-foreground">Add a housemate</label>
        <form className="flex narrow:flex-wrap gap-2" onSubmit={add}>
          <Input id={nameId} value={newName} onChange={event => setNewName(event.target.value)} />
          <Button type="submit" size="sm" variant="outline" disabled={adding}>Add</Button>
        </form>
        {message && <p role="alert" className="text-sm text-destructive">{message}</p>}
      </div>
    </section>
  )
}

function PreferencesForm({ initial }: { initial: HouseholdPreferences }) {
  const { accountId } = useAuth()
  const queryClient = useQueryClient()
  const ids = { days: useId(), rule: useId(), routinesHelp: useId() }
  const [days, setDays] = useState(String(initial.reminder_days_before_due))
  const [rule, setRule] = useState(initial.default_split_rule)
  const [routines, setRoutines] = useState(initial.routines_enabled)
  const [saving, setSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  async function save(event: FormEvent) {
    event.preventDefault()
    setSaved(false)
    // Only a whole number can be sent; whether it is in range is the server's call.
    if (!/^\d+$/.test(days.trim())) return setError(DAYS_MESSAGE)
    setError(null)
    setSaving(true)
    try {
      await saveHouseholdPreferences({
        reminder_days_before_due: Number(days.trim()),
        default_split_rule: rule,
        routines_enabled: routines,
      })
      setSaved(true)
      await queryClient.invalidateQueries({ queryKey: householdPreferencesKey(accountId) })
    } catch (failure) {
      setError(failure instanceof ApiError && failure.status === 422 ? DAYS_MESSAGE : 'Could not save. Try again.')
    } finally {
      setSaving(false)
    }
  }

  return (
    <form className="space-y-5" noValidate onSubmit={save}>
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={ids.days} className="text-sm">Remind me before a bill is due</label>
        {/* The field and "days" stay together when the sentence wraps (design review round 4). */}
        <span className="flex items-center gap-2 whitespace-nowrap">
        <Input
          id={ids.days}
          type="number"
          min={0}
          max={60}
          step={1}
          inputMode="numeric"
          className="h-8 w-20 text-sm"
          value={days}
          onChange={event => { setDays(event.target.value); setSaved(false) }}
        />
        <span className="text-sm text-muted-foreground">days</span>
        </span>
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm">Usually split bills</legend>
        {([['equal', 'Equally'], ['days_home', 'By days at home']] as const).map(([value, label]) => (
          <label key={value} className="mr-4 inline-flex items-center gap-2 text-sm">
            <input
              type="radio"
              name={ids.rule}
              checked={rule === value}
              onChange={() => { setRule(value); setSaved(false) }}
            />
            {label}
          </label>
        ))}
      </fieldset>

      <div className="space-y-1">
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={routines}
            aria-describedby={ids.routinesHelp}
            onChange={event => { setRoutines(event.target.checked); setSaved(false) }}
          />
          Let {ASSISTANT_NAME} check my bills each morning
        </label>
        <p id={ids.routinesHelp} className="pl-6 text-sm text-muted-foreground">
          {ASSISTANT_NAME} proposes a reminder for bills due in the next two weeks. Nothing is saved until you approve it.
        </p>
      </div>

      <div className="flex items-center gap-3">
        <Button type="submit" size="sm" disabled={saving}>Save</Button>
        <p role="status" className="text-sm text-muted-foreground">{saved && 'Saved.'}</p>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
    </form>
  )
}

// Cancel reserves this label's space, so both use the same one.
const deleteLabel = <><Trash2 size={14} className="mr-1.5" /> Delete account</>

function AccountSettings() {
  const { logout } = useAuth()
  const navigate = useNavigate()
  const { toast } = useToast()
  const [qr, setQr] = useState<string | null>(null)
  const [secret, setSecret] = useState('')
  const { profile, applyChange, stillSignedIn } = useAccountProfile()
  const twoFAEnabled = profile.data?.two_factor_enabled
  // Wait for an answer from this visit. Later background reads must not replace what is on screen.
  const checking = profile.isPending || (profile.isFetching && (profile.isError || !profile.isFetchedAfterMount))
  const [code, setCode] = useState('')
  const [codeError, setCodeError] = useState('')
  const [busy, setBusy] = useState(false)
  const [factorError, setFactorError] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [deleteError, setDeleteError] = useState(false)

  async function handleSetup2FA() {
    setBusy(true)
    setFactorError('')
    setDeleteError(false)
    try {
      const data = await setup2FA()
      if (!stillSignedIn()) return
      setQr(data.qr_code)
      setSecret(data.secret)
      setCode('')
      setCodeError('')
    } catch {
      if (stillSignedIn()) setFactorError('Could not turn on two-factor sign-in. Try again.')
    } finally {
      setBusy(false)
    }
  }

  async function handleConfirm2FA() {
    setBusy(true)
    setCodeError('')
    setDeleteError(false)
    try {
      await confirm2FA(code)
      if (!await applyChange({ two_factor_enabled: true })) return
      setQr(null)
      setSecret('')
      setCode('')
      toast('Two-factor sign-in is on.')
    } catch (err) {
      if (!stillSignedIn()) return
      // A TypeError is the browser's own "Failed to fetch", not a message for the owner.
      setCodeError(err instanceof Error && !(err instanceof TypeError) ? err.message : 'Could not turn on two-factor sign-in. Try again.')
    } finally {
      setBusy(false)
    }
  }

  async function handleDisable2FA() {
    setBusy(true)
    setFactorError('')
    setDeleteError(false)
    try {
      await disable2FA()
      if (!await applyChange({ two_factor_enabled: false })) return
      toast('2FA disabled')
    } catch {
      if (stillSignedIn()) setFactorError('Could not turn off two-factor sign-in. Try again.')
    } finally {
      setBusy(false)
    }
  }

  async function handleDeleteAccount() {
    setBusy(true)
    setDeleteError(false)
    setFactorError('')
    setCodeError('')
    try {
      await deleteAccount()
    } catch {
      if (stillSignedIn()) setDeleteError(true)
      setBusy(false)
      return
    }
    // The deleted account may no longer be the one signed in here.
    if (!stillSignedIn()) return
    logout()
    navigate('/')
  }

  return (
    <div className="space-y-8">
      <div>
        <h2 className="text-xl font-semibold tracking-tight max-lg:sr-only">Account</h2>
        <p className="text-sm text-muted-foreground mt-1 max-lg:mt-0">Security and account management</p>
      </div>

      {/* 2FA section */}
      <section>
        <h3 className="text-sm font-semibold mb-4">Two-Factor Authentication</h3>
        {qr ? (
          <div className="space-y-4">
            <div className="flex flex-col items-center gap-3 py-4">
              <img src={qr} alt="2FA QR Code" className="w-40 h-40 rounded-lg border" />
              <p className="text-xs text-muted-foreground">Scan with your authenticator app, then enter the code it shows.</p>
              <code className="max-w-full break-all text-xs bg-muted px-3 py-1.5 rounded-md select-all">{secret}</code>
            </div>
            <div className="space-y-2">
              <label htmlFor="totp-code" className="text-sm font-medium">Code from your authenticator app</label>
              <Input
                id="totp-code"
                value={code}
                onChange={e => setCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={6}
                placeholder="123456"
                aria-describedby={codeError ? 'totp-code-error' : undefined}
              />
              {codeError && <p id="totp-code-error" role="alert" className="text-sm text-destructive">{codeError}</p>}
            </div>
            <Button onClick={handleConfirm2FA} disabled={code.length !== 6 || busy} className="max-lg:min-h-11 bg-primary border-0 text-primary-foreground">
              Turn on 2FA
            </Button>
          </div>
        ) : checking ? (
          <p role="status" className="text-sm text-muted-foreground">Checking two-factor sign-in…</p>
        ) : profile.isError || typeof twoFAEnabled !== 'boolean' ? (
          <div className="space-y-3">
            <p role="alert" className="text-sm text-destructive">Could not check two-factor sign-in.</p>
            <Button variant="outline" size="sm" className="max-lg:min-h-11" disabled={busy} onClick={() => void profile.refetch()}>Try again</Button>
          </div>
        ) : twoFAEnabled ? (
          <div className="space-y-4">
            <div className="flex items-center gap-2 text-sm text-green-700 dark:text-green-400 bg-green-50 dark:bg-green-950/30 rounded-lg p-3">
              <ShieldCheck size={16} /> 2FA is enabled
            </div>
            <Button variant="outline" size="sm" className="max-lg:min-h-11" disabled={busy} onClick={handleDisable2FA}>Disable 2FA</Button>
          </div>
        ) : (
          <div>
            <p className="text-sm text-muted-foreground mb-4">
              Add an extra layer of security with an authenticator app like Google Authenticator or Authy.
            </p>
            <Button onClick={handleSetup2FA} disabled={busy} className="max-lg:min-h-11 bg-primary border-0 text-primary-foreground">
              <Smartphone size={15} className="mr-1.5" /> Enable 2FA
            </Button>
          </div>
        )}
        {factorError && <p role="alert" className="mt-3 text-sm text-destructive">{factorError}</p>}
      </section>

      <hr className="border-border/30 dark:border-border" />

      {/* Danger zone */}
      <section>
        <h3 className="text-sm font-semibold mb-4 text-destructive">Danger Zone</h3>
        <p className="text-sm text-muted-foreground mb-4">
          Permanently delete your account and all documents. This cannot be undone.
        </p>
        {!confirmDelete ? (
          <Button variant="outline" size="sm" disabled={busy} className="max-lg:min-h-11 border-destructive/40 text-destructive hover:bg-destructive/5" onClick={() => setConfirmDelete(true)}>
            {deleteLabel}
          </Button>
        ) : (
          // Cancel covers the place Delete account had: it keeps that label's space unseen, so it is as wide at any font
          // size and a second click there can never land on the red button. The rest of a double click does nothing.
          <div className="flex flex-wrap items-center gap-3">
            <Button disabled={busy} className="max-lg:min-h-11" variant="outline" size="sm" onClick={e => { if (e.detail < 2) { setConfirmDelete(false); setDeleteError(false) } }}>
              <span className="grid justify-items-center">
                <span aria-hidden="true" className="invisible col-start-1 row-start-1 inline-flex items-center gap-2">{deleteLabel}</span>
                <span className="col-start-1 row-start-1">Cancel</span>
              </span>
            </Button>
            <Button disabled={busy} size="sm" className="max-lg:min-h-11 border-0 bg-destructive text-white hover:bg-destructive/90 dark:text-background" onClick={e => { if (e.detail < 2) void handleDeleteAccount() }}>Yes, delete everything</Button>
          </div>
        )}
        {deleteError && <p role="alert" className="mt-3 text-sm text-destructive">Could not delete your account. Some files may already be gone. Try again.</p>}
      </section>
    </div>
  )
}
