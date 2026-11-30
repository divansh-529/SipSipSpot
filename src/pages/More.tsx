import { Link } from 'react-router-dom'
import { ChevronRight, LogOut } from 'lucide-react'
import { supabase } from '@/lib/supabase'
import { useMe } from '@/hooks/useAuth'
import { useNavItems } from '@/components/Layout'
import { Card } from '@/components/ui'

export default function More() {
  const { profile } = useMe()
  const items = useNavItems().filter(n => n.to !== '/')
  return (
    <div className="mx-auto max-w-xl">
      <h1 className="mb-1 text-xl font-semibold">More</h1>
      <p className="mb-4 text-sm text-stone-500">Signed in as {profile.full_name}</p>
      <Card className="divide-y divide-stone-100">
        {items.map(l => (
          <Link key={l.to} to={l.to} className="flex items-center gap-3 px-4 py-3.5 active:bg-stone-50">
            <l.icon className="size-5 text-brand-600" />
            <span className="flex-1 font-medium">{l.label}</span>
            <ChevronRight className="size-4 text-stone-400" />
          </Link>
        ))}
        <button onClick={() => supabase.auth.signOut()} className="flex w-full items-center gap-3 px-4 py-3.5 text-left text-red-600">
          <LogOut className="size-5" /> <span className="font-medium">Sign out</span>
        </button>
      </Card>
    </div>
  )
}
