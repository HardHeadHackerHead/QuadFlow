/**
 * Announcements of project attention items (lib/projectAttention.ts): one toast per new item in a
 * project that is not open, shown while the item lives (it goes away when the wait ends).
 */
import { Portal, ToastView } from '@quadflow/ui'
import { attentionKey, attentionText, dismissAttention, goToAttention, useProjectAttentionStore } from '../../lib/projectAttention'

export default function ProjectAttentionToasts() {
  const items = useProjectAttentionStore((s) => s.items)
  const announced = useProjectAttentionStore((s) => s.announced)
  const shown = items.filter((i) => announced.includes(attentionKey(i)))
  if (!shown.length) return null
  // In <body>, above the app's own stacking contexts (like the kit's Toaster).
  return (
    <Portal>
      <div className="pointer-events-none fixed bottom-4 right-4 z-[1090] flex flex-col gap-2" data-testid="project-attention-toasts">
        {shown.map((i) => (
          <ToastView
            key={attentionKey(i)}
            kind="info"
            title={attentionText(i)}
            message={i.body ?? ''}
            action={{ label: 'Go there', onClick: () => void goToAttention(i) }}
            onDismiss={() => dismissAttention(attentionKey(i))}
          />
        ))}
      </div>
    </Portal>
  )
}
