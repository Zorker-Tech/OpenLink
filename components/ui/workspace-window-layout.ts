'use client'

import { createContext, type Ref } from 'react'
import type { WorkspaceNavigationRailProps } from '@/components/workspace-navigation'
import type { OpenLinkTheme } from '@/components/ui/theme-scope'

export type DesktopWindowLayoutMode = 'standard' | 'conversation'

export interface WorkspaceWindowNavigation {
  rail: WorkspaceNavigationRailProps
  theme?: OpenLinkTheme
  sidebar: { collapsed: boolean; toggle: () => void; ref: Ref<HTMLButtonElement> }
}

export const WorkspaceWindowLayout = createContext<{
  sidebar: boolean
  chat: HTMLElement | null
  mode: DesktopWindowLayoutMode
  setNavigation: (owner: symbol, navigation: WorkspaceWindowNavigation | null) => void
} | null>(null)
