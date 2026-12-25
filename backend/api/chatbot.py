"""Messages to Rumi, the guide."""

import hmac
from hashlib import sha256

from fastapi import APIRouter, Request

from backend.api.deps import client_address
from backend.api.errors import ApiError
from backend.schemas.chatbot import ChatMessage, ChatReply
from backend.services import chatbot_service

router = APIRouter(prefix="/api/chatbot", tags=["chatbot"])

TOO_MANY = (
    "You sent many messages in a short time. Please wait a minute and try again. "
    "If you are in danger, press Emergency on this screen."
)


@router.post("/message")
async def message(body: ChatMessage, request: Request) -> ChatReply:
    """`async` for the same reason as the emergency contacts: an urgent message must not wait for a map."""
    state = request.app.state
    address = client_address(request)
    key = hmac.new(state.settings.secret_key.encode(), f"chat\n{address}".encode(), sha256).hexdigest()
    allowed = state.chat_limiter.hit(key)
    reply = chatbot_service.answer(body.message, body.page)
    if not allowed and reply.kind != "urgent":
        raise ApiError(429, "rate_limited", TOO_MANY)
    return reply
