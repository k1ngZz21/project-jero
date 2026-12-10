import { CircleMarker, MapContainer, Popup, TileLayer, useMapEvents } from 'react-leaflet';
import { Link } from 'react-router-dom';

export const PRIO_COLOR = { critical: '#ef4444', high: '#f97316', medium: '#eab308', low: '#64748b' };
const CENTER = [10.315, 123.89];

function ClickPicker({ onPick }) {
  useMapEvents({ click: (e) => onPick({ lat: +e.latlng.lat.toFixed(5), lng: +e.latlng.lng.toFixed(5) }) });
  return null;
}

/** Map of incidents (circles by priority) and optional responders (blue). Tiles come from OpenStreetMap. */
export default function IncidentMap({ incidents = [], responders = [], picked, onPick, small, center }) {
  return (
    <MapContainer center={center || CENTER} zoom={13} className={`map ${small ? 'small' : ''}`} scrollWheelZoom>
      <TileLayer attribution="&copy; OpenStreetMap contributors" url="https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png" />
      {incidents.map((i) => (
        <CircleMarker key={i.id} center={[i.location.lat, i.location.lng]} radius={11}
          pathOptions={{ color: PRIO_COLOR[i.priority], fillColor: PRIO_COLOR[i.priority], fillOpacity: 0.6 }}>
          <Popup><b>{i.title}</b><br />{i.priority} · {i.status}<br />{i.location.address}<br />
            <Link to={`/incidents/${i.id}`}>Open</Link></Popup>
        </CircleMarker>
      ))}
      {responders.map((r) => (
        <CircleMarker key={r.id} center={[r.location.lat, r.location.lng]} radius={6}
          pathOptions={{ color: r.status === 'available' ? '#38bdf8' : '#64748b', fillOpacity: 0.9 }}>
          <Popup><b>{r.name}</b><br />{r.unit} · {r.status}</Popup>
        </CircleMarker>
      ))}
      {picked && <CircleMarker center={[picked.lat, picked.lng]} radius={10} pathOptions={{ color: '#fff', fillColor: '#ef4444', fillOpacity: 0.9 }} />}
      {onPick && <ClickPicker onPick={onPick} />}
    </MapContainer>
  );
}
