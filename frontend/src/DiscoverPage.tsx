import { useEffect, useRef, useState } from 'react'
import type { Restaurant, Dish } from './App'
import {
  getDishImage,
  getRestaurantImage,
  CATEGORY_IMAGES,
  BANNER_IMAGES,
} from './foodImages'
import './DiscoverPage.css'

// ── Types ─────────────────────────────────────────────────────────────────────

type Suggestion = {
  dish_id: string
  dish_name: string
  price: number
  restaurant: string
  city: string
  estimated_total: number
}

// ── Props ─────────────────────────────────────────────────────────────────────

interface DiscoverPageProps {
  restaurants: Restaurant[]
  city: string
  query: string
  setQuery: (q: string) => void
  showAllRestaurants: boolean
  setShowAllRestaurants: (v: boolean | ((c: boolean) => boolean)) => void
  selected: Restaurant | null
  dishes: Dish[]
  openRestaurant: (r: Restaurant) => void
  setSelected: (r: Restaurant | null) => void
  addDish: (dish: Pick<Dish, 'id' | 'name'>) => void
  token: string
  activeNav: string
}

// ── Static data ───────────────────────────────────────────────────────────────

const CATEGORIES = [
  { label: 'Biryani',      query: 'Biryani'      },
  { label: 'Pizza',        query: 'Pizza'        },
  { label: 'Burger',       query: 'Burger'       },
  { label: 'North Indian', query: 'North Indian' },
  { label: 'South Indian', query: 'South Indian' },
  { label: 'Chinese',      query: 'Chinese'      },
  { label: 'Desserts',     query: 'Desserts'     },
  { label: 'Ice Cream',    query: 'Ice Cream'    },
  { label: 'Rolls',        query: 'Rolls'        },
  { label: 'Healthy',      query: 'Healthy'      },
  { label: 'Seafood',      query: 'Seafood'      },
  { label: 'Street Food',  query: 'Street Food'  },
]

const BANNERS = [
  {
    headline: 'Free delivery on first order',
    sub:      'No minimum order. Limited time offer.',
    cta:      'Order now',
    img:      BANNER_IMAGES.freeDelivery,
    bg:       '#1a1a2e',
  },
  {
    headline: 'Up to 40% off on top restaurants',
    sub:      'Exclusive deals every day, only on Genie.',
    cta:      'Explore offers',
    img:      BANNER_IMAGES.topRestaurants,
    bg:       '#16213e',
  },
  {
    headline: 'Order ₹500+ get free dessert',
    sub:      'Because every meal deserves a sweet ending.',
    cta:      'Grab the deal',
    img:      BANNER_IMAGES.freeDessert,
    bg:       '#0f3460',
  },
]

// ── Helpers ───────────────────────────────────────────────────────────────────

function cuisineColor(str: string): string {
  let hash = 0
  for (let i = 0; i < str.length; i++) hash = str.charCodeAt(i) + ((hash << 5) - hash)
  const h = Math.abs(hash) % 360
  return `hsl(${h},42%,76%)`
}

function formatPrice(n: number | null): string {
  if (n === null) return '—'
  return `₹${new Intl.NumberFormat('en-IN', { maximumFractionDigits: 0 }).format(n)}`
}

// ── FoodImage — lazy <img> with graceful fallback ─────────────────────────────

function FoodImage({
  src,
  alt,
  fallbackColor,
  className,
}: {
  src: string
  alt: string
  fallbackColor: string
  className?: string
}) {
  const [failed, setFailed] = useState(false)
  useEffect(() => setFailed(false), [src])

  if (failed) {
    return (
      <div
        className={`${className ?? ''} dp-img-fallback`}
        style={{ background: fallbackColor }}
        aria-label={alt}
        role="img"
      />
    )
  }
  return (
    <img
      src={src}
      alt={alt}
      loading="lazy"
      decoding="async"
      className={className}
      onError={() => setFailed(true)}
    />
  )
}

// ── Restaurant card ───────────────────────────────────────────────────────────

