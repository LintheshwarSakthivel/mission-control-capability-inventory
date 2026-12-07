"""Turns a capability manifest into the text that is embedded, and hashes it."""
import hashlib


def _text(value) -> str:
    return value.strip() if isinstance(value, str) else ""


def _list(value) -> list:
    return value if isinstance(value, list) else []


def _words(code) -> str:
    # Codes such as software_engineering read better as words.
    return _text(code).replace("_", " ")


def embedding_text(manifest: dict, dependency_names: dict[str, str] | None = None) -> str:
    """Labelled lines in a fixed order; empty fields are left out.

    Changing this changes every content hash, so every capability is re-embedded.
    dependency_names: id -> name for the dependencies that are in the catalogue.
    """
    names = dependency_names or {}
    use_cases = [
        " — ".join(part for part in (_text(u.get("title")), _text(u.get("description"))) if part)
        for u in _list(manifest.get("supportedUseCases")) if isinstance(u, dict)
    ]
    classification = manifest.get("x-classification")
    classification = classification if isinstance(classification, dict) else {}
    subcategories = ", ".join(filter(None, map(_words, _list(classification.get("subcategories")))))
    dependencies = [
        names.get(_text(d.get("id"))) or _text(d.get("id"))
        for d in _list(manifest.get("dependencies")) if isinstance(d, dict)
    ]
    lines = [
        ("Name", _text(manifest.get("name"))),
        ("Type", _words(manifest.get("capabilityType"))),
        ("Description", _text(manifest.get("description"))),
        ("Keywords", ", ".join(filter(None, map(_text, _list(manifest.get("keywords")))))),
        ("Use cases", "; ".join(filter(None, use_cases))),
        ("Category", " / ".join(filter(None, (_words(classification.get("category")), subcategories)))),
        ("Depends on", ", ".join(filter(None, dependencies))),
    ]
    return "\n".join(f"{label}: {value}" for label, value in lines if value)


def content_hash(model: str, content: str) -> str:
    """Identifies what a vector was made from: the model and the exact text."""
    return hashlib.sha256(f"{model}\n{content}".encode()).hexdigest()
