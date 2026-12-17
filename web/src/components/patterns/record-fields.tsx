import dayjs from 'dayjs'
import type { LucideIcon } from 'lucide-react'

export function Person({ name }: { name: string }) {
  return (
    <span className="person">
      <span aria-hidden="true" className="avatar">
        {name[0]}
      </span>
      {name}
    </span>
  )
}

export function UpdatedTime({ value }: { value: number }) {
  const date = dayjs(value)
  return (
    <time dateTime={date.toISOString()} title={date.format('YYYY-MM-DD HH:mm:ss')}>
      {date.format(date.year() === dayjs().year() ? 'MM-DD HH:mm' : 'YYYY-MM-DD')}
    </time>
  )
}

export function RecordIdentity({
  row,
  icons,
}: {
  row: { kind: number; name: string; id: string }
  icons: LucideIcon[]
}) {
  const Icon = icons[row.kind % icons.length]
  return (
    <span className="identity">
      <span aria-hidden="true" className="tile">
        <Icon size={18} />
      </span>
      <span>
        {row.name}
        <small>{row.id}</small>
      </span>
    </span>
  )
}
