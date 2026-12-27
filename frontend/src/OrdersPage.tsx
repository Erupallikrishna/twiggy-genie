import { useEffect, useState } from 'react'
import { getRestaurantImage, getDishImage } from './foodImages'
import './OrdersPage.css'

// ── Types ─────────────────────────────────────────────────────────────────────

type OrderItem = { dish_id: string; name: string; quantity: number; unit_price: number }
type StatusEntry = { status: string; changed_at: string }
export type Order = {
  order_id: string
  restaurant: { id: string; name: string; city: string }
  items: OrderItem[]
  subtotal: number
  delivery_fee: number
  tax: number
  grand_total: number
  address: string
  status: string
  status_history: StatusEntry[]
  estimated_delivery: string | null
  created_at: string
}

type Tab = 'all' | 'active' | 'delivered' | 'cancelled'

interface Props {
  orders: Order[]
  selectedOrder: Order | null
  token: string
  loading: boolean
  onRefresh: () => void
  onSelect: (o: Order) => void
  onCancel: (o: Order) => void
  onReorder: (o: Order) => void
  onExplore: () => void
  onSignIn: () => void
}

// ── Constants ─────────────────────────────────────────────────────────────────

const STAGES = [
  { key: 'PLACED',           label: 'Order placed',        icon: '·' },
  { key: 'ACCEPTED',         label: 'Restaurant accepted',  icon: '·' },
  { key: 'PREPARING',        label: 'Preparing your food',  icon: '·' },
  { key: 'OUT_FOR_DELIVERY', label: 'Out for delivery',     icon: '·' },
  { key: 'DELIVERED',        label: 'Delivered',            icon: '·' },
]

const STAGE_INDEX: Record<string, number> = Object.fromEntries(STAGES.map((s, i) => [s.key, i]))

const STATUS_META: Record<string, { label: string; color: string; bg: string }> = {
  PLACED:           { label: 'Order placed',   color: '#1a6bbf', bg: '#e8f0fb' },
  ACCEPTED:         { label: 'Accepted',        color: '#1a6bbf', bg: '#e8f0fb' },
  PREPARING:        { label: 'Preparing',       color: '#c97a00', bg: '#fff3d6' },
  OUT_FOR_DELIVERY: { label: 'On the way',      color: '#c97a00', bg: '#fff3d6' },
  DELIVERED:        { label: 'Delivered',       color: '#287348', bg: '#edf6ef' },
  CANCELLED:        { label: 'Cancelled',       color: '#9e3a2b', bg: '#fff4f2' },
}

const rupee = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 })
const fmt   = (n: number) => `₹${rupee.format(n)}`

function timeAgo(iso: string) {
  const diff = Date.now() - new Date(iso).getTime()
  const m = Math.floor(diff / 60000)
  if (m < 1)   return 'just now'
  if (m < 60)  return `${m}m ago`
  const h = Math.floor(m / 60)
  if (h < 24)  return `${h}h ago`
  return new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })
}

function isActive(status: string) {
  return !['DELIVERED', 'CANCELLED'].includes(status)
}

// ── Tracking bar ──────────────────────────────────────────────────────────────

function TrackingBar({ order }: { order: Order }) {
  const current = STAGE_INDEX[order.status] ?? 0
  const isCancelled = order.status === 'CANCELLED'

  if (isCancelled) {
    return (
      <div className="op-tracking op-tracking-cancelled">
        <span className="op-track-cancel-icon">✕</span>
        <div>
          <b>Order cancelled</b>
          <small>
            {order.status_history.find(h => h.status === 'CANCELLED')
              ? new Date(order.status_history.find(h => h.status === 'CANCELLED')!.changed_at).toLocaleString()
              : ''}
          </small>
        </div>
      </div>
    )
  }

  return (
    <div className="op-tracking">
      <div className="op-track-stages">
        {STAGES.map((stage, i) => {
          const done    = i < current
          const active  = i === current
          const future  = i > current
          return (
            <div key={stage.key} className={`op-stage ${done ? 'done' : active ? 'active' : 'future'}`}>
              {/* connector line before each stage except first */}
              {i > 0 && (
                <div className={`op-connector ${i <= current ? 'filled' : ''}`} />
              )}
              <div className="op-stage-dot">
                {done ? '✓' : active ? stage.icon : ''}
              </div>
              <span className="op-stage-label">{stage.label}</span>
              {active && order.status_history.find(h => h.status === stage.key) && (
                <span className="op-stage-time">
                  {new Date(order.status_history.find(h => h.status === stage.key)!.changed_at)
                    .toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}
                </span>
              )}
              {future && <span className="op-stage-label-muted" />}
            </div>
          )
        })}
      </div>
      {order.estimated_delivery && isActive(order.status) && (
        <p className="op-eta">
          🕐 Estimated delivery by{' '}
          <b>{new Date(order.estimated_delivery).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}</b>
        </p>
      )}
    </div>
  )
}

// ── Order card ────────────────────────────────────────────────────────────────

