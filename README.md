# NeuroBot

FastAPI, LangGraph, Gemini, and a vanilla JavaScript chat frontend. Local development uses SQLite and FAISS/BM25. Vercel deployments use Neon PostgreSQL for persistent accounts, chats, document chunks, and PostgreSQL full text search.

## Run locally

From the `backend` folder, install the local retrieval dependencies and start the API:

```powershell
pip install -r requirements-local.txt
uvicorn main:app --reload --port 8000
```

The existing `backend/.env` is loaded as before. It needs `SECRET_KEY` (at least 32 characters) and `GOOGLE_API_KEY`. Run the frontend with `python -m http.server 5500` from `frontend/`, then open `http://localhost:5500`.

## Vercel deployment

The repository root is configured as one Vercel project. FastAPI serves both API routes and the existing frontend from the same origin. Root `main.py` points Vercel to `backend/main.py`; root `requirements.txt` installs the lean server dependencies without bundling Torch, sentence-transformers, or FAISS.

1. Create a Neon PostgreSQL project and copy its pooled connection string. Keep the connection string private.
2. Import this GitHub repository into Vercel with the **repository root** as the project root.
3. Add these Vercel environment variables for Production (and Preview if needed):
   - `DATABASE_URL`: Neon connection string, including `sslmode=require`.
   - `SECRET_KEY`: a fresh random value of at least 32 characters.
   - `GOOGLE_API_KEY`: your Gemini API key.
   - `CORS_ORIGINS`: your deployed app origin, for example `https://your-project.vercel.app`.
   - `FRONTEND_URL`: the same deployed app origin.
   - `EXPOSE_RESET_TOKEN`: `false`.
4. Deploy. The app creates its PostgreSQL tables on startup. Open `/docs` on the deployed domain to view the API documentation.

The Vercel and Neon accounts must be configured by you; this repository does not contain credentials. New Neon storage starts with empty accounts, chat history, and documents. Existing local SQLite and FAISS data remain on your computer and are not automatically copied to Neon.

The current password reset flow has no email delivery configured. It logs a reset link on the backend; add an email provider before relying on password resets in production. Keep `EXPOSE_RESET_TOKEN=false` on the deployed app.

## Data flow and limits

The browser calls FastAPI on the same origin. FastAPI validates the JWT, restores recent conversation messages from the database, and sends the question through a LangGraph loop using Gemini, Wikipedia, or the user's uploaded files. Uploaded files are parsed into text chunks; hosted mode stores those chunks in Neon and searches them with PostgreSQL full text search. Local mode keeps using FAISS semantic search combined with BM25. Hosted document search filters by the authenticated user.

Hosted mode does not save uploaded originals, only their extracted text chunks and page metadata. PostgreSQL full text search is keyword based and currently uses English stemming; it is less semantic than the local FAISS search. Vercel Function execution time and request size limits also apply, so very large uploads or long generations may need a separate worker/API host later.

## Useful paths

- `backend/main.py`: API routes, uploads, Wikipedia tool, and LangGraph chat flow.
- `backend/auth.py`: signup, sign-in, JWT refresh, and password reset routes.
- `backend/database.py`: local SQLite and hosted PostgreSQL persistence.
- `backend/memory.py`: conversation history restoration and context trimming.
- `backend/requirements-local.txt`: optional FAISS and sentence-transformers dependencies for local RAG.
