"""Restore bounded LangChain chat context from SQLite after process restarts."""
from __future__ import annotations

from langchain_core.messages import AIMessage, BaseMessage, HumanMessage, trim_messages

from database import load_chat_messages

MAX_CONTEXT_MESSAGES = 20


def restore_messages(db, conversation_id: int) -> list[BaseMessage]:
    rows = load_chat_messages(db, conversation_id, MAX_CONTEXT_MESSAGES)
    messages: list[BaseMessage] = []
    for row in rows:
        if row["role"] == "user":
            messages.append(HumanMessage(content=row["content"]))
        elif row["role"] == "assistant":
            messages.append(AIMessage(content=row["content"]))
    return trim_history(messages)


def trim_history(messages: list[BaseMessage], limit: int = MAX_CONTEXT_MESSAGES) -> list[BaseMessage]:
    if not messages:
        return []
    return trim_messages(
        messages,
        max_tokens=limit,
        strategy="last",
        token_counter=len,
        start_on="human",
        allow_partial=False,
    )
