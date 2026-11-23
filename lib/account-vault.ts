export type VaultLogin = {
  id: string
  name: string
  origin: string
  username: string
  updatedAt: number
  authorizedBotIds?: string[]
}

export type VaultBot = { id: string; name: string; workspaceName: string | null }
