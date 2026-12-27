"""
models.py — SQLAlchemy ORM models for every database table.

Import `Base` from database.py, then call `Base.metadata.create_all(engine)`
after all models are imported (done in seed.py at startup).
"""
from datetime import datetime, timedelta
from sqlalchemy import (
    Boolean, Column, DateTime, Float, ForeignKey,
    Integer, Numeric, String, Text, UniqueConstraint,
)
from sqlalchemy.orm import relationship

from backend.database import Base


class User(Base):
    __tablename__ = "users"
    id            = Column(String, primary_key=True)
    email         = Column(String, unique=True, nullable=False)
    password_hash = Column(String, nullable=True)
    name          = Column(String, default="")
    created_at    = Column(DateTime, default=datetime.utcnow)

    profile = relationship("UserProfile",   back_populates="user", uselist=False)
    cart    = relationship("Cart",          back_populates="user", uselist=False)
    orders  = relationship("Order",         back_populates="user")
    token   = relationship("AuthToken",     back_populates="user", uselist=False)


class AuthToken(Base):
    __tablename__ = "auth_tokens"
    token   = Column(String, primary_key=True)
    user_id = Column(String, ForeignKey("users.id"), unique=True)
    user    = relationship("User", back_populates="token")


class UserProfile(Base):
    __tablename__ = "user_profiles"
    user_id  = Column(String, ForeignKey("users.id"), primary_key=True)
    diet     = Column(String,          default="any")
    allergens= Column(Text,            default="[]")
    city     = Column(String,          default="")
    address  = Column(String,          default="")
    budget   = Column(Numeric(10, 2),  default=500)
    lat      = Column(Float,           nullable=True)
    lng      = Column(Float,           nullable=True)
    user     = relationship("User",    back_populates="profile")


class Restaurant(Base):
    __tablename__ = "restaurants"
    id          = Column(String,  primary_key=True)
    name        = Column(String,  nullable=False)
    city        = Column(String,  nullable=False)
    cuisine     = Column(String,  nullable=False)
    description = Column(Text,    default="")
    lat         = Column(Float,   nullable=False)
    lng         = Column(Float,   nullable=False)
    rating      = Column(Float,   default=0)
    open_hours  = Column(String,  default="")
    is_open     = Column(Boolean, default=True)
    price_band  = Column(Integer, default=1)
    dishes      = relationship("Dish", back_populates="restaurant")


class Dish(Base):
    __tablename__ = "dishes"
    id            = Column(String,          primary_key=True)
    restaurant_id = Column(String,          ForeignKey("restaurants.id"), nullable=False)
    name          = Column(String,          nullable=False)
    description   = Column(Text,            default="")
    veg_type      = Column(String,          nullable=False)
    jain_friendly = Column(Boolean,         default=False)
    spice_level   = Column(Integer,         default=1)
    allergens     = Column(Text,            default="[]")
    price         = Column(Numeric(10, 2),  nullable=False)
    prep_minutes  = Column(Integer,         nullable=False)
    rating        = Column(Float,           default=0)
    available     = Column(Boolean,         default=True)
    restaurant    = relationship("Restaurant", back_populates="dishes")


class Cart(Base):
    __tablename__ = "carts"
    id      = Column(String,  primary_key=True)
    user_id = Column(String,  ForeignKey("users.id"), unique=True)
    version = Column(Integer, default=0)
    user    = relationship("User",     back_populates="cart")
    items   = relationship("CartItem", back_populates="cart", cascade="all, delete-orphan")


class CartItem(Base):
    __tablename__ = "cart_items"
    id      = Column(String,  primary_key=True)
    cart_id = Column(String,  ForeignKey("carts.id"))
    dish_id = Column(String,  ForeignKey("dishes.id"))
    quantity= Column(Integer, nullable=False)
    cart    = relationship("Cart", back_populates="items")
    dish    = relationship("Dish")
    __table_args__ = (UniqueConstraint("cart_id", "dish_id", name="uq_cart_dish"),)


