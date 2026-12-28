import { parseTimestamp } from '@/lib/dates'
import { useState, useEffect } from 'react'
import { useNavigate } from 'react-router-dom'
import { Mail, Calendar, FileText, Star, FolderOpen } from 'lucide-react'
import { Card, CardContent } from '@/components/ui/card'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { getDocuments, getCategories } from '@/lib/api'
import { MAX_NAME_LENGTH, NAME_ERROR, useNameField } from '@/lib/useAccountProfile'
import { Skeleton } from '@/components/ui/skeleton'

export default function ProfilePage() {
  const navigate = useNavigate()
  const name = useNameField()
  const profile = name.profile
  const [editingName, setEditingName] = useState(false)
  const [stats, setStats] = useState({ docs: 0, folders: 0, favourites: 0 })

  useEffect(() => {
    // Fetch stats
    Promise.all([getDocuments(), getCategories()]).then(([docsData, cats]) => {
      const docs = Array.isArray(docsData?.documents) ? docsData.documents : []
      setStats({
        docs: docs.length,
        folders: Array.isArray(cats) ? cats.length : 0,
        favourites: docs.filter(d => d.is_favourite).length,
      })
    }).catch(() => {})
  }, [])

  function stopEditing() {
    name.reset()
    setEditingName(false)
  }

  async function saveName() {
    if (!name.changed || !name.value.trim()) stopEditing()
    else if (await name.save()) setEditingName(false)
  }

  if (!profile) {
    return (
      <div role="status" className="p-4 narrow:px-[16px] sm:p-8 max-w-2xl mx-auto h-full overflow-y-auto space-y-6">
        <h1 className="sr-only">Profile</h1>
        <span className="sr-only">Loading your profile…</span>
        {/* Shaped like the loaded page, card, stats and action, so nothing jumps when it loads (design review rounds 2 and 3). */}
        <div className="flex items-center gap-6 rounded-xl border p-8 max-sm:flex-col max-sm:items-start max-sm:gap-4 max-sm:p-5">
          <Skeleton className="size-20 shrink-0 rounded-full" />
          <div data-skeleton="name" className="flex-1 space-y-3 max-sm:w-full"><Skeleton className="h-7 w-48 max-w-full" /><Skeleton className="h-4 w-64 max-w-full" /><Skeleton className="h-4 w-40" /></div>
        </div>
        <div className="grid grid-cols-3 narrow:grid-cols-1 gap-4 max-sm:gap-2">
          {[0, 1, 2].map(i => <div key={i} data-skeleton="stat" className="space-y-2 rounded-xl border p-5 max-sm:p-3"><Skeleton className="h-7 w-10" /><Skeleton className="h-3 w-16 max-w-full" /></div>)}
        </div>
        <div data-skeleton="action" className="flex items-center justify-between gap-3 rounded-xl border p-6 max-sm:flex-col max-sm:items-start max-sm:p-5">
          <Skeleton className="h-4 w-64 max-w-full" /><Skeleton className="h-8 w-32" />
        </div>
      </div>
    )
  }

  return (
    <div className="p-4 narrow:px-[16px] sm:p-8 max-w-2xl mx-auto h-full overflow-y-auto space-y-6">
      {/* The page's one h1 is for assistive technology: the top bar (phone) and the name below (desktop) are what show. */}
      <h1 className="sr-only">Profile</h1>
      {/* Profile header */}
      <Card>
        <CardContent className="p-8 max-sm:p-5">
          {/* Below 640 px the avatar sits above the name and email, and keeps its circle (Revision 7). */}
          <div className="flex items-center gap-6 max-sm:flex-col max-sm:items-start max-sm:gap-4">
            <div aria-hidden="true" className="profile-avatar w-20 h-20 shrink-0 rounded-full bg-primary flex items-center justify-center text-primary-foreground text-2xl font-bold shadow-lg">
              {(profile.display_name || profile.email)[0].toUpperCase()}
            </div>
            <div className="min-w-0 flex-1 narrow:w-full">
              {editingName ? (
                <div className="flex narrow:flex-wrap items-center gap-2" onBlur={e => { if (!e.currentTarget.contains(e.relatedTarget)) void saveName() }}>
                  <Input
                    autoFocus
                    aria-label="Full name"
                    maxLength={MAX_NAME_LENGTH}
                    disabled={name.saving}
                    value={name.value}
                    onChange={e => name.setValue(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter') void saveName(); if (e.key === 'Escape') stopEditing() }}
                    placeholder="Your name"
                    className="h-7 py-0 text-lg font-semibold w-64 min-w-0 max-w-full max-lg:h-11"
                  />
                  {name.changed && (
                    <Button size="sm" className="h-7 text-xs max-lg:h-11" onClick={() => void saveName()} disabled={name.saving || !name.value.trim()}>
                      {name.saving ? '...' : 'Save'}
                    </Button>
                  )}
                </div>
              ) : (
                <h2
                  className="text-xl font-bold break-words cursor-pointer hover:text-primary transition-colors"
                  onClick={() => setEditingName(true)}
                >
                  {profile.display_name || 'Add your name'}
                </h2>
              )}
              {name.failed && <p role="alert" className="mt-2 text-sm text-destructive">{NAME_ERROR}</p>}
              <div className="flex items-center gap-4 mt-2 text-sm text-muted-foreground max-sm:flex-col max-sm:items-start max-sm:gap-1">
                <span className="flex min-w-0 items-center gap-1.5 break-all"><Mail size={13} className="shrink-0" /> {profile.email}</span>
                <span className="flex items-center gap-1.5"><Calendar size={13} /> Joined {parseTimestamp(profile.created_at).toLocaleDateString('en-IE', { month: 'long', year: 'numeric' })}</span>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Stats */}
      <div className="grid grid-cols-3 narrow:grid-cols-1 gap-4 max-sm:gap-2">
        <Card>
          <CardContent className="p-5 flex items-center gap-3 max-sm:p-3">
            <div className="w-10 h-10 shrink-0 rounded-lg bg-primary/[0.07] flex items-center justify-center max-sm:hidden">
              <FileText size={18} className="text-primary" />
            </div>
            <div>
              <p className="text-2xl font-bold">{stats.docs}</p>
              <p className="text-xs text-muted-foreground">Documents</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5 flex items-center gap-3 max-sm:p-3">
            <div className="w-10 h-10 shrink-0 rounded-lg bg-amber-500/10 flex items-center justify-center max-sm:hidden">
              <FolderOpen size={18} className="text-amber-600" />
            </div>
            <div>
              <p className="text-2xl font-bold">{stats.folders}</p>
              <p className="text-xs text-muted-foreground">Folders</p>
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="p-5 flex items-center gap-3 max-sm:p-3">
            <div className="w-10 h-10 shrink-0 rounded-lg bg-amber-500/10 flex items-center justify-center max-sm:hidden">
              <Star size={18} className="text-amber-500" />
            </div>
            <div>
              <p className="text-2xl font-bold">{stats.favourites}</p>
              <p className="text-xs text-muted-foreground">Favourites</p>
            </div>
          </CardContent>
        </Card>
      </div>

      {/* Quick actions */}
      <Card>
        <CardContent className="p-6 flex items-center justify-between gap-3 max-sm:p-5 max-sm:flex-col max-sm:items-start">
          <p className="text-sm text-muted-foreground">Manage security, 2FA, and account deletion</p>
          <Button variant="outline" size="sm" onClick={() => navigate('/app/settings')}>
            Account Settings
          </Button>
        </CardContent>
      </Card>
    </div>
  )
}
