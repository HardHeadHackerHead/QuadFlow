/**
 * The chat's appearance: the plugin settings (`ctx.settings`) and the host's light/dark mode
 * (`ctx.ui.theme`), as CSS variables + data attributes for the chat root, live (no reload).
 */
import { createContext, useContext, useEffect, useMemo, useState, type CSSProperties } from 'react'
import type { PluginContext } from '@quadflow/plugin-api'
import { DEFAULT_SETTINGS, normalizeSettings, settingsToAttrs, settingsToCssVars, type ChatSettings, type Mode } from './settings'

/** The current settings for rows that change behaviour (thinking, tool groups). */
export const ChatSettingsContext = createContext<ChatSettings>(DEFAULT_SETTINGS)
export const useChatSettings = () => useContext(ChatSettingsContext)

function readSettings(ctx: PluginContext): ChatSettings {
  try {
    return normalizeSettings(ctx.settings?.getAll() as Record<string, unknown> | undefined)
  } catch {
    return DEFAULT_SETTINGS
  }
}

function readMode(ctx: PluginContext): Mode {
  try {
    return ctx.ui?.theme().mode === 'light' ? 'light' : 'dark'
  } catch {
    return 'dark'
  }
}

export interface ChatLook {
  settings: ChatSettings
  mode: Mode
  style: CSSProperties
  attrs: Record<string, string>
}

export function useChatLook(ctx: PluginContext): ChatLook {
  const [settings, setSettings] = useState(() => readSettings(ctx))
  const [mode, setMode] = useState<Mode>(() => readMode(ctx))
  useEffect(() => {
    setSettings(readSettings(ctx))
    setMode(readMode(ctx))
    const subs: (() => void)[] = []
    try {
      subs.push(ctx.settings.onDidChange(() => setSettings(readSettings(ctx))))
    } catch {
      /* no settings api */
    }
    try {
      subs.push(ctx.ui.onThemeChange((t) => setMode(t.mode === 'light' ? 'light' : 'dark')))
    } catch {
      /* no theme api */
    }
    return () => subs.forEach((off) => off())
  }, [ctx])
  return useMemo(
    () => ({
      settings,
      mode,
      style: settingsToCssVars(settings, mode) as CSSProperties,
      attrs: { ...settingsToAttrs(settings), 'data-ac-mode': mode },
    }),
    [settings, mode],
  )
}