class Order(Base):
    __tablename__ = "orders"
    id                 = Column(String,          primary_key=True)
    user_id            = Column(String,          ForeignKey("users.id"),        nullable=False)
    restaurant_id      = Column(String,          ForeignKey("restaurants.id"),  nullable=False)
    status             = Column(String,          default="PLACED")
    subtotal           = Column(Numeric(10, 2),  nullable=False)
    delivery_fee       = Column(Numeric(10, 2),  nullable=False)
    tax                = Column(Numeric(10, 2),  nullable=False)
    grand_total        = Column(Numeric(10, 2),  nullable=False)
    address            = Column(Text,            nullable=False)
    estimated_delivery = Column(DateTime,        nullable=True)
    created_at         = Column(DateTime,        default=datetime.utcnow)
    user       = relationship("User",              back_populates="orders")
    restaurant = relationship("Restaurant")
    items      = relationship("OrderItem",         back_populates="order", cascade="all, delete-orphan")
    history    = relationship("OrderStatusHistory",back_populates="order", cascade="all, delete-orphan")


class OrderItem(Base):
    __tablename__ = "order_items"
    id         = Column(String,          primary_key=True)
    order_id   = Column(String,          ForeignKey("orders.id"))
    dish_id    = Column(String,          ForeignKey("dishes.id"))
    name       = Column(String,          nullable=False)
    quantity   = Column(Integer,         nullable=False)
    unit_price = Column(Numeric(10, 2),  nullable=False)
    order      = relationship("Order",   back_populates="items")


class OrderStatusHistory(Base):
    __tablename__ = "order_status_history"
    id         = Column(String,   primary_key=True)
    order_id   = Column(String,   ForeignKey("orders.id"))
    status     = Column(String,   nullable=False)
    changed_at = Column(DateTime, default=datetime.utcnow)
    order      = relationship("Order", back_populates="history")


class OrderConfirmation(Base):
    __tablename__ = "order_confirmations"
    id           = Column(String,   primary_key=True)
    user_id      = Column(String,   ForeignKey("users.id"), nullable=False)
    cart_id      = Column(String,   nullable=False)
    cart_version = Column(Integer,  nullable=False)
    snapshot     = Column(Text,     nullable=False)
    expires_at   = Column(DateTime, nullable=False)
    consumed     = Column(Boolean,  default=False)
    consumed_at  = Column(DateTime, nullable=True)
    created_at   = Column(DateTime, default=datetime.utcnow)


class Conversation(Base):
    __tablename__ = "conversations"
    id         = Column(String,   primary_key=True)
    user_id    = Column(String,   ForeignKey("users.id"), nullable=False)
    title      = Column(String,   default="New conversation")
    created_at = Column(DateTime, default=datetime.utcnow)


class Message(Base):
    __tablename__ = "messages"
    id              = Column(String,   primary_key=True)
    conversation_id = Column(String,   ForeignKey("conversations.id"), nullable=False)
    role            = Column(String,   nullable=False)
    content         = Column(Text,     nullable=False)
    created_at      = Column(DateTime, default=datetime.utcnow)


class ConversationRecommendation(Base):
    __tablename__ = "conversation_recommendations"
    id              = Column(String,  primary_key=True)
    conversation_id = Column(String,  ForeignKey("conversations.id"), nullable=False)
    dish_id         = Column(String,  ForeignKey("dishes.id"),        nullable=False)
    position        = Column(Integer, nullable=False)
    estimated_total = Column(Float,   nullable=False)


class GroupOrder(Base):
    __tablename__ = "group_orders"
    id              = Column(String,   primary_key=True)
    code            = Column(String,   unique=True, nullable=False)
    share_code_hash = Column(String,   nullable=True)
    owner_user_id   = Column(String,   ForeignKey("users.id"), nullable=False)
    city            = Column(String,   default="")
    status          = Column(String,   default="OPEN")
    expires_at      = Column(DateTime, default=lambda: datetime.utcnow() + timedelta(days=7), nullable=False)
    created_at      = Column(DateTime, default=datetime.utcnow)


class GroupOrderItem(Base):
    __tablename__ = "group_order_items"
    id              = Column(String,  primary_key=True)
    group_order_id  = Column(String,  ForeignKey("group_orders.id"), nullable=False)
    user_id         = Column(String,  ForeignKey("users.id"),        nullable=False)
    dish_id         = Column(String,  ForeignKey("dishes.id"),       nullable=False)
    quantity        = Column(Integer, nullable=False, default=1)
