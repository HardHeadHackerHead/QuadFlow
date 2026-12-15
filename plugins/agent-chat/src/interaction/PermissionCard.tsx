/**
 * The agent's approval prompt (read from the terminal screen) as a card: its heading, what it
 * wants to do, and one button per option, which presses that option's key in the terminal.
 */
import type { PermissionPrompt } from './prompt'

export function PermissionCard({ prompt, onChoose }: { prompt: PermissionPrompt; onChoose: (key: string) => void }) {
  const detail = prompt.detail.filter((l) => l.trim() !== '')
  return (
    <div className="qf-ac__perm" role="alertdialog" aria-label={prompt.question} data-testid="agent-chat-permission">
      {prompt.title && <div className="qf-ac__permtitle">{prompt.title}</div>}
      {detail.length > 0 && <pre className="qf-ac__permdetail">{detail.join('\n')}</pre>}
      <div className="qf-ac__permq">{prompt.question}</div>
      <div className="qf-ac__permopts">
        {prompt.options.map((o, i) => (
          <button
            key={o.key}
            className={`qf-ac__permopt${i === 0 ? ' qf-ac__permopt--primary' : ''}${/^no\b/i.test(o.label) ? ' qf-ac__permopt--no' : ''}`}
            onClick={() => onChoose(o.key)}
            data-testid={`agent-chat-permission-${o.key}`}
          >
            <span className="qf-ac__permkey">{o.key}</span>
            {o.label}
          </button>
        ))}
      </div>
    </div>
  )
}
