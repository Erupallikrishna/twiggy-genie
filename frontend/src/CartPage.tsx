import { useEffect, useState } from 'react'
import type { Restaurant } from './App'
import { getDishImage, getRestaurantImage } from './foodImages'
import './CartPage.css'

const API = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000'
const rupee = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 })
const fmt = (n: number) => `₹${rupee.format(n)}`

type CartItem = { dish_id: string; name: string; quantity: number; subtotal: number }
type Cart     = { items: CartItem[]; subtotal: number; delivery_fee: number; tax: number; grand_total: number }
type Profile  = { id: string; name: string; email: string; city: string; address: string }
type Order    = { order_id: string; restaurant: { id: string; name: string; city: string }; items: { dish_id: string; name: string; quantity: number; unit_price: number }[]; grand_total: number; address: string; status: string; status_history: { status: string; changed_at: string }[]; estimated_delivery: string | null; created_at: string }

interface Props {
  cart: Cart | null
  token: string
  profile: Profile | null
  onClose: () => void
  onUpdateItem: (dishId: string, qty: number) => void
  onClearCart: () => void
  onCheckoutSuccess: (order: Order) => void
  onSignIn: () => void
  setNotice: (msg: string) => void
}

type View = 'cart' | 'checkout' | 'placing'

async function req<T>(path: string, token: string, opts: RequestInit = {}): Promise<T> {
  const h = new Headers(opts.headers)
  if (token) h.set('Authorization', `Bearer ${token}`)
  if (opts.body && !h.has('Content-Type')) h.set('Content-Type', 'application/json')
  const r = await fetch(`${API}${path}`, { ...opts, headers: h })
  const data = await r.json().catch(() => ({}))
  if (!r.ok) throw new Error(data.detail || `Error ${r.status}`)
  return data as T
}

