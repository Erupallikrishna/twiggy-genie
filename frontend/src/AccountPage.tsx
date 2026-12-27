import { useEffect, useRef, useState } from 'react'
import {
  User, MapPin, Leaf, Heart, Receipt, Tag, MessageSquare, Settings,
  ArrowLeft, LogOut,
} from 'lucide-react'
import './AccountPage.css'

const API = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000'

// ── Types ─────────────────────────────────────────────────────────────────────

type FullProfile = {
  id: string
  name: string
  email: string
  city: string
  address: string
  diet: string
  allergens: string[]
  budget: number
  lat: number | null
  lng: number | null
}

type Order = {
  order_id: string
  restaurant: { id: string; name: string; city: string }
  items: { dish_id: string; name: string; quantity: number; unit_price: number }[]
  grand_total: number
  status: string
  created_at: string
}

type FavRestaurant = {
  id: string
  name: string
  cuisine: string
  city: string
  rating: number
}

// Nav tabs
type Tab = 'profile' | 'addresses' | 'preferences' | 'favourites' | 'orders' | 'offers' | 'help' | 'settings'

// ── Helpers ───────────────────────────────────────────────────────────────────

async function req<T>(path: string, token: string, opts: RequestInit = {}): Promise<T> {
  const h = new Headers(opts.headers)
  if (token) h.set('Authorization', `Bearer ${token}`)
  if (opts.body && !h.has('Content-Type')) h.set('Content-Type', 'application/json')
  const r = await fetch(`${API}${path}`, { ...opts, headers: h })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.detail || `Error ${r.status}`)
  return data as T
}

function initials(name: string) {
  return name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map(w => w[0]?.toUpperCase() ?? '')
    .join('')
}

const DIET_OPTIONS = [
  { value: 'any',        label: 'No preference' },
  { value: 'veg',        label: 'Vegetarian' },
  { value: 'eggetarian', label: 'Eggetarian' },
  { value: 'jain',       label: 'Jain' },
  { value: 'nonveg',     label: 'Non-vegetarian' },
]

const ALLERGEN_OPTIONS = [
  'peanut', 'shellfish', 'gluten', 'dairy', 'soy', 'sesame', 'tree nut', 'egg',
]

const CITIES = ['Bengaluru', 'Hyderabad', 'Mumbai', 'Chennai', 'Delhi', 'Pune']

const FAV_STORAGE_KEY = (userId: string) => `twiggy_favs_${userId}`

function loadFavs(userId: string): FavRestaurant[] {
  try {
    return JSON.parse(localStorage.getItem(FAV_STORAGE_KEY(userId)) || '[]')
  } catch {
    return []
  }
}

function saveFavs(userId: string, favs: FavRestaurant[]) {
  localStorage.setItem(FAV_STORAGE_KEY(userId), JSON.stringify(favs))
}

export function isFavourite(userId: string, restaurantId: string): boolean {
  return loadFavs(userId).some(f => f.id === restaurantId)
}

export function toggleFavourite(userId: string, restaurant: FavRestaurant): boolean {
  const favs = loadFavs(userId)
  const idx = favs.findIndex(f => f.id === restaurant.id)
  if (idx >= 0) {
    saveFavs(userId, favs.filter((_, i) => i !== idx))
    return false
  } else {
    saveFavs(userId, [...favs, restaurant])
    return true
  }
}

// ── Tab nav config ────────────────────────────────────────────────────────────

type TabIcon = typeof User

const TABS: { id: Tab; label: string; Icon: TabIcon }[] = [
  { id: 'profile',     label: 'Profile',       Icon: User },
  { id: 'addresses',   label: 'Addresses',     Icon: MapPin },
  { id: 'preferences', label: 'Preferences',   Icon: Leaf },
  { id: 'favourites',  label: 'Favourites',    Icon: Heart },
  { id: 'orders',      label: 'Order history', Icon: Receipt },
  { id: 'offers',      label: 'Offers',        Icon: Tag },
  { id: 'help',        label: 'Help',          Icon: MessageSquare },
  { id: 'settings',    label: 'Settings',      Icon: Settings },
]

// ── Main component ────────────────────────────────────────────────────────────

interface Props {
  token: string
  initialProfile: { id: string; name: string; email: string; city: string; address: string } | null
  onClose: () => void
  onLogout: () => void
  onProfileUpdate: (p: { id: string; name: string; email: string; city: string; address: string }) => void
  setNotice: (msg: string) => void
  onOpenRestaurant?: (id: string) => void
}

