"""Conditionally upgrade the legacy fields of one owner's document at a time."""
from bson import BSON
from protected_fields import FIELDS, column, protect, reveal


def plan(old, key):
    # Never choose between two competing representations.
    plain = {f: old[f] for f in FIELDS if f in old}
    if not plain:
        return None
    if any(column(f) in old for f in plain):
        raise ValueError("Mixed representation")
    updated = protect(plain, key)
    candidate = {k: v for k, v in old.items() if k not in plain}
    candidate.update(updated)
    if len(BSON.encode(candidate)) >= 16 * 1024 * 1024:
        raise ValueError("Document too large")
    if reveal(candidate, key) != reveal(old, key):
        raise ValueError("Read-back mismatch")
    # Compare the complete previous document, including nested data and nulls.
    # A concurrent modification or a deletion must never be overwritten.
    query = {"_id": old["_id"], "$expr": {"$eq": ["$$ROOT", {"$literal": old}]}}
    return query, {"$set": updated, "$unset": dict.fromkeys(plain, "")}
