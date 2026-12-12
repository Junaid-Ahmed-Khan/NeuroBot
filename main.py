"""Vercel entry point for the FastAPI application in backend/."""
from pathlib import Path
import sys

backend_dir = str(Path(__file__).resolve().parent / "backend")
if backend_dir not in sys.path:
    sys.path.insert(0, backend_dir)

from backend.main import app

__all__ = ["app"]
