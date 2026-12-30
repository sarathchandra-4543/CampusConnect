import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Activity, CalendarDays, Check, ChevronDown, CircleUserRound, Compass, LayoutDashboard, LoaderCircle, MapPin, Plus, Search, Ticket, Users, X } from 'lucide-react';
import './styles.css';

const configuredApiUrl = import.meta.env.VITE_API_URL?.trim();
const API = (configuredApiUrl || (import.meta.env.DEV ? 'http://127.0.0.1:5000' : '')).replace(/\/$/, '');
async function request(path, options = {}) {
  if (!API) throw new Error('The API URL is not configured. Set VITE_API_URL to your HTTPS Render service URL in Vercel.');
  if (import.meta.env.PROD && !API.startsWith('https://')) throw new Error('The production API URL must use HTTPS. Update VITE_API_URL in Vercel.');
  let response;
  try {
    const headers = { Accept: 'application/json', ...(options.headers || {}) };
    if (options.body != null) headers['Content-Type'] = 'application/json';
    response = await fetch(`${API}${path}`, { ...options, headers });
  } catch {
    throw new Error(`Cannot reach the CampusConnect API at ${API}. Check that the Render service is running and allows this frontend origin through CORS.`);
  }
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || `Request failed (${response.status})`);
  return body;
}
const dateLabel = value => value ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value)) : 'Date not set';

