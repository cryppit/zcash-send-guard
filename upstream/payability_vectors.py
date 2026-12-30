#!/usr/bin/env python3
"""Receiver-to-pool and NU8 payment-pool test vectors, in the zcash-test-vectors output format.

Two sets:

* receiver_pools: for each address, whether it can receive in each pool type. The pool types and the mapping follow
  librustzcash's `can_receive_as` as unified in zcash/librustzcash#3792 (draft, head 0289eedb0): an Orchard receiver
  can receive in ORCHARD and IRONWOOD, a Sapling receiver in SAPLING, a P2PKH or P2SH receiver (and a TEX address) in
  LEGACY_TRANSPARENT, a post-quantum P2SH receiver in PQ_TRANSPARENT; unknown receivers in none.
* nu8_payment_pool: for one address of each prefix and receiver combination with no expiry metadata, network, payment height (one block before, at and
  after the NU6.3 and NU8 activation heights) and funding pool (legacy transparent, Sapling, Ironwood), the pool the
  payment lands in, or "none" with a reason. The Sender is assumed to support every receiver type. The rules are those
  of the draft ZIP "Recipient Payability" (zip/ in this repository), steps 4 to 7: ZIP 316 receiver priority with the
  PQ receiver after Orchard (ZIP 273), Orchard receivers landing in Ironwood from NU6.3 (ZIP 326), PQ receivers payable
  from NU8 (ZIP 273, ZIP 280), Sapling receivers payable only from Sapling funds from NU8 (ZIP 219), and TEX addresses
  paid from shielded funds in two transactions (ZIP 320). A Sapling receiver that can't be funded is skipped, and the
  address's transparent receiver, if any, is paid, as ZIP 316 now requires (https://zips.z.cash/zip-0316).

Inputs are the zcash-test-vectors JSON files in sources/ (commit 6a87933), whose receiver fields say which receivers
each address has, plus sources/extra.json. No address is decoded here, so the vectors don't depend on any decoder.

Python 3, standard library only. Writes test-vectors/{json,rust,zcash}/<name>.{json,rs}; rustfmt is used for the
Rust output when it is installed.
"""

import argparse
import json
import os
import shutil
import subprocess
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
SOURCE_URL = "https://github.com/cryppit/zcash-send-guard/blob/main/upstream/payability_vectors.py"

# Activation heights: NU5 (ZIP 252), NU6.3 (ZIP 258), NU8 (ZIP 280).
ACTIVATION = {
    "nu5": {"main": 1_687_104, "test": 1_842_420},
    "nu6_3": {"main": 3_428_143, "test": 4_134_000},
    "nu8": {"main": 3_685_000, "test": 4_726_000},
}

POOLS = ["legacy_transparent", "pq_transparent", "sapling", "orchard", "ironwood"]
FUNDING_POOLS = ["legacy_transparent", "sapling", "ironwood"]

# Receiver -> pool types it can receive in (zcash/librustzcash#3792).
RECEIVER_POOLS = {
    "p2pkh": {"legacy_transparent"},
    "p2sh": {"legacy_transparent"},
    "pq": {"pq_transparent"},
    "sapling": {"sapling"},
    "orchard": {"orchard", "ironwood"},
}


def _load_upstream(name):
    with open(os.path.join(HERE, "sources", name + ".json")) as f:
        data = json.load(f)
    header = data[1][0].split(", ")
    return [dict(zip(header, row)) for row in data[2:]]


def corpus():
    """Every address the vectors use, with its receivers as stated by its source."""
    out = []
    for name in ("unified_address", "unified_address_r2"):
        for i, row in enumerate(_load_upstream(name)):
            receivers = [r for r, field in (("p2pkh", "p2pkh_bytes"), ("p2sh", "p2sh_bytes"),
                                            ("sapling", "sapling_raw_addr"), ("orchard", "orchard_raw_addr"))
                         if row.get(field) is not None]
            addr = row["unified_addr"]
            out.append({
                "address": addr,
                "network": "test" if addr.split("1")[0].endswith("test") else "main",
                "kind": "unified",
                "receivers": receivers,
                "unknown_receiver": row.get("unknown_typecode") is not None,
                "expiry": row.get("expiry_height") is not None or row.get("expiry_time") is not None,
                "source": "zcash-test-vectors %s #%d" % (name, i),
            })
    for i, row in enumerate(_load_upstream("zip_0320")):
        for kind, field in (("tex", "tex_addr"), ("p2pkh", "t_addr")):
            out.append({
                "address": row[field], "network": "main", "kind": kind, "receivers": ["p2pkh"],
                "unknown_receiver": False, "expiry": False, "source": "zcash-test-vectors zip_0320 #%d" % i,
            })
    with open(os.path.join(HERE, "sources", "extra.json")) as f:
        for row in json.load(f)["addresses"]:
            addr = row["address"]
            kind = "unified" if addr.split("1")[0] in ("u", "utest", "zu", "zutest", "tu", "tutest") else "sapling"
            out.append({
                "address": addr, "network": row["network"], "kind": kind, "receivers": row["receivers"],
                "unknown_receiver": False, "expiry": False, "source": row["source"],
            })
    return out


def pools_of(entry):
    pools = set()
    for r in entry["receivers"]:
        pools |= RECEIVER_POOLS[r]
    return pools


