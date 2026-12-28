"""Messages to Rumi, the guide."""

from fastapi import APIRouter

from backend.schemas.chatbot import ChatMessage, ChatReply
from backend.services import chatbot_service

router = APIRouter(prefix="/api/chatbot", tags=["chatbot"])


# No limit on the number of messages. Someone on the same Wi-Fi has the same address as she has, and could count her
# messages with a limit or use it up. `async` as for the emergency contacts: an urgent message must not wait for a map.
@router.post("/message")
async def message(body: ChatMessage) -> ChatReply:
    return chatbot_service.answer(body.message, body.page, body.route)