function App() {
  const [role, setRole] = useState('student');
  const [profiles, setProfiles] = useState({ student: [], organizer: [] });
  const [userId, setUserId] = useState(localStorage.getItem('cc-user-student') || '');
  const [organizerId, setOrganizerId] = useState(localStorage.getItem('cc-user-organizer') || '');
  const activeId = role === 'student' ? userId : organizerId;
  const [events, setEvents] = useState([]);
  const [registrations, setRegistrations] = useState([]);
  const [attendees, setAttendees] = useState({});
  const [page, setPage] = useState('dashboard');
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [editing, setEditing] = useState(null);
  const [form, setForm] = useState({ title: '', capacity: '' });
  const [selectedEvent, setSelectedEvent] = useState('');

  const refreshProfiles = useCallback(async () => {
    const users = await request('/api/users');
    // Existing campus data calls student users "attendee". Keep both role
    // labels compatible so the Student switcher works with either schema term.
    const students = users.filter(item => ['student', 'attendee'].includes((item.role || '').toLowerCase()));
    const organizers = users.filter(item => (item.role || '').toLowerCase() === 'organizer');
    setProfiles({ student: students, organizer: organizers });
    if (!students.some(item => item.id === userId)) setUserId(students[0]?.id || '');
    if (!organizers.some(item => item.id === organizerId)) setOrganizerId(organizers[0]?.id || '');
  }, [userId, organizerId]);

  const refresh = useCallback(async () => {
    try {
      const items = await request('/api/events');
      setEvents(items);
      if (userId) setRegistrations(await request(`/api/me/registrations?user_id=${encodeURIComponent(userId)}`));
      else setRegistrations([]);
      const mine = items.filter(item => role === 'organizer' && item.organizer_id === organizerId);
      const next = {};
      await Promise.all(mine.map(async item => { next[item.id] = await request(`/api/events/${item.id}/registrations`); }));
      setAttendees(next);
      setError('');
    } catch (err) { setError(err.message); }
    finally { setLoading(false); }
  }, [userId, organizerId, role]);

  useEffect(() => { refreshProfiles().catch(err => setError(err.message)); }, [refreshProfiles]);
  useEffect(() => {
    setLoading(true);
    refresh();
    const timer = setInterval(refresh, 10000);
    return () => clearInterval(timer);
  }, [refresh]);
  useEffect(() => { if (userId) localStorage.setItem('cc-user-student', userId); }, [userId]);
  useEffect(() => { if (organizerId) localStorage.setItem('cc-user-organizer', organizerId); }, [organizerId]);
  useEffect(() => { if (notice) { const timer = setTimeout(() => setNotice(''), 3600); return () => clearTimeout(timer); } }, [notice]);

  const myEvents = useMemo(() => events.filter(event => event.organizer_id === organizerId), [events, organizerId]);
  const registeredIds = useMemo(() => new Set(registrations.map(item => item.event_id)), [registrations]);
  const filteredEvents = useMemo(() => events.filter(item => item.title.toLowerCase().includes(query.toLowerCase())), [events, query]);
  const profile = profiles[role].find(item => item.id === activeId);

  async function act(work, success) {
    setBusy(true); setError('');
    try { await work(); setNotice(success); await refresh(); }
    catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }
  function register(event) {
    if (!userId) return setError('Choose a student profile before registering.');
    act(() => request('/api/registrations', { method: 'POST', body: JSON.stringify({ user_id: userId, event_id: event.id }) }), 'Your seat is reserved.');
  }
  function deregister(registration) {
    act(() => request(`/api/registrations/${registration.id}?user_id=${encodeURIComponent(userId)}`, { method: 'DELETE' }), 'Registration cancelled.');
  }
  function openEditor(event = null) {
    setEditing(event); setForm({ title: event?.title || '', capacity: event?.capacity ?? '' }); setPage('create');
  }
  function saveEvent(e) {
    e.preventDefault();
    const capacity = form.capacity === '' ? null : Number(form.capacity);
    const payload = { organizer_id: organizerId, title: form.title.trim(), capacity };
    act(() => request(editing ? `/api/events/${editing.id}` : '/api/events', { method: editing ? 'PATCH' : 'POST', body: JSON.stringify(payload) }), editing ? 'Event updated.' : 'Event published.');
    setPage('events');
  }
  function changeStatus(event) {
    act(() => request(`/api/events/${event.id}`, { method: 'PATCH', body: JSON.stringify({ organizer_id: organizerId, status: event.status === 'closed' ? 'open' : 'closed' }) }), event.status === 'closed' ? 'Registration reopened.' : 'Registration closed.');
  }
  function deleteEvent(event) {
    if (!window.confirm(`Delete “${event.title}” and its registrations?`)) return;
    act(() => request(`/api/events/${event.id}`, { method: 'DELETE', body: JSON.stringify({ organizer_id: organizerId }) }), 'Event deleted.');
  }
  const nav = role === 'student'
    ? [['dashboard', 'Dashboard', LayoutDashboard], ['explore', 'Explore Events', Compass], ['registrations', 'My Registrations', Ticket]]
    : [['dashboard', 'Dashboard', LayoutDashboard], ['events', 'My Events', CalendarDays], ['create', 'Create Event', Plus], ['participants', 'Participants', Users]];

  function EventCard({ event, manage = false }) {
    const count = event.registered_count || 0;
    const full = event.capacity != null && count >= event.capacity;
    const registered = registeredIds.has(event.id);
    return <article className="event-card">
      <div className="event-cover"><span className="event-mark"><CalendarDays size={25}/></span><span className={`status ${event.status === 'closed' ? 'closed' : ''}`}>{event.status === 'closed' ? 'Closed' : 'Open'}</span></div>
      <div className="event-content"><div className="event-top"><h3>{event.title}</h3><span className="count"><Users size={15}/>{count}{event.capacity == null ? '' : ` / ${event.capacity}`}</span></div>
        <p className="muted"><MapPin size={14}/> Campus event</p>
        <div className="seats"><div className="bar"><span style={{ width: `${event.capacity ? Math.min(count / event.capacity * 100, 100) : 0}%` }}/></div><small>{event.capacity == null ? 'No seat limit' : `${Math.max(event.capacity - count, 0)} seats available`}</small></div>
        <div className="card-actions">{manage ? <><button className="button subtle" onClick={() => openEditor(event)}>Edit</button><button className="button subtle" onClick={() => changeStatus(event)}>{event.status === 'closed' ? 'Reopen' : 'Close'}</button><button className="button danger" onClick={() => deleteEvent(event)}>Delete</button></> : <><button className={`button ${registered ? 'success' : ''}`} disabled={busy || (!registered && (full || event.status === 'closed'))} onClick={() => registered ? deregister(registrations.find(item => item.event_id === event.id)) : register(event)}>{registered ? 'Registered · Cancel' : full ? 'Event full' : event.status === 'closed' ? 'Registration closed' : 'Register'}</button><button className="button subtle" onClick={() => setSelectedEvent(event.id)}>Details</button></>}</div>
      </div>
    </article>;
  }

  const selected = events.find(item => item.id === selectedEvent);
  return <div className="app-shell"><aside className="sidebar"><div className="brand"><div className="brand-icon"><Activity size={21}/></div><div><b>CampusConnect</b><small>Westfield University</small></div></div>
    <div className="identity"><CircleUserRound size={19}/><div className="identity-copy"><b>{profile?.email || 'Select a profile'}</b><small>{role === 'student' ? 'Student Portal' : 'Organizer Portal'}</small></div><ChevronDown size={15}/></div>
    <nav>{nav.map(([id, label, Icon]) => <button key={id} className={page === id ? 'active' : ''} onClick={() => id === 'create' ? openEditor() : setPage(id)}><Icon size={18}/>{label}</button>)}</nav>
    <div className="sidebar-foot"><b>Fall Semester 2026</b><small>Switch roles anytime in the header.</small></div></aside>
    <main className="main"><header className="topbar"><div><span className="eyebrow">CAMPUS EVENTS</span><h1>{page === 'explore' ? 'Explore Events' : page === 'registrations' ? 'My Registrations' : page === 'events' ? 'My Events' : page === 'participants' ? 'Participants' : page === 'create' ? (editing ? 'Edit Event' : 'Create Event') : `${role === 'student' ? 'Student' : 'Organizer'} Dashboard`}</h1></div><div className="role-tools"><span>View as</span><div className="switcher"><button className={role === 'student' ? 'chosen' : ''} onClick={() => { setRole('student'); setPage('dashboard'); }}>Student</button><button className={role === 'organizer' ? 'chosen' : ''} onClick={() => { setRole('organizer'); setPage('dashboard'); }}>Organizer</button></div><select aria-label="Choose profile" value={activeId} onChange={e => role === 'student' ? setUserId(e.target.value) : setOrganizerId(e.target.value)}><option value="">Choose profile</option>{profiles[role].map(item => <option key={item.id} value={item.id}>{item.email}</option>)}</select></div></header>
      <section className="page-content">{error && <div className="alert"><span>{error}</span><button onClick={() => setError('')} aria-label="Dismiss"><X size={16}/></button></div>}{notice && <div className="toast"><Check size={16}/>{notice}</div>}
      {!activeId && !loading && !error && <div className="empty profile-empty"><CircleUserRound/><h2>No {role} profiles found</h2><p>Profiles are loaded from the existing Supabase users table. Add a user with role “{role}” to switch into this view.</p></div>}
      {loading ? <div className="loading"><LoaderCircle className="spin"/> Loading campus events…</div> : activeId && <>
        {page === 'dashboard' && <><section className="welcome"><div><span className="eyebrow">YOUR CAMPUS, YOUR COMMUNITY</span><h2>{role === 'student' ? 'Find your next experience.' : 'Bring your next event to life.'}</h2><p>{role === 'student' ? 'Discover campus events and reserve a seat in seconds.' : 'Manage your events and keep an eye on registrations.'}</p></div><button className="button primary" onClick={() => setPage(role === 'student' ? 'explore' : 'events')}>{role === 'student' ? 'Explore events' : 'Manage events'}<Compass size={16}/></button></section>
          <div className="stats"><div><span>{role === 'student' ? 'Open events' : 'Your events'}</span><b>{role === 'student' ? events.filter(e => e.status === 'open').length : myEvents.length}</b><small>Across campus</small></div><div><span>{role === 'student' ? 'My registrations' : 'Total applicants'}</span><b>{role === 'student' ? registrations.length : myEvents.reduce((sum, e) => sum + (e.registered_count || 0), 0)}</b><small>Updated automatically</small></div><div><span>{role === 'student' ? 'Available seats' : 'Open listings'}</span><b>{role === 'student' ? events.reduce((sum, e) => sum + (e.capacity == null ? 0 : Math.max(0, e.capacity - (e.registered_count || 0))), 0) : myEvents.filter(e => e.status === 'open').length}</b><small>Registration status</small></div></div>
          <SectionHeading title={role === 'student' ? 'Available College Events' : 'Your events'} subtitle="Live event listings and registration counts." action={<button className="link" onClick={() => setPage(role === 'student' ? 'explore' : 'events')}>View all</button>}/><div className="event-grid">{(role === 'student' ? events : myEvents).slice(0, 6).map(event => <EventCard key={event.id} event={event} manage={role === 'organizer'}/>)}</div>{!(role === 'student' ? events : myEvents).length && <Empty text={role === 'student' ? 'No events are available yet.' : 'You have not created an event yet.'}/>}</>}
        {page === 'explore' && <><div className="toolbar"><div><h2>Find an event</h2><p className="muted">Browse what’s happening around campus.</p></div><label className="search"><Search size={16}/><input value={query} onChange={e => setQuery(e.target.value)} placeholder="Search events"/></label></div><div className="event-grid">{filteredEvents.map(event => <EventCard key={event.id} event={event}/>)}</div>{!filteredEvents.length && <Empty text="No events match your search."/>}</>}
        {page === 'registrations' && <><SectionHeading title="Your registrations" subtitle="Cancel a registration to return your seat to the event."/><div className="registration-list">{registrations.map(item => <div className="registration-row" key={item.id}><div className="mini-icon"><Ticket size={18}/></div><div className="registration-name"><b>{item.events?.title || 'Campus event'}</b><small>Registered {dateLabel(item.created_at)}</small></div><span className={`status ${item.events?.status === 'closed' ? 'closed' : ''}`}>{item.events?.status || 'registered'}</span><button className="button danger" disabled={busy} onClick={() => deregister(item)}>Cancel</button></div>)}</div>{!registrations.length && <Empty text="You haven’t registered for an event yet."/>}</>}
        {page === 'events' && <><div className="toolbar"><div><h2>Manage your listings</h2><p className="muted">Edit details, close registration, or remove an event.</p></div><button className="button primary" onClick={() => openEditor()}><Plus size={16}/> Create event</button></div><div className="event-grid">{myEvents.map(event => <EventCard key={event.id} event={event} manage/>)}</div>{!myEvents.length && <Empty text="Create your first campus event." action={<button className="button primary" onClick={() => openEditor()}>Create event</button>}/>}</>}
        {page === 'create' && <form className="form-card" onSubmit={saveEvent}><span className="eyebrow">EVENT DETAILS</span><h2>{editing ? 'Update your event' : 'Publish an event'}</h2><p className="muted">Event records use the existing events table fields.</p><label>Event title<input required maxLength="140" value={form.title} onChange={e => setForm({ ...form, title: e.target.value })} placeholder="e.g. Campus design workshop"/></label><label>Seat capacity <small>Leave blank for unlimited capacity.</small><input type="number" min="1" step="1" value={form.capacity} onChange={e => setForm({ ...form, capacity: e.target.value })} placeholder="No limit"/></label><div className="form-actions"><button type="button" className="button subtle" onClick={() => setPage('events')}>Cancel</button><button className="button primary" disabled={busy}>{busy ? 'Saving…' : editing ? 'Save changes' : 'Publish event'}</button></div></form>}
        {page === 'participants' && <><SectionHeading title="Registered students" subtitle="Applicant counts and student profile details for your events."/><div className="form-card participant-select"><label>Select event<select value={selectedEvent} onChange={e => setSelectedEvent(e.target.value)}><option value="">Choose one of your events</option>{myEvents.map(event => <option value={event.id} key={event.id}>{event.title}</option>)}</select></label></div>{selectedEvent && <div className="table-card"><div className="table-head"><b>{myEvents.find(item => item.id === selectedEvent)?.title}</b><span>{(attendees[selectedEvent] || []).length} applicants</span></div>{(attendees[selectedEvent] || []).map(attendee => <div className="registration-row" key={attendee.id}><div className="mini-icon"><CircleUserRound size={18}/></div><div className="registration-name"><b>{attendee.users?.email || attendee.user_id}</b><small>Student ID: {attendee.users?.id || attendee.user_id}</small></div><span className="status">Registered</span></div>)}{!(attendees[selectedEvent] || []).length && <Empty text="No students have registered yet."/>}</div>}</>}
      </>}</section></main>{selected && <div className="modal-backdrop" onClick={() => setSelectedEvent('')}><div className="modal" onClick={e => e.stopPropagation()}><button className="modal-close" onClick={() => setSelectedEvent('')}><X size={18}/></button><span className="eyebrow">EVENT DETAILS</span><h2>{selected.title}</h2><p className="muted"><MapPin size={14}/> Campus event</p><div className="detail-count"><Users size={17}/><b>{selected.registered_count || 0}</b> registered{selected.capacity == null ? '' : ` · ${selected.capacity} seats`}</div><p className="muted">Registration is {selected.status === 'closed' ? 'closed' : 'open'}.</p></div></div>}</div>;
}
function SectionHeading({ title, subtitle, action }) { return <div className="section-heading"><div><h2>{title}</h2><p>{subtitle}</p></div>{action}</div>; }
function Empty({ text, action }) { return <div className="empty"><CalendarDays size={25}/><p>{text}</p>{action}</div>; }

createRoot(document.getElementById('root')).render(<App/>);
