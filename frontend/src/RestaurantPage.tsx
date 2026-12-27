import { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { Restaurant, Dish } from './App'
import { getDishImage, getRestaurantImage } from './foodImages'
import './RestaurantPage.css'

const API = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000'

// ── helpers ───────────────────────────────────────────────────────────────────

const rupee = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 })
const fmt   = (n: number) => `₹${rupee.format(n)}`

function cuisineColor(str: string): string {
  let h = 0
  for (let i = 0; i < str.length; i++) h = str.charCodeAt(i) + ((h << 5) - h)
  return `hsl(${Math.abs(h) % 360},42%,76%)`
}

function spiceLabel(level: number) {
  if (level <= 1) return { text: 'Mild',   color: '#4e9c62' }
  if (level <= 2) return { text: 'Medium', color: '#e9a53d' }
  if (level <= 3) return { text: 'Spicy',  color: '#e95b3d' }
  return               { text: 'Very spicy', color: '#b83e28' }
}

// ── types ─────────────────────────────────────────────────────────────────────

interface Props {
  restaurant: Restaurant
  positionInCuisine: number
  onBack: () => void
  addDish: (dish: Pick<Dish, 'id' | 'name'>) => void
  cartItems: { dish_id: string; quantity: number }[]
  token: string
  onOpenCart?: () => void
  userId?: string
  isFav?: boolean
  favRefresh?: number
  onToggleFav?: (r: { id: string; name: string; cuisine: string; city: string; rating: number }) => void
}

// ── dish detail modal ─────────────────────────────────────────────────────────

function DishModal({
  dish,
  restaurantOpen,
  cartQty,
  onAdd,
  onClose,
}: {
  dish: Dish
  restaurantOpen: boolean
  cartQty: number
  onAdd: (d: Dish) => void
  onClose: () => void
}) {
  const spice = spiceLabel(dish.spice_level)

  // close on Escape
  useEffect(() => {
    const fn = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', fn)
    return () => document.removeEventListener('keydown', fn)
  }, [onClose])

  return createPortal(
    <div className="rp-modal-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="rp-modal" role="dialog" aria-modal="true" aria-label={dish.name}>
        {/* hero image */}
        <div className="rp-modal-img-wrap">
          <img
            src={getDishImage(dish.name)}
            alt={dish.name}
            className="rp-modal-img"
            onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none' }}
          />
          <button className="rp-modal-close" aria-label="Close" onClick={onClose}>✕</button>
          <span className={`rp-modal-veg-badge ${dish.veg_type === 'veg' ? 'veg' : 'nonveg'}`}>
            <span />
            {dish.veg_type === 'veg' ? 'Veg' : dish.veg_type === 'egg' ? 'Egg' : 'Non-veg'}
          </span>
        </div>

        <div className="rp-modal-body">
          <h2 className="rp-modal-name">{dish.name}</h2>
          <p  className="rp-modal-desc">{dish.description || 'Freshly prepared with quality ingredients.'}</p>

          {/* tags row */}
          <div className="rp-modal-tags">
            <span className="rp-modal-tag" style={{ color: spice.color, borderColor: spice.color + '44' }}>
              {spice.text}
            </span>
            <span className="rp-modal-tag">{dish.prep_minutes} min</span>
            {dish.jain_friendly && <span className="rp-modal-tag rp-tag-jain">Jain friendly</span>}
            {dish.allergens.map(a => (
              <span key={a} className="rp-modal-tag rp-tag-allergen">Contains {a}</span>
            ))}
          </div>

          {/* price + add */}
          <div className="rp-modal-footer">
            <div>
              <span className="rp-modal-price">{fmt(dish.price)}</span>
              {cartQty > 0 && (
                <span className="rp-modal-in-cart">· {cartQty} in bag</span>
              )}
            </div>
            <button
              className="rp-modal-add-btn"
              disabled={!dish.available || !restaurantOpen}
              onClick={() => { onAdd(dish); onClose() }}
            >
              {!dish.available
                ? 'Unavailable'
                : !restaurantOpen
                ? 'Closed'
                : cartQty > 0
                ? `Add another`
                : 'Add to bag'}
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  )
}

