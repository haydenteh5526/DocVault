"""How long the names an owner types can be. Each limit is the length of its database column."""
from typing import Annotated

from pydantic import AfterValidator

TITLE_MAX = 255


def _up_to(limit: int):
    def check(value: str) -> str:
        stripped = value.strip()
        if len(stripped) > limit:
            raise ValueError(f"Use {limit} characters or fewer.")
        return stripped

    return AfterValidator(check)


# The page's fields stop at the same lengths (frontend/src/lib/nameLimits.ts).
DocumentTitle = Annotated[str, _up_to(TITLE_MAX)]
ChatTitle = Annotated[str, _up_to(255)]
FolderName = Annotated[str, _up_to(100)]
TagName = Annotated[str, _up_to(50)]


def title_from_file_name(filename: str) -> str:
    """The file's name as a title, shortened to fit if it must be, with its extension kept."""
    if len(filename) <= TITLE_MAX:
        return filename
    stem, dot, extension = filename.rpartition(".")
    if not stem or len(extension) > 10:
        return filename[:TITLE_MAX]
    return stem[: TITLE_MAX - len(dot + extension)] + dot + extension
