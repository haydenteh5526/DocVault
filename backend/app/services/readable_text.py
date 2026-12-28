"""One rule for whether a document has any text to read. White space alone, however much of it, is none."""
from sqlalchemy import ColumnElement, and_, case, func

# Spelled out, because Python, PostgreSQL and the browser each have their own idea of what counts as a space.
_SPACES = (
    "\t\n\x0b\x0c\r\x1c\x1d\x1e\x1f \x85\u00a0\u1680"
    "\u2000\u2001\u2002\u2003\u2004\u2005\u2006\u2007\u2008\u2009\u200a\u200b\u2028\u2029\u202f\u205f\u3000\ufeff"
)
_HAS_TEXT = f"[^{_SPACES}]"


def has_text(text: str | None) -> bool:
    return bool(text and text.strip(_SPACES))


def column_has_text(column) -> ColumnElement[bool]:
    """The same rule in a query. Text almost always shows in the first few characters, so the rest is rarely read."""
    return and_(
        column.is_not(None),
        case((func.left(column, 200).regexp_match(_HAS_TEXT), True), else_=column.regexp_match(_HAS_TEXT)),
    )
