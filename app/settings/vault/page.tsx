import { AccountVaultPanel } from '@/components/settings/account-vault-panel'
import { createClient } from '@/utils/supabase/server'
import { redirect } from 'next/navigation'

export default async function AccountVaultPage() {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) redirect('/login?next=/settings/vault')
  return <AccountVaultPanel />
}
