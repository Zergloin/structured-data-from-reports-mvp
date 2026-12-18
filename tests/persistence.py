from tests.scenario import client, request
from hashlib import sha256

c = client("consumer")
snap = next(s for s in request(c, "/exports") if s["status"] == "ready")
path = "/exports/" + snap["id"]
payload = request(c, path + "/file?format=json")
csv = request(c, path + "/file?format=csv")
assert payload["records"]
o = client("operator")
vid = payload["records"][0]["document_version_id"]
raw = request(o, "/documents/" + vid + "/file")
print(
    snap["id"],
    len(request(c, "/records")),
    sha256(raw).hexdigest(),
    sha256(csv).hexdigest(),
)
