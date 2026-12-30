"""Tests for payability_vectors.py. Run: python3 -m unittest discover -s upstream -p 'test_*.py'"""

import io
import json
import unittest

import payability_vectors as pv

UA0 = "u1l8xunezsvhq8fgzfl7404m450nwnd76zshscn6nfys7vyz2ywyh4cc5daaq0c7q2su5lqfh23sp7fkf3kt27ve5948mzpfdvckzaect2jtte308mkwlycj2u0eac077wu70vqcetkxf"  # unified_address #0: P2PKH + Sapling
POOLS = ["legacy_transparent", "pq_transparent", "sapling", "orchard", "ironwood"]
NU6_3, NU8 = pv.ACTIVATION["nu6_3"]["main"], pv.ACTIVATION["nu8"]["main"]


def by_address(rows, address):
    return [r for r in rows if r["address"] == address]


class ReceiverPools(unittest.TestCase):
    rows = pv.receiver_pools_vectors()

    def pools(self, address):
        (row,) = by_address(self.rows, address)
        return [p for p in POOLS if row[p]]

    def test_p2pkh_and_sapling(self):
        self.assertEqual(self.pools(UA0), ["legacy_transparent", "sapling"])

    def test_orchard_receiver_can_receive_in_orchard_and_ironwood(self):
        orchard_only = next(a for a in pv.corpus() if a["receivers"] == ["orchard"])
        self.assertEqual(self.pools(orchard_only["address"]), ["orchard", "ironwood"])

    def test_tex_and_t_addr_are_legacy_transparent(self):
        tex = next(a for a in pv.corpus() if a["kind"] == "tex")
        t = next(a for a in pv.corpus() if a["kind"] == "p2pkh")
        self.assertEqual(self.pools(tex["address"]), ["legacy_transparent"])
        self.assertEqual(self.pools(t["address"]), ["legacy_transparent"])

    def test_pq_receiver_is_pq_transparent_only(self):
        pq = next(a for a in pv.corpus() if a["receivers"] == ["pq"])
        self.assertEqual(self.pools(pq["address"]), ["pq_transparent"])

    def test_unknown_receivers_add_no_pool(self):
        row = next(a for a in pv.corpus() if a["receivers"] == ["sapling"] and a["unknown_receiver"])
        self.assertEqual(self.pools(row["address"]), ["sapling"])

    def test_every_corpus_address_has_one_row(self):
        self.assertEqual(len(self.rows), len(pv.corpus()))
        self.assertEqual(len({r["address"] for r in self.rows}), len(self.rows))


class Nu8PaymentPool(unittest.TestCase):
    rows = pv.nu8_payment_pool_vectors()

    def at(self, address, height, funds):
        (row,) = [r for r in self.rows if r["address"] == address and r["height"] == height and r["funding_pool"] == funds]
        return row["payment_pool"], row["reason"]

    def test_sapling_receiver_across_nu8(self):
        self.assertEqual(self.at(UA0, NU8 - 1, "ironwood"), ("sapling", "ok"))
        # ZIP 316: the Sapling receiver ZIP 219 forbids is skipped, and the transparent receiver is paid.
        self.assertEqual(self.at(UA0, NU8, "ironwood"), ("legacy_transparent", "ok"))
        self.assertEqual(self.at(UA0, NU8, "legacy_transparent"), ("legacy_transparent", "ok"))
        self.assertEqual(self.at(UA0, NU8, "sapling"), ("sapling", "ok"))

    def test_sapling_only_ua_after_nu8_has_no_receiver_left(self):
        sapling_ua = next(a for a in pv.corpus() if a["kind"] == "unified" and a["receivers"] == ["sapling"]
                          and not a["expiry"] and a["network"] == "main")
        self.assertEqual(self.at(sapling_ua["address"], NU8, "ironwood"), ("none", "sapling_needs_sapling_funds"))

    def test_orchard_receiver_lands_in_ironwood_from_nu6_3(self):
        orchard_only = next(a for a in pv.corpus() if a["receivers"] == ["orchard"] and a["network"] == "main")
        self.assertEqual(self.at(orchard_only["address"], NU6_3 - 1, "legacy_transparent"), ("orchard", "ok"))
        self.assertEqual(self.at(orchard_only["address"], NU6_3, "legacy_transparent"), ("ironwood", "ok"))

    def test_pq_receiver_from_nu8(self):
        pq = next(a for a in pv.corpus() if a["receivers"] == ["pq"])
        self.assertEqual(self.at(pq["address"], NU8 - 1, "ironwood"), ("none", "pq_not_yet_active"))
        self.assertEqual(self.at(pq["address"], NU8, "ironwood"), ("pq_transparent", "ok"))

    def test_tex_from_shielded_funds_takes_two_transactions(self):
        tex = next(a for a in pv.corpus() if a["kind"] == "tex")
        self.assertEqual(self.at(tex["address"], NU8, "legacy_transparent"), ("legacy_transparent", "ok"))
        self.assertEqual(self.at(tex["address"], NU8, "ironwood"), ("legacy_transparent", "tex_two_transactions"))

    def test_no_ironwood_funds_before_nu6_3(self):
        self.assertFalse([r for r in self.rows if r["funding_pool"] == "ironwood"
                          and r["height"] < pv.ACTIVATION["nu6_3"][r["network"]]])

    def test_testnet_uses_testnet_heights(self):
        zs = next(a for a in pv.corpus() if a["kind"] == "sapling" and a["network"] == "test")
        h = pv.ACTIVATION["nu8"]["test"]
        self.assertEqual(self.at(zs["address"], h - 1, "ironwood"), ("sapling", "ok"))
        self.assertEqual(self.at(zs["address"], h, "ironwood"), ("none", "sapling_needs_sapling_funds"))

    def test_rows_cover_h_minus_1_h_h_plus_1_for_both_upgrades(self):
        for net in ("main", "test"):
            heights = {r["height"] for r in self.rows if r["network"] == net}
            for up in ("nu6_3", "nu8"):
                h = pv.ACTIVATION[up][net]
                self.assertTrue({h - 1, h, h + 1} <= heights, (net, up))

    def test_expiring_and_must_understand_addresses_are_left_out(self):
        addrs = {r["address"] for r in self.rows}
        for a in pv.corpus():
            if a["expiry"]:
                self.assertNotIn(a["address"], addrs)


class Rendering(unittest.TestCase):
    def test_json_has_provenance_and_header_rows(self):
        out = io.StringIO()
        pv.render("json", "receiver_pools", out)
        data = json.loads(out.getvalue())
        self.assertTrue(data[0][0].startswith("From https://github.com/cryppit/zcash-send-guard/"))
        self.assertEqual(data[1][0].split(", ")[:2], ["address", "network"])
        self.assertEqual(len(data) - 2, len(pv.receiver_pools_vectors()))


if __name__ == "__main__":
    unittest.main()
