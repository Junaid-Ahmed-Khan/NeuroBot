# NeuroBot

FastAPI, LangGraph, Gemini, SQLite and FAISS/BM25, with the existing vanilla JavaScript frontend.

## Backend layout

The backend follows the Megabot architecture in the supplied reference:

- `backend/main.py`: FastAPI routes, PDF ingestion, shared FAISS/BM25 retrieval, Wikipedia tool, and the LangGraph chat/tool loop.
- `backend/auth.py`: signup, sign-in, JWT access tokens, refresh rotation, password reset, and request authentication.
- `backend/database.py`: SQLite users, refresh tokens, chats, messages, and uploaded document records.
- `backend/memory.py`: restores chat messages from SQLite and limits model context to the latest 20 messages.
- `backend/docs/`: uploaded originals; created on startup.
- `backend/faiss_index/`: shared FAISS vector index; created on first upload.

The active backend is the monolithic `backend/main.py` entry point, supported by `auth.py`, `database.py`, and `memory.py`.

## Run

From the `backend` directory:

```powershell
pip install -r requirements.txt
uvicorn main:app --reload --port 8000
```

The existing `backend/.env` is loaded without being changed. It must contain `SECRET_KEY` (at least 32 characters) and `GOOGLE_API_KEY`. `JWT_SECRET` and `GEMINI_API_KEY` are also accepted as aliases. Open API docs at http://localhost:8000/docs.

In a second terminal, serve the unchanged frontend from its directory:

```powershell
python -m http.server 5500
```

Then open http://localhost:5500. The current frontend routes (`/askbot`, `/conversations`, and `/documents/upload`) remain available. The reference routes (`/askMegabot`, `/chats`, and `/uploadDocuments`) are also provided.

## Agent and retrieval

LangGraph runs a Gemini chat node, routes tool calls to document search or Wikipedia, returns tool evidence to Gemini, and loops until the assistant produces a final response. Wikipedia is enabled by default because the unchanged frontend has no web-search toggle. Current facts are not answered from model memory when Wikipedia cannot verify them.

Document retrieval combines FAISS semantic search with BM25 keyword search, merges rankings with reciprocal rank fusion, filters weak matches, and returns up to eight chunks with source and page metadata. Uploads accept PDF, DOCX, TXT, and Markdown files to match the current frontend.

Existing SQLite accounts, chats, and messages keep their current schema and are reused. Existing per-user FAISS indexes are left in place and consolidated into the new shared index on first startup. The reference architecture shares uploaded documents and its index across accounts; a document uploaded by one account can therefore be retrieved by another account. The `backend/.env`, frontend directory, and original user database/index files are not rewritten during this migration.