function RestaurantCard({
  restaurant,
  positionInCuisine,
  index,
  onOpen,
}: {
  restaurant: Restaurant
  positionInCuisine: number
  index: number
  onOpen: (r: Restaurant) => void
}) {
  const imgSrc   = getRestaurantImage(restaurant.cuisine, positionInCuisine)
  const fallback = cuisineColor(restaurant.cuisine)
  const priceBand = (restaurant as Restaurant & { price_band?: number }).price_band
  const offerLabel = priceBand === 1 ? 'GREAT VALUE' : priceBand === 3 ? 'PREMIUM' : null

  return (
    <article
      className="dp-restaurant-card"
      style={{ animationDelay: `${index * 40}ms` }}
      role="button"
      tabIndex={0}
      aria-label={`View ${restaurant.name} menu`}
      onClick={() => onOpen(restaurant)}
      onKeyDown={e => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpen(restaurant) }
      }}
    >
      <div className="dp-rc-image-wrap">
        <FoodImage src={imgSrc} alt={restaurant.name} fallbackColor={fallback} className="dp-rc-image" />
        <div className="dp-rc-rating">
          <svg width="11" height="11" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true" style={{color:'#f5a623',flexShrink:0}}><polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/></svg>
          {restaurant.rating.toFixed(1)}
        </div>
        {offerLabel && <div className="dp-rc-offer">{offerLabel}</div>}
        {!restaurant.is_open && <div className="dp-rc-closed-overlay">Closed</div>}
      </div>
      <div className="dp-rc-body">
        <h3 className="dp-rc-name">{restaurant.name}</h3>
        <div className="dp-rc-meta">
          <span className="dp-rc-cuisine">{restaurant.cuisine}</span>
          <span className="dp-rc-dot" aria-hidden="true">·</span>
          <span className="dp-rc-eta">◷ {restaurant.estimated_delivery_eta ?? '—'} min</span>
        </div>
        <div className="dp-rc-footer">
          <span className="dp-rc-price">
            {formatPrice(restaurant.min_item_price)} – {formatPrice(restaurant.max_item_price)}
          </span>
          <span className={restaurant.is_open ? 'dp-rc-open' : 'dp-rc-closed'}>
            {restaurant.is_open ? 'Open' : 'Closed'}
          </span>
        </div>
      </div>
    </article>
  )
}

// ── Banner carousel ───────────────────────────────────────────────────────────

