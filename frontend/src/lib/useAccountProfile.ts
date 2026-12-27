import { useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { getProfile, updateProfile, type UserProfile } from '@/lib/api'
import { isCurrentAccount, useAuth } from '@/lib/auth'
import { useToast } from '@/components/Toast'

export const MAX_NAME_LENGTH = 100
export const NAME_ERROR = 'Could not save your name. Try again.'

/** The profile the sidebar and greeting also read, and a way to show a saved change in all of them at once. */
export function useAccountProfile() {
  const client = useQueryClient()
  const { accountId } = useAuth()
  const profile = useQuery({ queryKey: ['profile'], queryFn: getProfile, refetchOnMount: 'always', retry: false })

  /** True once the change shows everywhere. False, with nothing touched, if another account is signed in now. */
  async function applyChange(change: Partial<Pick<UserProfile, 'display_name' | 'two_factor_enabled'>>): Promise<boolean> {
    if (!isCurrentAccount(accountId)) return false
    await client.cancelQueries({ queryKey: ['profile'] })
    if (!isCurrentAccount(accountId)) return false
    client.setQueryData<UserProfile>(['profile'], current => current && { ...current, ...change })
    await client.invalidateQueries({ queryKey: ['profile'], refetchType: 'none' })
    return true
  }

  return { profile, applyChange, stillSignedIn: () => isCurrentAccount(accountId) }
}

/** The name field on Settings and Profile. A failed save keeps what was typed. */
export function useNameField() {
  const { toast } = useToast()
  const { profile: { data: profile }, applyChange, stillSignedIn } = useAccountProfile()
  const [draft, setDraft] = useState<string | null>(null)
  const [failed, setFailed] = useState(false)
  const [saving, setSaving] = useState(false)
  const value = draft ?? profile?.display_name ?? ''
  const changed = value !== (profile?.display_name || '')

  function setValue(next: string | null) {
    setDraft(next)
    setFailed(false)
  }

  /** True once the server has saved the name. */
  async function save(): Promise<boolean> {
    const name = value.trim()
    if (!name || saving || !profile) return false
    setSaving(true)
    setFailed(false)
    try {
      const saved = await updateProfile(name)
      if (!await applyChange({ display_name: saved.display_name })) return false
      setDraft(null)
      toast('Profile updated')
      return true
    } catch {
      if (stillSignedIn()) setFailed(true)
      return false
    } finally {
      setSaving(false)
    }
  }

  return { profile, value, setValue, reset: () => setValue(null), changed, failed, saving, save }
}
