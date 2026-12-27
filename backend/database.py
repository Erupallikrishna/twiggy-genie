"""
database.py — SQLAlchemy engine, session factory and FastAPI db() dependency.

All other modules import `engine`, `SessionLocal`, `Base`, and `db` from here.
Never import application models from this file (that would create circular imports).
"""
import os
from sqlalchemy import create_engine
from sqlalchemy.orm import declarative_base, sessionmaker

DATABASE_URL = os.getenv("DATABASE_URL", "").strip()

# Fall back to SQLite if the env var is missing or empty
if not DATABASE_URL:
    DATABASE_URL = "sqlite:///./twiggy.db"

# Render/Heroku Postgres uses postgres:// — SQLAlchemy requires postgresql://
if DATABASE_URL.startswith("postgres://"):
    DATABASE_URL = DATABASE_URL.replace("postgres://", "postgresql://", 1)

connect_args = {"check_same_thread": False} if DATABASE_URL.startswith("sqlite") else {}
engine = create_engine(DATABASE_URL, connect_args=connect_args)
SessionLocal = sessionmaker(bind=engine, autoflush=False, autocommit=False)
Base = declarative_base()


def db():
    """FastAPI dependency that opens a DB session per request and closes it after."""
    session = SessionLocal()
    try:
        yield session
    finally:
        session.close()
