/** DocBot inside /app: a rounded square with one document slot two-thirds down. No face, no limbs (D8). */
export function DocBotGlyph({ size = 20, className = '' }: { size?: number; className?: string }) {
  return (
    <svg width={size} height={size} viewBox="0 0 20 20" aria-hidden="true" data-docbot-glyph className={`shrink-0 ${className}`}>
      <rect x="1.75" y="1.75" width="16.5" height="16.5" rx="5" fill="none" stroke="#D4D4DA" strokeWidth="1.5" />
      <path d="M7 13h6" stroke="#D4D4DA" strokeWidth="1.5" strokeLinecap="round" />
    </svg>
  )
}
