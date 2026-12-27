import { useCallback, useEffect, useRef, useState } from 'react'
import './App.css'
import DiscoverPage from './DiscoverPage'
import SearchOverlay from './SearchOverlay'
import RestaurantPage from './RestaurantPage'
import CartPage from './CartPage'
import OrdersPage from './OrdersPage'
import AccountPage, { toggleFavourite, isFavourite } from './AccountPage'
import VoiceInput from './VoiceInput'
import { useSpeech } from './useSpeech'

// Lucide icons inlined as small SVGs — no extra bundle weight beyond the import
import {
  Compass, Sparkles, ClipboardList, User,
  Search, ShoppingBag, MapPin,
} from 'lucide-react'

export type Restaurant = { id: string; name: string; city: string; cuisine: string; rating: number; min_item_price: number | null; max_item_price: number | null; estimated_delivery_eta: number | null; is_open: boolean; description: string }
export type Dish = { id: string; name: string; description: string; price: number; veg_type: string; jain_friendly: boolean; spice_level: number; allergens: string[]; prep_minutes: number; available: boolean }
type Recommendation = { restaurant: { id: string; name: string; cuisine: string; rating: number }; dish: Pick<Dish, 'id' | 'name' | 'price' | 'veg_type' | 'jain_friendly' | 'spice_level' | 'allergens'>; estimated_total: number; estimated_delivery_minutes: number }
type Profile = { id: string; name: string; email: string; city: string; address: string }
type Conversation = { id: string; title: string; created_at: string; message_count: number }
type PendingOrder = { confirmation_id: string; restaurant: { id: string; name: string; city: string }; items: { dish_id: string; name: string; quantity: number; unit_price: number; subtotal: number }[]; grand_total: number; requires_extra_approval: boolean }
type ToolTrace = { tool: string; input: Record<string, unknown>; status: string }
type ChatMessage = { id?: string; role: 'user' | 'assistant'; text: string; recommendations?: Recommendation[]; pending_order?: PendingOrder; cart?: Cart; trace?: ToolTrace[] }
type Order = { order_id: string; restaurant: { id: string; name: string; city: string }; items: { dish_id: string; name: string; quantity: number; unit_price: number }[]; subtotal: number; delivery_fee: number; tax: number; grand_total: number; address: string; status: string; status_history: { status: string; changed_at: string }[]; estimated_delivery: string | null; created_at: string }
type Cart = { items: { dish_id: string; name: string; quantity: number; subtotal: number }[]; subtotal: number; delivery_fee: number; tax: number; grand_total: number }

const API = import.meta.env.VITE_API_URL || 'http://127.0.0.1:8000'

// (getRestaurantCategory removed — replaced by OrdersPage component)

function renderInlineMarkdown(text: string, keyPrefix: string) {
  return text.split(/(\*\*.+?\*\*)/g).map((part, index) => {
    if (part.startsWith('**') && part.endsWith('**')) {
      return <strong key={`${keyPrefix}-${index}`}>{part.slice(2, -2)}</strong>
    }
    return part
  })
}

function renderChatText(text: string) {
  const output: React.ReactNode[] = []
  let proseLines: string[] = []
  let tableRows: string[][] = []
  let key = 0

  const flushProse = () => {
    if (!proseLines.length) return
    output.push(<span key={`prose-${key++}`}>{renderInlineMarkdown(proseLines.join('\n'), `prose-${key}`)}</span>)
    proseLines = []
  }

  const flushTable = () => {
    if (!tableRows.length) return
    const [header, ...body] = tableRows
    output.push(
      <div className="chat-table-wrap" key={`table-${key++}`}>
        <table className="chat-markdown-table">
          <thead><tr>{header.map((cell, index) => <th key={index}>{renderInlineMarkdown(cell, `head-${index}`)}</th>)}</tr></thead>
          <tbody>{body.map((row, rowIndex) => <tr key={rowIndex}>{row.map((cell, cellIndex) => <td key={cellIndex}>{renderInlineMarkdown(cell, `cell-${rowIndex}-${cellIndex}`)}</td>)}</tr>)}</tbody>
        </table>
      </div>,
    )
    tableRows = []
  }

  for (const line of text.split('\n')) {
    const trimmed = line.trim()
    if (trimmed.startsWith('|') && trimmed.endsWith('|')) {
      flushProse()
      const cells = trimmed.slice(1, -1).split('|').map(cell => cell.trim())
      if (!cells.every(cell => /^:?-{3,}:?$/.test(cell))) tableRows.push(cells)
    } else {
      flushTable()
      proseLines.push(line)
    }
  }
  flushTable()
  flushProse()
  return output
}

async function requestJson<T>(path: string, token: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers)
  if (token) headers.set('Authorization', `Bearer ${token}`)
  if (options.body && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json')
  const response = await fetch(`${API}${path}`, { ...options, headers })
  const data = await response.json().catch(() => ({}))
  if (!response.ok) throw new Error(data.detail || `Request failed (${response.status})`)
  return data as T
}

