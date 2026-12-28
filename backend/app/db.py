"""Lightweight SQLite helper using Python's built-in sqlite3 module."""

from contextlib import closing
import sqlite3

from app.config import DATABASE_PATH


def get_connection() -> sqlite3.Connection:
    """Open a SQLite connection, ensuring the database folder exists."""
    DATABASE_PATH.parent.mkdir(parents=True, exist_ok=True)
    connection = sqlite3.connect(DATABASE_PATH)
    connection.row_factory = sqlite3.Row
    return connection


def init_db() -> None:
    """Create the initial lightweight metadata table if it does not exist."""
    with closing(get_connection()) as connection:
        connection.execute(
            """
            CREATE TABLE IF NOT EXISTS schema_info (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            )
            """
        )
        connection.execute(
            """
            INSERT OR IGNORE INTO schema_info (key, value)
            VALUES ('schema_version', '1')
            """
        )
        connection.commit()


def check_db_health() -> bool:
    """Verify that SQLite can execute a simple query."""
    try:
        with closing(get_connection()) as connection:
            cursor = connection.execute("SELECT 1")
            return cursor.fetchone() is not None
    except sqlite3.Error:
        return False