function OrderCard({ order, selected, onSelect }: { order: Order; selected: boolean; onSelect: () => void }) {
  const meta   = STATUS_META[order.status] ?? STATUS_META.PLACED
  const imgSrc = getRestaurantImage(order.restaurant.name, 0)

  return (
    <article
      className={`op-card${selected ? ' op-card-active' : ''}`}
      onClick={onSelect}
      role="button"
      tabIndex={0}
      onKeyDown={e => (e.key === 'Enter' || e.key === ' ') && onSelect()}
    >
      <div className="op-card-img-wrap">
        <img
          src={imgSrc}
          alt={order.restaurant.name}
          loading="lazy"
          className="op-card-img"
          onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none' }}
        />
      </div>
      <div className="op-card-body">
        <div className="op-card-top">
          <h4 className="op-card-name">{order.restaurant.name}</h4>
          <span className="op-status-badge" style={{ color: meta.color, background: meta.bg }}>
            {meta.label}
          </span>
        </div>
        <p className="op-card-items">
          {order.items.map(i => `${i.quantity}× ${i.name}`).join(', ')}
        </p>
        <div className="op-card-footer">
          <span className="op-card-total">{fmt(order.grand_total)}</span>
          <span className="op-card-time">{timeAgo(order.created_at)}</span>
        </div>
        {isActive(order.status) && (
          <div className="op-card-active-pill">● Live tracking</div>
        )}
      </div>
    </article>
  )
}

// ── Order detail ──────────────────────────────────────────────────────────────

