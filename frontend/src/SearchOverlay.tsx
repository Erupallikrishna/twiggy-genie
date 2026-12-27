import { useEffect, useRef, useState } from 'react'
import { TrendingUp } from 'lucide-react'
import type { Restaurant, Dish } from './App'
import { getDishImage, getRestaurantImage } from './foodImages'
import './SearchOverlay.css'

const API = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000'

// Popular search suggestions shown before the user types
const SUGGESTIONS = [
  'Biryani', 'Masala Dosa', 'Butter Chicken', 'Pizza',
  'Idli Sambar', 'Paneer', 'Chinese', 'Burger',
  'Seafood', 'Desserts', 'Street Food', 'Healthy',
]

type DishResult = Dish & { restaurant_name: string; restaurant_id: string }

interface Props {
  city: string
  onClose: () => void
  onSelectRestaurant: (r: Restaurant) => void
  addDish: (dish: Pick<Dish, 'id' | 'name'>) => void
  token: string
}

export default function SearchOverlay({ city, onClose, onSelectRestaurant, addDish, token }: Props) {
  const [term, setTerm]           = useState('')
  const [restaurants, setRests]   = useState<Restaurant[]>([])
  const [dishes, setDishes]       = useState<DishResult[]>([])
  const [loading, setLoading]     = useState(false)
  const [searched, setSearched]   = useState(false)
  const inputRef                  = useRef<HTMLInputElement>(null)
  const debounceRef               = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Autofocus on mount
  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  // Close on Escape
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose()
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  // Debounced live search
  useEffect(() => {
    if (debounceRef.current) clearTimeout(debounceRef.current)
    if (!term.trim()) {
      setRests([])
      setDishes([])
      setSearched(false)
      return
    }
    debounceRef.current = setTimeout(() => void search(term.trim()), 280)
    return () => { if (debounceRef.current) clearTimeout(debounceRef.current) }
  }, [term, city])

  async function search(q: string) {
    setLoading(true)
    try {
      // Fetch matching restaurants
      const params = new URLSearchParams({ city, q })
      const restData = await fetch(`${API}/api/restaurants?${params}`)
        .then(r => r.json()) as { restaurants: Restaurant[] }
      setRests(restData.restaurants.slice(0, 6))

      // Fetch dish matches — search menus of top matching restaurants
      const dishResults: DishResult[] = []
      const restIds = restData.restaurants.slice(0, 4).map(r => r.id)
      await Promise.all(restIds.map(async rid => {
        const r = restData.restaurants.find(x => x.id === rid)!
        const menuData = await fetch(`${API}/api/restaurants/${rid}/menu`)
          .then(r => r.json()) as { dishes: Dish[] }
        const matched = menuData.dishes
          .filter(d => d.name.toLowerCase().includes(q.toLowerCase()) && d.available)
          .slice(0, 3)
          .map(d => ({ ...d, restaurant_name: r.name, restaurant_id: rid }))
        dishResults.push(...matched)
      }))
      setDishes(dishResults.slice(0, 8))
    } catch {
      // silently ignore network errors
    } finally {
      setLoading(false)
      setSearched(true)
    }
  }

  function pick(suggestion: string) {
    setTerm(suggestion)
  }

  const noResults = searched && !loading && restaurants.length === 0 && dishes.length === 0

  return (
    <div className="so-backdrop" onMouseDown={e => e.target === e.currentTarget && onClose()}>
      <div className="so-panel" role="dialog" aria-modal="true" aria-label="Search">

        {/* ── Search bar ── */}
        <div className="so-bar">
          <span className="so-search-icon" aria-hidden="true">
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none"
              stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="11" cy="11" r="8" /><path d="m21 21-4.35-4.35" />
            </svg>
          </span>
          <input
            ref={inputRef}
            className="so-input"
            value={term}
            onChange={e => setTerm(e.target.value)}
            placeholder="Search for restaurants, cuisines or dishes…"
            autoComplete="off"
            spellCheck={false}
          />
          {term && (
            <button className="so-clear" aria-label="Clear" onClick={() => setTerm('')}>✕</button>
          )}
          <button className="so-cancel" onClick={onClose}>Cancel</button>
        </div>

        {/* ── Body ── */}
        <div className="so-body">

          {/* Loading shimmer */}
          {loading && (
            <div className="so-shimmer-list">
              {[1,2,3].map(i => <div key={i} className="so-shimmer-row"><div className="so-shimmer-img" /><div className="so-shimmer-lines"><div /><div /></div></div>)}
            </div>
          )}

          {/* No results */}
          {!loading && noResults && (
            <div className="so-empty">
              <svg width="32" height="32" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" style={{color:'#b0abb0'}} aria-hidden="true"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.35-4.35"/></svg>
              <p>No results for <strong>"{term}"</strong> in {city}</p>
              <small>Try a different dish name or cuisine</small>
            </div>
          )}

          {/* Suggestions (before typing) */}
          {!term && !loading && (
            <>
              <p className="so-section-label">Popular searches</p>
              <div className="so-suggestions">
                {SUGGESTIONS.map(s => (
                  <button key={s} className="so-suggestion" onClick={() => pick(s)}>
                    <TrendingUp size={13} strokeWidth={2} className="so-sugg-icon" aria-hidden="true" />{s}
                  </button>
                ))}
              </div>
            </>
          )}

          {/* Restaurant results */}
          {!loading && restaurants.length > 0 && (
            <section className="so-section">
              <p className="so-section-label">Restaurants</p>
              <ul className="so-list">
                {restaurants.map((r, i) => (
                  <li key={r.id}>
                    <button
                      className="so-result-row"
                      onClick={() => { onSelectRestaurant(r); onClose() }}
                    >
                      <div className="so-result-img-wrap">
                        <img
                          src={getRestaurantImage(r.cuisine, i)}
                          alt={r.name}
                          loading="lazy"
                          className="so-result-img"
                          onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none' }}
                        />
                      </div>
                      <div className="so-result-info">
                        <span className="so-result-name">{r.name}</span>
                        <span className="so-result-meta">
                          {r.cuisine}
                          <span className="so-dot" aria-hidden="true">·</span>
                          ★ {r.rating.toFixed(1)}
                          <span className="so-dot" aria-hidden="true">·</span>
                          {r.estimated_delivery_eta ?? '—'} min
                        </span>
                      </div>
                      <span className={r.is_open ? 'so-badge-open' : 'so-badge-closed'}>
                        {r.is_open ? 'Open' : 'Closed'}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </section>
          )}

          {/* Dish results */}
          {!loading && dishes.length > 0 && (
            <section className="so-section">
              <p className="so-section-label">Dishes</p>
              <ul className="so-list">
                {dishes.map(dish => (
                  <li key={`${dish.id}-${dish.restaurant_id}`}>
                    <div className="so-result-row so-dish-row">
                      <div className="so-result-img-wrap">
                        <img
                          src={getDishImage(dish.name)}
                          alt={dish.name}
                          loading="lazy"
                          className="so-result-img"
                          onError={e => { (e.currentTarget as HTMLImageElement).style.display = 'none' }}
                        />
                        <span
                          className={dish.veg_type === 'veg' ? 'so-veg-dot' : 'so-nonveg-dot'}
                          title={dish.veg_type}
                        />
                      </div>
                      <div className="so-result-info">
                        <span className="so-result-name">{dish.name}</span>
                        <span className="so-result-meta">
                          {dish.restaurant_name}
                          <span className="so-dot" aria-hidden="true">·</span>
                          ₹{dish.price}
                        </span>
                      </div>
                      <button
                        className="so-add-btn"
                        onClick={() => {
                          addDish({ id: dish.id, name: dish.name })
                          if (!token) onClose()
                        }}
                      >
                        + Add
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )}

        </div>
      </div>
    </div>
  )
}
