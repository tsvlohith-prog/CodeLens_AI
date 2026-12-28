"""Backend-only AI provider management package (Phase 6, Step 2).

Security notes:
- All API calls stay strictly server-side.
- BYOK keys are stored in backend process memory ONLY (never SQLite/disk/logs).
- Intended for single-user/local development only until authentication exists.
"""

from app.services.ai.manager import AIProviderManager

__all__ = ["AIProviderManager"]