function OrderDetail({
  order,
  onCancel,
  onReorder,
  onClose,
}: {
  order: Order
  onCancel: (o: Order) => void
  onReorder: (o: Order) => void
  onClose?: () => void
}) {
  const meta      = STATUS_META[order.status] ?? STATUS_META.PLACED
  const heroImg   = getRestaurantImage(order.restaurant.name, 0)
  const canCancel = ['PLACED', 'ACCEPTED'].includes(order.status)
  const isDone    = order.status === 'DELIVERED'

  return (
    <div className="op-detail">
      {/* mobile close */}
      {onClose && (
        <button className="op-detail-close" onClick={onClose} aria-label="Back">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="m15 18-6-6 6-6"/>
          </svg>
        </button>
      )}

      {/* hero */}
      <div className="op-detail-hero">
        <img src={heroImg} alt={order.restaurant.name} className="op-detail-hero-img"
          onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none' }} />
        <div className="op-detail-hero-overlay" />
        <div className="op-detail-hero-content">
          <span className="op-status-badge op-status-badge-lg" style={{ color: meta.color, background: meta.bg }}>
            {meta.label}
          </span>
          <h3 className="op-detail-rest">{order.restaurant.name}</h3>
          <p className="op-detail-id">{order.order_id} · {new Date(order.created_at).toLocaleString()}</p>
        </div>
      </div>

      {/* tracking */}
      <div className="op-detail-section">
        <h4 className="op-detail-section-title">Tracking</h4>
        <TrackingBar order={order} />
      </div>

      {/* items */}
      <div className="op-detail-section">
        <h4 className="op-detail-section-title">Your order</h4>
        <div className="op-detail-items">
          {order.items.map(item => (
            <div className="op-detail-item" key={item.dish_id}>
              <div className="op-detail-item-img-wrap">
                <img
                  src={getDishImage(item.name)}
                  alt={item.name}
                  loading="lazy"
                  className="op-detail-item-img"
                  onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none' }}
                />
              </div>
              <div className="op-detail-item-info">
                <span className="op-detail-item-name">{item.name}</span>
                <span className="op-detail-item-qty">{item.quantity} × {fmt(item.unit_price)}</span>
              </div>
              <span className="op-detail-item-sub">{fmt(item.quantity * item.unit_price)}</span>
            </div>
          ))}
        </div>
      </div>

      {/* bill */}
      <div className="op-detail-section op-bill">
        <h4 className="op-detail-section-title">Bill details</h4>
        <div className="op-bill-rows">
          <div className="op-bill-row"><span>Item total</span><span>{fmt(order.subtotal)}</span></div>
          <div className="op-bill-row"><span>Delivery fee</span><span>{fmt(order.delivery_fee)}</span></div>
          <div className="op-bill-row"><span>Taxes & charges</span><span>{fmt(order.tax)}</span></div>
          <div className="op-bill-row op-bill-total"><span>Total paid</span><span>{fmt(order.grand_total)}</span></div>
        </div>
      </div>

      {/* delivery */}
      <div className="op-detail-section">
        <h4 className="op-detail-section-title">Delivery details</h4>
        <p className="op-detail-addr">📍 {order.address}</p>
        {order.estimated_delivery && (
          <p className="op-detail-addr">
            🕐 {isDone ? 'Delivered at' : 'Estimated by'}{' '}
            {new Date(order.estimated_delivery).toLocaleString()}
          </p>
        )}
      </div>

      {/* actions */}
      <div className="op-detail-actions">
        {isDone && (
          <button className="op-reorder-btn" onClick={() => onReorder(order)}>
            ↻ Reorder
          </button>
        )}
        {canCancel && (
          <button className="op-cancel-btn" onClick={() => onCancel(order)}>
            Cancel order
          </button>
        )}
      </div>
    </div>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function OrdersPage({
  orders,
  selectedOrder,
  token,
  loading,
  onRefresh,
  onSelect,
  onCancel,
  onReorder,
  onExplore,
  onSignIn,
}: Props) {
  const [tab, setTab]           = useState<Tab>('all')
  const [detailOpen, setDetailOpen] = useState(false)   // mobile detail overlay

  // auto-open detail when order is selected externally (e.g. after checkout)
  useEffect(() => {
    if (selectedOrder) setDetailOpen(true)
  }, [selectedOrder?.order_id])

  const filtered = orders.filter(o => {
    if (tab === 'active')    return isActive(o.status)
    if (tab === 'delivered') return o.status === 'DELIVERED'
    if (tab === 'cancelled') return o.status === 'CANCELLED'
    return true
  })

  if (!token) {
    return (
      <div className="op-root">
        <div className="op-empty">
          <span>🔐</span>
          <h3>Sign in to view your orders</h3>
          <p>Your order history and live tracking will appear here.</p>
          <button className="op-cta" onClick={onSignIn}>Sign in</button>
        </div>
      </div>
    )
  }

  return (
    <div className="op-root">
      {/* header */}
      <div className="op-header">
        <div>
          <span className="op-kicker">YOUR ACCOUNT</span>
          <h2 className="op-title">Orders</h2>
        </div>
        <button className="op-refresh" onClick={onRefresh} aria-label="Refresh orders">
          <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="M3 12a9 9 0 0 1 9-9 9.75 9.75 0 0 1 6.74 2.74L21 8"/>
            <path d="M21 3v5h-5"/>
            <path d="M21 12a9 9 0 0 1-9 9 9.75 9.75 0 0 1-6.74-2.74L3 16"/>
            <path d="M8 16H3v5"/>
          </svg>
        </button>
      </div>

      {/* tabs */}
      <div className="op-tabs" role="tablist">
        {(['all', 'active', 'delivered', 'cancelled'] as Tab[]).map(t => (
          <button
            key={t}
            role="tab"
            aria-selected={tab === t}
            className={`op-tab${tab === t ? ' op-tab-active' : ''}`}
            onClick={() => setTab(t)}
          >
            {t.charAt(0).toUpperCase() + t.slice(1)}
            {t === 'active' && orders.filter(o => isActive(o.status)).length > 0 && (
              <span className="op-tab-dot" />
            )}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="op-shimmer-list">
          {[1,2,3].map(i => (
            <div key={i} className="op-shimmer-card">
              <div className="op-shimmer-img" />
              <div className="op-shimmer-lines">
                <div className="op-shimmer-line op-shimmer-title" />
                <div className="op-shimmer-line op-shimmer-sub" />
                <div className="op-shimmer-line op-shimmer-price" />
              </div>
            </div>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="op-empty">
          <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{color:'#c9c5c8'}}><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="2"/></svg>
          <h3>
            {tab === 'all'
              ? 'No orders yet'
              : tab === 'active'
              ? 'No active orders'
              : tab === 'delivered'
              ? 'No delivered orders'
              : 'No cancelled orders'}
          </h3>
          <p>
            {tab === 'all'
              ? 'Your order history will appear here after you place your first order.'
              : `Switch to All to see your complete order history.`}
          </p>
          {tab === 'all' && (
            <button className="op-cta" onClick={onExplore}>Explore restaurants →</button>
          )}
        </div>
      ) : (
        <div className="op-layout">
          {/* order list */}
          <div className="op-list">
            {filtered.map(order => (
              <OrderCard
                key={order.order_id}
                order={order}
                selected={selectedOrder?.order_id === order.order_id}
                onSelect={() => { onSelect(order); setDetailOpen(true) }}
              />
            ))}
          </div>

          {/* detail panel — desktop sidebar */}
          <div className="op-detail-panel">
            {selectedOrder ? (
              <OrderDetail
                order={selectedOrder}
                onCancel={onCancel}
                onReorder={onReorder}
              />
            ) : (
              <div className="op-detail-placeholder">
                <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{color:'#c9c5c8',marginBottom:8}}><path d="M9 5H7a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2"/><rect x="9" y="3" width="6" height="4" rx="2"/><path d="M9 12h6M9 16h4"/></svg>
                <p>Select an order to view details</p>
              </div>
            )}
          </div>
        </div>
      )}

      {/* mobile: detail as full-screen overlay */}
      {detailOpen && selectedOrder && (
        <div className="op-detail-overlay">
          <OrderDetail
            order={selectedOrder}
            onCancel={o => { onCancel(o); setDetailOpen(false) }}
            onReorder={o => { onReorder(o); setDetailOpen(false) }}
            onClose={() => setDetailOpen(false)}
          />
        </div>
      )}
    </div>
  )
}