function BannerCarousel() {
  const [active, setActive] = useState(0)
  const intervalRef         = useRef<ReturnType<typeof setInterval> | null>(null)

  function startInterval() {
    if (intervalRef.current) clearInterval(intervalRef.current)
    intervalRef.current = setInterval(() => setActive(p => (p + 1) % BANNERS.length), 4000)
  }

  useEffect(() => {
    startInterval()
    return () => { if (intervalRef.current) clearInterval(intervalRef.current) }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function go(dir: 1 | -1) {
    setActive(p => (p + dir + BANNERS.length) % BANNERS.length)
    startInterval()
  }

  const banner = BANNERS[active]

  return (
    <div className="dp-carousel" aria-label="Promotional banners">
      <div className="dp-carousel-track">
        <FoodImage
          src={banner.img}
          alt={banner.headline}
          fallbackColor={banner.bg}
          className="dp-carousel-bg"
        />
        <div className="dp-carousel-overlay" />
        <div className="dp-carousel-content">
          <span className="dp-carousel-kicker">LIMITED TIME OFFER</span>
          <h2 className="dp-carousel-headline">{banner.headline}</h2>
          <p className="dp-carousel-sub">{banner.sub}</p>
          <button className="dp-carousel-cta">{banner.cta} →</button>
        </div>
        <button className="dp-carousel-arrow dp-carousel-arrow-left"  aria-label="Previous banner" onClick={() => go(-1)}>‹</button>
        <button className="dp-carousel-arrow dp-carousel-arrow-right" aria-label="Next banner"     onClick={() => go(1)}>›</button>
      </div>
      <div className="dp-carousel-dots" role="tablist" aria-label="Banner indicators">
        {BANNERS.map((_, i) => (
          <button
            key={i}
            role="tab"
            aria-selected={i === active}
            aria-label={`Banner ${i + 1}`}
            className={`dp-carousel-dot ${i === active ? 'dp-carousel-dot-active' : ''}`}
            onClick={() => { setActive(i); startInterval() }}
          />
        ))}
      </div>
    </div>
  )
}

// ── Popular dishes ────────────────────────────────────────────────────────────

function PopularDishes({ city, addDish }: { city: string; addDish: (dish: Pick<Dish, 'id' | 'name'>) => void }) {
  const [suggestions, setSuggestions] = useState<Suggestion[]>([])
  const API = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000'

  useEffect(() => {
    setSuggestions([])
    fetch(`${API}/api/suggestions?city=${encodeURIComponent(city)}`)
      .then(r => r.json())
      .then(data => { if (Array.isArray(data.suggestions)) setSuggestions(data.suggestions.slice(0, 8)) })
      .catch(() => {})
  }, [city, API])

  if (!suggestions.length) return null

  return (
    <section className="dp-section">
      <div className="dp-section-header">
        <div>
          <span className="dp-kicker">TRENDING NOW</span>
          <h2 className="dp-section-title">Popular dishes</h2>
        </div>
      </div>
      <div className="dp-dishes-grid">
        {suggestions.map(dish => (
          <article className="dp-dish-card" key={dish.dish_id}>
            <div className="dp-dish-image-wrap">
              <FoodImage
                src={getDishImage(dish.dish_name, dish.dish_id)}
                alt={dish.dish_name}
                fallbackColor={cuisineColor(dish.dish_name)}
                className="dp-dish-image"
              />
            </div>
            <div className="dp-dish-body">
              <h4 className="dp-dish-name">{dish.dish_name}</h4>
              <p  className="dp-dish-restaurant">{dish.restaurant}</p>
              <div className="dp-dish-footer">
                <strong className="dp-dish-price">₹{dish.price}</strong>
                <button className="dp-dish-add" onClick={() => addDish({ id: dish.dish_id, name: dish.dish_name })}>+ Add</button>
              </div>
            </div>
          </article>
        ))}
      </div>
    </section>
  )
}

// ── Menu dish card — with real photo ─────────────────────────────────────────

function MenuDishCard({
  dish,
  restaurantOpen,
  onAdd,
}: {
  dish: Dish
  restaurantOpen: boolean
  onAdd: (d: Dish) => void
}) {
  return (
    <article className="dish-card dp-menu-dish-card">
      <div className="dp-menu-dish-image-wrap">
        <FoodImage
          src={getDishImage(dish.name)}
          alt={dish.name}
          fallbackColor={cuisineColor(dish.name)}
          className="dp-menu-dish-image"
        />
        <span className={dish.veg_type === 'veg' ? 'veg-dot dp-veg-abs' : 'nonveg-dot dp-veg-abs'} />
      </div>
      <div className="dish-copy">
        <h3>{dish.name}</h3>
        <p>{dish.description || 'Freshly prepared dish'}</p>
        <div className="dish-tags">
          {dish.jain_friendly && <span>Jain</span>}
          <span>{dish.prep_minutes} min</span>
          <span>{dish.spice_level}/5 spice</span>
          {dish.allergens.map(a => <span key={a}>Contains {a}</span>)}
        </div>
      </div>
      <div className="dish-action">
        <b>₹{dish.price}</b>
        <button disabled={!dish.available || !restaurantOpen} onClick={() => onAdd(dish)}>Add</button>
      </div>
    </article>
  )
}

// ── Main page ─────────────────────────────────────────────────────────────────

export default function DiscoverPage({
  restaurants,
  city,
  query,
  setQuery,
  showAllRestaurants,
  setShowAllRestaurants,
  selected,
  dishes,
  openRestaurant,
  setSelected,
  addDish,
}: DiscoverPageProps) {
  const sorted      = [...restaurants].sort((a, b) => Number(b.is_open) - Number(a.is_open) || b.rating - a.rating)
  const topChains   = sorted.slice(0, 8)
  const displayedAll = showAllRestaurants ? sorted : sorted.slice(0, 8)

  // Build a per-cuisine position map so each restaurant gets a unique pool index.
  // Position is determined by sorting within the cuisine by restaurant ID —
  // stable across re-renders and city changes.
  const cuisinePositionMap = new Map<string, number>()
  const cuisineSorted = [...restaurants].sort((a, b) => a.id.localeCompare(b.id))
  const cuisineCounters: Record<string, number> = {}
  for (const r of cuisineSorted) {
    const pos = cuisineCounters[r.cuisine] ?? 0
    cuisinePositionMap.set(r.id, pos)
    cuisineCounters[r.cuisine] = pos + 1
  }

  return (
    <div className="dp-root">

      {/* 1. Category strip */}
      <section className="dp-section dp-section-flush">
        <div className="dp-section-header">
          <div>
            <span className="dp-kicker">WHAT ARE YOU CRAVING?</span>
            <h2 className="dp-section-title">What's on your mind?</h2>
          </div>
          {query && (
            <button className="dp-toggle-btn" onClick={() => setQuery('')}>Clear filter ×</button>
          )}
        </div>
        <div className="dp-category-strip" role="list">
          {CATEGORIES.map(cat => (
            <button
              key={cat.label}
              className={`dp-category-item${query === cat.query ? ' dp-category-item-active' : ''}`}
              role="listitem"
              onClick={() => setQuery(query === cat.query ? '' : cat.query)}
              aria-pressed={query === cat.query}
            >
              <div className="dp-category-circle">
                <FoodImage
                  src={CATEGORY_IMAGES[cat.label] ?? CATEGORY_IMAGES['North Indian']}
                  alt={cat.label}
                  fallbackColor={cuisineColor(cat.label)}
                  className="dp-category-img"
                />
              </div>
              <span className="dp-category-label">{cat.label}</span>
            </button>
          ))}
        </div>
      </section>

      {/* 2. Promotional carousel */}
      <BannerCarousel />

      {/* 3. Top restaurant chains */}
      <section className="dp-section">
        <div className="dp-section-header">
          <div>
            <span className="dp-kicker">TOP PICKS IN {city.toUpperCase()}</span>
            <h2 className="dp-section-title">Best restaurants near you</h2>
          </div>
        </div>
        {topChains.length === 0
          ? <p className="dp-empty">No restaurants found in {city}.</p>
          : <div className="dp-restaurant-grid">
              {topChains.map((r, i) => <RestaurantCard key={r.id} restaurant={r} positionInCuisine={cuisinePositionMap.get(r.id) ?? i} index={i} onOpen={openRestaurant} />)}
            </div>
        }
      </section>

      {/* 4. All restaurants */}
      <section className="dp-section">
        <div className="dp-section-header">
          <div>
            <span className="dp-kicker">EXPLORE ALL</span>
            <h2 className="dp-section-title">
              {showAllRestaurants ? 'All restaurants' : 'Restaurants near you'}
            </h2>
          </div>
          {restaurants.length > 8 && (
            <button
              className="dp-toggle-btn"
              aria-expanded={showAllRestaurants}
              onClick={() => setShowAllRestaurants(c => !c)}
            >
              {showAllRestaurants ? 'Show less' : `View all ${restaurants.length} restaurants`} <span>→</span>
            </button>
          )}
        </div>
        {restaurants.length === 0
          ? <p className="dp-empty">No restaurants match this search in {city}.</p>
          : <div className="dp-restaurant-grid">
              {displayedAll.map((r, i) => <RestaurantCard key={r.id} restaurant={r} positionInCuisine={cuisinePositionMap.get(r.id) ?? i} index={i} onOpen={openRestaurant} />)}
            </div>
        }
      </section>

      {/* 5. Popular dishes */}
      <PopularDishes city={city} addDish={addDish} />

      {/* 6. Full restaurant menu */}
      {selected && (
        <section id="menu" className="menu-section">
          <div className="section-title">
            <div><span className="kicker">FULL MENU</span><h2>{selected.name}</h2></div>
            <button onClick={() => setSelected(null)}>Close ×</button>
          </div>
          {!selected.is_open && (
            <p className="menu-closed">This restaurant is closed and cannot accept orders.</p>
          )}
          <div className="dish-grid">
            {dishes.map(dish => (
              <MenuDishCard
                key={dish.id}
                dish={dish}
                restaurantOpen={selected.is_open}
                onAdd={addDish}
              />
            ))}
          </div>
        </section>
      )}

    </div>
  )
}
