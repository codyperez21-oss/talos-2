import { directionsUrl } from '../lib/maps'

export function DirectionsLink({ location }: { location: string | null | undefined }) {
  if (!location) return null
  return <a href={directionsUrl(location)} target="_blank" rel="noreferrer">{location}</a>
}