export default function CartPage({ cart, token, profile, onClose, onUpdateItem, onClearCart, onCheckoutSuccess, onSignIn }: Props) {
  const [view,         setView]         = useState<View>('cart')
  const [address,      setAddress]      = useState(profile?.address ?? '')
  const [instructions, setInstructions] = useState('')
  const [placing,      setPlacing]      = useState(false)
  const [error,        setError]        = useState('')
  const [restaurant,   setRestaurant]   = useState<Restaurant | null>(null)
  const PLATFORM_FEE = 5

  // load restaurant info for display
  useEffect(() => {
    if (!cart?.items.length) return
    const dishId = cart.items[0].dish_id
    req<{ restaurant_id: string }>(`${API}/api/dishes/${dishId}`, token)
      .then(d => req<Restaurant>(`/api/restaurants/${(d as any).restaurant_id}`, ''))
      .then(r => setRestaurant(r))
      .catch(() => {})
  }, [cart?.items[0]?.dish_id])

  useEffect(() => {
    if (profile?.address) setAddress(profile.address)
  }, [profile?.address])

  // close on Escape
  useEffect(() => {
    const fn = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', fn)
    return () => document.removeEventListener('keydown', fn)
  }, [onClose])

  async function placeOrder() {
    if (!address.trim()) { setError('Please enter a delivery address.'); return }
    setError('')
    setPlacing(true)
    setView('placing')
    try {
      // 1. preview (creates confirmation token)
      const preview = await req<{
        grand_total: number
        confirmation_id: string
        requires_extra_approval: boolean
      }>('/api/orders/preview', token, { method: 'POST' })

      // 2. place
      const order = await req<Order>('/api/orders', token, {
        method: 'POST',
        body: JSON.stringify({
          confirmation_id: preview.confirmation_id,
          extra_approval: preview.requires_extra_approval,
        }),
      })
      onCheckoutSuccess(order)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not place order. Please try again.')
      setView('checkout')
    } finally {
      setPlacing(false)
    }
  }

  const items     = cart?.items ?? []
  const subtotal  = cart?.subtotal  ?? 0
  const delivery  = cart?.delivery_fee ?? 0
  const tax       = cart?.tax ?? 0
  const grandTotal = subtotal + delivery + PLATFORM_FEE + tax

  // ── Placing spinner ──
  if (view === 'placing') {
    return (
      <div className="cp-overlay">
        <div className="cp-placing">
          <div className="cp-spinner" />
          <p>Placing your order…</p>
        </div>
      </div>
    )
  }

  // ── Empty cart ──
  if (!token) {
    return (
      <div className="cp-overlay">
        <div className="cp-page">
          <div className="cp-topbar">
            <button className="cp-back" onClick={onClose} aria-label="Back">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6"/></svg>
            </button>
            <span className="cp-topbar-title">Your bag</span>
          </div>
          <div className="cp-empty">
            <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{color:"#c9c5c8"}}><rect x="3" y="11" width="18" height="11" rx="2" ry="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>
            <h3>Sign in to view your bag</h3>
            <p>Your cart items are saved to your account.</p>
            <button className="cp-cta-btn" onClick={() => { onClose(); onSignIn() }}>Sign in</button>
          </div>
        </div>
      </div>
    )
  }

  if (!items.length) {
    return (
      <div className="cp-overlay">
        <div className="cp-page">
          <div className="cp-topbar">
            <button className="cp-back" onClick={onClose} aria-label="Back">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6"/></svg>
            </button>
            <span className="cp-topbar-title">Your bag</span>
          </div>
          <div className="cp-empty">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{color:"#c9c5c8"}}><path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/><line x1="3" y1="6" x2="21" y2="6"/><path d="M16 10a4 4 0 0 1-8 0"/></svg>
            <h3>Your bag is empty</h3>
            <p>Add delicious items from a restaurant to get started.</p>
            <button className="cp-cta-btn" onClick={onClose}>Explore restaurants</button>
          </div>
        </div>
      </div>
    )
  }

  // ── Cart view ──
  if (view === 'cart') {
    return (
      <div className="cp-overlay">
        <div className="cp-page">
          {/* topbar */}
          <div className="cp-topbar">
            <button className="cp-back" onClick={onClose} aria-label="Back">
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6"/></svg>
            </button>
            <span className="cp-topbar-title">Your bag</span>
            <button className="cp-clear-link" onClick={() => { onClearCart(); onClose() }}>Clear</button>
          </div>

          <div className="cp-scroll">
            {/* restaurant header */}
            {restaurant && (
              <div className="cp-restaurant-row">
                <div className="cp-rest-img-wrap">
                  <img
                    src={getRestaurantImage(restaurant.cuisine, 0)}
                    alt={restaurant.name}
                    className="cp-rest-img"
                    onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none' }}
                  />
                </div>
                <div>
                  <h3 className="cp-rest-name">{restaurant.name}</h3>
                  <span className="cp-rest-meta">{restaurant.cuisine} · {restaurant.city}</span>
                </div>
              </div>
            )}

            {/* items */}
            <div className="cp-items">
              {items.map((item: CartItem) => (
                <div className="cp-item" key={item.dish_id}>
                  <div className="cp-item-img-wrap">
                    <img
                      src={getDishImage(item.name)}
                      alt={item.name}
                      loading="lazy"
                      className="cp-item-img"
                      onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none' }}
                    />
                  </div>
                  <div className="cp-item-info">
                    <span className="cp-item-name">{item.name}</span>
                    <span className="cp-item-unit">₹{(item.subtotal / item.quantity).toFixed(0)} each</span>
                  </div>
                  <div className="cp-item-controls">
                    <button
                      className="cp-qty-btn"
                      aria-label={`Remove one ${item.name}`}
                      onClick={() => onUpdateItem(item.dish_id, item.quantity - 1)}
                    >−</button>
                    <span className="cp-qty-val">{item.quantity}</span>
                    <button
                      className="cp-qty-btn"
                      aria-label={`Add one more ${item.name}`}
                      disabled={item.quantity >= 20}
                      onClick={() => onUpdateItem(item.dish_id, item.quantity + 1)}
                    >+</button>
                  </div>
                  <span className="cp-item-subtotal">{fmt(item.subtotal)}</span>
                </div>
              ))}
            </div>

            {/* bill breakdown */}
            <div className="cp-bill">
              <h4 className="cp-bill-title">Bill details</h4>
              <div className="cp-bill-rows">
                <div className="cp-bill-row">
                  <span>Item total</span>
                  <span>{fmt(subtotal)}</span>
                </div>
                <div className="cp-bill-row">
                  <span>Delivery fee</span>
                  <span>{fmt(delivery)}</span>
                </div>
                <div className="cp-bill-row">
                  <span>Platform fee</span>
                  <span>{fmt(PLATFORM_FEE)}</span>
                </div>
                <div className="cp-bill-row">
                  <span>Taxes & charges</span>
                  <span>{fmt(tax)}</span>
                </div>
                <div className="cp-bill-row cp-bill-total">
                  <span>To pay</span>
                  <span>{fmt(grandTotal)}</span>
                </div>
              </div>
            </div>

            {/* savings note */}
            <p className="cp-savings-note">
              No additional savings on this order
            </p>
          </div>

          {/* sticky bottom */}
          <div className="cp-bottom-bar">
            <div className="cp-bottom-info">
              <span className="cp-bottom-items">{items.reduce((s: number, i: CartItem) => s + i.quantity, 0)} items</span>
              <span className="cp-bottom-total">{fmt(grandTotal)}</span>
            </div>
            <button className="cp-cta-btn" onClick={() => setView('checkout')}>
              Proceed to checkout →
            </button>
          </div>
        </div>
      </div>
    )
  }

  // ── Checkout view ──
  return (
    <div className="cp-overlay">
      <div className="cp-page">
        {/* topbar */}
        <div className="cp-topbar">
          <button className="cp-back" onClick={() => { setError(''); setView('cart') }} aria-label="Back to cart">
            <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="m15 18-6-6 6-6"/></svg>
          </button>
          <span className="cp-topbar-title">Checkout</span>
        </div>

        <div className="cp-scroll">
          {/* delivery address */}
          <section className="cp-section">
            <h4 className="cp-section-title">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M20 10c0 6-8 12-8 12S4 16 4 10a8 8 0 1 1 16 0z"/><circle cx="12" cy="10" r="3"/></svg>
              Delivery address
            </h4>
            <textarea
              className="cp-address-input"
              rows={3}
              value={address}
              onChange={e => setAddress(e.target.value)}
              placeholder="Enter your full delivery address…"
            />
          </section>

          {/* delivery instructions */}
          <section className="cp-section">
            <h4 className="cp-section-title">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/></svg>
              Delivery instructions <span className="cp-optional">(optional)</span>
            </h4>
            <input
              className="cp-instr-input"
              value={instructions}
              onChange={e => setInstructions(e.target.value)}
              placeholder="e.g. Leave at door, ring bell, call on arrival…"
            />
          </section>

          {/* order summary */}
          <section className="cp-section">
            <h4 className="cp-section-title">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M9 11l3 3L22 4"/><path d="M21 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11"/></svg>
              Order summary
            </h4>
            <div className="cp-summary-items">
              {items.map((item: CartItem) => (
                <div className="cp-summary-row" key={item.dish_id}>
                  <span>{item.quantity} × {item.name}</span>
                  <span>{fmt(item.subtotal)}</span>
                </div>
              ))}
            </div>
          </section>

          {/* payment */}
          <section className="cp-section">
            <h4 className="cp-section-title">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="1" y="4" width="22" height="16" rx="2" ry="2"/><line x1="1" y1="10" x2="23" y2="10"/></svg>
              Payment
            </h4>
            <div className="cp-payment-row">
              <span className="cp-payment-icon" aria-hidden="true"><svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round"><rect x="2" y="6" width="20" height="12" rx="2"/><circle cx="12" cy="12" r="2"/><path d="M6 12h.01M18 12h.01"/></svg></span>
              <div>
                <b>Cash on delivery</b>
                <small>Pay when your order arrives</small>
              </div>
              <span className="cp-payment-check" aria-hidden="true"><svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg></span>
            </div>
          </section>

          {/* bill */}
          <div className="cp-bill">
            <h4 className="cp-bill-title">Bill details</h4>
            <div className="cp-bill-rows">
              <div className="cp-bill-row"><span>Item total</span><span>{fmt(subtotal)}</span></div>
              <div className="cp-bill-row"><span>Delivery fee</span><span>{fmt(delivery)}</span></div>
              <div className="cp-bill-row"><span>Platform fee</span><span>{fmt(PLATFORM_FEE)}</span></div>
              <div className="cp-bill-row"><span>Taxes & charges</span><span>{fmt(tax)}</span></div>
              <div className="cp-bill-row cp-bill-total"><span>To pay</span><span>{fmt(grandTotal)}</span></div>
            </div>
          </div>

          {error && <p className="cp-error">{error}</p>}
        </div>

        {/* sticky bottom */}
        <div className="cp-bottom-bar">
          <div className="cp-bottom-info">
            <span className="cp-bottom-items">{items.reduce((s, i) => s + i.quantity, 0)} items</span>
            <span className="cp-bottom-total">{fmt(grandTotal)}</span>
          </div>
          <button
            className="cp-cta-btn cp-place-btn"
            onClick={() => void placeOrder()}
            disabled={placing}
          >
            {placing ? 'Placing…' : 'Place order →'}
          </button>
        </div>
      </div>
    </div>
  )
}