def receiver_pools_vectors():
    rows = []
    for a in corpus():
        pools = pools_of(a)
        row = {"address": a["address"], "network": a["network"]}
        row.update({p: p in pools for p in POOLS})
        row["source"] = a["source"]
        rows.append(row)
    return rows


def payment_pool(entry, network, height, funds):
    """(payment pool, reason) for one payment, following the draft ZIP's steps 4 to 7."""
    active = lambda up: height >= ACTIVATION[up][network]
    kind, receivers = entry["kind"], set(entry["receivers"])
    if kind == "p2pkh":
        return "legacy_transparent", "ok"
    if kind == "tex":
        return "legacy_transparent", "ok" if funds == "legacy_transparent" else "tex_two_transactions"
    # Unified and Sapling addresses: ZIP 316 priority, PQ after Orchard (ZIP 273). ZIP 316 skips a receiver that
    # another rule forbids for this payment (here ZIP 219's Sapling rule) and uses the next one.
    sapling_skipped = False
    for r in ("orchard", "pq", "sapling", "p2pkh", "p2sh"):
        if r not in receivers:
            continue
        if r == "orchard":
            return ("ironwood" if active("nu6_3") else "orchard"), "ok"
        if r == "pq":
            return ("pq_transparent", "ok") if active("nu8") else ("none", "pq_not_yet_active")
        if r == "sapling":
            if not active("nu8") or funds == "sapling":
                return "sapling", "ok"
            sapling_skipped = True
            continue
        return "legacy_transparent", "ok"
    if sapling_skipped:
        return "none", "sapling_needs_sapling_funds"
    return "none", "no_known_receiver"


def nu8_payment_pool_vectors():
    """One address per (prefix, receivers, unknown receiver) group, so each case is distinct."""
    rows = []
    seen = set()
    for a in corpus():
        group = (a["kind"], a["address"].split("1")[0], tuple(sorted(a["receivers"])), a["unknown_receiver"])
        if a["expiry"] or group in seen:
            continue
        seen.add(group)
        net = a["network"]
        heights = sorted({ACTIVATION[up][net] + d for up in ("nu6_3", "nu8") for d in (-1, 0, 1)})
        for h in heights:
            for funds in FUNDING_POOLS:
                if funds == "ironwood" and h < ACTIVATION["nu6_3"][net]:
                    continue  # Ironwood funds can't exist before NU6.3 (ZIP 258).
                pool, reason = payment_pool(a, net, h, funds)
                rows.append({"address": a["address"], "network": net, "height": h, "funding_pool": funds,
                             "payment_pool": pool, "reason": reason, "source": a["source"]})
    return rows


SETS = {
    "receiver_pools": (
        receiver_pools_vectors,
        [("address", "&'static str"), ("network", "&'static str")]
        + [(p, "bool") for p in POOLS] + [("source", "&'static str")],
    ),
    "nu8_payment_pool": (
        nu8_payment_pool_vectors,
        [("address", "&'static str"), ("network", "&'static str"), ("height", "u32"),
         ("funding_pool", "&'static str"), ("payment_pool", "&'static str"), ("reason", "&'static str"),
         ("source", "&'static str")],
    ),
}


def _rust_value(value):
    if isinstance(value, bool):
        return "true" if value else "false"
    if isinstance(value, int):
        return str(value)
    return json.dumps(value)


def render(target, name, file):
    """Render one set as zcash-test-vectors json, zcash (same as json here: no 32-byte values) or rust."""
    make, parts = SETS[name]
    rows = make()
    if target in ("json", "zcash"):
        print('[\n    ["From %s"],\n    ["%s"],' % (SOURCE_URL, ", ".join(p for p, _ in parts)), file=file)
        print("    " + ",\n    ".join(json.dumps([r[p] for p, _ in parts]) for r in rows), file=file)
        print("]", file=file)
        return
    lines = ["// From %s" % SOURCE_URL, "", "pub(crate) struct TestVector {"]
    lines += ["    pub(crate) %s: %s," % (p, t) for p, t in parts]
    lines += ["}", "", "pub(crate) const TEST_VECTORS: &[TestVector] = &["]
    for r in rows:
        lines.append("    TestVector {")
        lines += ["        %s: %s," % (p, _rust_value(r[p])) for p, _ in parts]
        lines.append("    },")
    lines.append("];")
    text = "\n".join(lines) + "\n"
    if shutil.which("rustfmt"):
        text = subprocess.run(["rustfmt", "--edition", "2021"], input=text, capture_output=True, text=True,
                              check=True).stdout
    file.write(text)


def main():
    parser = argparse.ArgumentParser(description=__doc__.split("\n")[0])
    parser.add_argument("-o", "--output-dir", default=os.path.join(HERE, "test-vectors"))
    args = parser.parse_args()
    for name in SETS:
        for target, ext in (("rust", "rs"), ("json", "json"), ("zcash", "json")):
            outdir = os.path.join(args.output_dir, target)
            os.makedirs(outdir, exist_ok=True)
            with open(os.path.join(outdir, "%s.%s" % (name, ext)), "w") as f:
                render(target, name, f)


if __name__ == "__main__":
    sys.exit(main())