export default function AccountPage({
  token,
  initialProfile,
  onClose,
  onLogout,
  onProfileUpdate,
  setNotice,
  onOpenRestaurant,
}: Props) {
  const [tab, setTab] = useState<Tab>('profile')
  const [profile, setProfile] = useState<FullProfile | null>(null)
  const [profileLoading, setProfileLoading] = useState(true)
  const [profileError, setProfileError] = useState('')

  // Profile edit
  const [editMode, setEditMode] = useState(false)
  const [editName, setEditName] = useState('')
  const [editCity, setEditCity] = useState('')
  const [editAddress, setEditAddress] = useState('')
  const [editBudget, setEditBudget] = useState('')
  const [editSaving, setEditSaving] = useState(false)
  const [editError, setEditError] = useState('')

  // Preferences edit
  const [prefMode, setPrefMode] = useState(false)
  const [prefDiet, setPrefDiet] = useState('any')
  const [prefAllergens, setPrefAllergens] = useState<string[]>([])
  const [prefSaving, setPrefSaving] = useState(false)
  const [prefError, setPrefError] = useState('')

  // Orders
  const [orders, setOrders] = useState<Order[]>([])
  const [ordersLoading, setOrdersLoading] = useState(false)
  const [ordersError, setOrdersError] = useState('')

  // Favourites
  const [favs, setFavs] = useState<FavRestaurant[]>([])

  const overlayRef = useRef<HTMLDivElement>(null)

  // Load full profile
  useEffect(() => {
    setProfileLoading(true)
    setProfileError('')
    req<FullProfile>('/api/profile', token)
      .then(p => {
        setProfile(p)
        setEditName(p.name)
        setEditCity(p.city)
        setEditAddress(p.address)
        setEditBudget(String(p.budget))
        setPrefDiet(p.diet || 'any')
        setPrefAllergens(p.allergens || [])
      })
      .catch(e => setProfileError(e instanceof Error ? e.message : 'Unable to load profile'))
      .finally(() => setProfileLoading(false))
  }, [token])

  // Load favs from storage whenever profile is ready
  useEffect(() => {
    if (profile?.id) setFavs(loadFavs(profile.id))
  }, [profile?.id])

  // Load orders when that tab is first opened
  const ordersLoaded = useRef(false)
  useEffect(() => {
    if (tab === 'orders' && !ordersLoaded.current) {
      ordersLoaded.current = true
      setOrdersLoading(true)
      setOrdersError('')
      req<{ orders: Order[] }>('/api/orders', token)
        .then(d => setOrders(d.orders))
        .catch(e => setOrdersError(e instanceof Error ? e.message : 'Unable to load orders'))
        .finally(() => setOrdersLoading(false))
    }
  }, [tab, token])

  // ESC to close
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  // ── Save profile ────────────────────────────────────────────────────────────

  async function saveProfile() {
    if (!editName.trim()) { setEditError('Name is required'); return }
    setEditError('')
    setEditSaving(true)
    try {
      const updated = await req<FullProfile>('/api/profile', token, {
        method: 'PUT',
        body: JSON.stringify({
          name: editName.trim(),
          city: editCity.trim(),
          address: editAddress.trim(),
          budget: parseFloat(editBudget) || 500,
        }),
      })
      setProfile(updated)
      onProfileUpdate({ id: updated.id, name: updated.name, email: updated.email, city: updated.city, address: updated.address })
      setEditMode(false)
      setNotice('Profile updated')
    } catch (e) {
      setEditError(e instanceof Error ? e.message : 'Unable to save profile')
    } finally {
      setEditSaving(false)
    }
  }

  // ── Save preferences ────────────────────────────────────────────────────────

  async function savePreferences() {
    setPrefError('')
    setPrefSaving(true)
    try {
      const updated = await req<FullProfile>('/api/profile', token, {
        method: 'PUT',
        body: JSON.stringify({ diet: prefDiet, allergens: prefAllergens }),
      })
      setProfile(updated)
      setPrefMode(false)
      setNotice('Preferences saved')
    } catch (e) {
      setPrefError(e instanceof Error ? e.message : 'Unable to save preferences')
    } finally {
      setPrefSaving(false)
    }
  }

  // ── Remove favourite ────────────────────────────────────────────────────────

  function removeFav(id: string) {
    if (!profile) return
    const updated = favs.filter(f => f.id !== id)
    saveFavs(profile.id, updated)
    setFavs(updated)
    setNotice('Removed from favourites')
  }

  // ── Render helpers ──────────────────────────────────────────────────────────

  const displayName = profile?.name || initialProfile?.name || ''
  const displayEmail = profile?.email || initialProfile?.email || ''

  function renderProfile() {
    if (profileLoading) return <div className="ap-loading"><span className="ap-spinner" /><p>Loading profile…</p></div>
    if (profileError) return <div className="ap-error-block"><p>{profileError}</p><button className="ap-btn-secondary" onClick={() => window.location.reload()}>Retry</button></div>
    if (!profile) return null

    return (
      <div className="ap-section">
        {/* Avatar banner */}
        <div className="ap-profile-banner">
          <div className="ap-avatar-lg">{initials(profile.name) || '?'}</div>
          <div className="ap-profile-banner-info">
            <h2 className="ap-profile-name">{profile.name || <em className="ap-muted">No name set</em>}</h2>
            <p className="ap-profile-email">{profile.email}</p>
            {profile.city && <p className="ap-profile-meta">📍 {profile.city}</p>}
          </div>
          {!editMode && (
            <button className="ap-btn-outline ap-edit-btn" onClick={() => { setEditMode(true); setEditError('') }}>
              Edit profile
            </button>
          )}
        </div>

        {editMode ? (
          <div className="ap-card ap-edit-form">
            <h3>Edit profile</h3>
            <label className="ap-label">
              Full name *
              <input
                className="ap-input"
                value={editName}
                onChange={e => setEditName(e.target.value)}
                placeholder="Your full name"
                maxLength={100}
              />
            </label>
            <label className="ap-label">
              City
              <select className="ap-input" value={editCity} onChange={e => setEditCity(e.target.value)}>
                <option value="">Select city</option>
                {CITIES.map(c => <option key={c} value={c}>{c}</option>)}
                <option value={editCity && !CITIES.includes(editCity) ? editCity : '__other'}>
                  {editCity && !CITIES.includes(editCity) ? editCity : 'Other'}
                </option>
              </select>
            </label>
            <label className="ap-label">
              Delivery address
              <input
                className="ap-input"
                value={editAddress}
                onChange={e => setEditAddress(e.target.value)}
                placeholder="House / flat, street, area"
                maxLength={300}
              />
            </label>
            <label className="ap-label">
              Monthly budget (₹)
              <input
                className="ap-input"
                type="number"
                min="0"
                max="100000"
                step="50"
                value={editBudget}
                onChange={e => setEditBudget(e.target.value)}
              />
            </label>
            {editError && <p className="ap-form-error">{editError}</p>}
            <div className="ap-row-gap">
              <button className="ap-btn-primary" onClick={saveProfile} disabled={editSaving}>
                {editSaving ? 'Saving…' : 'Save changes'}
              </button>
              <button className="ap-btn-ghost" onClick={() => { setEditMode(false); setEditError('') }}>Cancel</button>
            </div>
          </div>
        ) : (
          <div className="ap-card">
            <h3>Account information</h3>
            <dl className="ap-dl">
              <div className="ap-dl-row"><dt>Name</dt><dd>{profile.name || <em className="ap-muted">—</em>}</dd></div>
              <div className="ap-dl-row"><dt>Email</dt><dd>{profile.email}</dd></div>
              <div className="ap-dl-row"><dt>City</dt><dd>{profile.city || <em className="ap-muted">—</em>}</dd></div>
              <div className="ap-dl-row"><dt>Budget</dt><dd>₹{profile.budget ?? 500} / month</dd></div>
            </dl>
          </div>
        )}
      </div>
    )
  }

  function renderAddresses() {
    if (profileLoading) return <div className="ap-loading"><span className="ap-spinner" /><p>Loading…</p></div>
    if (!profile) return null

    const hasAddress = !!profile.address?.trim()

    return (
      <div className="ap-section">
        <div className="ap-section-header">
          <h2>Delivery addresses</h2>
          <p className="ap-section-sub">Your saved address is used as the default delivery location.</p>
        </div>

        {hasAddress ? (
          <div className="ap-address-card ap-card">
            <div className="ap-address-icon">🏠</div>
            <div className="ap-address-body">
              <span className="ap-address-label">Home</span>
              <p className="ap-address-text">{profile.address}</p>
              {profile.city && <p className="ap-address-city">{profile.city}</p>}
            </div>
            <span className="ap-default-badge">Default</span>
          </div>
        ) : (
          <div className="ap-empty-state">
            <span>📍</span>
            <p>No address saved yet.</p>
          </div>
        )}

        {/* Edit address via profile */}
        {!editMode ? (
          <button
            className="ap-btn-outline ap-add-address-btn"
            onClick={() => { setEditMode(true); setEditError(''); setTab('profile') }}
          >
            {hasAddress ? 'Edit address' : '+ Add address'}
          </button>
        ) : null}

        <p className="ap-hint">
          To add or change your address, use <button className="ap-link-btn" onClick={() => { setTab('profile'); setEditMode(true) }}>Edit profile</button>.
        </p>
      </div>
    )
  }

  function renderPreferences() {
    if (profileLoading) return <div className="ap-loading"><span className="ap-spinner" /><p>Loading…</p></div>
    if (!profile) return null

    const currentDietOption = DIET_OPTIONS.find(d => d.value === (profile.diet || 'any')) || DIET_OPTIONS[0]

    return (
      <div className="ap-section">
        <div className="ap-section-header">
          <h2>Food preferences</h2>
          <p className="ap-section-sub">
            These preferences guide Genie AI's recommendations. They are not an allergen-safety guarantee — always check dish details.
          </p>
        </div>

        {prefMode ? (
          <div className="ap-card ap-edit-form">
            <h3>Edit preferences</h3>

            <p className="ap-label-heading">Diet</p>
            <div className="ap-diet-grid">
              {DIET_OPTIONS.map(opt => (
                <button
                  key={opt.value}
                  className={`ap-diet-btn${prefDiet === opt.value ? ' ap-diet-btn--active' : ''}`}
                  onClick={() => setPrefDiet(opt.value)}
                >
                  <span className="ap-diet-dot" data-diet={opt.value} aria-hidden="true" />
                  <span>{opt.label}</span>
                </button>
              ))}
            </div>

            <p className="ap-label-heading">Allergens to avoid</p>
            <div className="ap-allergen-grid">
              {ALLERGEN_OPTIONS.map(a => {
                const active = prefAllergens.includes(a)
                return (
                  <button
                    key={a}
                    className={`ap-allergen-chip${active ? ' ap-allergen-chip--active' : ''}`}
                    onClick={() =>
                      setPrefAllergens(prev =>
                        active ? prev.filter(x => x !== a) : [...prev, a],
                      )
                    }
                  >
                    {a}
                  </button>
                )
              })}
            </div>

            {prefError && <p className="ap-form-error">{prefError}</p>}
            <div className="ap-row-gap">
              <button className="ap-btn-primary" onClick={savePreferences} disabled={prefSaving}>
                {prefSaving ? 'Saving…' : 'Save preferences'}
              </button>
              <button className="ap-btn-ghost" onClick={() => { setPrefMode(false); setPrefError('') }}>Cancel</button>
            </div>
          </div>
        ) : (
          <>
            <div className="ap-card">
              <h3>Diet</h3>
              <div className="ap-pref-display">
                <span className="ap-diet-dot" data-diet={currentDietOption.value} aria-hidden="true" />
                <span className="ap-pref-label">{currentDietOption.label}</span>
              </div>
            </div>

            <div className="ap-card">
              <h3>Allergens to avoid</h3>
              {profile.allergens.length > 0 ? (
                <div className="ap-chip-list">
                  {profile.allergens.map(a => (
                    <span key={a} className="ap-chip ap-chip--accent">{a}</span>
                  ))}
                </div>
              ) : (
                <p className="ap-muted-text">None selected</p>
              )}
            </div>

            <button className="ap-btn-outline" onClick={() => { setPrefMode(true); setPrefDiet(profile.diet || 'any'); setPrefAllergens([...(profile.allergens || [])]) }}>
              Edit preferences
            </button>
          </>
        )}
      </div>
    )
  }

  function renderFavourites() {
    return (
      <div className="ap-section">
        <div className="ap-section-header">
          <h2>Favourite restaurants</h2>
          <p className="ap-section-sub">Restaurants you've saved. Tap to open.</p>
        </div>

        {favs.length === 0 ? (
          <div className="ap-empty-state">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{color:'#c9c5c8'}}><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
            <p>No favourites yet.</p>
            <small>Heart a restaurant on its page to save it here.</small>
          </div>
        ) : (
          <div className="ap-fav-list">
            {favs.map(r => (
              <div key={r.id} className="ap-card ap-fav-row">
                <div className="ap-fav-avatar">{r.name.slice(0, 2).toUpperCase()}</div>
                <div className="ap-fav-info">
                  <strong>{r.name}</strong>
                  <span>{r.cuisine} · {r.city}</span>
                  <span className="ap-rating">★ {r.rating}</span>
                </div>
                <div className="ap-fav-actions">
                  {onOpenRestaurant && (
                    <button
                      className="ap-btn-outline ap-fav-open"
                      onClick={() => { onClose(); onOpenRestaurant(r.id) }}
                    >
                      Open
                    </button>
                  )}
                  <button className="ap-btn-ghost ap-fav-remove" onClick={() => removeFav(r.id)} aria-label={`Remove ${r.name} from favourites`}>
                    ✕
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  function renderOrders() {
    return (
      <div className="ap-section">
        <div className="ap-section-header">
          <h2>Order history</h2>
        </div>

        {ordersLoading && <div className="ap-loading"><span className="ap-spinner" /><p>Loading orders…</p></div>}
        {ordersError && <div className="ap-error-block"><p>{ordersError}</p><button className="ap-btn-secondary" onClick={() => { ordersLoaded.current = false; setOrdersLoading(true); req<{ orders: Order[] }>('/api/orders', token).then(d => setOrders(d.orders)).catch(e => setOrdersError(e instanceof Error ? e.message : 'Error')).finally(() => setOrdersLoading(false)) }}>Retry</button></div>}

        {!ordersLoading && !ordersError && orders.length === 0 && (
          <div className="ap-empty-state">
            <span>🧾</span>
            <p>No orders yet.</p>
          </div>
        )}

        {!ordersLoading && orders.length > 0 && (
          <div className="ap-order-list">
            {orders.map(order => (
              <div key={order.order_id} className="ap-card ap-order-row">
                <div className="ap-order-top">
                  <strong>{order.restaurant.name}</strong>
                  <span className={`ap-status ap-status--${order.status.toLowerCase()}`}>{order.status}</span>
                </div>
                <p className="ap-order-items">
                  {order.items.map(i => `${i.quantity} × ${i.name}`).join(', ')}
                </p>
                <div className="ap-order-footer">
                  <span>₹{order.grand_total.toFixed(2)}</span>
                  <span className="ap-order-date">
                    {new Date(order.created_at).toLocaleDateString('en-IN', {
                      day: 'numeric', month: 'short', year: 'numeric',
                    })}
                  </span>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    )
  }

  function renderOffers() {
    return (
      <div className="ap-section">
        <div className="ap-section-header">
          <h2>Offers & rewards</h2>
          <p className="ap-section-sub">Your available coupons and rewards will appear here.</p>
        </div>
        <div className="ap-empty-state">
          <span>🏷️</span>
          <p>No offers available right now.</p>
          <small>Keep ordering to unlock rewards.</small>
        </div>
      </div>
    )
  }

  function renderHelp() {
    const faqs = [
      { q: 'How do I cancel an order?', a: 'Open Orders, select your active order, and tap "Cancel order". Cancellation is only possible before the restaurant starts preparing your food.' },
      { q: 'Can I change my delivery address?', a: 'You can update your saved address in Profile → Edit profile. For a specific order, update the address during checkout.' },
      { q: 'Why is a restaurant showing as closed?', a: 'Restaurants set their own hours. If a restaurant appears closed, it is outside its operating hours or temporarily unavailable.' },
      { q: 'How does Genie AI work?', a: 'Genie is an AI assistant that understands your preferences and finds matching dishes from local restaurants. It respects your diet and allergen settings.' },
      { q: 'Is my payment information stored?', a: 'Payment is handled at checkout. No card numbers or sensitive payment credentials are stored in your account.' },
    ]

    return (
      <div className="ap-section">
        <div className="ap-section-header">
          <h2>Help & support</h2>
        </div>

        <div className="ap-card">
          <h3>Frequently asked questions</h3>
          <div className="ap-faq-list">
            {faqs.map((item, i) => (
              <FaqItem key={i} question={item.q} answer={item.a} />
            ))}
          </div>
        </div>

        <div className="ap-card ap-help-links">
          <h3>Contact &amp; support</h3>
          <div className="ap-help-actions">
            <a href="mailto:support@twiggygenie.local" className="ap-help-link">
              <span>✉️</span>
              <div>
                <strong>Email support</strong>
                <small>support@twiggygenie.local</small>
              </div>
            </a>
            <a href="#report" className="ap-help-link" onClick={e => { e.preventDefault(); setNotice('Issue reported — thank you!') }}>
              <span>🚩</span>
              <div>
                <strong>Report an issue</strong>
                <small>Let us know about a problem</small>
              </div>
            </a>
            <a href="#orders" className="ap-help-link" onClick={e => { e.preventDefault(); setTab('orders') }}>
              <span>📦</span>
              <div>
                <strong>Order support</strong>
                <small>View your recent orders</small>
              </div>
            </a>
          </div>
        </div>
      </div>
    )
  }

  function renderSettings() {
    return (
      <div className="ap-section">
        <div className="ap-section-header">
          <h2>Account settings</h2>
        </div>

        <div className="ap-card">
          <h3>Notifications</h3>
          <div className="ap-settings-row">
            <div>
              <strong>Order updates</strong>
              <small>Get notified when your order status changes</small>
            </div>
            <span className="ap-settings-note">Browser notifications</span>
          </div>
        </div>

        <div className="ap-card">
          <h3>Privacy</h3>
          <div className="ap-settings-row">
            <div>
              <strong>Conversation history</strong>
              <small>Your Genie AI chats are saved to your account</small>
            </div>
          </div>
          <div className="ap-settings-row ap-settings-row--last">
            <div>
              <strong>Location data</strong>
              <small>Used to estimate delivery times. Never sold.</small>
            </div>
          </div>
        </div>

        <div className="ap-card">
          <h3>Security</h3>
          <div className="ap-settings-row ap-settings-row--last">
            <div>
              <strong>Password</strong>
              <small>Change your password by signing out and using "Forgot password" at login</small>
            </div>
          </div>
        </div>

        <div className="ap-danger-zone">
          <button className="ap-btn-danger" onClick={onLogout}>
            Sign out
          </button>
          <p className="ap-hint">Signing out removes your session from this device.</p>
        </div>
      </div>
    )
  }

  function renderContent() {
    switch (tab) {
      case 'profile':     return renderProfile()
      case 'addresses':   return renderAddresses()
      case 'preferences': return renderPreferences()
      case 'favourites':  return renderFavourites()
      case 'orders':      return renderOrders()
      case 'offers':      return renderOffers()
      case 'help':        return renderHelp()
      case 'settings':    return renderSettings()
    }
  }

  return (
    <div className="ap-overlay" ref={overlayRef} role="dialog" aria-label="Account" aria-modal="true">
      {/* Top bar */}
      <div className="ap-topbar">
        <button className="ap-back-btn" onClick={onClose} aria-label="Close account">
          <ArrowLeft size={18} strokeWidth={2} />
        </button>
        <div className="ap-topbar-brand">
          <span className="ap-topbar-avatar">{initials(displayName) || '?'}</span>
          <div>
            <strong>{displayName || 'Your account'}</strong>
            <small>{displayEmail}</small>
          </div>
        </div>
        <button className="ap-signout-quick" onClick={onLogout} title="Sign out">
          <LogOut size={16} strokeWidth={1.5} />
        </button>
      </div>

      {/* Body */}
      <div className="ap-body">
        {/* Sidebar nav */}
        <nav className="ap-nav" aria-label="Account sections">
          {TABS.map(t => (
            <button
              key={t.id}
              className={`ap-nav-btn${tab === t.id ? ' ap-nav-btn--active' : ''}`}
              onClick={() => setTab(t.id)}
              aria-current={tab === t.id ? 'page' : undefined}
            >
              <t.Icon size={16} strokeWidth={1.5} className="ap-nav-icon" aria-hidden="true" />
              <span className="ap-nav-label">{t.label}</span>
            </button>
          ))}

          <button className="ap-nav-btn ap-nav-btn--signout" onClick={onLogout}>
            <LogOut size={16} strokeWidth={1.5} className="ap-nav-icon" aria-hidden="true" />
            <span className="ap-nav-label">Sign out</span>
          </button>
        </nav>

        {/* Content */}
        <div className="ap-content" role="main">
          {renderContent()}
        </div>
      </div>
    </div>
  )
}

// ── FAQ accordion item ────────────────────────────────────────────────────────

function FaqItem({ question, answer }: { question: string; answer: string }) {
  const [open, setOpen] = useState(false)
  return (
    <div className="ap-faq-item">
      <button className="ap-faq-q" onClick={() => setOpen(o => !o)} aria-expanded={open}>
        <span>{question}</span>
        <span className={`ap-faq-chevron${open ? ' ap-faq-chevron--open' : ''}`}>⌄</span>
      </button>
      {open && <p className="ap-faq-a">{answer}</p>}
    </div>
  )
}
