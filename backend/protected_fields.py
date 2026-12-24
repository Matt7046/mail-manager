"""Field-level authenticated encryption for new writes, with legacy reads."""
from bson import BSON
from cryptography.fernet import Fernet

FIELDS = ('subject', 'snippet', 'body_html', 'inline_parts', 'attachments', 'receipts', 'from_addr', 'to_addrs', 'cc_addrs')


def column(name):
    return name + "_sealed_v1"


def protect(doc, key):
    stored = dict(doc)
    cipher = Fernet(key)
    for name in FIELDS:
        if name in stored:
            stored[column(name)] = cipher.encrypt(BSON.encode({name: stored.pop(name)}))
    return stored


def protected_update(doc, key):
    changes = {"$set": protect(doc, key)}
    # Retire only the old representation in the same atomic document update.
    old = {field: "" for field in FIELDS if field in doc}
    if old:
        changes["$unset"] = old
    return changes


def reveal(doc, key):
    result = dict(doc)
    cipher = Fernet(key)
    for field in FIELDS:
        sealed = column(field)
        if sealed in result:
            result[field] = BSON(cipher.decrypt(result.pop(sealed))).decode()[field]
    return result