function App() {
  const [token, setToken] = useState(localStorage.getItem('twiggy_token') || '')
  const [profile, setProfile] = useState<Profile | null>(null)
  const [restaurants, setRestaurants] = useState<Restaurant[]>([])
  const [dishes, setDishes] = useState<Dish[]>([])
  const [selected, setSelected] = useState<Restaurant | null>(null)
  void dishes; void selected; // retained for Genie AI chat and future use
  const [cart, setCart] = useState<Cart | null>(null)
  const [cartError, setCartError] = useState('')
  const [city, setCity] = useState('Bengaluru')
  const [query, setQuery] = useState('')
  const [chat, setChat] = useState('')

  const { speechState, muted, toggleMute, stop: stopSpeaking, speak } = useSpeech()
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [llmConfigured, setLlmConfigured] = useState(false)
  const [notice, setNotice] = useState('')
  const [chatBusy, setChatBusy] = useState(false)
  const [closingAccount, setClosingAccount] = useState(false)
  const [placingOrderId, setPlacingOrderId] = useState('')
  const [showAllRestaurants, setShowAllRestaurants] = useState(false)
  const [conversations, setConversations] = useState<Conversation[]>([])
  const [conversationId, setConversationId] = useState('')
  const [orders, setOrders] = useState<Order[]>([])
  const [ordersLoading, setOrdersLoading] = useState(false)
  const [selectedOrder, setSelectedOrder] = useState<Order | null>(null)
  const [page, setPage] = useState<'landing' | 'discover' | 'chat' | 'orders'>(token ? 'discover' : 'landing')
  const [activeNav, setActiveNav] = useState<'discover' | 'chat' | 'orders'>('discover')
  const [authMode, setAuthMode] = useState<'login' | 'register' | 'profile' | null>(null)
  const [authError, setAuthError] = useState('')
  const [accountForm, setAccountForm] = useState({ name: '', email: '', password: '', city: 'Bengaluru', address: '' })
  const [searchOpen, setSearchOpen] = useState(false)
  const [restaurantPage, setRestaurantPage] = useState<{ restaurant: typeof restaurants[0]; position: number } | null>(null)
  const [cartPageOpen, setCartPageOpen] = useState(false)
  const [accountPageOpen, setAccountPageOpen] = useState(false)
  const [favRefresh, setFavRefresh] = useState(0)
  const chatMessagesRef = useRef<HTMLDivElement | null>(null)

  const loadRestaurants = useCallback(async () => {
    try {
      const params = new URLSearchParams({ city, q: query })
      const data = await requestJson<{ restaurants: Restaurant[] }>(`/api/restaurants?${params}`, '')
      setRestaurants(data.restaurants.sort((left, right) =>
        Number(right.is_open) - Number(left.is_open) || right.rating - left.rating,
      ))
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to load restaurants')
    }
  }, [city, query])

  async function loadCart(activeToken = token) {
    if (!activeToken) {
      setCart(null)
      setCartError('')
      return
    }
    setCartError('')
    try {
      setCart(await requestJson<Cart>('/api/cart', activeToken))
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to load your cart'
      setCartError(message)
      setNotice(message)
    }
  }

  async function updateCartItem(dishId: string, quantity: number) {
    if (!token) return
    try {
      const path = `/api/cart/items/${encodeURIComponent(dishId)}`
      const updatedCart = quantity < 1
        ? await requestJson<Cart>(path, token, { method: 'DELETE' })
        : await requestJson<Cart>(path, token, { method: 'PUT', body: JSON.stringify({ quantity }) })
      setCart(updatedCart)
      setCartError('')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to update your bag')
    }
  }

  async function clearCart() {
    if (!token || !cart?.items.length || !window.confirm('Remove every item from your bag?')) return
    try {
      setCart(await requestJson<Cart>('/api/cart', token, { method: 'DELETE' }))
      setCartError('')
      setNotice('Your bag is now empty')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to clear your bag')
    }
  }

  async function loadOrders(activeToken = token) {
    if (!activeToken) return
    setOrdersLoading(true)
    try {
      const data = await requestJson<{ orders: Order[] }>('/api/orders', activeToken)
      setOrders(data.orders)
    } finally {
      setOrdersLoading(false)
    }
  }

  async function loadConversation(id: string, activeToken = token) {
    const data = await requestJson<{ id: string; messages: { role: 'user' | 'assistant'; content: string }[] }>(`/api/conversations/${encodeURIComponent(id)}`, activeToken)
    setConversationId(data.id)
    setMessages(data.messages.map(item => ({ role: item.role, text: item.content })))
  }

  async function renameConversation(conversation: Conversation) {
    const title = window.prompt('Rename this conversation', conversation.title)
    if (title === null || !title.trim()) return
    try {
      const updated = await requestJson<{ id: string; title: string }>(
        `/api/conversations/${encodeURIComponent(conversation.id)}`,
        token,
        { method: 'PATCH', body: JSON.stringify({ title }) },
      )
      setConversations(items => items.map(item => item.id === updated.id ? { ...item, title: updated.title } : item))
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to rename this conversation')
    }
  }

  async function deleteConversation(conversation: Conversation) {
    if (!window.confirm(`Delete “${conversation.title}” and its messages?`)) return
    try {
      await requestJson(`/api/conversations/${encodeURIComponent(conversation.id)}`, token, { method: 'DELETE' })
      const remaining = conversations.filter(item => item.id !== conversation.id)
      setConversations(remaining)
      if (conversationId === conversation.id) {
        if (profile) localStorage.removeItem(`twiggy_conversation_${profile.id}`)
        setConversationId('')
        setMessages([])
        if (remaining[0]) await loadConversation(remaining[0].id)
      }
      setNotice('Conversation deleted')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to delete this conversation')
    }
  }

  async function openRestaurant(restaurant: Restaurant) {
    setSelected(restaurant)
    // compute cuisine position for image selection
    const sortedByCuisine = [...restaurants]
      .filter(r => r.cuisine === restaurant.cuisine)
      .sort((a, b) => a.id.localeCompare(b.id))
    const position = sortedByCuisine.findIndex(r => r.id === restaurant.id)
    setRestaurantPage({ restaurant, position: position >= 0 ? position : 0 })
    setPage('discover')
    setActiveNav('discover')
    window.scrollTo(0, 0)
    try {
      const data = await requestJson<{ dishes: Dish[] }>(`/api/restaurants/${restaurant.id}/menu`, '')
      setDishes(data.dishes)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to load this menu')
    }
  }

  async function addDish(dish: Pick<Dish, 'id' | 'name'>) {
    if (!token) {
      setAuthError('Sign in or create an account to add items to your bag.')
      setAuthMode('login')
      return
    }
    try {
      const currentQuantity = cart?.items.find(item => item.dish_id === dish.id)?.quantity || 0
      const updatedCart = await requestJson<Cart>('/api/cart/items', token, {
        method: 'POST',
        body: JSON.stringify({ dish_id: dish.id, quantity: currentQuantity + 1 }),
      })
      setCart(updatedCart)
      setCartError('')
      setNotice(`${dish.name} added to your bag`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to add this dish')
    }
  }

  async function startNewChat() {
    if (!token) {
      setAuthError('Sign in to save conversations and keep your chat history.')
      setAuthMode('login')
      return
    }
    try {
      const conversation = await requestJson<{ id: string; title: string; created_at: string }>('/api/conversations', token, { method: 'POST' })
      setConversationId(conversation.id)
      setMessages([])
      setConversations(items => [{ ...conversation, message_count: 0 }, ...items])
      setPage('chat')
      setActiveNav('chat')
      window.setTimeout(() => document.getElementById('chat')?.scrollIntoView({ behavior: 'smooth' }), 0)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to start a new conversation')
    }
  }

  async function sendChat(spokenText?: string) {
    // Voice input passes its final English transcript directly: the
    // composer's `chat` state is stale inside the recognition callback's
    // closure, so relying on it would silently drop spoken messages.
    const text = (spokenText ?? chat).trim()
    if (!text || chatBusy) return
    if (!token) {
      setAuthError('Sign in to chat with Genie and save your conversation.')
      setAuthMode('login')
      return
    }
    setPage('chat')
    setActiveNav('chat')
    setChat('')
    setChatBusy(true)
    const assistantId = `${Date.now()}-${Math.random()}`
    setMessages(current => [...current, { role: 'user', text }, { id: assistantId, role: 'assistant', text: '' }])
    try {
      let activeConversation = conversationId
      if (!activeConversation) {
        const created = await requestJson<{ id: string }>('/api/conversations', token, { method: 'POST' })
        activeConversation = created.id
        setConversationId(created.id)
      }
      const response = await fetch(`${API}/api/chat`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify({ message: text, conversation_id: activeConversation, city, stream: true }),
      })
      if (!response.ok) {
        const data = await response.json().catch(() => ({}))
        throw new Error(data.detail || 'Genie could not complete that request')
      }
      if (!response.body) throw new Error('Streaming is not supported by this browser')
      const reader = response.body.getReader()
      const decoder = new TextDecoder()
      let buffer = ''
      let fullText = ''
      let receivedDone = false
      while (true) {
        const { value, done } = await reader.read()
        if (done) break
        buffer += decoder.decode(value, { stream: true })
        const blocks = buffer.split('\n\n')
        buffer = blocks.pop() || ''
        for (const block of blocks) {
          const line = block.split('\n').find(item => item.startsWith('data:'))
          if (!line) continue
          const event = JSON.parse(line.slice(5).trim())
          if (event.type === 'delta') {
            fullText += event.text
            setMessages(current => current.map(item => item.id === assistantId ? { ...item, text: fullText } : item))
          } else if (event.type === 'done') {
            receivedDone = true
            setConversationId(event.conversation_id)
            setCart(event.cart)
            setMessages(current => current.map(item => item.id === assistantId ? {
              ...item,
              recommendations: event.recommendations || [],
              pending_order: event.pending_order || undefined,
              trace: event.trace || [],
              cart: event.trace?.some((step: ToolTrace) => step.tool === 'view_cart') ? event.cart : undefined,
            } : item))
          }
        }
      }
      if (!receivedDone) throw new Error('Genie’s stream ended before the reply was complete')
      speak(fullText)
      await loadCart(token)
      const data = await requestJson<{ conversations: Conversation[] }>('/api/conversations', token).catch(() => ({ conversations: [] }))
      setConversations(data.conversations)
    } catch (error) {
      await loadCart(token)
      setMessages(current => current.map(item => item.id === assistantId
        ? { ...item, text: error instanceof Error ? error.message : 'Unable to reach Genie. Please try again.' }
        : item))
    } finally {
      setChatBusy(false)
    }
  }

  async function checkout() {
    if (!token || !cart?.items.length) {
      if (!token) setAuthMode('login')
      return
    }
    try {
      const preview = await requestJson<{ grand_total: number; confirmation_id: string; requires_extra_approval: boolean }>('/api/orders/preview', token, { method: 'POST' })
      if (!window.confirm(`Confirm your order for ₹${preview.grand_total}?`)) return
      if (preview.requires_extra_approval && !window.confirm('This order is over ₹2,000. Confirm again to approve the higher total.')) return
      const order = await requestJson<Order>('/api/orders', token, {
        method: 'POST',
        body: JSON.stringify({
          confirmation_id: preview.confirmation_id,
          extra_approval: preview.requires_extra_approval,
        }),
      })
      setCart({ items: [], subtotal: 0, delivery_fee: 0, tax: 0, grand_total: 0 })
      setSelectedOrder(order)
      setPage('orders')
      setActiveNav('orders')
      await loadOrders()
      setNotice(`Order ${order.order_id} placed successfully`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to place your order')
    }
  }

  async function confirmChatOrder(pending: PendingOrder | undefined, messageId?: string) {
    if (!pending || placingOrderId) return
    if (pending.requires_extra_approval && !window.confirm('This order is over ₹2,000. Confirm again to approve the higher total.')) return
    setPlacingOrderId(pending.confirmation_id)
    try {
      const order = await requestJson<Order>('/api/orders', token, {
        method: 'POST',
        body: JSON.stringify({
          confirmation_id: pending.confirmation_id,
          extra_approval: pending.requires_extra_approval,
        }),
      })
      setCart({ items: [], subtotal: 0, delivery_fee: 0, tax: 0, grand_total: 0 })
      setSelectedOrder(order)
      setPage('orders')
      setActiveNav('orders')
      await loadOrders()
      if (messageId) {
        setMessages(current => current.map(message => message.id === messageId ? {
          ...message,
          text: `${message.text}\n\nOrder ${order.order_id} was placed. Track it in Orders.`,
          pending_order: undefined,
        } : message))
      }
      setNotice(`Order ${order.order_id} placed successfully`)
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to place this order')
    } finally {
      setPlacingOrderId('')
    }
  }

  async function submitAccount(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setAuthError('')
    try {
      if (authMode === 'login' || authMode === 'register') {
        const path = authMode === 'login' ? '/api/auth/login' : '/api/auth/register'
        const body = authMode === 'login'
          ? { email: accountForm.email, password: accountForm.password }
          : {
              name: accountForm.name,
              email: accountForm.email,
              password: accountForm.password,
              city: accountForm.city,
              address: accountForm.address,
            }
        const result = await requestJson<{ token: string }>(path, '', { method: 'POST', body: JSON.stringify(body) })
        localStorage.setItem('twiggy_token', result.token)
        setToken(result.token)
        setPage('discover')
        setActiveNav('discover')
        closeAccount()
        setAuthError('')
        setNotice(authMode === 'login' ? 'Welcome back' : 'Your account is ready')
      } else if (authMode === 'profile') {
        const updated = await requestJson<Profile>('/api/profile', token, {
          method: 'PUT',
          body: JSON.stringify({
            name: accountForm.name,
            city: accountForm.city,
            address: accountForm.address,
          }),
        })
        setProfile(updated)
        setCity(updated.city || city)
        closeAccount()
        setNotice('Your profile was updated')
      }
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Unable to save your account')
    }
  }

  async function logout() {
    try {
      await requestJson('/api/auth/logout', token, { method: 'POST' })
    } catch (error) {
      setAuthError(error instanceof Error ? error.message : 'Unable to sign out')
      return
    }
    localStorage.removeItem('twiggy_token')
    if (profile) localStorage.removeItem(`twiggy_conversation_${profile.id}`)
    setToken('')
    setProfile(null)
    setPage('landing')
    setActiveNav('discover')
    setRestaurantPage(null)
    setMessages([])
    setConversationId('')
    setConversations([])
    setCart(null)
    setOrders([])
    setSelectedOrder(null)
    closeAccount()
    setNotice('You have signed out')
  }

  async function cancelOrder(order: Order) {
    if (!window.confirm(`Cancel order ${order.order_id}?`)) return
    try {
      const updated = await requestJson<Order>(`/api/orders/${encodeURIComponent(order.order_id)}/cancel`, token, { method: 'POST' })
      setSelectedOrder(updated)
      await loadOrders()
      setNotice('Your order was cancelled')
    } catch (error) {
      setNotice(error instanceof Error ? error.message : 'Unable to cancel this order')
    }
  }

  async function reorderOrder(order: Order) {
    if (!token) {
      setAuthMode('login')
      return
    }

    let addedCount = 0
    try {
      const currentCart = await requestJson<Cart>('/api/cart', token)
      if (currentCart.items.length && !window.confirm('Replace your current bag with the items from this order?')) return

      const restaurant = await requestJson<{ is_open: boolean }>(`/api/restaurants/${encodeURIComponent(order.restaurant.id)}`, '')
      if (!restaurant.is_open) throw new Error('This restaurant is currently closed and cannot accept a reorder.')
      const menu = await requestJson<{ dishes: Pick<Dish, 'id' | 'available'>[] }>(
        `/api/restaurants/${encodeURIComponent(order.restaurant.id)}/menu`,
        '',
      )
      const availableDishIds = new Set(menu.dishes.filter(dish => dish.available).map(dish => dish.id))
      const unavailableItem = order.items.find(item => !availableDishIds.has(item.dish_id))
      if (unavailableItem) throw new Error(`${unavailableItem.name} is no longer available, so this order cannot be repeated.`)

      if (currentCart.items.length) {
        setCart(await requestJson<Cart>('/api/cart', token, { method: 'DELETE' }))
      }
      for (const item of order.items) {
        const updatedCart = await requestJson<Cart>('/api/cart/items', token, {
          method: 'POST',
          body: JSON.stringify({ dish_id: item.dish_id, quantity: item.quantity }),
        })
        addedCount += 1
        setCart(updatedCart)
      }
      document.querySelector('.cart-drawer')?.classList.add('open')
      setNotice('Previous order added to your bag for review')
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Unable to repeat this order'
      setNotice(addedCount ? `Reorder stopped after ${addedCount} item(s); your bag may contain a partial reorder. ${message}` : message)
    }
  }

  useEffect(() => {
    const timer = window.setTimeout(() => void loadRestaurants(), 220)
    return () => window.clearTimeout(timer)
  }, [loadRestaurants])

  useEffect(() => {
    void fetch(`${API}/api/llm/status`).then(response => response.json()).then(data => setLlmConfigured(data.configured)).catch(() => setLlmConfigured(false))
  }, [])

  useEffect(() => {
    if (!notice) return
    const timer = window.setTimeout(() => setNotice(''), 5000)
    return () => window.clearTimeout(timer)
  }, [notice])

  // Browser tab title reflects the currently visible surface.
  const pageTitle =
    authMode === 'login'    ? 'Sign in'          :
    authMode === 'register' ? 'Create account'   :
    restaurantPage          ? restaurantPage.restaurant.name :
    cartPageOpen            ? 'My bag'           :
    accountPageOpen         ? 'My account'       :
    searchOpen              ? 'Search'           :
    page === 'landing'       ? 'Welcome'          :
    page === 'chat' || activeNav === 'chat' ? 'Genie AI' :
    page === 'orders' || activeNav === 'orders' ? 'Orders' :
    'Discover'
  useEffect(() => {
    document.title = `Twiggy Genie — ${pageTitle}`
  }, [pageTitle])

  // ⌘K / Ctrl+K opens search overlay
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault()
        setSearchOpen(true)
      }
    }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (activeNav === 'chat' || chatBusy) {
      const container = chatMessagesRef.current
      container?.scrollTo({
        top: container.scrollHeight,
        behavior: chatBusy ? 'auto' : 'smooth',
      })
    }
  }, [messages.length, chatBusy, activeNav])

  useEffect(() => {
    if (!token) return
    let active = true
    async function loadAccount() {
      let loadedProfile: Profile
      try {
        loadedProfile = await requestJson<Profile>('/api/profile', token)
      } catch (error) {
        if (active) {
          localStorage.removeItem('twiggy_token')
          setToken('')
          setProfile(null)
          setPage('landing')
          setNotice(error instanceof Error ? error.message : 'Your session expired. Please sign in again.')
        }
        return
      }
      if (!active) return
      setProfile(loadedProfile)
      setCity(loadedProfile.city || 'Bengaluru')
      setAccountForm({
        name: loadedProfile.name,
        email: loadedProfile.email,
        password: '',
        city: loadedProfile.city,
        address: loadedProfile.address,
      })
      void loadCart(token)
      void loadOrders(token).catch(error => setNotice(error instanceof Error ? error.message : 'Unable to load your orders'))

      try {
        const conversationData = await requestJson<{ conversations: Conversation[] }>('/api/conversations', token)
        if (!active) return
        setConversations(conversationData.conversations)
        const savedId = localStorage.getItem(`twiggy_conversation_${loadedProfile.id}`)
        const current = conversationData.conversations.find(item => item.id === savedId)
          || conversationData.conversations[0]
        if (current) {
          await loadConversation(current.id, token)
        }
      } catch (error) {
        if (active) setNotice(error instanceof Error ? `Signed in, but couldn't load conversations: ${error.message}` : 'Signed in, but unable to load conversations')
      }
    }
    void loadAccount()
    return () => { active = false }
  }, [token])

  useEffect(() => {
    if (profile && conversationId) localStorage.setItem(`twiggy_conversation_${profile.id}`, conversationId)
  }, [conversationId, profile])

  const activeOrderId = selectedOrder?.order_id
  const activeOrderStatus = selectedOrder?.status
  const cartCount = cart?.items.reduce((count, item) => count + item.quantity, 0) || 0
  useEffect(() => {
    if (!token || !activeOrderId || activeOrderStatus === 'DELIVERED' || activeOrderStatus === 'CANCELLED') return
    const orderId = activeOrderId
    const controller = new AbortController()
    async function followOrder() {
      try {
        const response = await fetch(`${API}/api/orders/${encodeURIComponent(orderId)}/events`, {
          headers: { Authorization: `Bearer ${token}` },
          signal: controller.signal,
        })
        if (!response.ok || !response.body) return
        const reader = response.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''
        while (!controller.signal.aborted) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const blocks = buffer.split('\n\n')
          buffer = blocks.pop() || ''
          for (const block of blocks) {
            const line = block.split('\n').find(item => item.startsWith('data:'))
            if (!line) continue
            const updated = JSON.parse(line.slice(5).trim()) as Order
            setSelectedOrder(updated)
            setOrders(current => current.map(item => item.order_id === updated.order_id ? updated : item))
          }
        }
      } catch (error) {
        if (!controller.signal.aborted) setNotice(error instanceof Error ? error.message : 'Live order updates disconnected')
      }
    }
    void followOrder()
    return () => controller.abort()
  }, [token, activeOrderId, activeOrderStatus])

  function closeAccount() {
    setClosingAccount(true)
    window.setTimeout(() => {
      setAuthMode(null)
      setClosingAccount(false)
    }, 190)
  }

  const openAccount = () => {
    setAuthError('')
    setClosingAccount(false)
    if (profile) {
      setAccountPageOpen(true)
    } else {
      setAuthMode('login')
    }
  }

  return <div className={`app-shell ${page === 'landing' ? 'landing-shell' : ''}`}>
    {page === 'landing' ? <section className="landing-page">
      <header className="landing-header">
        <a className="landing-brand" href="#" onClick={event => event.preventDefault()} aria-label="Twiggy Genie home"><span>G</span><b>twiggy <em>genie</em></b></a>
        <div><button className="landing-signin" onClick={() => { setAuthError(''); setAuthMode('login') }}>Sign in</button><button className="landing-join" onClick={() => { setAuthError(''); setAuthMode('register') }}>Create account <span>→</span></button></div>
      </header>
      <div className="landing-content">
        <div className="landing-copy">
          <span className="kicker">YOUR NEXT GREAT MEAL STARTS HERE</span>
          <h1>Crave it.<br /><em>Genie finds it.</em></h1>
          <p>Discover great local food, ask for exactly what you want, and keep every order in one simple place.</p>
          <div className="landing-actions">
            <button className="landing-join" onClick={() => { setAuthError(''); setAuthMode('register') }}>Get started <span>→</span></button>
            <button className="landing-text-link" onClick={() => { setAuthError(''); setAuthMode('login') }}>I already have an account</button>
          </div>
          <div className="landing-trust"><span>✦</span> Menus from local restaurants <i /> Live order updates <i /> One helpful food assistant</div>
        </div>
        <div className="landing-showcase" aria-label="Explore Indian meals, desserts, and more">
          <div className="showcase-orbit showcase-orbit-one" />
          <div className="showcase-orbit showcase-orbit-two" />
          <div className="showcase-dish"><span>🍛</span><small>Tonight’s pick</small><b>Something delicious</b></div>
          <div className="showcase-note showcase-note-top"><span>🍚</span><div><b>Local favourites</b><small>Picked for your city</small></div></div>
          <div className="showcase-note showcase-note-bottom"><span>✦</span><div><b>Tell Genie your craving</b><small>We’ll find the right plate</small></div></div>
        </div>
      </div>
      <footer className="landing-footer"><span>Made for good food days.</span><span>Discover · Chat · Order</span></footer>
    </section> : <>
    <aside className="nav">
      <div className="nav-brand"><span>G</span><b>Genie</b></div>
      <nav className="nav-links">
        <button className={activeNav === 'discover' ? 'nav-active' : ''} onClick={() => { setPage('discover'); setActiveNav('discover'); setRestaurantPage(null) }}>
          <Compass size={20} strokeWidth={1.5} aria-hidden="true" /><span>Discover</span>
        </button>
        <button className={activeNav === 'chat' ? 'nav-active' : ''} onClick={() => { setPage('chat'); setActiveNav('chat'); setRestaurantPage(null) }}>
          <Sparkles size={20} strokeWidth={1.5} aria-hidden="true" /><span>Genie AI</span>
        </button>
        <button className={activeNav === 'orders' ? 'nav-active' : ''} onClick={() => { setPage('orders'); setActiveNav('orders'); setRestaurantPage(null); void loadOrders().catch(error => setNotice(error.message)) }}>
          <ClipboardList size={20} strokeWidth={1.5} aria-hidden="true" /><span>Orders</span>
        </button>
        <button onClick={openAccount}>
          <User size={20} strokeWidth={1.5} aria-hidden="true" /><span>Account</span>
        </button>
      </nav>
      <button className="profile-avatar" onClick={openAccount}>{profile?.name ? profile.name.slice(0, 2).toUpperCase() : '?'}</button>
    </aside>
    <main>
      <header>
        <div className="location-control"><span>Deliver now to</span><button onClick={() => {
          const cities = ['Bengaluru', 'Hyderabad', 'Mumbai', 'Chennai', 'Delhi', 'Pune']
          setShowAllRestaurants(false)
          setCity(current => cities[(cities.indexOf(current) + 1) % cities.length])
        }}><span>{city}</span><MapPin size={12} strokeWidth={2} className="location-chevron" aria-hidden="true" /></button></div>
        <button
          className="search search-trigger"
          aria-label="Search restaurants and dishes"
          onClick={() => setSearchOpen(true)}
        >
          <Search size={16} strokeWidth={2} className="search-trigger-icon" aria-hidden="true" />
          <span className="search-trigger-text">Search cuisine or restaurant</span>
          <kbd>⌘ K</kbd>
        </button>
        <button
          className="ask-genie-btn"
          aria-label="Ask Genie AI"
          onClick={() => { setPage('chat'); setActiveNav('chat'); setRestaurantPage(null) }}
        >
          <Sparkles size={14} strokeWidth={1.5} className="ask-genie-icon" aria-hidden="true" />
          <span className="ask-genie-label">Ask Genie</span>
        </button>
        <button className={`cart-button${cartCount > 0 ? ' cart-button--has-items' : ''}`} onClick={() => {
          if (!token) { setAuthMode('login'); return }
          void loadCart()
          setCartPageOpen(true)
        }} aria-label={cartCount > 0 ? `Open bag – ${cartCount} item${cartCount !== 1 ? 's' : ''}` : 'Open bag'}>
          <svg xmlns="http://www.w3.org/2000/svg" width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M6 2 3 6v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6l-3-4z" />
            <line x1="3" y1="6" x2="21" y2="6" />
            <path d="M16 10a4 4 0 0 1-8 0" />
          </svg>
          {cartCount > 0 && <span className="cart-button__count" key={cartCount}>{cartCount > 99 ? '99+' : cartCount}</span>}
        </button>
      </header>
      {notice && <div className="toast" role="status" aria-live="polite">{notice}<button aria-label="Dismiss notification" onClick={() => setNotice('')}>×</button></div>}

      {page === 'discover' ? <div className="page-transition page-transition-discover">
        <DiscoverPage
          restaurants={restaurants}
          city={city}
          query={query}
          setQuery={setQuery}
          showAllRestaurants={showAllRestaurants}
          setShowAllRestaurants={setShowAllRestaurants}
          selected={null}
          dishes={[]}
          openRestaurant={(r) => void openRestaurant(r)}
          setSelected={setSelected}
          addDish={(dish) => void addDish(dish)}
          token={token}
          activeNav={activeNav}
        />
      </div> : page === 'chat' ? <div className="page-transition page-transition-chat">
        <section id="chat" className="chat-section"><div className="chat-panel">
          <div className="chat-header"><div className="genie-mark"><Sparkles size={16} strokeWidth={1.5} /></div><div><b>Genie AI</b><span>{llmConfigured ? 'Provider connected · replies stream live' : 'Smart local assistant · replies stream live'}</span></div><button className="new-chat" onClick={() => void startNewChat()}>＋ New chat</button>
            <div className="chat-tts-controls">
              {speechState === 'speaking' && (
                <button className="chat-tts-btn chat-tts-stop" onClick={stopSpeaking} title="Stop speaking" aria-label="Stop speaking">
                  <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2"/></svg>
                </button>
              )}
              <button
                className={`chat-tts-btn${muted ? ' chat-tts-muted' : ''}`}
                onClick={toggleMute}
                title={muted ? 'Unmute Genie voice' : 'Mute Genie voice'}
                aria-label={muted ? 'Unmute voice responses' : 'Mute voice responses'}
                aria-pressed={muted}
              >
                {muted ? (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><line x1="23" y1="9" x2="17" y2="15"/><line x1="17" y1="9" x2="23" y2="15"/>
                  </svg>
                ) : (
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                    <polygon points="11 5 6 9 2 9 2 15 6 15 11 19 11 5"/><path d="M19.07 4.93a10 10 0 0 1 0 14.14"/><path d="M15.54 8.46a5 5 0 0 1 0 7.07"/>
                  </svg>
                )}
              </button>
            </div>
            <div className="live-dot" /></div>
          {token && conversations.length > 0 && <div className="conversation-list">{conversations.map(item => <div className={`conversation-entry ${conversationId === item.id ? 'conversation-active' : ''}`} key={item.id}><button className="conversation-open" onClick={() => void loadConversation(item.id).catch(error => setNotice(error.message))}>{item.title || 'New conversation'}</button><button aria-label={`Rename ${item.title}`} onClick={() => void renameConversation(item)}>✎</button><button aria-label={`Delete ${item.title}`} onClick={() => void deleteConversation(item)}>×</button></div>)}</div>}
          {speechState === 'speaking' && (
            <div className="chat-speaking-bar" role="status" aria-live="polite">
              <div className="chat-speaking-bars" aria-hidden="true"><span/><span/><span/><span/></div>
              Genie is speaking
              <button className="chat-tts-btn chat-tts-stop" style={{marginLeft:'auto'}} onClick={stopSpeaking} aria-label="Stop speaking" title="Stop speaking">
                <svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2"/></svg>
              </button>
            </div>
          )}
          <div className="chat-messages" ref={chatMessagesRef}>
            <div className="bubble assistant">Hey{profile?.name ? ` ${profile.name.split(' ')[0]}` : ''}! I'm Genie. Tell me what you're craving. Include any diet, allergy, spice, delivery-time, or budget constraints in your message.</div>
            {messages.map((message, index) => (
              <div className={`message-group message-${message.role}`} key={message.id || `${index}-${message.role}`}>
                <div className={`bubble ${message.role}`}>{message.text ? renderChatText(message.text) : chatBusy ? ' ' : ''}</div>
                {message.trace && message.trace.length > 0 && <div className="tool-trace">
                  <b>Genie used</b>
                  {message.trace.map((step, traceIndex) => <span key={`${step.tool}-${traceIndex}`}>
                    <strong>{step.tool.replaceAll('_', ' ')}</strong>
                    <small>{step.status.replaceAll('_', ' ')}{Object.keys(step.input).length ? ` · ${JSON.stringify(step.input)}` : ''}</small>
                  </span>)}
                </div>}
                {message.cart && <article className="chat-cart-preview" aria-label="Current cart contents">
                  <h4>Your cart</h4>
                  {message.cart.items.length ? <>
                    <div className="chat-cart-items">{message.cart.items.map(item => <div key={item.dish_id}><span>{item.quantity} × {item.name}</span><b>₹{item.subtotal.toFixed(2)}</b></div>)}</div>
                    <div className="chat-cart-totals">
                      <span>Subtotal <b>₹{message.cart.subtotal.toFixed(2)}</b></span>
                      <span>Delivery <b>₹{message.cart.delivery_fee.toFixed(2)}</b></span>
                      <span>Tax <b>₹{message.cart.tax.toFixed(2)}</b></span>
                      <strong>Total <b>₹{message.cart.grand_total.toFixed(2)}</b></strong>
                    </div>
                  </> : <p>Your cart is empty.</p>}
                </article>}
                {message.recommendations?.map(recommendation => <article className="recommendation-card" key={recommendation.dish.id}>
                  <div>
                    <span>{recommendation.dish.veg_type === 'veg' ? '🥗' : recommendation.dish.veg_type === 'egg' ? '🥚' : '🍗'}</span>
                    <div><b>{recommendation.dish.name}</b><small>{recommendation.restaurant.name} · {recommendation.restaurant.rating} · {recommendation.dish.spice_level}/5 spice · {recommendation.estimated_delivery_minutes} min</small></div>
                  </div>
                  <strong>₹{recommendation.dish.price}</strong>
                  <button onClick={() => void addDish(recommendation.dish)}>Add</button>
                </article>)}
                {message.pending_order && <article className="chat-order-preview">
                  <div>
                    <b>Order preview · {message.pending_order.restaurant.name}</b>
                    <span>{message.pending_order.items.map(item => `${item.quantity} × ${item.name}`).join(', ')}</span>
                    <strong>Total ₹{message.pending_order.grand_total.toFixed(2)}</strong>
                  </div>
                  <button disabled={placingOrderId === message.pending_order.confirmation_id} onClick={() => void confirmChatOrder(message.pending_order, message.id)}>
                    {placingOrderId === message.pending_order.confirmation_id ? 'Placing…' : 'Confirm & place order'}
                  </button>
                </article>}
              </div>
            ))}
            {chatBusy && <div className="bubble assistant typing"><span>Genie is thinking</span><span className="typing-dots" role="status" aria-label="Genie is typing"><i /><i /><i /></span></div>}
          </div>
          <div className="quick-prompts">
            <button onClick={() => setChat('Find spicy vegetarian food under ₹300')}>Spicy vegetarian</button>
            <button onClick={() => setChat('Get me a Jain lunch')}>Jain lunch</button>
            <button onClick={() => setChat('Show me my cart')}>My cart</button>
          </div>
          <div className="chat-input"><VoiceInput
              onTranscript={(transcript) => {
                // Send the recognised English speech straight to Genie —
                // no composer round-trip, no stale-state race.
                void sendChat(transcript)
              }}
              chatBusy={chatBusy}
              externalState={speechState === 'speaking' ? 'speaking' : chatBusy ? 'thinking' : null}
            /><input value={chat} onChange={event => setChat(event.target.value)} onKeyDown={event => event.key === 'Enter' && void sendChat()} placeholder="Ask for the perfect meal…" /><button onClick={() => void sendChat()} disabled={chatBusy}>
            <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
              <path d="M2.01 21L23 12 2.01 3 2.99 11l9 2-9 2z"/>
            </svg>
          </button></div>
        </div></section>
      </div> : <OrdersPage
        orders={orders}
        selectedOrder={selectedOrder}
        token={token}
        loading={ordersLoading}
        onRefresh={() => void loadOrders().catch(e => setNotice(e instanceof Error ? e.message : 'Unable to refresh orders'))}
        onSelect={order => setSelectedOrder(order)}
        onCancel={order => void cancelOrder(order)}
        onReorder={order => void reorderOrder(order)}
        onExplore={() => { setPage('discover'); setActiveNav('discover') }}
        onSignIn={openAccount}
      />}
    </main>

    <aside className="cart-drawer">
      <div className="cart-head">
        <div><span className="kicker">YOUR ORDER</span><h3>My bag</h3></div>
        <button onClick={() => document.querySelector('.cart-drawer')?.classList.remove('open')}>×</button>
      </div>
      {!token ? <div className="empty-bag">
        <ShoppingBag size={28} strokeWidth={1.5} style={{color:"#c9c5c8",marginBottom:8}} /><h4>Sign in to view your bag</h4>
        <button className="checkout" onClick={() => setAuthMode('login')}>Sign in</button>
      </div> : cartError && !cart ? <div className="empty-bag">
        <h4>Your bag couldn’t load</h4><p>{cartError}</p>
        <button className="checkout" onClick={() => void loadCart()}>Retry</button>
      </div> : !cart ? <div className="empty-bag"><p>Loading your bag…</p></div>
        : !cart.items.length ? <div className="empty-bag">
          <ShoppingBag size={28} strokeWidth={1.5} style={{color:"#c9c5c8",marginBottom:8}} /><h4>Your bag is empty</h4><p>Add something delicious to get started.</p>
        </div> : <>
          <div className="bag-items">{cart.items.map(item => <div className="bag-row" key={item.dish_id}>
            <span className="bag-thumb" aria-hidden="true" />
            <div className="bag-item-detail"><b>{item.name}</b><div className="quantity-control"><button aria-label={`Decrease ${item.name}`} onClick={() => void updateCartItem(item.dish_id, item.quantity - 1)}>−</button><span>{item.quantity}</span><button aria-label={`Increase ${item.name}`} disabled={item.quantity >= 20} onClick={() => void updateCartItem(item.dish_id, item.quantity + 1)}>+</button><button className="remove-item" onClick={() => void updateCartItem(item.dish_id, 0)}>Remove</button></div></div>
            <strong>₹{item.subtotal}</strong>
          </div>)}</div>
          <div className="bag-totals">
            <p><span>Subtotal</span><b>₹{cart.subtotal}</b></p>
            <p><span>Delivery</span><b>₹{cart.delivery_fee}</b></p>
            <p><span>Taxes</span><b>₹{cart.tax}</b></p>
            <p className="grand"><span>Total</span><b>₹{cart.grand_total}</b></p>
          </div>
          <button className="clear-bag" onClick={() => void clearCart()}>Clear bag</button>
          <button className="checkout" onClick={() => void checkout()}>Review & place order <span>→</span></button>
        </>}
    </aside>
    </>}

    {authMode && <div className={`account-backdrop ${closingAccount ? 'account-closing' : ''}`} onMouseDown={event => event.target === event.currentTarget && closeAccount()}><section className="account-modal">
      <button className="modal-close" onClick={closeAccount}>×</button>
      <span className="kicker">{authMode === 'profile' ? 'YOUR ACCOUNT' : 'WELCOME TO TWIGGY GENIE'}</span>
      <h2>{authMode === 'login' ? 'Sign in' : authMode === 'register' ? 'Create your account' : 'Account details'}</h2>
      <p>{authMode === 'profile' ? 'Keep your name and delivery details up to date. Share dietary needs in chat when you want them applied.' : 'Your account and conversation history stay linked.'}</p>
      <form onSubmit={event => void submitAccount(event)}>
        {authMode !== 'login' && <label>Your name<input required value={accountForm.name} onChange={event => setAccountForm({ ...accountForm, name: event.target.value })} /></label>}
        {authMode !== 'profile' && <label>Email address<input required type="email" autoComplete="email" value={accountForm.email} onChange={event => setAccountForm({ ...accountForm, email: event.target.value })} /></label>}
        {authMode === 'profile' && <label>Email address<input value={accountForm.email} disabled /></label>}
        {authMode !== 'profile' && <label>Password<input required type="password" minLength={8} autoComplete={authMode === 'login' ? 'current-password' : 'new-password'} value={accountForm.password} onChange={event => setAccountForm({ ...accountForm, password: event.target.value })} /></label>}
        {authMode !== 'login' && <>
          <label>City<input placeholder="Choose your city" value={accountForm.city} onChange={event => setAccountForm({ ...accountForm, city: event.target.value })} /></label>
          <label>Delivery address<input placeholder="House / apartment, street, area" value={accountForm.address} onChange={event => setAccountForm({ ...accountForm, address: event.target.value })} /></label>
        </>}
        {authError && <p className="form-error">{authError}</p>}
        <button className="checkout" type="submit">{authMode === 'login' ? 'Sign in' : authMode === 'register' ? 'Create account' : 'Save profile'}</button>
      </form>
      {authMode === 'login' && <button className="mode-switch" onClick={() => { setAuthError(''); setAuthMode('register') }}>New here? Create an account</button>}
      {authMode === 'register' && <button className="mode-switch" onClick={() => { setAuthError(''); setAuthMode('login') }}>Already have an account? Sign in</button>}
      {authMode === 'profile' && <button className="mode-switch signout" onClick={() => void logout()}>Sign out</button>}
    </section></div>}

    {searchOpen && (
      <SearchOverlay
        city={city}
        token={token}
        onClose={() => setSearchOpen(false)}
        onSelectRestaurant={restaurant => {
          void openRestaurant(restaurant)
          setPage('discover')
          setActiveNav('discover')
        }}
        addDish={addDish}
      />
    )}

    {/* Restaurant page — rendered as full-screen overlay so it clears the app header */}
    {restaurantPage && (
      <div className="rp-fullscreen-overlay">
        <RestaurantPage
          restaurant={restaurantPage.restaurant}
          positionInCuisine={restaurantPage.position}
          onBack={() => { setRestaurantPage(null); setSelected(null) }}
          addDish={(dish) => void addDish(dish)}
          cartItems={(cart?.items ?? []).map(i => ({ dish_id: i.dish_id, quantity: i.quantity }))}
          token={token}
          onOpenCart={() => setCartPageOpen(true)}
          userId={profile?.id ?? ''}
          favRefresh={favRefresh}
          onToggleFav={(r) => {
            if (!profile) { setAuthMode('login'); return }
            const added = toggleFavourite(profile.id, r)
            setFavRefresh(n => n + 1)
            setNotice(added ? `${r.name} added to favourites` : `${r.name} removed from favourites`)
          }}
          isFav={profile ? isFavourite(profile.id, restaurantPage.restaurant.id) : false}
        />
      </div>
    )}

    {/* Cart page — full-screen */}
    {cartPageOpen && (
      <CartPage
        cart={cart}
        token={token}
        onClose={() => setCartPageOpen(false)}
        onUpdateItem={(dishId, qty) => void updateCartItem(dishId, qty)}
        onClearCart={() => void clearCart()}
        profile={profile}
        onCheckoutSuccess={(order) => {
          setCart({ items: [], subtotal: 0, delivery_fee: 0, tax: 0, grand_total: 0 })
          setCartPageOpen(false)
          setSelectedOrder(order as Order)
          setPage('orders')
          setActiveNav('orders')
          void loadOrders()
          setNotice(`Order ${order.order_id} placed successfully`)
        }}
        onSignIn={() => setAuthMode('login')}
        setNotice={setNotice}
      />
    )}

    {/* Account page — full-screen */}
    {accountPageOpen && profile && (
      <AccountPage
        token={token}
        initialProfile={profile}
        onClose={() => setAccountPageOpen(false)}
        onLogout={() => { setAccountPageOpen(false); void logout() }}
        onProfileUpdate={(updated) => {
          setProfile(updated)
          setCity(updated.city || city)
          setAccountForm({
            name: updated.name,
            email: updated.email,
            password: '',
            city: updated.city,
            address: updated.address,
          })
        }}
        setNotice={setNotice}
        onOpenRestaurant={(id) => {
          const r = restaurants.find(r => r.id === id)
          if (r) void openRestaurant(r)
        }}
      />
    )}
  </div>
}

export default App

