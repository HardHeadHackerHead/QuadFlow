/** Small stroke icons for the composer and dock (16px grid, `currentColor`). */
import type { ReactNode } from 'react'

function Svg({ size = 16, children, fill }: { size?: number; children: ReactNode; fill?: boolean }) {
  return (
    <svg viewBox="0 0 16 16" width={size} height={size} aria-hidden fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      {children}
    </svg>
  )
}

export const IconPlus = () => (
  <Svg>
    <path d="M8 3v10M3 8h10" />
  </Svg>
)
export const IconArrowUp = () => (
  <Svg>
    <path d="M8 13V3.5M3.75 7.5 8 3.25l4.25 4.25" strokeWidth="1.9" />
  </Svg>
)
export const IconStop = () => (
  <Svg size={12} fill>
    <rect x="3" y="3" width="10" height="10" rx="2" />
  </Svg>
)
/** Queue: a list with an arrow into it. */
export const IconQueue = () => (
  <Svg>
    <path d="M2.5 4h7M2.5 8h5M2.5 12h7M11.5 6.5v6M9.5 10.5l2 2 2-2" />
  </Svg>
)
export const IconPaperclip = () => (
  <Svg>
    <path d="M13 7.5 8 12.5a3 3 0 0 1-4.25-4.25l5.5-5.5a2 2 0 0 1 2.83 2.83L6.6 11.1a1 1 0 0 1-1.42-1.42L10 4.9" />
  </Svg>
)
export const IconAt = () => (
  <Svg>
    <circle cx="8" cy="8" r="2.5" />
    <path d="M10.5 8v1a1.75 1.75 0 0 0 3.5 0V8A6 6 0 1 0 11.5 13" />
  </Svg>
)
export const IconSlash = () => (
  <Svg>
    <rect x="2" y="2" width="12" height="12" rx="3" />
    <path d="M9.5 5 6.5 11" />
  </Svg>
)
export const IconFile = () => (
  <Svg>
    <path d="M9 2H4.5A1.5 1.5 0 0 0 3 3.5v9A1.5 1.5 0 0 0 4.5 14h7a1.5 1.5 0 0 0 1.5-1.5V6L9 2Z" />
    <path d="M9 2v4h4" />
  </Svg>
)
export const IconFolder = () => (
  <Svg>
    <path d="M2 4.5A1.5 1.5 0 0 1 3.5 3h3l1.5 1.5h4.5A1.5 1.5 0 0 1 14 6v5.5a1.5 1.5 0 0 1-1.5 1.5h-9A1.5 1.5 0 0 1 2 11.5v-7Z" />
  </Svg>
)
export const IconSpark = () => (
  <Svg>
    <path d="M8 2.5 9.3 6.7 13.5 8 9.3 9.3 8 13.5 6.7 9.3 2.5 8 6.7 6.7 8 2.5Z" />
  </Svg>
)
export const IconChevron = () => (
  <Svg size={12}>
    <path d="M4 6l4 4 4-4" />
  </Svg>
)
export const IconPencil = () => (
  <Svg size={13}>
    <path d="M10.5 2.5l3 3L6 13H3v-3l7.5-7.5Z" />
  </Svg>
)
export const IconX = () => (
  <Svg size={13}>
    <path d="M4 4l8 8M12 4l-8 8" />
  </Svg>
)
export const IconSendNow = () => (
  <Svg size={13}>
    <path d="M3 8h8M8 4.5 11.5 8 8 11.5M13 3.5v9" />
  </Svg>
)
export const IconShield = () => (
  <Svg size={13}>
    <path d="M8 2 3 4v4c0 3 2.2 5.2 5 6 2.8-.8 5-3 5-6V4L8 2Z" />
  </Svg>
)
export const IconCpu = () => (
  <Svg size={13}>
    <rect x="4" y="4" width="8" height="8" rx="1.5" />
    <path d="M6.5 2v2M9.5 2v2M6.5 12v2M9.5 12v2M2 6.5h2M2 9.5h2M12 6.5h2M12 9.5h2" />
  </Svg>
)
