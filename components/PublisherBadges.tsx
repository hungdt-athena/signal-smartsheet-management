// Top / Potential Top publisher and developer tier (T1-T3) badges. Renders nothing for
// the ~99% of games with neither, so rows stay quiet.
export interface PublisherBadgeData {
  publisher_flag?: 'Top Publisher' | 'Potential Top Publisher' | null
  dev_tier?: number | null
}

export function hasPublisherBadges(d: PublisherBadgeData) {
  return !!d.publisher_flag || (d.dev_tier != null && d.dev_tier <= 3)
}

export default function PublisherBadges({ data }: { data: PublisherBadgeData }) {
  if (!hasPublisherBadges(data)) return null
  const top = data.publisher_flag === 'Top Publisher'
  return (
    <>
      {data.publisher_flag && (
        <span className={'badge ' + (top ? 'running' : 'neutral')} title={data.publisher_flag}>
          {top ? '★ Top publisher' : '☆ Potential publisher'}
        </span>
      )}
      {data.dev_tier != null && data.dev_tier <= 3 && (
        <span className="badge info" title="Developer tier">T{data.dev_tier} dev</span>
      )}
    </>
  )
}
