import iconSvg from '../assets/icon.svg?raw'

const MASK = `url("data:image/svg+xml,${encodeURIComponent(iconSvg)}")`

/** Snitch's shield (assets/icon.svg), drawn in the current text color. */
export function SnitchLogo({ size = 16, className }: { size?: number; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={className}
      style={{
        display: 'inline-block',
        width: size,
        height: size,
        flexShrink: 0,
        backgroundColor: 'currentColor',
        WebkitMaskImage: MASK,
        maskImage: MASK,
        WebkitMaskSize: 'contain',
        maskSize: 'contain',
        WebkitMaskRepeat: 'no-repeat',
        maskRepeat: 'no-repeat',
        WebkitMaskPosition: 'center',
        maskPosition: 'center',
      }}
    />
  )
}