// ── main component ────────────────────────────────────────────────────────────

export default function RestaurantPage({ restaurant, positionInCuisine, onBack, addDish, cartItems, onOpenCart, isFav = false, onToggleFav }: Props) {
  const [dishes,       setDishes]       = useState<Dish[]>([])
  const [loading,      setLoading]      = useState(true)
  const [activeFilter, setActiveFilter] = useState<'all' | 'veg' | 'nonveg'>('all')
  const [activeDish,   setActiveDish]   = useState<Dish | null>(null)
  const headerRef = useRef<HTMLDivElement>(null)
  const [scrolled, setScrolled] = useState(false)

  // load menu
  useEffect(() => {
    setLoading(true)
    fetch(`${API}/api/restaurants/${restaurant.id}/menu`)
      .then(r => r.json())
      .then(data => { if (Array.isArray(data.dishes)) setDishes(data.dishes) })
      .catch(() => {})
      .finally(() => setLoading(false))
  }, [restaurant.id])

  // sticky header shadow on scroll
  useEffect(() => {
    const el = document.querySelector('.rp-root')
    if (!el) return
    const fn = () => setScrolled(el.scrollTop > 10)
    el.addEventListener('scroll', fn, { passive: true })
    return () => el.removeEventListener('scroll', fn)
  }, [])

  // scroll to top on mount
  useEffect(() => {
    document.querySelector('.rp-root')?.scrollTo(0, 0)
    // also scroll the main content area
    document.querySelector('main')?.scrollTo(0, 0)
    window.scrollTo(0, 0)
  }, [])

  // group dishes by veg type for the filter
  const filtered = dishes.filter(d => {
    if (activeFilter === 'veg')    return d.veg_type === 'veg'
    if (activeFilter === 'nonveg') return d.veg_type !== 'veg'
    return true
  })

  // group by category (derive from dish names)
  const groups = groupDishes(filtered)

  const heroImg   = getRestaurantImage(restaurant.cuisine, positionInCuisine)
  const cartCount = cartItems.reduce((s, i) => s + i.quantity, 0)

  function getCartQty(dishId: string) {
    return cartItems.find(i => i.dish_id === dishId)?.quantity ?? 0
  }

  return (
    <div className="rp-root">

      {/* ── Sticky top bar ── */}
      <div className={`rp-topbar${scrolled ? ' rp-topbar-shadow' : ''}`}>
        <button className="rp-back" onClick={onBack} aria-label="Back to restaurants">
          <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
            <path d="m15 18-6-6 6-6"/>
          </svg>
        </button>
        <span className="rp-topbar-name">{restaurant.name}</span>
        {cartCount > 0 && (
          <button className="rp-topbar-bag" onClick={() => onOpenCart?.()} aria-label="View bag">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z"/>
              <line x1="3" y1="6" x2="21" y2="6"/>
              <path d="M16 10a4 4 0 0 1-8 0"/>
            </svg>
            {cartCount} item{cartCount !== 1 ? 's' : ''}
          </button>
        )}
      </div>

      {/* ── Hero banner ── */}
      <div className="rp-hero" ref={headerRef}>
        <img
          src={heroImg}
          alt={restaurant.name}
          className="rp-hero-img"
          onError={e => { (e.currentTarget as HTMLImageElement).style.background = cuisineColor(restaurant.cuisine) }}
        />
        <div className="rp-hero-overlay" />
        <div className="rp-hero-content">
          <div className="rp-hero-badges">
            <span className={`rp-hero-status ${restaurant.is_open ? 'open' : 'closed'}`}>
              {restaurant.is_open ? '● Open now' : '● Closed'}
            </span>
            <span className="rp-hero-cuisine">{restaurant.cuisine}</span>
            {onToggleFav && (
              <button
                className={`rp-fav-btn${isFav ? ' rp-fav-btn--active' : ''}`}
                onClick={() => onToggleFav({ id: restaurant.id, name: restaurant.name, cuisine: restaurant.cuisine, city: restaurant.city, rating: restaurant.rating })}
                aria-label={isFav ? 'Remove from favourites' : 'Add to favourites'}
              >
                {isFav ? (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                ) : (
                  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true"><path d="M20.84 4.61a5.5 5.5 0 0 0-7.78 0L12 5.67l-1.06-1.06a5.5 5.5 0 0 0-7.78 7.78l1.06 1.06L12 21.23l7.78-7.78 1.06-1.06a5.5 5.5 0 0 0 0-7.78z"/></svg>
                )}
              </button>
            )}
          </div>
          <h1 className="rp-hero-name">{restaurant.name}</h1>
          <div className="rp-hero-meta">
            <span>
              <svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{color:'#f5a623'}}><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
              {restaurant.rating.toFixed(1)}
            </span>
            <span className="rp-sep">·</span>
            <span>◷ {restaurant.estimated_delivery_eta ?? '—'} min</span>
            {restaurant.min_item_price && <>
              <span className="rp-sep">·</span>
              <span>{fmt(restaurant.min_item_price)} – {fmt(restaurant.max_item_price ?? restaurant.min_item_price)}</span>
            </>}
          </div>
        </div>
      </div>

      {/* ── Veg / All / Non-veg filter ── */}
      <div className="rp-filter-bar">
        {(['all', 'veg', 'nonveg'] as const).map(f => (
          <button
            key={f}
            className={`rp-filter-btn${activeFilter === f ? ' active' : ''}`}
            onClick={() => setActiveFilter(f)}
          >
            {f === 'all' ? 'All' : f === 'veg' ? (
              <><span className="rp-filter-dot rp-filter-dot--veg" aria-hidden="true"/>Veg</>
            ) : (
              <><span className="rp-filter-dot rp-filter-dot--nonveg" aria-hidden="true"/>Non-veg</>
            )}
          </button>
        ))}
        <span className="rp-filter-count">{filtered.length} items</span>
      </div>

      {/* ── Closed banner ── */}
      {!restaurant.is_open && (
        <div className="rp-closed-notice">
          This restaurant is currently closed and cannot accept new orders.
        </div>
      )}

      {/* ── Menu groups ── */}
      <div className="rp-menu">
        {loading ? (
          <div className="rp-shimmer-wrap">
            {[1,2,3,4,5,6].map(i => (
              <div key={i} className="rp-shimmer-card">
                <div className="rp-shimmer-text">
                  <div className="rp-shimmer-line rp-shimmer-title" />
                  <div className="rp-shimmer-line rp-shimmer-sub" />
                  <div className="rp-shimmer-line rp-shimmer-price" />
                </div>
                <div className="rp-shimmer-img-box" />
              </div>
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="rp-empty">
            <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" style={{color:'#c9c5c8'}}><path d="M3 2h18l-2 7H5L3 2z"/><path d="M5 9l-1 10a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2L19 9"/></svg>
            <p>No {activeFilter === 'veg' ? 'veg' : 'non-veg'} items available.</p>
          </div>
        ) : (
          groups.map(group => (
            <section key={group.label} className="rp-group">
              <h3 className="rp-group-label">{group.label}</h3>
              <div className="rp-dish-list">
                {group.dishes.map(dish => {
                  const qty = getCartQty(dish.id)
                  return (
                    <article
                      key={dish.id}
                      className={`rp-dish-card${!dish.available ? ' rp-dish-unavailable' : ''}`}
                      onClick={() => dish.available && setActiveDish(dish)}
                      role="button"
                      tabIndex={dish.available ? 0 : -1}
                      onKeyDown={e => { if ((e.key === 'Enter' || e.key === ' ') && dish.available) { e.preventDefault(); setActiveDish(dish) } }}
                    >
                      {/* left: info */}
                      <div className="rp-dish-info">
                        {/* veg dot */}
                        <span className={`rp-veg-icon ${dish.veg_type === 'veg' ? 'veg' : 'nonveg'}`} aria-label={dish.veg_type} />

                        <h4 className="rp-dish-name">{dish.name}</h4>
                        <p  className="rp-dish-price">{fmt(dish.price)}</p>
                        <p  className="rp-dish-desc">
                          {dish.description || 'Freshly prepared dish'}
                        </p>
                        {/* tags */}
                        <div className="rp-dish-tags">
                          {dish.jain_friendly && <span className="rp-tag rp-tag-jain">Jain</span>}
                          <span className="rp-tag">{dish.prep_minutes}m</span>
                          {dish.spice_level >= 3 && (
                            <span className="rp-tag rp-tag-spicy">Spicy</span>
                          )}
                          {!dish.available && <span className="rp-tag rp-tag-unavail">Unavailable</span>}
                        </div>
                      </div>

                      {/* right: image + add */}
                      <div className="rp-dish-right">
                        <div className="rp-dish-img-wrap">
                          <img
                            src={getDishImage(dish.name)}
                            alt={dish.name}
                            loading="lazy"
                            className="rp-dish-img"
                            onError={e => {
                              const el = e.currentTarget as HTMLImageElement
                              el.style.display = 'none'
                              el.parentElement!.style.background = cuisineColor(dish.name)
                            }}
                          />
                        </div>
                        <button
                          className={`rp-add-btn${qty > 0 ? ' rp-add-btn-active' : ''}`}
                          disabled={!dish.available || !restaurant.is_open}
                          onClick={e => {
                            e.stopPropagation()
                            addDish({ id: dish.id, name: dish.name })
                          }}
                          aria-label={`Add ${dish.name} to bag`}
                        >
                          {qty > 0 ? `+  ${qty}` : '+ Add'}
                        </button>
                      </div>
                    </article>
                  )
                })}
              </div>
            </section>
          ))
        )}
      </div>

      {/* ── Dish detail modal ── */}
      {activeDish && (
        <DishModal
          dish={activeDish}
          restaurantOpen={restaurant.is_open}
          cartQty={getCartQty(activeDish.id)}
          onAdd={dish => { addDish(dish); setActiveDish(null) }}
          onClose={() => setActiveDish(null)}
        />
      )}
    </div>
  )
}

// ── dish grouping ─────────────────────────────────────────────────────────────

function groupDishes(dishes: Dish[]): { label: string; dishes: Dish[] }[] {
  const ORDER = [
    'Recommended',
    'Biryani & Rice',
    'Main Course',
    'Starters & Snacks',
    'South Indian',
    'Chinese',
    'Breads',
    'Desserts & Sweets',
    'Beverages',
    'Other',
  ]

  function categoryOf(d: Dish): string {
    const n = d.name.toLowerCase()
    if (/biryani|fried rice|jeera rice|lemon rice/.test(n))                        return 'Biryani & Rice'
    if (/dosa|idli|upma|vada|sambhar|uttapam|pongal/.test(n))                      return 'South Indian'
    if (/noodle|manchurian|schezwan|spring roll|hakka|chow|fried rice/.test(n))    return 'Chinese'
    if (/pani puri|vada pav|pav bhaji|bhel|dabeli|chaat|samosa|tikka|kebab|roll/.test(n)) return 'Starters & Snacks'
    if (/paratha|naan|roti|bread|kulcha/.test(n))                                  return 'Breads'
    if (/brownie|cake|gulab|rasmalai|halwa|kheer|payasam|ice cream|kulfi|jalebi|ladoo|chikki|custard|dessert|sweet/.test(n)) return 'Desserts & Sweets'
    if (/juice|lassi|chai|tea|coffee|drink|shake|beverage|water|soda/.test(n))    return 'Beverages'
    if (/butter chicken|paneer|dal|chole|rogan|korma|curry|masala|thali|grilled/.test(n)) return 'Main Course'
    return 'Other'
  }

  const map = new Map<string, Dish[]>()

  // first pass — put top-rated available items in Recommended (up to 4)
  const topRated = [...dishes]
    .filter(d => d.available)
    .sort((a, b) => (b as Dish & { rating?: number }).rating ?? 0 - ((a as Dish & { rating?: number }).rating ?? 0))
    .slice(0, 4)
  if (topRated.length) map.set('Recommended', topRated)

  // second pass — categorise all
  for (const d of dishes) {
    const cat = categoryOf(d)
    if (!map.has(cat)) map.set(cat, [])
    map.get(cat)!.push(d)
  }

  return ORDER
    .filter(label => map.has(label))
    .map(label => ({ label, dishes: map.get(label)! }))
}
