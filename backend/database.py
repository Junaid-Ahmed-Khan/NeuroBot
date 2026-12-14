"""SQLite for local development and PostgreSQL for hosted deployments."""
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
DATABASE_URL = os.getenv("DATABASE_URL", "").strip()


class PostgresConnection:
    """Small DB-API shim so existing qmark SQL works with psycopg 3."""
    is_postgres = True
    def __init__(self, connection):
        self._connection = connection

    def execute(self, sql, params=()):
        sql = sql.replace("BEGIN IMMEDIATE", "BEGIN")
        return self._connection.execute(sql.replace("?", "%s"), params)

    def executemany(self, sql, params):
        return self._connection.executemany(sql.replace("?", "%s"), params)

    def commit(self): self._connection.commit()
    def rollback(self): self._connection.rollback()
    def close(self): self._connection.close()


def utcnow():
    now = datetime.now(timezone.utc).replace(microsecond=0)
    return now if DATABASE_URL else now.isoformat()


def connect():
    if DATABASE_URL:
        import psycopg
        from psycopg.rows import dict_row
        return PostgresConnection(psycopg.connect(DATABASE_URL, row_factory=dict_row))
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
    if DATABASE_URL:
        db = connect()
        try:
            db.execute("""
                CREATE TABLE IF NOT EXISTS users (
                    id BIGSERIAL PRIMARY KEY, username VARCHAR(30) NOT NULL UNIQUE,
                    email VARCHAR(255) NOT NULL UNIQUE, hashed_password VARCHAR(255) NOT NULL,
                    created_at TIMESTAMPTZ NOT NULL)
            """)
            db.execute("""
                CREATE TABLE IF NOT EXISTS refresh_tokens (
                    jti VARCHAR(36) PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    family_id VARCHAR(36) NOT NULL, expires_at TIMESTAMPTZ NOT NULL,
                    revoked BOOLEAN NOT NULL DEFAULT FALSE, created_at TIMESTAMPTZ NOT NULL)
            """)
            db.execute("""
                CREATE TABLE IF NOT EXISTS password_reset_tokens (
                    id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    token_hash VARCHAR(64) NOT NULL UNIQUE, expires_at TIMESTAMPTZ NOT NULL,
                    used BOOLEAN NOT NULL DEFAULT FALSE)
            """)
            db.execute("""
                CREATE TABLE IF NOT EXISTS conversations (
                    id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    title VARCHAR(120) NOT NULL, created_at TIMESTAMPTZ NOT NULL, updated_at TIMESTAMPTZ NOT NULL)
            """)
            db.execute("""
                CREATE TABLE IF NOT EXISTS messages (
                    id BIGSERIAL PRIMARY KEY, conversation_id BIGINT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
                    role VARCHAR(16) NOT NULL, content TEXT NOT NULL, source VARCHAR(32), citations_json TEXT,
                    created_at TIMESTAMPTZ NOT NULL)
            """)
            db.execute("""
                CREATE TABLE IF NOT EXISTS documents (
                    id BIGSERIAL PRIMARY KEY, user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    filename VARCHAR(255) NOT NULL, chunk_count INTEGER NOT NULL DEFAULT 0,
                    created_at TIMESTAMPTZ NOT NULL)
            """)
            db.execute("""
                CREATE TABLE IF NOT EXISTS document_chunks (
                    id BIGSERIAL PRIMARY KEY, document_id BIGINT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
                    user_id BIGINT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                    content TEXT NOT NULL, page INTEGER)
            """)
            db.execute("CREATE INDEX IF NOT EXISTS ix_conversations_user_updated ON conversations(user_id, updated_at)")
            db.execute("CREATE INDEX IF NOT EXISTS ix_messages_conversation_id ON messages(conversation_id, id)")
            db.execute("CREATE INDEX IF NOT EXISTS ix_refresh_tokens_family ON refresh_tokens(family_id)")
            db.execute("CREATE INDEX IF NOT EXISTS ix_document_chunks_user ON document_chunks(user_id)")
            db.commit()
        finally:
            db.close()
        return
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
            CREATE TABLE IF NOT EXISTS document_chunks (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                document_id INTEGER NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                content TEXT NOT NULL, page INTEGER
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
    row = db.execute(
        "INSERT INTO conversations(user_id,title,created_at,updated_at) VALUES(?,?,?,?) RETURNING id",
        (user_id, title, now, now),
    ).fetchone()
    db.commit()
    return db.execute("SELECT * FROM conversations WHERE id=?", (row["id"],)).fetchone()


def insert_document(db, user_id: int, filename: str, chunks: list[tuple[str, int | None]]):
    now = utcnow()
    row = db.execute(
        "INSERT INTO documents(user_id,filename,chunk_count,created_at) VALUES(?,?,?,?) RETURNING id",
        (user_id, filename, len(chunks), now),
    ).fetchone()
    document_id = row["id"]
    for content, page in chunks:
        db.execute("INSERT INTO document_chunks(document_id,user_id,content,page) VALUES(?,?,?,?)",
                   (document_id, user_id, content, page))
    db.commit()
    return {"id": document_id, "filename": filename, "chunk_count": len(chunks), "created_at": now}


def search_document_chunks(user_id: int, query: str, limit: int = 30) -> list[dict]:
    db = connect()
    try:
        if DATABASE_URL:
            rows = db.execute(
                "SELECT c.content,c.page,d.filename FROM document_chunks c JOIN documents d ON d.id=c.document_id "
                "WHERE c.user_id=? AND to_tsvector('english',c.content) @@ plainto_tsquery('english',?) "
                "ORDER BY ts_rank_cd(to_tsvector('english',c.content),plainto_tsquery('english',?)) DESC LIMIT ?",
                (user_id, query, query, limit),
            ).fetchall()
        else:
            rows = db.execute("SELECT c.content,c.page,d.filename FROM document_chunks c "
                              "JOIN documents d ON d.id=c.document_id WHERE c.user_id=?",
                              (user_id,)).fetchall()
            terms = set(query.lower().split())
            rows = sorted(rows, key=lambda row: sum(term in row["content"].lower() for term in terms), reverse=True)[:limit]
        return [dict(row) for row in rows]
    finally:
        db.close()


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


def save_user_message(
    db: sqlite3.Connection,
    conversation_id: int,
    question: str,
) -> None:
    """Save the user's question before starting AI generation."""
    now = utcnow()

    db.execute(
        "INSERT INTO messages(conversation_id,role,content,source,citations_json,created_at) "
        "VALUES(?,?,?,?,?,?)",
        (conversation_id, "user", question, None, None, now),
    )

    db.execute(
        "UPDATE conversations SET updated_at=? WHERE id=?",
        (now, conversation_id),
    )

    db.commit()


def save_assistant_message(
    db: sqlite3.Connection,
    conversation_id: int,
    answer: str,
    source: str,
    citations: list[dict],
) -> None:
    """Save the assistant's response after successful generation."""
    now = utcnow()

    db.execute(
        "INSERT INTO messages(conversation_id,role,content,source,citations_json,created_at) "
        "VALUES(?,?,?,?,?,?)",
        (
            conversation_id,
            "assistant",
            answer,
            source,
            json.dumps(citations) if citations else None,
            now,
        ),
    )

    db.execute(
        "UPDATE conversations SET updated_at=? WHERE id=?",
        (now, conversation_id),
    )

    db.commit()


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
