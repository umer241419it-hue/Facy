import math
import struct

EMBEDDING_DIM = 1024
MIN_SCORE = 0.75
MIN_MARGIN = 0.05
_STRUCT_FMT = f"<{EMBEDDING_DIM}f"


def validate_embedding(embedding):
    """Validate that an embedding is a list of 1024 finite numbers."""
    if not isinstance(embedding, list) or len(embedding) != EMBEDDING_DIM:
        return False
    return all(
        isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)
        for v in embedding
    )


def pack_embedding(embedding):
    """Pack a 1024-float embedding into little-endian float32 bytes."""
    return struct.pack(_STRUCT_FMT, *(float(v) for v in embedding))


def unpack_embedding(blob):
    """Unpack little-endian float32 bytes into a tuple of 1024 floats."""
    raw = bytes(blob)
    if len(raw) != EMBEDDING_DIM * 4:
        raise ValueError("Invalid binary embedding length")
    return struct.unpack(_STRUCT_FMT, raw)


def similarity_score(probe, sample):
    """Compute clamped [0, 1] similarity from squared L2 distance."""
    d = 25.0 * sum((a - b) ** 2 for a, b in zip(probe, sample))
    raw = (1.0 - math.sqrt(d) / 100.0 - 0.2) / 0.6
    return max(0.0, min(1.0, raw))


def find_best_match(probe, employees):
    """
    Return the best matching employee dict if top_score >= 0.75 and beats the
    next employee by >= 0.05, otherwise return None.

    Each item in `employees` must have `id`, `name`, `employeeCode`, and
    `samples` (iterable of 1024-float sequences).
    """
    if not employees:
        return None

    scored = []
    for emp in employees:
        samples = emp.get("samples") or []
        if not samples:
            continue
        best = max(similarity_score(probe, s) for s in samples)
        scored.append(
            {
                "id": emp["id"],
                "name": emp["name"],
                "employeeCode": emp.get("employeeCode", ""),
                "score": best,
            }
        )

    if not scored:
        return None

    scored.sort(key=lambda item: item["score"], reverse=True)
    top = scored[0]
    if top["score"] < MIN_SCORE:
        return None
    if len(scored) > 1 and (top["score"] - scored[1]["score"]) < MIN_MARGIN:
        return None
    return top

