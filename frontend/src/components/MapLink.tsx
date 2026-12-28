import type { MouseEvent } from 'react'
import { useMediaQuery } from '../hooks/useMediaQuery'
import { mapLink } from '../services/share'
import { buttonClass } from './ResultsPanel'

export default function MapLink({ position, className = '', onClick }: {
  position: [number, number] // lng, lat
  className?: string
  onClick?: (e: MouseEvent) => void
}) {
  const { href, label, external } = mapLink(position, useMediaQuery('(hover: none)'))
  return (
    <a href={href} onClick={onClick} className={`${buttonClass} ${className}`}
      {...(external && { target: '_blank', rel: 'noreferrer' })}>
      {label}
    </a>
  )
}
