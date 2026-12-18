"""The shape a news photo is shown in (free size / 16:9 / 9:16): cleaned, saved, changed and taken away."""
import pytest

import sanitize

BASE = {"title": "t", "category": "blogs", "author": "a", "excerpt": "e", "content": "<p>c</p>", "image": "assets/images/a.jpg"}


@pytest.mark.parametrize("good", ["", "16x9", "9x16", "16x9:0:100", "9x16:50:30"])
def test_shapes_that_are_allowed(good):
    assert sanitize.image_shape(good) == good
    assert sanitize.image_shape(None) == ""


@pytest.mark.parametrize("bad", ["4x3", "16:9", "16x9:101:0", "16x9:50", "9x16:-1:0", '9x16"><script>'])
def test_other_shapes_are_refused(bad):
    with pytest.raises(sanitize.ValidationError):
        sanitize.image_shape(bad)


def test_the_admin_saves_changes_and_removes_the_shape(client, admin, db):
    article = client.post("/api/articles", headers=admin, json={**BASE, "image_shape": "9x16:50:20"}).get_json()["article"]
    assert article["image_shape"] == "9x16:50:20" and article["image"] == "assets/images/a.jpg"      # (the photo itself is not changed)
    other = client.put(f"/api/articles/{article['id']}", headers=admin, json={"title": "new"}).get_json()["article"]
    assert other["image_shape"] == "9x16:50:20"                                                      # (only what was sent changes)
    free = client.put(f"/api/articles/{article['id']}", headers=admin, json={"image_shape": ""}).get_json()["article"]
    assert free["image_shape"] == ""
    assert client.put(f"/api/articles/{article['id']}", headers=admin, json={"image_shape": "4x3"}).status_code == 400
