"""SQLite persistence for users, refresh sessions, chats, and messages."""
from __future__ import annotations

import json
import os
import sqlite3
from datetime import datetime, timezone
from pathlib import Path
from typing import Generator

BASE_DIR = Path(__file__).resolve().parent
DATA_DIR = Path(os.getenv("NEUROBOT_DATA_DIR") or (BASE_DIR / "data")).expanduser()
DB_PATH = DATA_DIR / "app.db"


def utcnow() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def connect() -> sqlite3.Connection:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DB_PATH, timeout=30)
    connection.row_factory = sqlite3.Row
    connection.execute("PRAGMA foreign_keys=ON")
    return connection


def get_db() -> Generator[sqlite3.Connection, None, None]:
    connection = connect()
    try:
        yield connection
    finally:
        connection.close()


def init_db() -> None:
    """Create the PDF architecture's tables, retaining existing NeuroBot tables."""
    db = connect()
    try:
        db.executescript(
            """
            CREATE TABLE IF NOT EXISTS users (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                username VARCHAR(30) NOT NULL UNIQUE,
                email VARCHAR(255) NOT NULL UNIQUE,
                hashed_password VARCHAR(255) NOT NULL,
                created_at DATETIME NOT NULL
            );
            CREATE TABLE IF NOT EXISTS refresh_tokens (
                jti VARCHAR(36) PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                family_id VARCHAR(36) NOT NULL,
                expires_at DATETIME NOT NULL,
                revoked BOOLEAN NOT NULL DEFAULT 0,
                created_at DATETIME NOT NULL
            );
            CREATE TABLE IF NOT EXISTS password_reset_tokens (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                token_hash VARCHAR(64) NOT NULL UNIQUE,
                expires_at DATETIME NOT NULL,
                used BOOLEAN NOT NULL DEFAULT 0
            );
            CREATE TABLE IF NOT EXISTS conversations (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                title VARCHAR(120) NOT NULL,
                created_at DATETIME NOT NULL,
                updated_at DATETIME NOT NULL
            );
            CREATE TABLE IF NOT EXISTS messages (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
                role VARCHAR(16) NOT NULL,
                content TEXT NOT NULL,
                source VARCHAR(32),
                citations_json TEXT,
                created_at DATETIME NOT NULL
            );
            CREATE TABLE IF NOT EXISTS documents (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                filename VARCHAR(255) NOT NULL,
                chunk_count INTEGER NOT NULL DEFAULT 0,
                created_at DATETIME NOT NULL
            );
            CREATE INDEX IF NOT EXISTS ix_conversations_user_updated
                ON conversations(user_id, updated_at);
            CREATE INDEX IF NOT EXISTS ix_messages_conversation_id
                ON messages(conversation_id, id);
            CREATE INDEX IF NOT EXISTS ix_refresh_tokens_family
                ON refresh_tokens(family_id);
            """
        )
    finally:
        db.close()


def create_conversation(db: sqlite3.Connection, user_id: int, first_question: str) -> sqlite3.Row:
    title = " ".join(first_question.split())[:60] or "New chat"
    now = utcnow()
    cursor = db.execute(
        "INSERT INTO conversations(user_id,title,created_at,updated_at) VALUES(?,?,?,?)",
        (user_id, title, now, now),
    )
    db.commit()
    return db.execute("SELECT * FROM conversations WHERE id=?", (cursor.lastrowid,)).fetchone()


def get_conversation(db: sqlite3.Connection, conversation_id: int, user_id: int):
    return db.execute(
        "SELECT * FROM conversations WHERE id=? AND user_id=?", (conversation_id, user_id)
    ).fetchone()


def load_chat_messages(db: sqlite3.Connection, conversation_id: int, limit: int = 20) -> list[dict]:
    rows = db.execute(
        "SELECT role,content FROM messages WHERE conversation_id=? ORDER BY id DESC LIMIT ?",
        (conversation_id, limit),
    ).fetchall()
    return [dict(row) for row in reversed(rows)]


def save_exchange(
    db: sqlite3.Connection,
    conversation_id: int,
    question: str,
    answer: str,
    source: str,
    citations: list[dict],
) -> None:
    now = utcnow()
    db.executemany(
        "INSERT INTO messages(conversation_id,role,content,source,citations_json,created_at) "
        "VALUES(?,?,?,?,?,?)",
        [
            (conversation_id, "user", question, None, None, now),
            (conversation_id, "assistant", answer, source, json.dumps(citations) if citations else None, now),
        ],
    )
    db.execute("UPDATE conversations SET updated_at=? WHERE id=?", (now, conversation_id))
    db.commit()


def list_conversations(db: sqlite3.Connection, user_id: int) -> list[dict]:
    return [
        dict(row)
        for row in db.execute(
            "SELECT id,title,created_at,updated_at FROM conversations "
            "WHERE user_id=? ORDER BY updated_at DESC",
            (user_id,),
        ).fetchall()
    ]


def get_messages(db: sqlite3.Connection, conversation_id: int, user_id: int) -> list[dict] | None:
    if not get_conversation(db, conversation_id, user_id):
        return None
    output = []
    for row in db.execute(
        "SELECT id,role,content,source,citations_json,created_at FROM messages "
        "WHERE conversation_id=? ORDER BY id",
        (conversation_id,),
    ).fetchall():
        item = dict(row)
        try:
            item["citations"] = json.loads(item.pop("citations_json") or "[]")
        except (ValueError, TypeError):
            item["citations"] = []
        output.append(item)
    return output


def delete_conversation(db: sqlite3.Connection, conversation_id: int, user_id: int) -> bool:
    cursor = db.execute(
        "DELETE FROM conversations WHERE id=? AND user_id=?", (conversation_id, user_id)
    )
    db.commit()
    return cursor.rowcount > 0
