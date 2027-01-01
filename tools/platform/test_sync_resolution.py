"""Encrypted, offline resolution of concurrent working project versions."""
import unittest
from uuid import uuid4

import test_sync_engine as fixture
from studio_sync.contract import STATUS, SyncError
from studio_sync.engine import generation
from studio_sync.files import parse


class ResolutionTests(unittest.TestCase):
    def setUp(self):
        # Reuse the two isolated directories, envelope and provider used by the
        # transfer suite without inheriting and re-running its unrelated tests.
        self.f = fixture.Tests()
        self.addCleanup(self.f.doCleanups)
        self.f.setUp()

    def test_offline_resolution_keeps_all_branches_and_resumes_single_head(self):
        f = self.f
        chosen = f.commit(f.a, f.first)
        other = [f.commit(f.a, f.first), f.commit(f.a, f.first)]
        before = {name: f.a.read(name) for name in f.a.inventory()}
        resolution = f.commit(f.a, chosen, chosen, version=2, resolved=other)
        self.assertEqual(f.p.transfer(f.cloud)["heads"], [resolution])
        publications = [name[:-11] for name in f.cloud.writes if name.endswith(".osrevision")]
        self.assertEqual(publications[0], f.first)
        self.assertCountEqual(publications[1:-1], [chosen, *other])
        self.assertEqual(publications[-1], resolution)
        second = f.attach(f.b)
        self.assertEqual(second.transfer(f.cloud)["heads"], [resolution])
        for name, data in before.items():
            self.assertEqual(f.b.read(name), data)
        followup = f.commit(f.b, resolution, chosen)
        self.assertEqual(second.transfer(f.cloud)["heads"], [followup])
        self.assertEqual(f.p.transfer(f.cloud)["heads"], [followup])
        self.assertEqual(parse(f.key.unpack(f.a.read(STATUS)))["heads"], [followup])
        # A device edited one of the old branches offline. Its new child
        # remains a conflict until it too is explicitly resolved.
        late = f.commit(f.a, other[0])
        self.assertEqual(f.p.transfer(f.cloud)["heads"], sorted([late, followup]))

    def test_missing_resolved_child_waits_before_any_publication(self):
        f = self.f
        absent = str(uuid4())
        chosen = f.commit(f.a, f.first)
        merge = f.commit(f.a, chosen, chosen, version=2, resolved=[absent])
        with self.assertRaisesRegex(SyncError, "parent") as error:
            f.p.transfer(f.cloud)
        self.assertTrue(error.exception.retry)
        self.assertFalse(f.cloud.writes)
        f.commit(f.a, f.first, id=absent)
        self.assertEqual(f.p.transfer(f.cloud)["heads"], [merge])

    def test_cycle_through_additional_parent_is_invalid(self):
        f = self.f
        a, b = str(uuid4()), str(uuid4())
        f.commit(f.a, f.first, f.first, id=a, version=2, resolved=[b])
        f.commit(f.a, f.first, f.first, id=b, version=2, resolved=[a])
        with self.assertRaisesRegex(SyncError, "cycle") as error:
            f.p.transfer(f.cloud)
        self.assertFalse(error.exception.retry)
        self.assertFalse(f.cloud.writes)

    def test_exact_versions_and_bounds(self):
        f = self.f
        name = f.first + ".osrevision"
        raw = parse(f.key.unpack(f.a.read(name)))
        self.assertEqual(generation(raw, f.marker, name)[0], ())
        primary = str(uuid4())
        siblings = [str(uuid4()) for _ in range(511)]
        revision = dict(raw, version=2, parent=primary, resolved=siblings)
        self.assertEqual(generation(revision, f.marker, name)[0], (primary, *siblings))
        for bad in [dict(raw, version=2), dict(raw, version=True), dict(raw, resolved=siblings),
                    dict(revision, version=3), dict(revision, extra=True),
                    dict(revision, parent=None), dict(revision, parent=f.first),
                    dict(revision, parent="invalid")]:
            with self.subTest(keys=list(bad)), self.assertRaises(SyncError):
                generation(bad, f.marker, name)
        for edges in (None, [], siblings[0], [primary], [f.first], [None], [{}], ["bad"],
                      [siblings[0], siblings[0]], [*siblings, str(uuid4())]):
            with self.subTest(edges=edges), self.assertRaises(SyncError):
                generation(dict(revision, resolved=edges), f.marker, name)


if __name__ == "__main__":
    unittest.main()
