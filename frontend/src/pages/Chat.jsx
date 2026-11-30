import React, { useEffect } from 'react';
import { Users, MessageCircle, BellOff, ChevronRight } from 'lucide-react';
import ChatPanel from '../components/ChatPanel.jsx';
import { useChatUnread } from '../lib/chat.js';
import { Spinner } from '../ui.jsx';

const when = d => {
  if (!d) return '';
  const x = new Date(d), t = new Date();
  return x.toDateString() === t.toDateString() ? x.toLocaleTimeString('es-PY', { hour: '2-digit', minute: '2-digit', hour12: false }) : x.toLocaleDateString('es-PY', { day: 'numeric', month: 'short' });
};

/** Chats de mis grupos (#/chat) o la conversación de uno (#/chat/:grupo). */
export default function Chat({ gid }){
  const { items } = useChatUnread();
  // Con un solo grupo se entra directo a su chat.
  useEffect(() => { if (!gid && items.length === 1) location.replace(`#/chat/${items[0].group_id}`); }, [gid, items.length]);
  if (gid) return <div className="chat-page"><ChatPanel gid={gid} variant="page" onBack={items.length > 1 ? () => { location.hash = '#/chat'; } : null} /></div>;
  return <div className="chat-home">
    <div className="page-head"><h1><MessageCircle size={24} /> Chat de los grupos</h1><p className="muted">Cada grupo tiene su chat: músicos y quien proyecta se escriben durante el ensayo y el culto, con aviso al teléfono.</p></div>
    {!items.length ? <Spinner /> : <div className="chat-groups">{items.map(g => <a key={g.group_id} href={`#/chat/${g.group_id}`} className={`chat-g ${g.unread ? 'unread' : ''}`}>
      <span className="ch-avatar group"><Users size={20} /></span>
      <span className="chat-g-t"><b>{g.group_name}</b><small>{g.last_at ? `${g.last_user ? g.last_user.split(' ')[0] + ': ' : ''}${g.last_deleted ? 'Mensaje borrado' : g.last_kind === 'image' ? '📷 Foto' : g.last_kind === 'song' ? '🎵 Canción' : g.last_body}` : `${g.members} integrantes · todavía no hay mensajes`}</small></span>
      <span className="chat-g-r"><small>{when(g.last_at)}</small>{g.muted && <BellOff size={14} />}{g.unread > 0 && <em>{g.unread > 99 ? '99+' : g.unread}</em>}</span>
      <ChevronRight size={18} className="muted" />
    </a>)}</div>}
  </div>;
}
