"""
conversations.py — Conversation CRUD endpoints.
"""
import secrets

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from backend.database import db
from backend.models import Conversation, ConversationRecommendation, Message, User
from backend.schemas import ConversationTitleInput
from backend.utils import bearer_user

router = APIRouter()


def conversation_history(session: Session, conversation_id: str) -> list:
    rows = (
        session.query(Message)
        .filter(
            Message.conversation_id == conversation_id,
            Message.role.in_(("user", "assistant")),
        )
        .order_by(Message.created_at.desc())
        .limit(20)
        .all()
    )
    return [{"role": row.role, "content": row.content} for row in reversed(rows)]


@router.post("/api/conversations")
def create_conversation(user: User = Depends(bearer_user), session: Session = Depends(db)):
    conversation = Conversation(
        id="conv-" + secrets.token_hex(8), user_id=user.id
    )
    session.add(conversation)
    session.commit()
    return {
        "id": conversation.id,
        "title": conversation.title,
        "created_at": conversation.created_at.isoformat() + "Z",
    }


@router.get("/api/conversations")
def list_conversations(user: User = Depends(bearer_user), session: Session = Depends(db)):
    conversations = (
        session.query(Conversation)
        .filter(Conversation.user_id == user.id)
        .order_by(Conversation.created_at.desc())
        .limit(50)
        .all()
    )
    return {
        "conversations": [
            {
                "id": item.id,
                "title": item.title,
                "created_at": item.created_at.isoformat() + "Z",
                "message_count": session.query(Message)
                .filter(Message.conversation_id == item.id)
                .count(),
            }
            for item in conversations
        ]
    }


@router.get("/api/conversations/{conversation_id}")
def get_conversation(
    conversation_id: str,
    user: User = Depends(bearer_user),
    session: Session = Depends(db),
):
    conversation = session.query(Conversation).filter(
        Conversation.id == conversation_id,
        Conversation.user_id == user.id,
    ).first()
    if not conversation:
        raise HTTPException(404, "Conversation not found")
    messages = (
        session.query(Message)
        .filter(Message.conversation_id == conversation.id)
        .order_by(Message.created_at.asc())
        .all()
    )
    return {
        "id": conversation.id,
        "title": conversation.title,
        "messages": [
            {"role": item.role, "content": item.content} for item in messages
        ],
    }


@router.patch("/api/conversations/{conversation_id}")
def update_conversation(
    conversation_id: str,
    payload: ConversationTitleInput,
    user: User = Depends(bearer_user),
    session: Session = Depends(db),
):
    title = payload.title.strip()
    if not title or len(title) > 80:
        raise HTTPException(
            400, "Conversation title must be between 1 and 80 characters"
        )
    conversation = session.query(Conversation).filter(
        Conversation.id == conversation_id,
        Conversation.user_id == user.id,
    ).first()
    if not conversation:
        raise HTTPException(404, "Conversation not found")
    conversation.title = title
    session.commit()
    return {"id": conversation.id, "title": conversation.title}


@router.delete("/api/conversations/{conversation_id}")
def delete_conversation(
    conversation_id: str,
    user: User = Depends(bearer_user),
    session: Session = Depends(db),
):
    conversation = session.query(Conversation).filter(
        Conversation.id == conversation_id,
        Conversation.user_id == user.id,
    ).first()
    if not conversation:
        raise HTTPException(404, "Conversation not found")
    session.query(Message).filter(
        Message.conversation_id == conversation.id
    ).delete()
    session.query(ConversationRecommendation).filter(
        ConversationRecommendation.conversation_id == conversation.id,
    ).delete()
    session.delete(conversation)
    session.commit()
    return {"ok": True}
