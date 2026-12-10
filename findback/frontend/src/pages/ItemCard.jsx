import { Link } from 'react-router-dom';
import { API_URL } from '../api.js';

export default function ItemCard({ item, kind }) {
  const when = kind === 'lost' ? item.date_lost : item.date_found;
  return (
    <Link to={`/items/${kind}/${item.id}`} style={{ textDecoration: 'none', color: 'inherit' }}>
      <article className="tag">
        {item.photo_path && <img src={API_URL + item.photo_path} alt={item.title} />}
        <span className={`badge ${item.status}`}>{item.status.replace('_', ' ')}</span>
        <h3 style={{ marginTop: '.4rem' }}>{item.title}</h3>
        <div className="meta">
          {item.category}{item.color ? ` · ${item.color}` : ''}<br />
          {kind === 'lost' ? 'Lost' : 'Found'} at {item.location}<br />
          {when}
        </div>
      </article>
    </Link>
  );
}
