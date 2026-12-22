import { useEffect } from 'react'
import { MapContainer, TileLayer, Marker, Polyline, Tooltip, useMap } from 'react-leaflet'
import L from 'leaflet'

export type Pin = { lat: number; lng: number; kind: 'business' | 'customer' | 'driver' | 'me'; label?: string }

const COLORS = { business: '#171717', customer: '#FF8126', driver: '#16a34a', me: '#2563eb' }
const GLYPH = { business: 'L', customer: 'C', driver: '➜', me: '' }

function icon(kind: Pin['kind']) {
  const size = kind === 'me' ? 18 : 30
  return L.divIcon({
    className: '',
    iconSize: [size, size],
    iconAnchor: [size / 2, size / 2],
    html:
      kind === 'me'
        ? `<div style="position:relative;width:18px;height:18px;color:${COLORS.me}" class="pulse"><div class="pin" style="position:relative;width:18px;height:18px;background:${COLORS.me}"></div></div>`
        : `<div class="pin" style="width:${size}px;height:${size}px;background:${COLORS[kind]}">${GLYPH[kind]}</div>`,
  })
}

function Fit({ pins }: { pins: Pin[] }) {
  const map = useMap()
  const key = pins.map((p) => `${p.kind}${p.lat.toFixed(3)}${p.lng.toFixed(3)}`).join('|')
  useEffect(() => {
    if (!pins.length) return
    if (pins.length === 1) map.setView([pins[0].lat, pins[0].lng], 15)
    else map.fitBounds(L.latLngBounds(pins.map((p) => [p.lat, p.lng])), { padding: [40, 40], maxZoom: 16 })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  return null
}

export default function MapView({
  pins,
  route,
  className = 'h-64',
  fit = true,
  center = [-23.5562, -46.6603],
}: {
  pins: Pin[]
  route?: [number, number][]
  className?: string
  fit?: boolean
  center?: [number, number]
}) {
  return (
    <div className={`overflow-hidden ${className}`}>
      <MapContainer center={center} zoom={14} className="h-full w-full" zoomControl={false} attributionControl>
        <TileLayer url="https://tile.openstreetmap.org/{z}/{x}/{y}.png" attribution="&copy; OpenStreetMap" />
        {pins.map((p, i) => (
          <Marker key={i} position={[p.lat, p.lng]} icon={icon(p.kind)}>
            {p.label && <Tooltip direction="top" offset={[0, -14]}>{p.label}</Tooltip>}
          </Marker>
        ))}
        {route && route.length > 1 && <Polyline positions={route} pathOptions={{ color: '#FF8126', weight: 5, dashArray: '2 10', lineCap: 'round' }} />}
        {fit && <Fit pins={pins} />}
      </MapContainer>
    </div>
  )
}
