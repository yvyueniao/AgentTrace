import type { ReactNode } from 'react'
import './form-grid.css'

// Measure the form's own width even when mounted outside a card or drawer.
export function FormGrid({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <div className="formGridHost">
      <div className={'formGrid ' + className}>{children}</div>
    </div>
  )
}
