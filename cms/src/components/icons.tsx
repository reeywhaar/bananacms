import type { ReactNode, SVGProps } from 'react'

// The Feather icons (MIT) the admin uses, Lucide's (ISC) Languages, and its own
// Sparkles, with the same props and defaults as @deemlol/next-icons.
type IconProps = SVGProps<SVGSVGElement> & { size?: number | string; color?: string }

function icon(name: string, children: ReactNode) {
  function Icon({ size = 24, color = 'currentColor', strokeWidth = 1.5, ...rest }: IconProps) {
    return (
      <svg
        xmlns="http://www.w3.org/2000/svg"
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        stroke={color}
        strokeWidth={strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
        {...rest}
      >
        {children}
      </svg>
    )
  }
  Icon.displayName = name
  return Icon
}

export const AlertTriangle = icon(
  'AlertTriangle',
  <>
    <path d="M10.29 3.86L1.82 18a2 2 0 0 0 1.71 3h16.94a2 2 0 0 0 1.71-3L13.71 3.86a2 2 0 0 0-3.42 0z" />
    <line x1="12" y1="9" x2="12" y2="13" />
    <line x1="12" y1="17" x2="12.01" y2="17" />
  </>,
)

export const Code = icon(
  'Code',
  <>
    <polyline points="16 18 22 12 16 6" />
    <polyline points="8 6 2 12 8 18" />
  </>,
)

export const Info = icon(
  'Info',
  <>
    <circle cx="12" cy="12" r="10" />
    <line x1="12" y1="16" x2="12" y2="12" />
    <line x1="12" y1="8" x2="12.01" y2="8" />
  </>,
)

export const Languages = icon(
  'Languages',
  <>
    <path d="m5 8 6 6" />
    <path d="m4 14 6-6 2-3" />
    <path d="M2 5h12" />
    <path d="M7 2h1" />
    <path d="m22 22-5-10-5 10" />
    <path d="M14 18h6" />
  </>,
)

export const List = icon(
  'List',
  <>
    <line x1="8" y1="6" x2="21" y2="6" />
    <line x1="8" y1="12" x2="21" y2="12" />
    <line x1="8" y1="18" x2="21" y2="18" />
    <line x1="3" y1="6" x2="3.01" y2="6" />
    <line x1="3" y1="12" x2="3.01" y2="12" />
    <line x1="3" y1="18" x2="3.01" y2="18" />
  </>,
)

export const MoreHorizontal = icon(
  'MoreHorizontal',
  <>
    <circle cx="12" cy="12" r="1" />
    <circle cx="19" cy="12" r="1" />
    <circle cx="5" cy="12" r="1" />
  </>,
)

// two four-pointed stars, a large one and a small one, which say AI; drawn to be
// filled, with fill="currentColor"
export const Sparkles = icon(
  'Sparkles',
  <>
    <path d="M10 5 Q11 13 19 14 Q11 15 10 23 Q9 15 1 14 Q9 13 10 5 Z" />
    <path d="M18.5 1.5 Q19 5 22.5 5.5 Q19 6 18.5 9.5 Q18 6 14.5 5.5 Q18 5 18.5 1.5 Z" />
  </>,
)

export const Pause = icon(
  'Pause',
  <>
    <rect x="6" y="4" width="4" height="16" />
    <rect x="14" y="4" width="4" height="16" />
  </>,
)

export const Play = icon('Play', <polygon points="5 3 19 12 5 21 5 3" />)

// Feather's, its shoulders closed along the bottom
export const User = icon(
  'User',
  <>
    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2z" />
    <circle cx="12" cy="7" r="4" />
  </>,
)

export const X = icon(
  'X',
  <>
    <line x1="18" y1="6" x2="6" y2="18" />
    <line x1="6" y1="6" x2="18" y2="18" />
  </>,
)

export const XCircle = icon(
  'XCircle',
  <>
    <circle cx="12" cy="12" r="10" />
    <line x1="15" y1="9" x2="9" y2="15" />
    <line x1="9" y1="9" x2="15" y2="15" />
  </>,
)
